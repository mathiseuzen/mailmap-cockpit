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
  bg: string;
  border: string;
  urgencyRank: number;
}

export const PROSPECT_STATUS_META: Record<ProspectStatus, StatusMeta> = {
  replied: {
    label: 'A répondu',
    shortLabel: 'Répondu',
    color: '#30d158',
    bg: 'rgba(48, 209, 88, 0.15)',
    border: 'rgba(48, 209, 88, 0.42)',
    urgencyRank: 1,
  },
  followup_due: {
    label: 'À relancer',
    shortLabel: 'À relancer',
    color: '#ff9f0a',
    bg: 'rgba(255, 159, 10, 0.16)',
    border: 'rgba(255, 159, 10, 0.44)',
    urgencyRank: 2,
  },
  meeting: {
    label: 'RDV / Démo',
    shortLabel: 'RDV',
    color: '#ffd60a',
    bg: 'rgba(255, 214, 10, 0.15)',
    border: 'rgba(255, 214, 10, 0.4)',
    urgencyRank: 5,
  },
  scheduled: {
    label: 'Programmé',
    shortLabel: 'Programmé',
    color: '#bf5af2',
    bg: 'rgba(191, 90, 242, 0.16)',
    border: 'rgba(191, 90, 242, 0.42)',
    urgencyRank: 3,
  },
  sent: {
    label: 'Envoyé (attente)',
    shortLabel: 'Envoyé',
    color: '#0a84ff',
    bg: 'rgba(10, 132, 255, 0.15)',
    border: 'rgba(10, 132, 255, 0.38)',
    urgencyRank: 4,
  },
  followed_up_1: {
    label: 'Relancé (1/2)',
    shortLabel: 'Relancé 1',
    color: '#64d2ff',
    bg: 'rgba(100, 210, 255, 0.14)',
    border: 'rgba(100, 210, 255, 0.36)',
    urgencyRank: 4,
  },
  followed_up_2: {
    label: 'Relancé (2/2)',
    shortLabel: 'Relancé 2',
    color: '#5ac8fa',
    bg: 'rgba(90, 200, 250, 0.12)',
    border: 'rgba(90, 200, 250, 0.32)',
    urgencyRank: 4,
  },
  draft: {
    label: 'Brouillon',
    shortLabel: 'Brouillon',
    color: '#9aa6bf',
    bg: 'rgba(154, 166, 191, 0.12)',
    border: 'rgba(154, 166, 191, 0.28)',
    urgencyRank: 8,
  },
  won: {
    label: 'Client signé 🏆',
    shortLabel: 'Signé 🏆',
    color: '#f5c542',
    bg: 'rgba(245, 197, 66, 0.16)',
    border: 'rgba(245, 197, 66, 0.45)',
    urgencyRank: 9,
  },
  bounced: {
    label: 'Bounce (invalide)',
    shortLabel: 'Bounce',
    color: '#ff453a',
    bg: 'rgba(255, 69, 58, 0.14)',
    border: 'rgba(255, 69, 58, 0.38)',
    urgencyRank: 10,
  },
  rejected: {
    label: 'Refus poli',
    shortLabel: 'Refus',
    color: '#ff6961',
    bg: 'rgba(255, 105, 97, 0.12)',
    border: 'rgba(255, 105, 97, 0.28)',
    urgencyRank: 11,
  },
  archived: {
    label: 'Archivé',
    shortLabel: 'Archivé',
    color: '#75829b',
    bg: 'rgba(117, 130, 155, 0.11)',
    border: 'rgba(117, 130, 155, 0.24)',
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
      style={{
        color: meta.color,
        backgroundColor: meta.bg,
        borderColor: meta.border,
      }}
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
  let color = '#8d99b3';
  let bg = 'rgba(141, 153, 179, 0.14)';
  let border = 'rgba(141, 153, 179, 0.3)';

  if (direction === 'inbound' || state === 'received') {
    label = '📥 RÉPONSE REÇUE';
    color = '#30d158';
    bg = 'rgba(48, 209, 88, 0.18)';
    border = 'rgba(48, 209, 88, 0.45)';
  } else if (state === 'queued' || state === 'sending') {
    label = state === 'sending' ? '⏳ Envoi en cours' : '🟣 Programmé';
    color = '#bf5af2';
    bg = 'rgba(191, 90, 242, 0.16)';
    border = 'rgba(191, 90, 242, 0.42)';
  } else if (state === 'sent') {
    label = '📤 Envoyé';
    color = '#0a84ff';
    bg = 'rgba(10, 132, 255, 0.15)';
    border = 'rgba(10, 132, 255, 0.38)';
  } else if (state === 'cancelled_due_to_reply') {
    label = '🛑 Stoppé auto (réponse reçue)';
    color = '#30d158';
    bg = 'rgba(48, 209, 88, 0.12)';
    border = 'rgba(48, 209, 88, 0.32)';
  } else if (state === 'cancelled_manual') {
    label = '✕ Annulé';
    color = '#8d99b3';
    bg = 'rgba(141, 153, 179, 0.12)';
    border = 'rgba(141, 153, 179, 0.25)';
  } else if (state === 'failed') {
    label = '⚠️ Échec envoi';
    color = '#ff453a';
    bg = 'rgba(255, 69, 58, 0.16)';
    border = 'rgba(255, 69, 58, 0.42)';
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
    <span
      className="badge-statut"
      style={{ color, backgroundColor: bg, borderColor: border }}
    >
      {label}
      {stepLabel && direction !== 'inbound' ? ` · ${stepLabel}` : ''}
    </span>
  );
}

export function formatScheduleProfile(profile: ScheduleProfile): string {
  return profile === 'artisan_terrain'
    ? '🛠️ Artisan / Terrain (matin tôt · pause midi)'
    : '🏢 Bureau / PME (08h30-10h · 14h-16h)';
}

export function formatScheduleProfileShort(profile: ScheduleProfile): string {
  return profile === 'artisan_terrain' ? '🛠️ Terrain / Artisan' : '🏢 Bureau / PME';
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
