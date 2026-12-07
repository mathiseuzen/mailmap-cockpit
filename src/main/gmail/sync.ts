import type { MailMapDB } from '../db/database';
import type {
  GmailImportCandidate,
  ProspectStatus,
  SyncReport,
} from '../../shared/types';
import type { GmailClient } from './client';
import { isBounceMessage } from './mime';

const NON_TERMINAL_SYNC_STATUSES = new Set<ProspectStatus>([
  'scheduled',
  'sent',
  'followup_due',
  'followed_up_1',
  'followed_up_2',
]);

const GENERIC_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'outlook.fr',
  'hotmail.com',
  'hotmail.fr',
  'live.fr',
  'live.com',
  'orange.fr',
  'wanadoo.fr',
  'free.fr',
  'sfr.fr',
  'laposte.net',
  'yahoo.com',
  'yahoo.fr',
  'icloud.com',
  'proton.me',
  'protonmail.com',
]);

/** Les fils simulés ou de démo n'existent pas côté Gmail. */
export function realThreadId(threadId: string | null | undefined): string | null {
  const clean = threadId?.trim();
  return clean && !/^(dryrun|demo)-/.test(clean) ? clean : null;
}

export function extractEmailAddress(rawHeader: string): string {
  if (!rawHeader) return '';
  const angleMatch = rawHeader.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  if (angleMatch) {
    return angleMatch[1].trim().toLowerCase();
  }
  const directMatch = rawHeader.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (directMatch) {
    return directMatch[1].trim().toLowerCase();
  }
  return rawHeader.trim().toLowerCase();
}

