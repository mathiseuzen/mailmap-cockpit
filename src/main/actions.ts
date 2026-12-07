// Règles métier des commandes de l'interface qui modifient la file (sans dépendance Electron).
import type {
  AppSettings,
  MessageRecord,
  Prospect,
  ProspectStatus,
  ScheduleFollowupInput,
  ScheduleInitialInput,
} from '../shared/types';
import type { MailMapDB } from './db/database';
import {
  TERMINAL_OR_BLOCKED_STATUSES,
  buildFollowupDraft,
  canScheduleFollowup,
  ensureReplySubject,
} from './lifecycle/stateMachine';
import { computeNextSlot } from './scheduler/smartScheduler';

const CONTACTED: readonly ProspectStatus[] = ['sent', 'followup_due', 'followed_up_1', 'followed_up_2'];

function requireProspect(db: MailMapDB, prospectId: number): Prospect {
  const prospect = db.getProspectById(prospectId);
  if (!prospect) throw new Error(`Prospect #${prospectId} introuvable`);
  return prospect;
}

function requireQueued(db: MailMapDB, messageId: number): MessageRecord {
  const msg = db.getMessageById(messageId);
  if (!msg) throw new Error(`Message #${messageId} introuvable`);
  if (msg.state !== 'queued') throw new Error('Ce message n’est plus en attente d’envoi.');
  return msg;
}

/** Les adresses fictives du jeu de démo ne doivent jamais recevoir un envoi réel. */
function refuseDemoInRealMode(db: MailMapDB, prospect: Prospect): void {
  if (prospect.source === 'demo' && db.getSettings().dry_run === false) {
    throw new Error('Prospect de démonstration : programmation impossible en mode Réel.');
  }
}

function slot(db: MailMapDB, prospect: Prospect, isFollowup: boolean, manualIso?: string | null) {
  return computeNextSlot({
    db,
    profile: prospect.schedule_profile,
    niche: prospect.niche,
    isFollowup,
    manualIso,
  }).scheduled_for;
}

export function scheduleInitial(db: MailMapDB, input: ScheduleInitialInput): MessageRecord {
  const prospect = requireProspect(db, input.prospect_id);
  refuseDemoInRealMode(db, prospect);
  const hook = input.custom_hook_used.trim();
  if (hook.length < 8) throw new Error('Accroche personnalisée obligatoire (8 caractères minimum).');
  if (!input.body_text.includes(hook)) throw new Error('L’accroche personnalisée doit figurer dans le mail.');
  if (TERMINAL_OR_BLOCKED_STATUSES.has(prospect.status) || prospect.replied_at) {
    throw new Error(`Envoi interdit : prospect au statut « ${prospect.status} ».`);
  }
  const outbound = db.listMessagesForProspect(prospect.id).filter((m) => m.direction === 'outbound');
  if (outbound.some((m) => m.state === 'queued' || m.state === 'sending')) {
    throw new Error('Un message est déjà programmé pour ce prospect.');
  }
  const sent = outbound.filter((m) => m.state === 'sent');
  // Un envoi seulement simulé n'est pas un premier contact.
  if (
    sent.some((m) => !m.gmail_message_id?.startsWith('dryrun-')) ||
    (sent.length === 0 && CONTACTED.includes(prospect.status))
  ) {
    throw new Error('Ce prospect a déjà été contacté : programmez plutôt une relance.');
  }

  if (input.offer_id != null) db.updateProspect(prospect.id, { offer_id: input.offer_id });
  const msg = db.createMessage({
    prospect_id: prospect.id,
    direction: 'outbound',
    sequence_step: 'initial',
    state: 'queued',
    subject: input.subject,
    body_text: input.body_text,
    custom_hook_used: hook,
    scheduled_for: slot(db, prospect, false, input.manual_scheduled_for),
  });
  db.setProspectStatus(prospect.id, 'scheduled', { next_followup_due_at: null });
  return msg;
}

