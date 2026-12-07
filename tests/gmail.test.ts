import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailMapDB } from '../src/main/db/database';
import { SecretVault, VAULT_KEYS } from '../src/main/security/vault';
import {
  buildRfc2822RawEmail,
  decodeBase64UrlToUtf8,
  encodeMimeWordUtf8,
  extractPlainTextFromGmailPayload,
  isBounceMessage,
  toBase64Url,
} from '../src/main/gmail/mime';
import {
  GMAIL_OAUTH_SCOPES,
  GmailOAuthManager,
  parseGoogleCredentialsJson,
} from '../src/main/gmail/oauth';
import { GmailClient } from '../src/main/gmail/client';
import {
  checkThreadHasReplyOrBounce,
  importSentThreads,
  scanSentHistory,
  syncActiveThreads,
} from '../src/main/gmail/sync';
import { commitCsvRows, parseCsvContent } from '../src/main/gmail/csvImport';

describe('MIME RFC 2822 UTF-8, Multipart & Détection Bounces', () => {
  it('encode les sujets français accentués en RFC 2047 UTF-8 et préserve le pur ASCII', () => {
    expect(encodeMimeWordUtf8('Simple ASCII Subject')).toBe('Simple ASCII Subject');

    const accented = 'Devis automatisé pour votre atelier à Ivry-sur-Seine — été';
    const encoded = encodeMimeWordUtf8(accented);
    expect(encoded.startsWith('=?UTF-8?B?')).toBe(true);
    expect(encoded.endsWith('?=')).toBe(true);

    const b64Inner = encoded.slice('=?UTF-8?B?'.length, -2);
    expect(Buffer.from(b64Inner, 'base64').toString('utf8')).toBe(accented);
  });

  it('construit un email RFC 2822 pur texte UTF-8 avec In-Reply-To / References et zéro pixel espion', () => {
    const bodyText =
      'Bonjour Monsieur Évrard,\n\nJe suis passé devant votre boulangerie à Ivry.\nÀ très vite,\nMathis';
    const built = buildRfc2822RawEmail({
      from: 'Mathis Euzen — Ivry <mathis.euzen@gmail.com>',
      to: ' Boulangerie Évrard <contact@boulangerie-evrard.fr> ',
      subject: 'Question rapide — Boulangerie Évrard',
      bodyText,
      inReplyTo: '<initial-123@mailmap.local>',
      references: '<initial-123@mailmap.local>',
    });

    expect(built.generatedMessageId).toMatch(/^<mailmap-.*@mailmap\.local>$/);
    expect(built.rawBase64Url).not.toMatch(/[+/=]/);

    const decodedRaw = decodeBase64UrlToUtf8(built.rawBase64Url);
    expect(decodedRaw).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(decodedRaw).toContain('Content-Transfer-Encoding: base64');
    expect(decodedRaw).toContain('MIME-Version: 1.0');
    expect(decodedRaw).toContain('In-Reply-To: <initial-123@mailmap.local>');
    expect(decodedRaw).toContain('References: <initial-123@mailmap.local>');

    // Zéro HTML, zéro image, zéro pixel de tracking
    expect(decodedRaw.toLowerCase()).not.toContain('text/html');
    expect(decodedRaw.toLowerCase()).not.toContain('<img');
    expect(decodedRaw.toLowerCase()).not.toContain('pixel');

    const [, b64BodyPart] = decodedRaw.split('\r\n\r\n');
    const decodedBody = Buffer.from(b64BodyPart.replace(/\r\n/g, ''), 'base64').toString('utf8');
    expect(decodedBody).toBe(bodyText.replace(/\n/g, '\r\n'));
  });

  it('décode récursivement les payloads multipart Gmail (text/plain prioritaire, fallback HTML nettoyé)', () => {
    const multipartPayload = {
      mimeType: 'multipart/mixed',
      parts: [
        {
          mimeType: 'multipart/alternative',
          parts: [
            {
              mimeType: 'text/plain',
              body: { data: toBase64Url('Bonjour Mathis,\nOui intéressé pour mardi à 14h !') },
            },
            {
              mimeType: 'text/html',
              body: { data: toBase64Url('<p>Version HTML ignorée car text/plain présent</p>') },
            },
          ],
        },
        {
          mimeType: 'text/plain',
          filename: 'devis.txt',
          body: { attachmentId: 'att-123', data: toBase64Url('Pièce jointe à ignorer') },
        },
      ],
    };

    expect(extractPlainTextFromGmailPayload(multipartPayload)).toBe(
      'Bonjour Mathis,\nOui intéressé pour mardi à 14h !'
    );

    const htmlOnlyPayload = {
      mimeType: 'text/html',
      body: {
        data: toBase64Url(
          '<html><head><style>.x{color:red}</style></head><body><p>Bonjour&nbsp;Mathis,</p><br/><div>Appelez-moi au 06 12 34 56 78 &amp; merci !</div></body></html>'
        ),
      },
    };
    expect(extractPlainTextFromGmailPayload(htmlOnlyPayload)).toBe(
      'Bonjour Mathis,\n\nAppelez-moi au 06 12 34 56 78 & merci !'
    );
  });

  it('détecte avec précision les messages de bounce DSN sans faux positif sur une vraie réponse', () => {
    expect(
      isBounceMessage({
        from: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>',
        subject: 'Delivery Status Notification (Failure)',
        bodyText: 'Address not found. Your message was not delivered. 550 5.1.1',
      })
    ).toBe(true);

    expect(
      isBounceMessage({
        from: 'postmaster@entreprise.fr',
        subject: 'Undelivered Mail Returned to Sender',
      })
    ).toBe(true);

    expect(
      isBounceMessage({
        from: 'Jean Plombier <contact@plomberie94.fr>',
        subject: 'Re: Question rapide',
        bodyText: 'Bonjour Mathis, merci pour votre message, on peut se parler jeudi matin.',
      })
    ).toBe(false);
  });
});

