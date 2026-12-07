import type {
  AppSettings,
  MessageRecord,
  Prospect,
  ProspectStatus,
} from '../../shared/types';
import type { MailMapDB } from '../db/database';
import { addBusinessDays } from '../scheduler/holidays';

export const TERMINAL_OR_BLOCKED_STATUSES: ReadonlySet<ProspectStatus> = new Set([
  'replied',
  'meeting',
  'won',
  'rejected',
  'bounced',
  'archived',
]);

const DEFAULT_FOLLOWUP_1_TEMPLATE = `Bonjour {{contact_name}},

Je me permets de faire remonter mon précédent message au cas où il serait passé entre deux urgences.
Toujours partant pour vous envoyer l'aperçu en 45 secondes si cela peut vous faire gagner du temps chez {{company_name}}.

Bonne journée,`;

const DEFAULT_FOLLOWUP_2_TEMPLATE = `Bonjour {{contact_name}},

Je comprends que ce n'est pas votre priorité du moment, je ne vous relancerai plus pour ne pas encombrer votre boîte.
Si un jour l'automatisation redevient un sujet pour {{company_name}}, je suis juste à côté à Ivry-sur-Seine.

Bonne continuation !`;

/**
 * Préfixe un sujet avec `Re: ` sans jamais doubler `Re: Re: `.
 */
export function ensureReplySubject(rawSubject: string): string {
  const stripped = rawSubject.trim().replace(/^(?:re\s*:\s*)+/i, '').trim();
  return `Re: ${stripped}`;
}

/**
 * Remplace uniquement les variables d'un texte court (ex: objet de mail) sans ajouter signature/PS.
 */
export function renderInlinePlaceholders(
  template: string,
  prospect: Prospect,
  customHook = ''
): string {
  let out = template.replace(/\r\n/g, '\n');

  const contactName = prospect.contact_name?.trim() ?? '';
  if (contactName.length > 0) {
    out = out.replace(/\{\{contact_name\}\}/g, contactName);
  } else {
    out = out.replace(/ \{\{contact_name\}\}/g, '');
    out = out.replace(/\{\{contact_name\}\}/g, '');
  }

  const hook = customHook.trim();
  if (!hook) {
    out = out.replace(/^[ \t]*\{\{custom_hook\}\}[ \t]*\n?/gm, '');
  }
  const values: Record<string, string> = {
    company_name: prospect.company_name?.trim() || 'votre entreprise',
    city: prospect.city?.trim() || 'votre secteur',
    niche: prospect.niche?.trim() || 'votre activité',
    custom_hook: hook,
  };
  // Fonction de remplacement : un "$&" dans un nom d'entreprise reste littéral.
  out = out.replace(/\{\{(company_name|city|niche|custom_hook)\}\}/g, (_, key: string) => values[key]);

  out = out.replace(/\n{3,}/g, '\n\n').trim();
  return out;
}

/**
 * Rend un template d'offre complet avec repli propre si `contact_name` est vide,
 * ajout de la signature et du P.S. vidéo si configurés.
 */
export function renderOfferTemplate(
  template: string,
  prospect: Prospect,
  customHook: string,
  settings: AppSettings
): string {
  let rendered = renderInlinePlaceholders(template, prospect, customHook);

  const signature = settings.signature_text?.trim() ?? '';
  if (signature.length > 0 && !rendered.includes(signature)) {
    const separator = rendered.endsWith(',') ? '\n' : '\n\n';
    rendered = `${rendered}${separator}${signature}`;
  }

  const videoPs = settings.video_ps_text?.trim() ?? '';
  if (videoPs.length > 0 && !rendered.includes(videoPs)) {
    rendered = `${rendered}\n\n${videoPs}`;
  }

  return rendered.trim();
}

/**
 * Calcule l'échéance ISO de prochaine relance en jours ouvrés français.
 */
export function computeNextFollowupDueDate(
  sentAt: Date,
  businessDays: number
): string {
  return addBusinessDays(sentAt, businessDays).toISOString();
}

/**
 * Vérifie si un prospect est éligible à une relance (strictement max 2 relances, jamais après réponse/bounce/clôture).
 */
