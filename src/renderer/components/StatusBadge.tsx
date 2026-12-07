import React from 'react';
import type {
  MessageDirection,
  MessageRecord,
  MessageState,
  ProspectStatus,
  ScheduleProfile,
  SequenceStep,
} from '@shared/types';

export interface StatusMeta {
  label: string;
  shortLabel: string;
  color: string;
  urgencyRank: number;
}

export const PROSPECT_STATUS_META: Record<ProspectStatus, StatusMeta> = {
  replied: {
    label: 'A répondu',
    shortLabel: 'Répondu',
    color: 'var(--positif)',
    urgencyRank: 1,
  },
  followup_due: {
    label: 'À relancer',
    shortLabel: 'À relancer',
    color: 'var(--orange)',
    urgencyRank: 2,
  },
  meeting: {
    label: 'RDV / Démo',
    shortLabel: 'RDV',
    color: 'var(--or)',
    urgencyRank: 5,
  },
  scheduled: {
    label: 'Programmé',
    shortLabel: 'Programmé',
    color: 'var(--violet)',
    urgencyRank: 3,
  },
  sent: {
    label: 'Envoyé (attente)',
    shortLabel: 'Envoyé',
    color: 'var(--bleu)',
    urgencyRank: 4,
  },
  followed_up_1: {
    label: 'Relancé (1/2)',
    shortLabel: 'Relancé 1',
    color: 'var(--ciel)',
    urgencyRank: 4,
  },
  followed_up_2: {
    label: 'Relancé (2/2)',
    shortLabel: 'Relancé 2',
    color: 'var(--ciel)',
    urgencyRank: 4,
  },
  draft: {
    label: 'Brouillon',
    shortLabel: 'Brouillon',
    color: 'var(--neutre)',
    urgencyRank: 8,
  },
  won: {
    label: 'Client signé',
    shortLabel: 'Signé',
    color: 'var(--or)',
    urgencyRank: 9,
  },
  bounced: {
    label: 'Bounce (invalide)',
    shortLabel: 'Bounce',
    color: 'var(--negatif)',
    urgencyRank: 10,
  },
  rejected: {
    label: 'Refus poli',
    shortLabel: 'Refus',
    color: 'var(--negatif)',
    urgencyRank: 11,
  },
  archived: {
    label: 'Archivé',
    shortLabel: 'Archivé',
    color: 'var(--neutre)',
    urgencyRank: 12,
  },
};

export interface StatusBadgeProps {
  status: ProspectStatus;
  compact?: boolean;
}

export function StatusBadge({ status, compact = false }: StatusBadgeProps): React.ReactElement {
  const meta = PROSPECT_STATUS_META[status] ?? PROSPECT_STATUS_META.draft;
  return (
    <span
      className="badge-statut"
    >
      <span className="dot" style={{ backgroundColor: meta.color }} />
      {compact ? meta.shortLabel : meta.label}
    </span>
  );
}

export interface MessageStateBadgeProps {
  state: MessageState;
  direction?: MessageDirection;
  step?: SequenceStep;
}

export function MessageStateBadge({
  state,
  direction = 'outbound',
  step,
}: MessageStateBadgeProps): React.ReactElement {
  let label = 'Message';
  let color = 'var(--neutre)';

  if (direction === 'inbound' || state === 'received') {
    label = 'Réponse reçue';
    color = 'var(--positif)';
  } else if (state === 'queued' || state === 'sending') {
    label = state === 'sending' ? 'Envoi en cours' : 'Programmé';
    color = 'var(--violet)';
  } else if (state === 'sent') {
    label = 'Envoyé';
    color = 'var(--bleu)';
  } else if (state === 'cancelled_due_to_reply') {
    label = 'Stoppé auto (réponse reçue)';
    color = 'var(--positif)';
  } else if (state === 'cancelled_manual') {
    label = 'Annulé';
    color = 'var(--neutre)';
  } else if (state === 'failed') {
    label = 'Échec envoi';
    color = 'var(--negatif)';
  } else if (state === 'draft') {
    label = 'Brouillon';
  }

  const stepLabel =
    step === 'initial'
      ? '1er mail'
      : step === 'followup_1'
      ? 'Relance 1'
      : step === 'followup_2'
      ? 'Relance 2'
      : null;

  return (
    <span className="badge-statut">
      <span className="dot" style={{ backgroundColor: color }} />
      {label}
      {stepLabel && direction !== 'inbound' ? ` · ${stepLabel}` : ''}
    </span>
  );
}