describe('OAuth2 Google Desktop (credentials.json, PKCE, validation state CSRF, refresh auto)', () => {
  let db: MailMapDB;
  let vault: SecretVault;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
    vault = new SecretVault(db);
  });

  afterEach(() => {
    db.close();
  });

  it('parse les formats Google Cloud credentials.json installed et web', () => {
    const installed = parseGoogleCredentialsJson(
      JSON.stringify({
        installed: {
          client_id: '12345-desktop.apps.googleusercontent.com',
          client_secret: 'GOCSPX-desktop-secret',
        },
      })
    );
    expect(installed).toEqual({
      clientId: '12345-desktop.apps.googleusercontent.com',
      clientSecret: 'GOCSPX-desktop-secret',
    });

    const web = parseGoogleCredentialsJson(
      JSON.stringify({
        web: {
          client_id: '67890-web.apps.googleusercontent.com',
          client_secret: 'GOCSPX-web-secret',
        },
      })
    );
    expect(web.clientId).toBe('67890-web.apps.googleusercontent.com');

    expect(() => parseGoogleCredentialsJson('{ invalid json')).toThrow();
    expect(() => parseGoogleCredentialsJson(JSON.stringify({ installed: {} }))).toThrow();
  });

  it('rejette un callback OAuth2 dont le state CSRF est falsifié', async () => {
    const mockGoogleFetch = vi.fn() as unknown as typeof fetch;
    const manager = new GmailOAuthManager(vault, {
      fetchImpl: mockGoogleFetch,
      timeoutMs: 5000,
    });
    manager.saveClientConfig('client-id-123', 'client-secret-456');

    await expect(
      manager.startOAuth({
        openUrl: async (authUrl: string) => {
          const parsedAuth = new URL(authUrl);
          const redirectUri = parsedAuth.searchParams.get('redirect_uri')!;
          // Appel réel au serveur éphémère local 127.0.0.1 avec un mauvais state
          const res = await fetch(`${redirectUri}?code=fake-code&state=wrong-csrf-state`);
          expect(res.status).toBe(400);
        },
      })
    ).rejects.toThrow(/state CSRF invalide/i);

    expect(mockGoogleFetch).not.toHaveBeenCalled();
  });

  it('complète le flux OAuth2 PKCE valide, stocke les tokens chiffrés et rafraîchit si < 60s', async () => {
    const mockGoogleFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      if (target === 'https://oauth2.googleapis.com/token') {
        const params = new URLSearchParams(String(init?.body ?? ''));
        if (params.get('grant_type') === 'authorization_code') {
          expect(params.get('code')).toBe('valid-auth-code');
          expect(params.get('code_verifier')?.length).toBeGreaterThanOrEqual(43);
          return new Response(
            JSON.stringify({
              access_token: 'ya29.initial-access',
              refresh_token: '1//initial-refresh',
              expires_in: 3600,
            }),
            { status: 200 }
          );
        }
        if (params.get('grant_type') === 'refresh_token') {
          expect(params.get('refresh_token')).toBe('1//initial-refresh');
          return new Response(
            JSON.stringify({
              access_token: 'ya29.refreshed-access',
              expires_in: 3600,
            }),
            { status: 200 }
          );
        }
      }
      if (target === 'https://gmail.googleapis.com/gmail/v1/users/me/profile') {
        return new Response(JSON.stringify({ emailAddress: 'mathis.euzen@gmail.com' }), {
          status: 200,
        });
      }
      throw new Error(`URL inattendue: ${target}`);
    }) as unknown as typeof fetch;

    const manager = new GmailOAuthManager(vault, {
      fetchImpl: mockGoogleFetch,
      timeoutMs: 5000,
    });
    manager.saveClientConfig('client-id-123', 'client-secret-456');

    const result = await manager.startOAuth({
      openUrl: async (authUrl: string) => {
        const parsedAuth = new URL(authUrl);
        const scopes = (parsedAuth.searchParams.get('scope') ?? '').split(' ');
        for (const expectedScope of GMAIL_OAUTH_SCOPES) {
          expect(scopes).toContain(expectedScope);
        }
        expect(parsedAuth.searchParams.get('code_challenge_method')).toBe('S256');

        const state = parsedAuth.searchParams.get('state')!;
        expect(state).toMatch(/^[a-f0-9]{64}$/);
        const redirectUri = parsedAuth.searchParams.get('redirect_uri')!;

        const callbackRes = await fetch(
          `${redirectUri}?code=valid-auth-code&state=${encodeURIComponent(state)}`
        );
        expect(callbackRes.status).toBe(200);
        const html = await callbackRes.text();
        expect(html).toContain(
          'Connexion Gmail réussie — vous pouvez fermer cet onglet et revenir dans MailMap Prospection'
        );
      },
    });

    expect(result.emailAddress).toBe('mathis.euzen@gmail.com');
    expect(vault.getSecret(VAULT_KEYS.GMAIL_REFRESH_TOKEN)).toBe('1//initial-refresh');
    expect(await manager.getValidAccessToken()).toBe('ya29.initial-access');

    // Simule une expiration imminente (< 60s) -> doit rafraîchir automatiquement
    vault.setSecret(VAULT_KEYS.GMAIL_TOKEN_EXPIRY, String(Date.now() + 30_000));
    const refreshed = await manager.getValidAccessToken();
    expect(refreshed).toBe('ya29.refreshed-access');
  });
});

