import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailMapDB } from '../src/main/db/database';
import { ensureDefaultOffers } from '../src/main/db/seed';
import {
  buildFollowupDraft,
  canScheduleFollowup,
  computeNextFollowupDueDate,
  refreshDueFollowups,
  renderOfferTemplate,
} from '../src/main/lifecycle/stateMachine';
import { toLocalDateKey } from '../src/main/scheduler/holidays';
import { SchedulerWorker } from '../src/main/scheduler/worker';
import type { ProspectStatus } from '../src/shared/types';

describe('Cycle de Vie, Relances & Worker Anti-Spam (stateMachine.ts & worker.ts)', () => {
  let db: MailMapDB;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
    ensureDefaultOffers(db);
  });

  afterEach(() => {
    db.close();
  });

  it('rend proprement les templates avec repli sans espace résiduel quand contact_name est vide', () => {
    const settings = db.updateSettings({
      signature_text: 'Mathis Euzen — Ivry',
      video_ps_text: 'P.S. Aperçu vidéo disponible en 45s.',
    });

    const pWithoutContact = db.createProspect({
      company_name: 'Menuiserie Ivry',
      contact_name: null,
      email: 'contact@menuiserie-ivry.fr',
      city: 'Ivry-sur-Seine',
      niche: 'Menuiserie',
    });

    const tpl =
      'Bonjour {{contact_name}},\n\nJ’ai repéré {{company_name}} à {{city}} ({{niche}}).\n{{custom_hook}}\n\nBonne journée,';
    const renderedEmpty = renderOfferTemplate(
      tpl,
      pWithoutContact,
      'Super réalisations sur vos verrières.',
      settings
    );

    expect(renderedEmpty).toContain('Bonjour,');
    expect(renderedEmpty).not.toContain('Bonjour ,');
    expect(renderedEmpty).toContain('Menuiserie Ivry');
    expect(renderedEmpty).toContain('Ivry-sur-Seine');
    expect(renderedEmpty).toContain('Super réalisations sur vos verrières.');
    expect(renderedEmpty).toContain('Mathis Euzen — Ivry');
    expect(renderedEmpty).toContain('P.S. Aperçu vidéo disponible en 45s.');

    const pWithContact = db.updateProspect(pWithoutContact.id, {
      contact_name: 'Marc',
    });
    const renderedWithName = renderOfferTemplate(tpl, pWithContact, '', settings);
    expect(renderedWithName).toContain('Bonjour Marc,');
  });

  it('impose strictement un maximum de 2 relances et bloque les statuts terminaux', () => {
    const offers = db.listOffers();
    const prospect = db.createProspect({
      company_name: 'Garage Vitry',
      contact_name: 'Pascal',
      email: 'pascal@garage-vitry.fr',
      offer_id: offers[0].id,
    });

    // Tant que le 1er mail n'est pas envoyé -> relance refusée
    expect(canScheduleFollowup(prospect, []).allowed).toBe(false);

    // 1er mail envoyé
    db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'initial',
      state: 'sent',
      subject: 'Question rapide — Garage Vitry',
      body_text: 'Premier mail',
      sent_or_received_at: '2026-05-04T08:00:00.000Z',
    });
    let updatedProspect = db.setProspectStatus(prospect.id, 'sent');

    // Autorise followup_1
    const step1 = canScheduleFollowup(
      updatedProspect,
      db.listMessagesForProspect(prospect.id)
    );
    expect(step1).toEqual({ allowed: true, nextStep: 'followup_1' });

    // Construit le brouillon followup_1 avec Re: sans jamais doubler Re: Re:
    const draft1 = buildFollowupDraft(db, prospect.id, 'followup_1');
    expect(draft1.subject).toBe('Re: Question rapide — Garage Vitry');
    expect(draft1.body_text).toContain('Bonjour Pascal,');

    // Envoie followup_1 (avec un sujet contenant déjà Re:)
    db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'sent',
      subject: draft1.subject,
      body_text: draft1.body_text,
      sent_or_received_at: '2026-05-11T08:00:00.000Z',
    });
    updatedProspect = db.setProspectStatus(prospect.id, 'followed_up_1');

    // Autorise followup_2
    const step2 = canScheduleFollowup(
      updatedProspect,
      db.listMessagesForProspect(prospect.id)
    );
    expect(step2).toEqual({ allowed: true, nextStep: 'followup_2' });

    const draft2 = buildFollowupDraft(db, prospect.id, 'followup_2');
    expect(draft2.subject).toBe('Re: Question rapide — Garage Vitry');
    expect(draft2.subject).not.toContain('Re: Re:');

    // Envoie followup_2 -> bloque définitivement toute 3e relance !
    db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'followup_2',
      state: 'sent',
      subject: draft2.subject,
      body_text: draft2.body_text,
      sent_or_received_at: '2026-05-22T08:00:00.000Z',
    });
    updatedProspect = db.setProspectStatus(prospect.id, 'followed_up_2');

    const step3 = canScheduleFollowup(
      updatedProspect,
      db.listMessagesForProspect(prospect.id)
    );
    expect(step3.allowed).toBe(false);
    expect(step3.nextStep).toBeNull();

    // Statuts terminaux bloqués même avec 0 relance
    const blockedStatuses: ProspectStatus[] = [
      'replied',
      'meeting',
      'won',
      'rejected',
      'bounced',
      'archived',
    ];
    for (const st of blockedStatuses) {
      const p = db.createProspect({
        company_name: `Entreprise ${st}`,
        email: `${st}@example.com`,
      });
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'sent',
        subject: 'Sujet',
        body_text: 'Corps',
      });
      const pBlocked = db.setProspectStatus(p.id, st);
      expect(
        canScheduleFollowup(pBlocked, db.listMessagesForProspect(p.id)).allowed
      ).toBe(false);
    }
  });

  it('passe automatiquement les prospects échus en followup_due via refreshDueFollowups', () => {
    const sentDate = new Date(2026, 4, 4, 9, 0, 0); // Lundi 4 mai 2026
    // +4 jours ouvrés : Mar 5 (1), Mer 6 (2), Jeu 7 (3), Ven 8 mai FÉRIÉ !, Sam/Dim, Lun 11 mai (4)
    const dueIso = computeNextFollowupDueDate(sentDate, 4);
    expect(toLocalDateKey(new Date(dueIso))).toBe('2026-05-11');

    const p = db.createProspect({
      company_name: 'Cabinet Charenton',
      email: 'contact@charenton.fr',
    });
    db.createMessage({
      prospect_id: p.id,
      direction: 'outbound',
      sequence_step: 'initial',
      state: 'sent',
      subject: 'Sujet',
      body_text: 'Corps',
      sent_or_received_at: sentDate.toISOString(),
    });
    db.setProspectStatus(p.id, 'sent', {
      last_contacted_at: sentDate.toISOString(),
      next_followup_due_at: dueIso,
    });

    // Jeudi 7 mai : pas encore échu
    expect(refreshDueFollowups(db, new Date(2026, 4, 7, 12, 0, 0))).toBe(0);
    expect(db.getProspectById(p.id)!.status).toBe('sent');

    // Lundi 11 mai à 10h00 : échéance dépassée -> bascule en followup_due
    expect(refreshDueFollowups(db, new Date(2026, 4, 11, 10, 0, 0))).toBe(1);
    expect(db.getProspectById(p.id)!.status).toBe('followup_due');
  });

  it('déclenche le COUPE-CIRCUIT 10 secondes avant envoi si une réponse est arrivée sur le fil Gmail', async () => {
    db.updateSettings({ dry_run: false, global_pause: false });

    const scheduledTime = new Date(2026, 4, 12, 8, 45, 0);
    let currentClock = new Date(scheduledTime.getTime() - 10_000); // 08:44:50 (10s avant)

    const prospect = db.createProspect({
      company_name: 'Agence Seine Sud',
      contact_name: 'Claire',
      email: 'claire@seine-sud.fr',
      schedule_profile: 'bureau_pme',
    });

    db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'initial',
      state: 'sent',
      subject: 'Gain de temps — Agence Seine Sud',
      body_text: 'Premier mail',
      sent_or_received_at: '2026-05-05T08:40:00.000Z',
      gmail_message_id: 'gmail-msg-1',
      gmail_thread_id: 'gmail-thread-abc',
      rfc_message_id_header: '<msg-1@gmail.com>',
    });
    db.setProspectStatus(prospect.id, 'scheduled', {
      gmail_thread_id: 'gmail-thread-abc',
      last_contacted_at: '2026-05-05T08:40:00.000Z',
    });

    const queuedFollowup = db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Gain de temps — Agence Seine Sud',
      body_text: 'Relance prévue',
      scheduled_for: scheduledTime.toISOString(),
      gmail_thread_id: 'gmail-thread-abc',
    });

    // Une réponse du prospect arrive sur Gmail à T - 10 secondes !
    let replyArrivedOnGmail = true;
    const sendRealEmail = vi.fn();
    const onCircuitBreakerTripped = vi.fn();

    const worker = new SchedulerWorker(
      {
        db,
        now: () => currentClock,
        checkBeforeSend: async () => {
          if (replyArrivedOnGmail) {
            return {
              allow: false,
              reason: 'replied',
              detail: 'Réponse détectée à 08:44:50 sur gmail-thread-abc',
            };
          }
          return { allow: true };
        },
        sendRealEmail,
        onCircuitBreakerTripped,
      },
      { minSendIntervalMs: 0 }
    );

    // À T = 08:45:00, l'heure d'envoi est atteinte
    currentClock = scheduledTime;
    await worker.tick();

    // AUCUN envoi réel ne doit partir !
    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(onCircuitBreakerTripped).toHaveBeenCalledTimes(1);
    expect(onCircuitBreakerTripped.mock.calls[0][1]).toBe('replied');

    const finalMsg = db.getMessageById(queuedFollowup.id)!;
    expect(finalMsg.state).toBe('cancelled_due_to_reply');

    const finalProspect = db.getProspectById(prospect.id)!;
    expect(finalProspect.status).toBe('replied');
    expect(finalProspect.replied_at).toBe(scheduledTime.toISOString());
    expect(finalProspect.next_followup_due_at).toBeNull();
  });

  it('gère proprement le coupe-circuit bounce et reporte de +10 min en cas d’erreur réseau temporaire', async () => {
    db.updateSettings({ dry_run: false, global_pause: false });
    const now = new Date(2026, 4, 12, 9, 0, 0);

    // Cas 1 : Erreur réseau temporaire -> remis en queued à now + 10 min (jamais perdu ni envoyé à l'aveugle)
    const pNet = db.createProspect({
      company_name: 'PME Réseau',
      email: 'net@pme.fr',
    });
    db.setProspectStatus(pNet.id, 'scheduled', { gmail_thread_id: 'th-net' });
    const mNet = db.createMessage({
      prospect_id: pNet.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Test',
      body_text: 'Relance',
      scheduled_for: now.toISOString(),
    });

    const sendRealEmail = vi.fn();
    let mode: 'error' | 'bounced' = 'error';

    const worker = new SchedulerWorker(
      {
        db,
        now: () => now,
        checkBeforeSend: async () => ({
          allow: false,
          reason: mode,
          detail: mode === 'error' ? 'Timeout API Gmail' : 'Mailer-Daemon 550',
        }),
        sendRealEmail,
      },
      { minSendIntervalMs: 0 }
    );

    await worker.tick();
    expect(sendRealEmail).not.toHaveBeenCalled();

    const mNetAfter = db.getMessageById(mNet.id)!;
    expect(mNetAfter.state).toBe('queued');
    expect(new Date(mNetAfter.scheduled_for!).getTime()).toBe(
      now.getTime() + 10 * 60_000
    );

    // Cas 2 : Bounce détecté -> message cancelled_manual + prospect bounced
    mode = 'bounced';
    const pBounce = db.createProspect({
      company_name: 'PME Bounce',
      email: 'dead@pme.fr',
    });
    db.setProspectStatus(pBounce.id, 'scheduled', { gmail_thread_id: 'th-dead' });
    const mBounce = db.createMessage({
      prospect_id: pBounce.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Test',
      body_text: 'Relance',
      scheduled_for: now.toISOString(),
    });

    await worker.tick();
    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(db.getMessageById(mBounce.id)!.state).toBe('cancelled_manual');
    expect(db.getProspectById(pBounce.id)!.status).toBe('bounced');
    expect(db.getProspectById(pBounce.id)!.email_mx_valid).toBe(-1);
  });

  it('traite AU PLUS 1 envoi par tick et respecte le cooldown anti-rafale MIN_SEND_INTERVAL_MS', async () => {
    db.updateSettings({ dry_run: true, global_pause: false });
    let clock = new Date(2026, 4, 5, 8, 50, 0);

    for (let i = 0; i < 4; i += 1) {
      const p = db.createProspect({
        company_name: `Cible Rafale ${i}`,
        email: `burst-${i}@example.com`,
      });
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: `Sujet ${i}`,
        body_text: 'Corps',
        scheduled_for: new Date(clock.getTime() - 60_000).toISOString(),
      });
    }

    const onSendSuccess = vi.fn();
    const worker = new SchedulerWorker({
      db,
      now: () => clock,
      checkBeforeSend: async () => ({ allow: true }),
      sendRealEmail: vi.fn(),
      onSendSuccess,
    }); // MIN_SEND_INTERVAL_MS = 60_000 par défaut

    // Tick 1 : envoie exactement 1 seul message sur les 4 dus !
    await worker.tick();
    expect(onSendSuccess).toHaveBeenCalledTimes(1);
    expect(db.listQueuedMessages().length).toBe(3);

    // Tick 2 seulement 15 secondes plus tard : bloqué par le cooldown anti-rafale de 60s
    clock = new Date(clock.getTime() + 15_000);
    await worker.tick();
    expect(onSendSuccess).toHaveBeenCalledTimes(1);
    expect(db.listQueuedMessages().length).toBe(3);

    // Tick 3 après +61 secondes : autorise exactement 1 nouvel envoi
    clock = new Date(clock.getTime() + 46_000);
    await worker.tick();
    expect(onSendSuccess).toHaveBeenCalledTimes(2);
    expect(db.listQueuedMessages().length).toBe(2);
  });

  function queueInitial(email: string, scheduledFor: Date) {
    const p = db.createProspect({ company_name: email, email });
    const m = db.createMessage({
      prospect_id: p.id,
      direction: 'outbound',
      sequence_step: 'initial',
      state: 'queued',
      subject: 'Sujet',
      body_text: 'Corps',
      custom_hook_used: 'Vu vos verrières',
      scheduled_for: scheduledFor.toISOString(),
    });
    return { p, m };
  }

  function makeWorker(now: Date) {
    const sendRealEmail = vi.fn().mockResolvedValue({
      gmailMessageId: 'real-1',
      gmailThreadId: 'thread-1',
      rfcMessageIdHeader: '<real-1@gmail.com>',
    });
    const checkBeforeSend = vi.fn().mockResolvedValue({ allow: true });
    const worker = new SchedulerWorker(
      { db, now: () => now, checkBeforeSend, sendRealEmail },
      { minSendIntervalMs: 0 }
    );
    return { worker, sendRealEmail, checkBeforeSend };
  }

  it('ne fait rien partir à 22h30 après une sortie de veille', async () => {
    db.updateSettings({ dry_run: false });
    const { m } = queueInitial('veille@example.com', new Date(2026, 4, 5, 8, 45));
    const { worker, sendRealEmail } = makeWorker(new Date(2026, 4, 5, 22, 30));

    await worker.tick();

    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(toLocalDateKey(new Date(db.getMessageById(m.id)!.scheduled_for!))).toBe('2026-05-06');
  });

  it("n'envoie jamais une vraie relance après un premier mail seulement simulé", async () => {
    const now = new Date(2026, 4, 5, 9, 0);
    const { p } = queueInitial('simule@example.com', now);
    const { worker, sendRealEmail } = makeWorker(now);

    await worker.tick(); // dry_run par défaut
    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(db.getProspectById(p.id)!.status).toBe('sent');

    db.updateSettings({ dry_run: false });
    const followup = db.createMessage({
      prospect_id: p.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Sujet',
      body_text: 'Relance',
      scheduled_for: now.toISOString(),
    });
    await worker.tick();

    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(db.getMessageById(followup.id)!.state).toBe('cancelled_manual');
    expect(db.getProspectById(p.id)!.status).toBe('draft');
  });

  it("annule si la pause est activée pendant le contrôle Gmail, et n'envoie pas à un refus", async () => {
    db.updateSettings({ dry_run: false });
    const now = new Date(2026, 4, 5, 9, 0);
    const { m } = queueInitial('pause@example.com', now);
    const { worker, sendRealEmail, checkBeforeSend } = makeWorker(now);
    checkBeforeSend.mockImplementationOnce(async () => {
      db.updateSettings({ global_pause: true });
      return { allow: true };
    });

    await worker.tick();
    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(db.getMessageById(m.id)!.state).toBe('queued');

    db.updateSettings({ global_pause: false });
    db.setProspectStatus(m.prospect_id, 'rejected');
    await worker.tick();
    expect(sendRealEmail).not.toHaveBeenCalled();
    expect(db.getMessageById(m.id)!.state).toBe('cancelled_manual');
  });

  it("garde le mail 'sent' si un callback échoue après l'envoi, et programme la relance 2 à J+10", async () => {
    db.updateSettings({ dry_run: false });
    const now = new Date(2026, 5, 2, 9, 0); // Mardi 2 juin
    const { m } = queueInitial('callback@example.com', now);
    const sendRealEmail = vi.fn().mockResolvedValue({
      gmailMessageId: 'real-cb',
      gmailThreadId: 'thread-cb',
      rfcMessageIdHeader: '<cb@gmail.com>',
    });
    const worker = new SchedulerWorker({
      db,
      now: () => now,
      checkBeforeSend: async () => ({ allow: true }),
      sendRealEmail,
      onSendSuccess: () => {
        throw new Error('UI fermée');
      },
    });

    await expect(worker.tick()).rejects.toThrow('UI fermée');
    expect(db.getMessageById(m.id)!.state).toBe('sent');

    // Relance 1 à J+4 (lundi 8 juin) -> relance 2 six jours ouvrés plus tard (mardi 16 juin)
    const later = new Date(2026, 5, 8, 9, 0);
    db.createMessage({
      prospect_id: m.prospect_id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Sujet',
      body_text: 'Relance',
      scheduled_for: later.toISOString(),
    });
    await makeWorker(later).worker.tick();
    const due = db.getProspectById(m.prospect_id)!.next_followup_due_at!;
    expect(toLocalDateKey(new Date(due))).toBe('2026-06-16');
  });

  it("au démarrage, un envoi interrompu passe en 'failed' sans être renvoyé", () => {
    const { m } = queueInitial('crash@example.com', new Date(2026, 4, 5, 9, 0));
    db.claimQueuedMessageForSending(m.id);
    const { worker, sendRealEmail } = makeWorker(new Date(2026, 4, 5, 9, 5));

    worker.start(60_000);
    worker.stop();

    expect(db.getMessageById(m.id)!.state).toBe('failed');
    expect(sendRealEmail).not.toHaveBeenCalled();
  });

  it('reporte au lendemain ouvré dans tick() si le Hard Cap 24h réel est atteint et enchaîne In-Reply-To sinon', async () => {
    db.updateSettings({
      dry_run: false,
      global_pause: false,
      max_new_per_day: 2,
    });
    const tuesday9am = new Date(2026, 4, 5, 9, 0, 0); // Mardi 5 mai 2026

    // Envoi réel #1 (initial) + #2 (initial) pour atteindre le Hard Cap 24h de 2 nouveaux
    const sendRealEmail = vi.fn().mockImplementation(async (_p, m) => ({
      gmailMessageId: `real-msg-${m.id}`,
      gmailThreadId: `real-thread-${m.prospect_id}`,
      rfcMessageIdHeader: `<rfc-${m.id}@gmail.com>`,
    }));

    const worker = new SchedulerWorker(
      {
        db,
        now: () => tuesday9am,
        checkBeforeSend: async () => ({ allow: true }),
        sendRealEmail,
      },
      { minSendIntervalMs: 0 }
    );

    for (let i = 1; i <= 3; i += 1) {
      const p = db.createProspect({
        company_name: `Client Réel ${i}`,
        email: `real-${i}@example.com`,
        schedule_profile: 'bureau_pme',
      });
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: `Bonjour ${i}`,
        body_text: 'Texte',
        custom_hook_used: 'Vu vos verrières',
        scheduled_for: tuesday9am.toISOString(),
      });
    }

    await worker.tick(); // Envoie le #1
    await worker.tick(); // Envoie le #2
    expect(sendRealEmail).toHaveBeenCalledTimes(2);

    // Le #3 atteint le Hard Cap 24h (2/2) -> reporté au mercredi 6 mai ouvré sans appeler sendRealEmail !
    await worker.tick();
    expect(sendRealEmail).toHaveBeenCalledTimes(2);

    const remainingQueued = db.listQueuedMessages();
    expect(remainingQueued.length).toBe(1);
    expect(toLocalDateKey(new Date(remainingQueued[0].scheduled_for!))).toBe(
      '2026-05-06'
    );

    // Vérifie le chaînage RFC In-Reply-To / References sur une relance réelle du prospect #1
    const p1 = db.getProspectByEmail('real-1@example.com')!;
    expect(p1.status).toBe('sent');

    db.createMessage({
      prospect_id: p1.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Bonjour 1',
      body_text: 'Relance 1',
      scheduled_for: tuesday9am.toISOString(),
    });

    await worker.tick();
    expect(sendRealEmail).toHaveBeenCalledTimes(3);
    const [, , inReplyTo, references] = sendRealEmail.mock.calls[2];
    expect(inReplyTo).toBe('<rfc-1@gmail.com>');
    expect(references).toBe('<rfc-1@gmail.com>');
    expect(db.getProspectById(p1.id)!.status).toBe('followed_up_1');

    // simulateImmediateSend est refusé quand dry_run === false
    const refusedSim = await worker.simulateImmediateSend(remainingQueued[0].id);
    expect(refusedSim.ok).toBe(false);

    // Et autorisé quand dry_run === true
    db.updateSettings({ dry_run: true });
    const allowedSim = await worker.simulateImmediateSend(remainingQueued[0].id);
    expect(allowedSim.ok).toBe(true);
    expect(db.getMessageById(remainingQueued[0].id)!.state).toBe('sent');
    expect(
      db.getMessageById(remainingQueued[0].id)!.gmail_message_id
    ).toMatch(/^dryrun-msg-/);
  });
});