export function formatScheduleProfile(profile: ScheduleProfile): string {
  return profile === 'artisan_terrain'
    ? 'Artisan / Terrain (matin tôt · pause midi)'
    : 'Bureau / PME (08h30-10h · 14h-16h)';
}

export function formatScheduleProfileShort(profile: ScheduleProfile): string {
  return profile === 'artisan_terrain' ? 'Terrain / Artisan' : 'Bureau / PME';
}

export function formatDateTimeFr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('fr-FR', {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatShortDateFr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function toLocalDatetimeInputValue(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3_600_000);
  const valid = Number.isNaN(d.getTime()) ? new Date(Date.now() + 3_600_000) : d;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${valid.getFullYear()}-${pad(valid.getMonth() + 1)}-${pad(valid.getDate())}T${pad(
    valid.getHours()
  )}:${pad(valid.getMinutes())}`;
}

export function fromLocalDatetimeInputValue(localVal: string): string | null {
  if (!localVal) return null;
  const d = new Date(localVal);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

/** Prochaine relance autorisée (max 2), null si la séquence est terminée. */
export function nextFollowupStep(
  status: ProspectStatus,
  messages: MessageRecord[]
): 'followup_1' | 'followup_2' | null {
  const sent = (step: SequenceStep) =>
    messages.some((m) => m.sequence_step === step && m.state === 'sent');
  if (status === 'followed_up_2' || sent('followup_2')) return null;
  return status === 'followed_up_1' || sent('followup_1') ? 'followup_2' : 'followup_1';
}

export interface TemplateVars {
  company_name?: string | null;
  contact_name?: string | null;
  city?: string | null;
  niche?: string | null;
  custom_hook?: string | null;
}

export function extractGreetingName(contactName?: string | null): string {
  if (!contactName) return '';
  const trimmed = contactName.trim();
  if (!trimmed) return '';
  const parts = trimmed.split(/\s+/);
  // Si civilité M. / Mme, garde civilité + nom, sinon prénom
  if (/^(m\.|mr|mme|dr|me)$/i.test(parts[0]) && parts.length > 1) {
    return `${parts[0]} ${parts[1]}`;
  }
  return parts[0];
}

export function interpolateMailTemplate(template: string, vars: TemplateVars): string {
  const company = (vars.company_name ?? '').trim() || 'votre entreprise';
  const firstName = extractGreetingName(vars.contact_name);
  const city = (vars.city ?? '').trim() || 'votre secteur';
  const niche = (vars.niche ?? '').trim() || 'votre activité';
  const hook = (vars.custom_hook ?? '').trim();

  let out = template
    .replace(/\{\{\s*(company_name|entreprise)\s*\}\}/gi, company)
    .replace(/\{\{\s*(contact_name|prenom)\s*\}\}/gi, firstName)
    .replace(/\{\{\s*(city|ville)\s*\}\}/gi, city)
    .replace(/\{\{\s*(niche|metier)\s*\}\}/gi, niche)
    .replace(/\{\{\s*custom_hook\s*\}\}/gi, hook);

  // Nettoie "Bonjour ," lorsque le nom du contact est vide
  out = out.replace(/Bonjour\s+,/g, 'Bonjour,');
  // Évite les triples sauts de ligne si custom_hook est temporairement vide
  out = out.replace(/\n{3,}/g, '\n\n');
  return out.trim();
}

export function composeFinalEmailBody(
  interpolatedBody: string,
  signatureText: string,
  videoPsText: string,
  includeVideoPs: boolean
): string {
  let result = interpolatedBody.trim();
  const sig = signatureText.trim();
  const ps = videoPsText.trim();

  if (sig && !result.includes(sig)) {
    result = `${result}\n\n${sig}`;
  }
  if (includeVideoPs && ps && !result.includes(ps)) {
    const formattedPs = /^p\.?s\.?\s*:/i.test(ps) ? ps : `P.S. : ${ps}`;
    result = `${result}\n\n${formattedPs}`;
  }
  return result;
}

export default StatusBadge;