export function extractDisplayName(rawHeader: string): string | null {
  if (!rawHeader) return null;
  const angleIdx = rawHeader.indexOf('<');
  if (angleIdx > 0) {
    const candidate = rawHeader
      .slice(0, angleIdx)
      .trim()
      .replace(/^["']+|["']+$/g, '')
      .trim();
    if (candidate.length > 0 && !candidate.includes('@')) {
      return candidate;
    }
  }
  return null;
}

function humanizeToken(raw: string): string {
  return raw
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

function deriveCompanyNameFromCandidate(candidate: GmailImportCandidate): string {
  if (candidate.recipient_name && candidate.recipient_name.trim().length > 0) {
    return candidate.recipient_name.trim();
  }
  const email = candidate.recipient_email.trim().toLowerCase();
  const [localPart = '', domainPart = ''] = email.split('@');
  if (domainPart && !GENERIC_EMAIL_DOMAINS.has(domainPart)) {
    const domainBase = domainPart.split('.')[0] ?? '';
    const humanized = humanizeToken(domainBase);
    if (humanized.length >= 2) return humanized;
  }
  const fallback = humanizeToken(localPart);
  return fallback || email;
}

function addBusinessDaysIso(startIso: string, businessDays: number): string {
  const startMs = Date.parse(startIso);
  const current = new Date(Number.isNaN(startMs) ? Date.now() : startMs);
  let remaining = Math.max(1, Math.floor(businessDays));

  while (remaining > 0) {
    current.setUTCDate(current.getUTCDate() + 1);
    const dayOfWeek = current.getUTCDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) {
      remaining -= 1;
    }
  }

  return current.toISOString();
}

export async function checkThreadHasReplyOrBounce(
  gmailClient: GmailClient,
  threadId: string,
  userEmail: string
): Promise<{ hasReply: boolean; isBounced: boolean; reason?: string }> {
  const cleanUser = extractEmailAddress(userEmail);
  const messages = await gmailClient.getThread(threadId);

  let hasReply = false;
  let isBounced = false;
  let reason: string | undefined;

  for (const msg of messages) {
    const sender = extractEmailAddress(msg.from);
    const isFromUser = cleanUser.length > 0 && sender === cleanUser;
    if (isFromUser) continue;

    if (
      isBounceMessage({
        from: msg.from,
        subject: msg.subject,
        bodyText: msg.bodyText,
        snippet: msg.snippet,
      })
    ) {
      isBounced = true;
      reason = reason ?? `Bounce détecté dans le fil Gmail (${msg.subject || msg.from})`;
    } else if (sender.length > 0) {
      hasReply = true;
      reason = `Réponse reçue de ${sender}`;
    }
  }

  return reason ? { hasReply, isBounced, reason } : { hasReply, isBounced };
}

export async function syncActiveThreads(
  db: MailMapDB,
  gmailClient: GmailClient,
  userEmail: string
): Promise<SyncReport> {
  const syncedAt = new Date().toISOString();
  const settings = db.getSettings();
  const cleanUser = extractEmailAddress(userEmail);

  const report: SyncReport = {
    checkedThreads: 0,
    newRepliesDetected: 0,
    bouncesDetected: 0,
    cancelledFollowups: 0,
    movedToFollowupDue: 0,
    syncedAt,
    dryRun: settings.dry_run,
    errors: [],
  };

  const prospects = db.listProspects().filter(
    (p) =>
      realThreadId(p.gmail_thread_id) !== null &&
      NON_TERMINAL_SYNC_STATUSES.has(p.status)
  );

  for (const prospect of prospects) {
    const threadId = prospect.gmail_thread_id!;
    report.checkedThreads += 1;

    try {
      const threadMessages = await gmailClient.getThread(threadId);
      let foundReply = false;
      let foundBounce = false;
      let latestReplyAt: string | null = null;
      let latestOutboundAt: string | null = prospect.last_contacted_at;

      for (const msg of threadMessages) {
        const sender = extractEmailAddress(msg.from);
        const isFromUser = cleanUser.length > 0 && sender === cleanUser;
        const bounced =
          !isFromUser &&
          isBounceMessage({
            from: msg.from,
            subject: msg.subject,
            bodyText: msg.bodyText,
            snippet: msg.snippet,
          });

        const existingMsg = msg.id ? db.getMessageByGmailId(msg.id) : null;
        if (!existingMsg && msg.id) {
          db.createMessage({
            prospect_id: prospect.id,
            direction: isFromUser ? 'outbound' : 'inbound',
            sequence_step: 'manual_reply',
            state: isFromUser ? 'sent' : 'received',
            subject: msg.subject || '(Sans objet)',
            body_text: msg.bodyText || msg.snippet || '',
            sent_or_received_at: msg.date,
            gmail_message_id: msg.id,
            gmail_thread_id: msg.threadId || threadId,
            rfc_message_id_header: msg.messageIdHeader,
          });
        }

        if (bounced) {
          foundBounce = true;
        } else if (!isFromUser && sender.length > 0) {
          foundReply = true;
          if (!latestReplyAt || msg.date > latestReplyAt) {
            latestReplyAt = msg.date;
          }
        } else if (isFromUser) {
          if (!latestOutboundAt || msg.date > latestOutboundAt) {
            latestOutboundAt = msg.date;
          }
        }
      }

      if (foundReply) {
        report.newRepliesDetected += 1;
        const cancelled = db.cancelPendingMessagesForProspect(
          prospect.id,
          'cancelled_due_to_reply'
        );
        report.cancelledFollowups += cancelled;
        db.setProspectStatus(prospect.id, 'replied', {
          replied_at: latestReplyAt ?? syncedAt,
          next_followup_due_at: null,
          last_contacted_at: latestOutboundAt,
        });
      } else if (foundBounce) {
        report.bouncesDetected += 1;
        const cancelled = db.cancelPendingMessagesForProspect(prospect.id, 'cancelled_manual');
        report.cancelledFollowups += cancelled;
        db.setProspectStatus(prospect.id, 'bounced', {
          next_followup_due_at: null,
          last_contacted_at: latestOutboundAt,
        });
      } else if (
        (prospect.status === 'sent' || prospect.status === 'followed_up_1') &&
        prospect.next_followup_due_at &&
        prospect.next_followup_due_at <= syncedAt &&
        !prospect.next_scheduled_for
      ) {
        db.setProspectStatus(prospect.id, 'followup_due');
        report.movedToFollowupDue += 1;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      report.errors.push(`Prospect #${prospect.id} (${prospect.email}) : ${msg}`);
    }
  }

  db.setRawSetting('gmail_last_sync_at', syncedAt);
  if (report.errors.length > 0) {
    db.setRawSetting('gmail_last_sync_error', report.errors.join(' | '));
  } else {
    db.deleteRawSetting('gmail_last_sync_error');
  }

  return report;
}

export async function scanSentHistory(
  db: MailMapDB,
  gmailClient: GmailClient,
  userEmail: string,
  days = 30
): Promise<GmailImportCandidate[]> {
  const safeDays = Math.max(1, Math.min(365, Math.floor(days || 30)));
  const cleanUser = extractEmailAddress(userEmail);
  const messageIds = await gmailClient.listMessages(`in:sent newer_than:${safeDays}d`, 50);

  const seenThreads = new Set<string>();
  const candidates: GmailImportCandidate[] = [];

  for (const messageId of messageIds) {
    const msg = await gmailClient.getMessage(messageId);
    if (!msg.threadId || seenThreads.has(msg.threadId)) {
      continue;
    }
    seenThreads.add(msg.threadId);

    const threadMessages = await gmailClient.getThread(msg.threadId);
    const firstOutbound =
      threadMessages.find((m) => extractEmailAddress(m.from) === cleanUser) ?? msg;

    const recipientEmail = extractEmailAddress(firstOutbound.to);
    if (!recipientEmail || !recipientEmail.includes('@') || recipientEmail === cleanUser) {
      continue;
    }
    if (/^(no-?reply|mailer-daemon|postmaster)@/i.test(recipientEmail)) {
      continue;
    }

    let hasReply = false;
    let isBounced = false;
    for (const m of threadMessages) {
      const sender = extractEmailAddress(m.from);
      if (cleanUser.length > 0 && sender === cleanUser) continue;

      if (
        isBounceMessage({
          from: m.from,
          subject: m.subject,
          bodyText: m.bodyText,
          snippet: m.snippet,
        })
      ) {
        isBounced = true;
      } else if (sender.length > 0) {
        hasReply = true;
      }
    }

    const alreadyInDb = Boolean(
      db.getProspectByEmail(recipientEmail) || db.getProspectByThreadId(msg.threadId)
    );

    candidates.push({
      gmail_thread_id: msg.threadId,
      gmail_message_id: firstOutbound.id,
      recipient_email: recipientEmail,
      recipient_name: extractDisplayName(firstOutbound.to),
      subject: firstOutbound.subject || '(Sans objet)',
      body_text: firstOutbound.bodyText,
      sent_at: firstOutbound.date,
      has_reply: hasReply,
      is_bounced: isBounced,
      already_in_db: alreadyInDb,
    });
  }

  return candidates;
}

export async function importSentThreads(
  db: MailMapDB,
  candidates: GmailImportCandidate[]
): Promise<{ importedCount: number }> {
  const settings = db.getSettings();
  const followupBusinessDays = settings.followup_1_business_days || 4;
  const nowIso = new Date().toISOString();
  let importedCount = 0;

  for (const candidate of candidates) {
    const cleanEmail = extractEmailAddress(candidate.recipient_email);
    if (!cleanEmail || !cleanEmail.includes('@')) continue;

    if (
      db.getProspectByEmail(cleanEmail) ||
      (candidate.gmail_thread_id && db.getProspectByThreadId(candidate.gmail_thread_id))
    ) {
      continue;
    }

    const companyName = deriveCompanyNameFromCandidate(candidate);
    const prospect = db.createProspect({
      company_name: companyName,
      contact_name: candidate.recipient_name,
      email: cleanEmail,
      geocode_precision: 'unknown',
      source: 'gmail_import',
    });

    if (!db.getMessageByGmailId(candidate.gmail_message_id)) {
      db.createMessage({
        prospect_id: prospect.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'sent',
        subject: candidate.subject || '(Sans objet)',
        body_text: candidate.body_text || '',
        sent_or_received_at: candidate.sent_at,
        gmail_message_id: candidate.gmail_message_id,
        gmail_thread_id: candidate.gmail_thread_id,
      });
    }

    const dueIso = addBusinessDaysIso(candidate.sent_at, followupBusinessDays);
    let status: ProspectStatus;
    let nextFollowupDueAt: string | null = null;
    let repliedAt: string | null = null;

    if (candidate.has_reply) {
      status = 'replied';
      repliedAt = candidate.sent_at;
    } else if (candidate.is_bounced) {
      status = 'bounced';
    } else if (dueIso <= nowIso) {
      status = 'followup_due';
      nextFollowupDueAt = dueIso;
    } else {
      status = 'sent';
      nextFollowupDueAt = dueIso;
    }

    db.setProspectStatus(prospect.id, status, {
      gmail_thread_id: candidate.gmail_thread_id,
      last_contacted_at: candidate.sent_at,
      next_followup_due_at: nextFollowupDueAt,
      replied_at: repliedAt,
    });

    importedCount += 1;
  }

  return { importedCount };
}