export function canScheduleFollowup(
  prospect: Prospect,
  messages: MessageRecord[]
): {
  allowed: boolean;
  nextStep: 'followup_1' | 'followup_2' | null;
  reason?: string;
} {
  if (TERMINAL_OR_BLOCKED_STATUSES.has(prospect.status)) {
    return {
      allowed: false,
      nextStep: null,
      reason: `Relance interdite : le prospect a le statut "${prospect.status}".`,
    };
  }

  if (prospect.replied_at) {
    return {
      allowed: false,
      nextStep: null,
      reason: 'Relance interdite : le prospect a déjà répondu.',
    };
  }

  const hasInboundReply = messages.some(
    (m) => m.direction === 'inbound' && m.state === 'received'
  );
  if (hasInboundReply) {
    return {
      allowed: false,
      nextStep: null,
      reason: 'Relance interdite : une réponse entrante a été détectée.',
    };
  }

  const countedFollowups = messages.filter(
    (m) =>
      m.direction === 'outbound' &&
      (m.sequence_step === 'followup_1' || m.sequence_step === 'followup_2') &&
      (m.state === 'sent' || m.state === 'queued' || m.state === 'sending')
  );

  const hasFollowup2 =
    prospect.status === 'followed_up_2' ||
    countedFollowups.some((m) => m.sequence_step === 'followup_2');

  if (countedFollowups.length >= 2 || hasFollowup2) {
    return {
      allowed: false,
      nextStep: null,
      reason: 'Maximum strict de 2 relances déjà atteint pour ce prospect.',
    };
  }

  const hasPendingOutbound = messages.some(
    (m) =>
      m.direction === 'outbound' &&
      (m.state === 'queued' || m.state === 'sending')
  );
  if (hasPendingOutbound) {
    return {
      allowed: false,
      nextStep: null,
      reason: 'Un message est déjà programmé en file d’attente pour ce prospect.',
    };
  }

  const hasSentInitial =
    prospect.status === 'sent' ||
    prospect.status === 'followup_due' ||
    prospect.status === 'followed_up_1' ||
    messages.some((m) => m.direction === 'outbound' && m.state === 'sent');

  if (!hasSentInitial) {
    return {
      allowed: false,
      nextStep: null,
      reason: 'Le premier email doit avoir été envoyé avant de planifier une relance.',
    };
  }

  const hasFollowup1 =
    prospect.status === 'followed_up_1' ||
    countedFollowups.some((m) => m.sequence_step === 'followup_1');

  if (hasFollowup1 || countedFollowups.length === 1) {
    return {
      allowed: true,
      nextStep: 'followup_2',
    };
  }

  return {
    allowed: true,
    nextStep: 'followup_1',
  };
}

/**
 * Construit le brouillon de relance (`Re: <sujet initial>` + template d'offre ou template par défaut).
 */
export function buildFollowupDraft(
  db: MailMapDB,
  prospectId: number,
  sequenceStep: 'followup_1' | 'followup_2'
): { subject: string; body_text: string } {
  const prospect = db.getProspectById(prospectId);
  if (!prospect) {
    throw new Error(`Prospect #${prospectId} introuvable`);
  }

  const settings = db.getSettings();
  const offer = prospect.offer_id ? db.getOfferById(prospect.offer_id) : null;
  const messages = db.listMessagesForProspect(prospectId);

  const initialOutbound =
    messages.find(
      (m) => m.direction === 'outbound' && m.sequence_step === 'initial'
    ) ??
    messages.find((m) => m.direction === 'outbound') ??
    null;

  const baseSubject =
    initialOutbound?.subject?.trim() ||
    (offer?.subject_template
      ? renderInlinePlaceholders(offer.subject_template, prospect)
      : `Question rapide — ${prospect.company_name}`);

  const subject = ensureReplySubject(baseSubject);

  const rawBodyTemplate =
    sequenceStep === 'followup_1'
      ? offer?.followup_1_template?.trim() || DEFAULT_FOLLOWUP_1_TEMPLATE
      : offer?.followup_2_template?.trim() || DEFAULT_FOLLOWUP_2_TEMPLATE;

  const customHook = initialOutbound?.custom_hook_used ?? '';
  const body_text = renderOfferTemplate(
    rawBodyTemplate,
    prospect,
    customHook,
    settings
  );

  return { subject, body_text };
}

/**
 * Bascule automatiquement en `followup_due` les prospects `sent` ou `followed_up_1`
 * dont `next_followup_due_at <= now`, sans aucune réponse ni message déjà en file.
 */
export function refreshDueFollowups(
  db: MailMapDB,
  now: Date = new Date()
): number {
  const nowIso = now.toISOString();
  const candidates = db.raw
    .prepare(
      `SELECT * FROM prospects
       WHERE status IN ('sent', 'followed_up_1')
         AND next_followup_due_at IS NOT NULL
         AND next_followup_due_at <= ?`
    )
    .all(nowIso) as unknown as Prospect[];

  let transitioned = 0;
  for (const prospect of candidates) {
    const messages = db.listMessagesForProspect(prospect.id);
    const eligibility = canScheduleFollowup(prospect, messages);
    if (!eligibility.allowed) {
      continue;
    }
    db.setProspectStatus(prospect.id, 'followup_due');
    transitioned += 1;
  }

  return transitioned;
}