describe('Synchronisation Gmail, Coupe-Circuit avant envoi, Historique Sent & Import CSV FR', () => {
  let db: MailMapDB;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('détecte une réponse entrante lors de syncActiveThreads, passe le prospect à replied et annule sa relance en file', async () => {
    const prospect = db.createProspect({
      company_name: 'Électricité Moreau',
      contact_name: 'Luc Moreau',
      email: 'luc@elec-moreau.fr',
    });
    db.setProspectStatus(prospect.id, 'sent', {
      gmail_thread_id: 'thread-moreau-1',
      last_contacted_at: '2026-12-05T08:30:00.000Z',
    });

    db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'initial',
      state: 'sent',
      subject: 'Outil devis rapide',
      body_text: 'Bonjour Luc...',
      sent_or_received_at: '2026-12-05T08:30:00.000Z',
      gmail_message_id: 'msg-out-1',
      gmail_thread_id: 'thread-moreau-1',
    });

    const queuedFollowup = db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Re: Outil devis rapide',
      body_text: 'Bonjour Luc, je vous relance...',
      scheduled_for: '2026-12-10T08:45:00.000Z',
      gmail_thread_id: 'thread-moreau-1',
    });

    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('/threads/thread-moreau-1')) {
        return new Response(
          JSON.stringify({
            id: 'thread-moreau-1',
            messages: [
              {
                id: 'msg-out-1',
                threadId: 'thread-moreau-1',
                internalDate: String(Date.parse('2026-12-05T08:30:00.000Z')),
                labelIds: ['SENT'],
                payload: {
                  mimeType: 'text/plain',
                  headers: [
                    { name: 'From', value: 'Mathis Euzen <mathis.euzen@gmail.com>' },
                    { name: 'To', value: 'luc@elec-moreau.fr' },
                    { name: 'Subject', value: 'Outil devis rapide' },
                    { name: 'Message-ID', value: '<msg-out-1@mailmap.local>' },
                  ],
                  body: { data: toBase64Url('Bonjour Luc...') },
                },
              },
              {
                id: 'msg-in-reply-1',
                threadId: 'thread-moreau-1',
                internalDate: String(Date.parse('2026-12-06T11:15:00.000Z')),
                labelIds: ['INBOX'],
                payload: {
                  mimeType: 'text/plain',
                  headers: [
                    { name: 'From', value: 'Luc Moreau <luc@elec-moreau.fr>' },
                    { name: 'To', value: 'mathis.euzen@gmail.com' },
                    { name: 'Subject', value: 'Re: Outil devis rapide' },
                    { name: 'Message-ID', value: '<reply-luc@elec-moreau.fr>' },
                  ],
                  body: { data: toBase64Url('Bonjour Mathis, oui appelez-moi demain matin !') },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`Appel Gmail non mocké: ${target}`);
    }) as unknown as typeof fetch;

    const client = new GmailClient({
      getAccessToken: async () => 'fake-token',
      fetchImpl: mockFetch,
    });

    // Vérification du coupe-circuit synchrone avant envoi
    const breaker = await checkThreadHasReplyOrBounce(
      client,
      'thread-moreau-1',
      'mathis.euzen@gmail.com'
    );
    expect(breaker.hasReply).toBe(true);
    expect(breaker.isBounced).toBe(false);

    // Exécution de la synchronisation complète
    const report = await syncActiveThreads(db, client, 'mathis.euzen@gmail.com');
    expect(report.checkedThreads).toBe(1);
    expect(report.newRepliesDetected).toBe(1);
    expect(report.cancelledFollowups).toBe(1);
    expect(report.errors).toEqual([]);

    const updatedProspect = db.getProspectById(prospect.id)!;
    expect(updatedProspect.status).toBe('replied');
    expect(updatedProspect.replied_at).toBe('2026-12-06T11:15:00.000Z');

    const updatedFollowup = db.getMessageById(queuedFollowup.id)!;
    expect(updatedFollowup.state).toBe('cancelled_due_to_reply');

    const allMsgs = db.listMessagesForProspect(prospect.id);
    expect(allMsgs.some((m) => m.gmail_message_id === 'msg-in-reply-1' && m.state === 'received')).toBe(
      true
    );
  });

  it('détecte un bounce entrant, passe le prospect à bounced et active le coupe-circuit', async () => {
    const prospect = db.createProspect({
      company_name: 'Garage Fantôme',
      email: 'inconnu@garage-fantome.fr',
    });
    db.setProspectStatus(prospect.id, 'sent', {
      gmail_thread_id: 'thread-bounce-99',
    });
    const queuedFollowup = db.createMessage({
      prospect_id: prospect.id,
      direction: 'outbound',
      sequence_step: 'followup_1',
      state: 'queued',
      subject: 'Relance',
      body_text: 'Relance...',
      scheduled_for: '2026-12-12T09:00:00.000Z',
    });

    const mockFetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          id: 'thread-bounce-99',
          messages: [
            {
              id: 'msg-dsn-99',
              threadId: 'thread-bounce-99',
              internalDate: String(Date.parse('2026-12-06T09:01:00.000Z')),
              payload: {
                mimeType: 'text/plain',
                headers: [
                  { name: 'From', value: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>' },
                  { name: 'To', value: 'mathis.euzen@gmail.com' },
                  { name: 'Subject', value: 'Delivery Status Notification (Failure)' },
                ],
                body: { data: toBase64Url('550 5.1.1 The email account does not exist.') },
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const client = new GmailClient({
      getAccessToken: async () => 'fake-token',
      fetchImpl: mockFetch,
    });

    const breaker = await checkThreadHasReplyOrBounce(
      client,
      'thread-bounce-99',
      'mathis.euzen@gmail.com'
    );
    expect(breaker.isBounced).toBe(true);
    expect(breaker.hasReply).toBe(false);

    const report = await syncActiveThreads(db, client, 'mathis.euzen@gmail.com');
    expect(report.bouncesDetected).toBe(1);
    expect(db.getProspectById(prospect.id)!.status).toBe('bounced');
    expect(db.getMessageById(queuedFollowup.id)!.state).toBe('cancelled_manual');
  });

  it('scanne in:sent et importe les fils envoyés avec détection du statut de relance', async () => {
    const oldSentMs = Date.now() - 10 * 24 * 60 * 60 * 1000;
    const mockFetch = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('/messages?')) {
        return new Response(
          JSON.stringify({ messages: [{ id: 'sent-old-1', threadId: 'th-old-1' }] }),
          { status: 200 }
        );
      }
      if (target.includes('/messages/sent-old-1')) {
        return new Response(
          JSON.stringify({
            id: 'sent-old-1',
            threadId: 'th-old-1',
            internalDate: String(oldSentMs),
            payload: {
              mimeType: 'text/plain',
              headers: [
                { name: 'From', value: 'mathis.euzen@gmail.com' },
                { name: 'To', value: '"Menuiserie Val" <contact@menuiserie-val.fr>' },
                { name: 'Subject', value: 'Automatisation devis menuiserie' },
              ],
              body: { data: toBase64Url('Bonjour...') },
            },
          }),
          { status: 200 }
        );
      }
      if (target.includes('/threads/th-old-1')) {
        return new Response(
          JSON.stringify({
            id: 'th-old-1',
            messages: [
              {
                id: 'sent-old-1',
                threadId: 'th-old-1',
                internalDate: String(oldSentMs),
                payload: {
                  mimeType: 'text/plain',
                  headers: [
                    { name: 'From', value: 'mathis.euzen@gmail.com' },
                    { name: 'To', value: '"Menuiserie Val" <contact@menuiserie-val.fr>' },
                    { name: 'Subject', value: 'Automatisation devis menuiserie' },
                  ],
                  body: { data: toBase64Url('Bonjour...') },
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      throw new Error(`URL non gérée: ${target}`);
    }) as unknown as typeof fetch;

    const client = new GmailClient({
      getAccessToken: async () => 'fake-token',
      fetchImpl: mockFetch,
    });

    const candidates = await scanSentHistory(db, client, 'mathis.euzen@gmail.com', 30);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].recipient_email).toBe('contact@menuiserie-val.fr');
    expect(candidates[0].recipient_name).toBe('Menuiserie Val');
    expect(candidates[0].has_reply).toBe(false);

    const imported = await importSentThreads(db, candidates);
    expect(imported.importedCount).toBe(1);

    const created = db.getProspectByEmail('contact@menuiserie-val.fr')!;
    expect(created).not.toBeNull();
    expect(created.status).toBe('followup_due');
    expect(created.source).toBe('gmail_import');
  });

  it('importe un fichier CSV français avec BOM UTF-8, séparateur point-virgule, guillemets RFC 4180 et dédoublonnage', () => {
    db.createProspect({
      company_name: 'Déjà Présent SARL',
      email: 'existant@artisan94.fr',
    });

    const csvWithBom =
      '\uFEFFEntreprise;Nom;Email;Ville;Adresse;Code Postal;Secteur;Téléphone;Site;Statut;Notes\r\n' +
      '"Plomberie ""Chauffage""; Sud";Marc Lévy;Marc@Plomberie-Sud.fr;Ivry-sur-Seine;12 rue Lénine;94200;Plomberie;01 46 72 00 00;https://plomberie-sud.fr;Envoyé;"Devis; urgent"\r\n' +
      'Déjà Présent SARL;Paul;existant@artisan94.fr;Vitry;;;;;;;Doublon\r\n';

    const parsed = parseCsvContent(csvWithBom, 'C:\\Exports\\prospects-ivry.csv', db);
    expect(parsed.fileName).toBe('prospects-ivry.csv');
    expect(parsed.separator).toBe(';');
    expect(parsed.rows).toHaveLength(2);

    expect(parsed.rows[0].company_name).toBe('Plomberie "Chauffage"; Sud');
    expect(parsed.rows[0].contact_name).toBe('Marc Lévy');
    expect(parsed.rows[0].email).toBe('marc@plomberie-sud.fr');
    expect(parsed.rows[0].postal_code).toBe('94200');
    expect(parsed.rows[0].status).toBe('sent');
    expect(parsed.rows[0].notes).toBe('Devis; urgent');
    expect(parsed.rows[0].duplicateInDb).toBe(false);

    expect(parsed.rows[1].duplicateInDb).toBe(true);

    const commitResult = commitCsvRows(db, parsed.rows, null);
    expect(commitResult).toEqual({
      importedCount: 1,
      skippedDuplicates: 1,
    });

    const inserted = db.getProspectByEmail('marc@plomberie-sud.fr')!;
    expect(inserted.company_name).toBe('Plomberie "Chauffage"; Sud');
    expect(inserted.source).toBe('sheet_csv_import');
    expect(inserted.status).toBe('sent');
  });

  it('gère getProfile, ensureLabel, sendMessage et applyLabel dans GmailClient', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const mockFetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      const method = init?.method ?? 'GET';
      const body = init?.body ? String(init.body) : undefined;
      calls.push({ url: target, method, body });

      if (target.endsWith('/profile')) {
        return new Response(JSON.stringify({ emailAddress: 'mathis.euzen@gmail.com' }), {
          status: 200,
        });
      }
      if (target.endsWith('/labels') && method === 'GET') {
        return new Response(JSON.stringify({ labels: [{ id: 'INBOX', name: 'INBOX' }] }), {
          status: 200,
        });
      }
      if (target.endsWith('/labels') && method === 'POST') {
        return new Response(
          JSON.stringify({ id: 'Label_MailMap_1', name: 'Prospection/MailMap' }),
          { status: 200 }
        );
      }
      if (target.endsWith('/messages/send') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'msg-sent-42', threadId: 'th-42' }), {
          status: 200,
        });
      }
      if (target.endsWith('/messages/msg-sent-42/modify') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'msg-sent-42', labelIds: ['Label_MailMap_1'] }), {
          status: 200,
        });
      }
      throw new Error(`Appel non prévu: ${method} ${target}`);
    }) as unknown as typeof fetch;

    const client = new GmailClient({
      getAccessToken: async () => 'token-abc',
      fetchImpl: mockFetch,
    });

    const profile = await client.getProfile();
    expect(profile.emailAddress).toBe('mathis.euzen@gmail.com');

    const labelId = await client.ensureLabel('Prospection/MailMap');
    expect(labelId).toBe('Label_MailMap_1');
    // Deuxième appel servi depuis le cache mémoire
    expect(await client.ensureLabel('Prospection/MailMap')).toBe('Label_MailMap_1');

    const sent = await client.sendMessage({
      rawBase64Url: 'cmF3LWVtYWls',
      threadId: 'th-42',
    });
    expect(sent).toEqual({ id: 'msg-sent-42', threadId: 'th-42' });

    await client.applyLabel('msg-sent-42', labelId);
    expect(calls.some((c) => c.url.endsWith('/messages/msg-sent-42/modify'))).toBe(true);
  });
});
