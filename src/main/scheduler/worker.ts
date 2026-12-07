import type {
  AppSettings,
  CatchUpNotification,
  MessageRecord,
  Prospect,
  ProspectStatus,
} from '../../shared/types';
import type { MailMapDB } from '../db/database';
import {
  TERMINAL_OR_BLOCKED_STATUSES,
  computeNextFollowupDueDate,
  refreshDueFollowups,
} from '../lifecycle/stateMachine';
import { computeCatchUpPlan, computeNextSlot, isWithinSendingHours } from './smartScheduler';

export const MIN_SEND_INTERVAL_MS = 60_000;

const isDryRunMessage = (m: MessageRecord) => Boolean(m.gmail_message_id?.startsWith('dryrun-'));

export type CircuitBreakerReason = 'replied' | 'bounced' | 'error';

export interface CheckBeforeSendResult {
  allow: boolean;
  reason?: CircuitBreakerReason | 'ok';
  detail?: string;
}

export interface SendRealEmailResult {
  gmailMessageId: string;
  gmailThreadId: string;
  rfcMessageIdHeader: string;
}

export interface WorkerDependencies {
  db: MailMapDB;
  now?: () => Date;
  checkBeforeSend: (
    prospect: Prospect,
    message: MessageRecord
  ) => Promise<CheckBeforeSendResult>;
  sendRealEmail: (
    prospect: Prospect,
    message: MessageRecord,
    inReplyToHeader: string | null,
    referencesHeader: string | null
  ) => Promise<SendRealEmailResult>;
  onSendSuccess?: (
    prospect: Prospect,
    message: MessageRecord,
    isDryRun: boolean
  ) => void;
  onCircuitBreakerTripped?: (prospect: Prospect, reason: string) => void;
  onCatchUp?: (notice: CatchUpNotification) => void;
}

export interface SchedulerWorkerOptions {
  minSendIntervalMs?: number;
  rng?: () => number;
}

export class SchedulerWorker {
  private readonly deps: WorkerDependencies;
  private readonly db: MailMapDB;
  private readonly now: () => Date;
  private readonly rng: () => number;
  private readonly minSendIntervalMs: number;

  private isTickRunning = false;
  private lastSendAtMs = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private simCounter = 0;