export function scheduleFollowup(db: MailMapDB, input: ScheduleFollowupInput): MessageRecord {
  const prospect = requireProspect(db, input.prospect_id);
  refuseDemoInRealMode(db, prospect);
  const messages = db.listMessagesForProspect(prospect.id);
  const check = canScheduleFollowup(prospect, messages);
  if (!check.allowed) throw new Error(check.reason);
  if (check.nextStep !== input.sequence_step) {
    throw new Error('Cette étape de relance ne correspond pas à la séquence du prospect.');
  }
  const draft = buildFollowupDraft(db, prospect.id, input.sequence_step);
  return db.createMessage({
    prospect_id: prospect.id,
    direction: 'outbound',
    sequence_step: input.sequence_step,
    state: 'queued',
    subject: ensureReplySubject(input.subject?.trim() || draft.subject),
    body_text: input.body_text?.trim() || draft.body_text,
    custom_hook_used: messages.find((m) => m.sequence_step === 'initial')?.custom_hook_used ?? null,
    scheduled_for: slot(db, prospect, true, input.manual_scheduled_for),
    gmail_thread_id: prospect.gmail_thread_id,
  });
}

export function scheduleAllDueFollowups(db: MailMapDB) {
  const messages: MessageRecord[] = [];
  for (const p of db.listProspects().filter((x) => x.status === 'followup_due')) {
    const check = canScheduleFollowup(p, db.listMessagesForProspect(p.id));
    if (!check.nextStep || (p.source === 'demo' && db.getSettings().dry_run === false)) continue;
    messages.push(scheduleFollowup(db, { prospect_id: p.id, sequence_step: check.nextStep }));
  }
  return { scheduledCount: messages.length, messages };
}

export function updateQueued(
  db: MailMapDB,
  messageId: number,
  patch: { subject: string; body_text: string }
): MessageRecord {
  requireQueued(db, messageId);
  return db.updateMessage(messageId, patch);
}

export function reschedule(db: MailMapDB, messageId: number, iso: string): MessageRecord {
  requireQueued(db, messageId);
  if (Date.parse(iso) <= Date.now()) throw new Error('Le nouvel horaire doit être dans le futur.');
  return db.updateMessage(messageId, { scheduled_for: iso, error_log: null });
}

export function cancelMessage(db: MailMapDB, messageId: number): void {
  const msg = db.getMessageById(messageId);
  if (!msg || !['draft', 'queued', 'failed'].includes(msg.state)) {
    throw new Error('Ce message ne peut plus être annulé.');
  }
  db.updateMessage(messageId, { state: 'cancelled_manual' });
  releaseScheduledStatus(db, msg.prospect_id);
}

/** Un prospect « programmé » sans plus aucun envoi en file redevient un brouillon. */
function releaseScheduledStatus(db: MailMapDB, prospectId: number): void {
  const pending = db
    .listMessagesForProspect(prospectId)
    .some((m) => m.state === 'queued' || m.state === 'sending');
  if (!pending && db.getProspectById(prospectId)?.status === 'scheduled') {
    db.setProspectStatus(prospectId, 'draft');
  }
}

export function updateStatus(db: MailMapDB, prospectId: number, status: ProspectStatus): Prospect {
  const prospect = requireProspect(db, prospectId);
  const terminal = TERMINAL_OR_BLOCKED_STATUSES.has(status);
  if (terminal || status === 'draft') {
    db.cancelPendingMessagesForProspect(
      prospectId,
      status === 'replied' ? 'cancelled_due_to_reply' : 'cancelled_manual'
    );
  }
  return db.setProspectStatus(prospectId, status, {
    ...(terminal && { next_followup_due_at: null }),
    ...(status === 'replied' && { replied_at: prospect.replied_at ?? new Date().toISOString() }),
  });
}

export function applySettings(db: MailMapDB, patch: Partial<AppSettings>): AppSettings {
  const before = db.getSettings();
  const next = { ...before, ...patch };
  if (next.followup_2_business_days <= next.followup_1_business_days) {
    throw new Error('La 2e relance doit être prévue après la 1re.');
  }
  const saved = db.updateSettings(patch);
  // Passage en Réel : la file de démonstration est annulée avant tout tick.
  if (before.dry_run !== false && saved.dry_run === false) {
    for (const m of db.listQueuedMessages()) {
      if (db.getProspectById(m.prospect_id)?.source !== 'demo') continue;
      db.updateMessage(m.id, { state: 'cancelled_manual', error_log: 'Démo : jamais envoyé en Réel.' });
      releaseScheduledStatus(db, m.prospect_id);
    }
  }
  return saved;
}
