// Branchement du SchedulerWorker sur Gmail : coupe-circuit avant envoi et envoi réel.
import type { MailMapDB } from './db/database';
import type { GmailClient } from './gmail/client';
import { buildRfc2822RawEmail } from './gmail/mime';
import type { GmailOAuthManager } from './gmail/oauth';
import { checkThreadHasReplyOrBounce, realThreadId } from './gmail/sync';
import type { WorkerDependencies } from './scheduler/worker';

export function createGmailTransport(
  db: MailMapDB,
  oauth: Pick<GmailOAuthManager, 'isConnected' | 'getConnectedEmail'>,
  client: GmailClient
): Pick<WorkerDependencies, 'checkBeforeSend' | 'sendRealEmail'> {
  return {
    async checkBeforeSend(prospect, message) {
      const dryRun = db.getSettings().dry_run !== false;
      const userEmail = oauth.getConnectedEmail();
      if (!oauth.isConnected() || !userEmail) {
        return dryRun
          ? { allow: true }
          : { allow: false, reason: 'error', detail: 'Gmail non connecté : envoi reporté.' };
      }
      const threadId = realThreadId(prospect.gmail_thread_id) ?? realThreadId(message.gmail_thread_id);
      if (!threadId) return { allow: true }; // premier contact : aucun fil à interroger

      // Une erreur réseau remonte au worker, qui reporte le message sans l'envoyer.
      const thread = await checkThreadHasReplyOrBounce(client, threadId, userEmail);
      if (thread.hasReply) return { allow: false, reason: 'replied', detail: thread.reason };
      if (thread.isBounced) return { allow: false, reason: 'bounced', detail: thread.reason };
      return { allow: true };
    },

    async sendRealEmail(prospect, message, inReplyToHeader, referencesHeader) {
      const from = oauth.getConnectedEmail();
      if (!from) throw new Error('Gmail non connecté.');

      let threadId: string | null = null;
      let inReplyTo = inReplyToHeader;
      let references = referencesHeader;
      if (message.sequence_step !== 'initial') {
        threadId = realThreadId(prospect.gmail_thread_id);
        // Fil importé depuis l'historique : l'en-tête Message-ID n'est pas en base.
        if (!inReplyTo && threadId) {
          const ids = (await client.getThread(threadId)).flatMap((m) => m.messageIdHeader ?? []);
          inReplyTo = ids[ids.length - 1] ?? null;
          references = ids.join(' ') || null;
        }
        if (!threadId || !inReplyTo) {
          throw new Error('Relance non envoyée : fil Gmail d’origine introuvable (In-Reply-To obligatoire).');
        }
      }

      const mail = buildRfc2822RawEmail({
        from,
        to: prospect.email,
        subject: message.subject,
        bodyText: message.body_text,
        inReplyTo,
        references,
      });
      const sent = await client.sendMessage({ rawBase64Url: mail.rawBase64Url, threadId });

      // Après l'envoi, plus rien ne doit lever : le mail est parti.
      let rfcMessageIdHeader = mail.generatedMessageId;
      try {
        rfcMessageIdHeader = (await client.getMessage(sent.id)).messageIdHeader ?? rfcMessageIdHeader;
        await client.applyLabel(sent.id, await client.ensureLabel());
      } catch (err) {
        console.warn('[gmail] post-envoi', err instanceof Error ? err.message : err);
      }
      return { gmailMessageId: sent.id, gmailThreadId: sent.threadId, rfcMessageIdHeader };
    },
  };
}