  constructor(deps: WorkerDependencies, options?: SchedulerWorkerOptions) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
    this.rng = options?.rng ?? Math.random;
    this.minSendIntervalMs = options?.minSendIntervalMs ?? MIN_SEND_INTERVAL_MS;
  }

  public start(intervalMs = 30_000): void {
    this.stop();
    if (!this.isTickRunning) {
      this.failInterruptedSends();
    }
    this.runCatchUpCheck();
    this.timer = setInterval(() => {
      this.tick().catch((err) => console.error('[scheduler] tick', err));
    }, intervalMs);
  }

  public stop(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** App fermée en plein envoi : le mail est peut-être parti, donc jamais de renvoi automatique. */
  private failInterruptedSends(): void {
    for (const m of this.db.listQueuedMessages()) {
      if (m.state === 'sending') {
        this.db.updateMessage(m.id, {
          state: 'failed',
          error_log: 'Envoi interrompu : vérifiez les messages envoyés Gmail avant de reprogrammer.',
        });
      }
    }
  }

  /**
   * Détecte et replanifie les envois manqués suite à l'extinction ou mise en veille du PC.
   */
  public runCatchUpCheck(): CatchUpNotification | null {
    const notice = computeCatchUpPlan(this.db, this.now(), this.rng);
    if (notice) {
      this.deps.onCatchUp?.(notice);
    }
    return notice;
  }

  /**
   * Boucle unitaire single-flight : traite AU PLUS 1 message par tick avec coupe-circuit synchrone.
   */
  public async tick(): Promise<void> {
    if (this.isTickRunning) {
      return;
    }

    this.isTickRunning = true;
    try {
      const nowDate = this.now();
      const nowMs = nowDate.getTime();
      const nowIso = nowDate.toISOString();
      const settings = this.db.getSettings();

      // 1. Pause globale
      if (settings.global_pause) {
        return;
      }

      // Sortie de veille : les retards sont replanifiés, jamais envoyés hors plage.
      this.runCatchUpCheck();

      // 2. Rafraîchit les prospects arrivés à échéance de relance
      refreshDueFollowups(this.db, nowDate);

      // Cooldown anti-rafale minimal entre deux envois
      if (
        this.minSendIntervalMs > 0 &&
        this.lastSendAtMs > 0 &&
        nowMs - this.lastSendAtMs < this.minSendIntervalMs
      ) {
        return;
      }

      // 3. Récupère les messages dus — strictement AU PLUS 1 message traité par tick !
      const dueMessages = this.db.getDueQueuedMessages(nowIso);
      if (dueMessages.length === 0) {
        return;
      }
      const candidate = dueMessages[0];

      // 4. Vérifie le Hard Cap glissant 24h (en mode réel) : reporte au lendemain ouvré si atteint
      const isFollowup =
        candidate.sequence_step === 'followup_1' ||
        candidate.sequence_step === 'followup_2';
      const quotas = this.db.getQuotaStatus(nowDate);
      const hardCapReached = isFollowup
        ? quotas.sentFollowups24h >= quotas.maxFollowupsPerDay
        : quotas.sentNew24h >= quotas.maxNewPerDay;

      if (hardCapReached && !settings.dry_run) {
        const postponedPreview = computeNextSlot({
          db: this.db,
          profile: candidate.schedule_profile,
          niche: candidate.niche,
          isFollowup,
          now: nowDate,
          minDayOffset: 1,
          rng: this.rng,
          excludeMessageIds: new Set([candidate.id]),
        });
        this.db.updateMessage(candidate.id, {
          scheduled_for: postponedPreview.scheduled_for,
        });
        return;
      }

      // 5. Réservation atomique de l'envoi (`queued` -> `sending`)
      const claimed = this.db.claimQueuedMessageForSending(candidate.id);
      if (!claimed) {
        return;
      }

      const msg = this.db.getMessageById(candidate.id);
      const prospect = this.db.getProspectById(candidate.prospect_id);
      if (!msg || !prospect) {
        if (msg) {
          this.db.updateMessage(msg.id, {
            state: 'failed',
            error_log: 'Prospect introuvable au moment de l’envoi.',
          });
        }
        return;
      }

      if (this.cancelIfNotSendable(prospect, msg, nowIso)) {
        return;
      }

      // 6. COUPE-CIRCUIT SYNCHRONE CRITIQUE juste avant l'envoi
      if (await this.verifyBeforeSendOrHandle(prospect, msg, nowDate)) {
        return;
      }

      // L'utilisateur ou la synchro ont pu agir pendant l'appel réseau : on relit tout.
      const fresh = this.db.getSettings();
      if (this.db.getMessageById(msg.id)?.state !== 'sending') {
        return;
      }
      // Un passage DRY_RUN -> Réel en cours de route sauterait le contrôle du hard cap.
      if (fresh.global_pause || fresh.dry_run !== settings.dry_run) {
        this.db.updateMessage(msg.id, { state: 'queued' });
        return;
      }
      const freshProspect = this.db.getProspectById(prospect.id);
      if (!freshProspect || this.cancelIfNotSendable(freshProspect, msg, nowIso)) {
        return;
      }

      // 7. Mode DRY_RUN : simulation complète sans jamais appeler sendRealEmail
      if (fresh.dry_run !== false) {
        this.executeDryRunSend(freshProspect, msg, fresh, nowDate);
        this.lastSendAtMs = nowMs;
        return;
      }

      if (msg.sequence_step === 'initial' && (msg.custom_hook_used?.trim().length ?? 0) < 8) {
        this.db.updateMessage(msg.id, {
          state: 'failed',
          error_log: 'Accroche personnalisée absente ou trop courte (8 caractères minimum).',
        });
        return;
      }

      // 8. Mode RÉEL : envoi via Gmail API avec chaînage RFC In-Reply-To / References
      const { inReplyToHeader, referencesHeader } =
        this.resolveThreadingHeaders(prospect.id, msg.id);

      this.lastSendAtMs = nowMs;
      let sendRes: SendRealEmailResult;
      try {
        sendRes = await this.deps.sendRealEmail(
          freshProspect,
          msg,
          inReplyToHeader,
          referencesHeader
        );
      } catch (err) {
        this.db.updateMessage(msg.id, {
          state: 'failed',
          error_log: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      // Hors du try : une erreur après envoi réussi ne doit jamais marquer le mail "failed".
      const updatedMsg = this.db.updateMessage(msg.id, {
        state: 'sent',
        sent_or_received_at: nowIso,
        gmail_message_id: sendRes.gmailMessageId,
        gmail_thread_id: sendRes.gmailThreadId,
        rfc_message_id_header: sendRes.rfcMessageIdHeader,
        error_log: null,
      });
      this.db.recordQuotaSend({
        prospect_id: prospect.id,
        message_id: msg.id,
        kind: msg.sequence_step === 'initial' ? 'new' : 'followup',
        is_dry_run: false,
        sent_at: nowIso,
      });
      const updatedProspect = this.applyPostSendProspectLifecycle(
        this.db.getProspectById(prospect.id) ?? freshProspect,
        updatedMsg,
        sendRes.gmailThreadId,
        fresh,
        nowDate
      );
      this.deps.onSendSuccess?.(updatedProspect, updatedMsg, false);
    } finally {
      this.isTickRunning = false;
    }
  }

  /**
   * Action manuelle du bouton "Simuler l'envoi maintenant" (autorisée exclusivement en mode DRY_RUN).
   */
  public async simulateImmediateSend(
    messageId: number
  ): Promise<{ ok: boolean; reason?: string }> {
    const settings = this.db.getSettings();
    if (!settings.dry_run) {
      return {
        ok: false,
        reason:
          'La simulation immédiate est uniquement disponible lorsque le mode DRY_RUN est activé.',
      };
    }

    const existing = this.db.getMessageById(messageId);
    if (!existing) {
      return { ok: false, reason: `Message #${messageId} introuvable.` };
    }

    // Un brouillon n'est jamais promu : en cas d'échec il partirait plus tard en mode réel.
    if (existing.state !== 'queued') {
      return {
        ok: false,
        reason: `Le message #${messageId} n'est pas en attente d'envoi (état : ${existing.state}).`,
      };
    }

    if (!this.db.claimQueuedMessageForSending(messageId)) {
      return {
        ok: false,
        reason: 'Ce message est déjà en cours de traitement.',
      };
    }

    const msg = this.db.getMessageById(messageId);
    const prospect = msg ? this.db.getProspectById(msg.prospect_id) : null;
    if (!msg || !prospect) {
      return { ok: false, reason: 'Prospect associé introuvable.' };
    }

    const nowDate = this.now();
    const refusal =
      this.cancelIfNotSendable(prospect, msg, nowDate.toISOString()) ??
      (await this.verifyBeforeSendOrHandle(prospect, msg, nowDate));
    if (refusal) {
      return { ok: false, reason: refusal };
    }

    this.executeDryRunSend(prospect, msg, settings, nowDate);
    return { ok: true };
  }

  /** Garde-fous locaux. Retourne le motif (message déjà annulé) ou null si l'envoi est permis. */
  private cancelIfNotSendable(
    prospect: Prospect,
    msg: MessageRecord,
    nowIso: string
  ): string | null {
    if (msg.sequence_step === 'manual_reply') {
      return null;
    }
    if (prospect.status === 'replied' || prospect.replied_at) {
      const detail = 'Le prospect a déjà répondu.';
      this.handleCircuitBreakerReplied(prospect, msg, nowIso, detail);
      return detail;
    }
    if (prospect.status === 'bounced') {
      const detail = 'Adresse déjà marquée invalide (bounce).';
      this.handleCircuitBreakerBounced(prospect, msg, detail);
      return detail;
    }

    const sent = this.db
      .listMessagesForProspect(prospect.id)
      .filter((m) => m.direction === 'outbound' && m.state === 'sent');
    const followups = sent.filter(
      (m) => m.sequence_step === 'followup_1' || m.sequence_step === 'followup_2'
    );
    const isFollowup = msg.sequence_step !== 'initial';
    const onlySimulated =
      isFollowup &&
      this.db.getSettings().dry_run === false &&
      sent.some((m) => m.sequence_step === 'initial' && isDryRunMessage(m));

    let detail: string | null = null;
    if (TERMINAL_OR_BLOCKED_STATUSES.has(prospect.status)) {
      detail = `Envoi annulé : prospect au statut "${prospect.status}".`;
    } else if (onlySimulated) {
      detail = "Relance annulée : le premier mail n'a été que simulé (DRY_RUN).";
    } else if (
      isFollowup &&
      (followups.length >= 2 || followups.some((m) => m.sequence_step === msg.sequence_step))
    ) {
      detail = 'Relance annulée : maximum de 2 relances, jamais deux fois la même.';
    }
    if (!detail) {
      return null;
    }

    this.db.updateMessage(msg.id, { state: 'cancelled_manual', error_log: detail });
    if (onlySimulated) {
      this.db.setProspectStatus(prospect.id, 'draft', {
        gmail_thread_id: null,
        next_followup_due_at: null,
      });
    }
    return detail;
  }

  private async verifyBeforeSendOrHandle(
    prospect: Prospect,
    msg: MessageRecord,
    nowDate: Date
  ): Promise<string | null> {
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();

    let check: CheckBeforeSendResult;
    try {
      check = await this.deps.checkBeforeSend(prospect, msg);
    } catch (err) {
      check = {
        allow: false,
        reason: 'error',
        detail: err instanceof Error ? err.message : String(err),
      };
    }

    if (check.allow) {
      return null;
    }

    if (check.reason === 'replied') {
      const detail =
        check.detail ??
        'Coupe-circuit : une réponse a été détectée sur le fil Gmail.';
      this.handleCircuitBreakerReplied(prospect, msg, nowIso, detail);
      return detail;
    }

    if (check.reason === 'bounced') {
      const detail =
        check.detail ??
        'Coupe-circuit : un message de non-remise (bounce) a été détecté.';
      this.handleCircuitBreakerBounced(prospect, msg, detail);
      return detail;
    }

    // reason === 'error' (ou erreur réseau temporaire) : remet en `queued` +10 min sans perdre le message
    let retryIso = new Date(nowMs + 10 * 60_000).toISOString();
    // Panne réseau prolongée : les reports successifs ne doivent pas finir en pleine nuit.
    if (!isWithinSendingHours(new Date(retryIso), prospect.schedule_profile, prospect.niche)) {
      retryIso = computeNextSlot({
        db: this.db,
        profile: prospect.schedule_profile,
        niche: prospect.niche,
        isFollowup: msg.sequence_step !== 'initial',
        now: nowDate,
        rng: this.rng,
      }).scheduled_for;
    }
    const detail =
      check.detail ??
      'Erreur réseau temporaire lors du contrôle pré-envoi : message décalé de 10 minutes.';
    this.db.updateMessage(msg.id, {
      state: 'queued',
      scheduled_for: retryIso,
      error_log: detail,
    });
    return detail;
  }

  private handleCircuitBreakerReplied(
    prospect: Prospect,
    msg: MessageRecord,
    nowIso: string,
    detail: string
  ): void {
    this.db.updateMessage(msg.id, {
      state: 'cancelled_due_to_reply',
      error_log: detail,
    });
    this.db.cancelPendingMessagesForProspect(
      prospect.id,
      'cancelled_due_to_reply'
    );
    const updatedProspect = this.db.setProspectStatus(prospect.id, 'replied', {
      replied_at: prospect.replied_at ?? nowIso,
      next_followup_due_at: null,
    });
    this.deps.onCircuitBreakerTripped?.(updatedProspect, 'replied');
  }

  private handleCircuitBreakerBounced(
    prospect: Prospect,
    msg: MessageRecord,
    detail: string
  ): void {
    this.db.updateMessage(msg.id, {
      state: 'cancelled_manual',
      error_log: detail,
    });
    this.db.cancelPendingMessagesForProspect(prospect.id, 'cancelled_manual');
    this.db.setProspectMxStatus(prospect.id, -1);
    const updatedProspect = this.db.setProspectStatus(prospect.id, 'bounced', {
      next_followup_due_at: null,
    });
    this.deps.onCircuitBreakerTripped?.(updatedProspect, 'bounced');
  }

  private resolveThreadingHeaders(
    prospectId: number,
    currentMessageId: number
  ): { inReplyToHeader: string | null; referencesHeader: string | null } {
    const priorSentWithRfc = this.db
      .listMessagesForProspect(prospectId)
      .filter(
        (m) =>
          m.id !== currentMessageId &&
          m.state === 'sent' &&
          !isDryRunMessage(m) &&
          Boolean(m.rfc_message_id_header?.trim())
      );

    if (priorSentWithRfc.length === 0) {
      return { inReplyToHeader: null, referencesHeader: null };
    }

    const lastHeader =
      priorSentWithRfc[priorSentWithRfc.length - 1].rfc_message_id_header!.trim();
    const uniqueChain = Array.from(
      new Set(priorSentWithRfc.map((m) => m.rfc_message_id_header!.trim()))
    );

    return {
      inReplyToHeader: lastHeader,
      referencesHeader: uniqueChain.join(' '),
    };
  }

  private executeDryRunSend(
    prospect: Prospect,
    msg: MessageRecord,
    settings: AppSettings,
    nowDate: Date
  ): void {
    const nowMs = nowDate.getTime();
    const nowIso = nowDate.toISOString();
    this.simCounter += 1;
    const uniqueToken = `${msg.id}-${nowMs}-${this.simCounter}`;

    const gmailMessageId = msg.gmail_message_id ?? `dryrun-msg-${uniqueToken}`;
    const gmailThreadId =
      prospect.gmail_thread_id ??
      msg.gmail_thread_id ??
      `dryrun-thread-${prospect.id}-${nowMs}`;
    const rfcMessageIdHeader =
      msg.rfc_message_id_header ?? `<dryrun-${uniqueToken}@mailmap.local>`;

    const updatedMsg = this.db.updateMessage(msg.id, {
      state: 'sent',
      sent_or_received_at: nowIso,
      gmail_message_id: gmailMessageId,
      gmail_thread_id: gmailThreadId,
      rfc_message_id_header: rfcMessageIdHeader,
      error_log: null,
    });

    this.db.recordQuotaSend({
      prospect_id: prospect.id,
      message_id: msg.id,
      kind: msg.sequence_step === 'initial' ? 'new' : 'followup',
      is_dry_run: true,
      sent_at: nowIso,
    });

    const updatedProspect = this.applyPostSendProspectLifecycle(
      prospect,
      updatedMsg,
      gmailThreadId,
      settings,
      nowDate
    );

    this.deps.onSendSuccess?.(updatedProspect, updatedMsg, true);
  }

  private applyPostSendProspectLifecycle(
    prospect: Prospect,
    sentMessage: MessageRecord,
    gmailThreadId: string,
    settings: AppSettings,
    nowDate: Date
  ): Prospect {
    const nowIso = nowDate.toISOString();
    let nextStatus: ProspectStatus = prospect.status;
    let nextFollowupDueAt: string | null = prospect.next_followup_due_at;

    if (prospect.replied_at || TERMINAL_OR_BLOCKED_STATUSES.has(prospect.status)) {
      nextFollowupDueAt = null; // réponse arrivée pendant l'envoi : on ne l'écrase pas
    } else if (sentMessage.sequence_step === 'initial') {
      nextStatus = 'sent';
      nextFollowupDueAt = computeNextFollowupDueDate(
        nowDate,
        settings.followup_1_business_days
      );
    } else if (sentMessage.sequence_step === 'followup_1') {
      nextStatus = 'followed_up_1';
      nextFollowupDueAt = computeNextFollowupDueDate(
        nowDate,
        // J+4 puis J+10 comptés depuis le premier mail : 6 jours ouvrés après la relance 1.
        Math.max(1, settings.followup_2_business_days - settings.followup_1_business_days)
      );
    } else if (sentMessage.sequence_step === 'followup_2') {
      nextStatus = 'followed_up_2';
      nextFollowupDueAt = null;
    } else if (
      prospect.status === 'draft' ||
      prospect.status === 'scheduled'
    ) {
      nextStatus = 'sent';
    }

    return this.db.setProspectStatus(prospect.id, nextStatus, {
      gmail_thread_id: gmailThreadId,
      last_contacted_at: nowIso,
      next_followup_due_at: nextFollowupDueAt,
    });
  }
}
