import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailMapDB } from '../src/main/db/database';
import { SecretVault, VAULT_KEYS, type SafeStorageLike } from '../src/main/security/vault';
import {
  checkDeliverability,
  checkEmailMx,
  countExternalLinks,
  isValidEmailSyntax,
} from '../src/main/security/deliverability';
import { generateCustomHook, testAiKey } from '../src/main/ai/hookGenerator';

describe('SecretVault & Masquage des secrets', () => {
  let db: MailMapDB;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('stocke, lit, vérifie et supprime un secret avec repli plain-fallback hors Electron', () => {
    const vault = new SecretVault(db);

    expect(vault.hasSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)).toBe(false);
    expect(vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)).toBeNull();

    vault.setSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET, 'GOCSPX-mon-secret-1234');
    expect(vault.hasSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)).toBe(true);
    expect(vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)).toBe('GOCSPX-mon-secret-1234');

    const rawInDb = db.getRawSetting(`secret:${VAULT_KEYS.GMAIL_CLIENT_SECRET}`);
    expect(rawInDb).not.toBeNull();
    expect(rawInDb!.startsWith('plain-fallback:')).toBe(true);
    expect(rawInDb).not.toContain('GOCSPX-mon-secret-1234');

    vault.deleteSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET);
    expect(vault.hasSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)).toBe(false);
    expect(vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)).toBeNull();
  });

  it('utilise obligatoirement safeStorage (préfixe dpapi:) quand le chiffrement OS est disponible', () => {
    const mockSafeStorage: SafeStorageLike = {
      isEncryptionAvailable: () => true,
      encryptString: vi.fn((plain: string) => Buffer.from(`ENC(${plain})`, 'utf8')),
      decryptString: vi.fn((buf: Buffer) => {
        const str = buf.toString('utf8');
        return str.replace(/^ENC\(/, '').replace(/\)$/, '');
      }),
    };

    const vault = new SecretVault(db, { safeStorage: mockSafeStorage });
    vault.setSecret(VAULT_KEYS.AI_API_KEY, 'sk-ant-api03-supersecret9876');

    expect(mockSafeStorage.encryptString).toHaveBeenCalledWith('sk-ant-api03-supersecret9876');

    const rawStored = db.getRawSetting(`secret:${VAULT_KEYS.AI_API_KEY}`);
    expect(rawStored?.startsWith('dpapi:')).toBe(true);
    expect(rawStored).not.toContain('supersecret9876');

    expect(vault.getSecret(VAULT_KEYS.AI_API_KEY)).toBe('sk-ant-api03-supersecret9876');
    expect(mockSafeStorage.decryptString).toHaveBeenCalledTimes(1);
  });

  it('masque les secrets sans jamais exposer la valeur complète en clair', () => {
    const vault = new SecretVault(db);

    expect(vault.maskSecret(null)).toBeNull();
    expect(vault.maskSecret('')).toBeNull();
    expect(vault.maskSecret('   ')).toBeNull();
    expect(vault.maskSecret('abcd')).toBe('••••••••');
    expect(vault.maskSecret('123456')).toBe('••••56');
    expect(vault.maskSecret('sk-proj-99887766abcd')).toBe('••••abcd');
  });
});

describe('Délivrabilité, Syntaxe Email, DNS MX & Garde-fous Anti-Spam', () => {
  let db: MailMapDB;

  beforeEach(() => {
    db = new MailMapDB(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('valide rigoureusement la syntaxe des adresses email', () => {
    expect(isValidEmailSyntax('contact@plomberie-ivry.fr')).toBe(true);
    expect(isValidEmailSyntax('jean.dupont+pro@atelier-bois94.com')).toBe(true);

    expect(isValidEmailSyntax('')).toBe(false);
    expect(isValidEmailSyntax('sans-arobase.fr')).toBe(false);
    expect(isValidEmailSyntax('espace interne@domaine.fr')).toBe(false);
    expect(isValidEmailSyntax('.debutpoint@domaine.fr')).toBe(false);
    expect(isValidEmailSyntax('double..point@domaine.fr')).toBe(false);
    expect(isValidEmailSyntax('contact@domaine-sans-tld')).toBe(false);
    expect(isValidEmailSyntax('contact@domaine.c')).toBe(false);
  });

  it('vérifie les enregistrements DNS MX triés par priorité et gère les timeouts sans bloquer', async () => {
    const mockResolveMxOk = vi.fn(async () => [
      { exchange: 'mx2.ovh.net', priority: 20 },
      { exchange: 'mx1.ovh.net', priority: 5 },
    ]);

    const okResult = await checkEmailMx('Contact@Artisan-Ivry.fr', {
      resolveMx: mockResolveMxOk,
    });
    expect(okResult.syntaxValid).toBe(true);
    expect(okResult.mxValid).toBe(true);
    expect(okResult.mxRecords).toEqual(['mx1.ovh.net', 'mx2.ovh.net']);
    expect(okResult.error).toBeNull();

    // Timeout simulé : ne doit jamais rejeter ni bloquer indéfiniment
    const neverResolvingMx = vi.fn(
      () => new Promise<Array<{ exchange: string; priority: number }>>(() => {})
    );
    const timeoutResult = await checkEmailMx('contact@lent-serveur.fr', {
      resolveMx: neverResolvingMx,
      timeoutMs: 35,
    });
    expect(timeoutResult.syntaxValid).toBe(true);
    expect(timeoutResult.mxValid).toBe(false);
    expect(timeoutResult.error).toContain('ETIMEOUT');
  });

  it('compte les liens externes sans compter deux fois https://www. ni les adresses email', () => {
    const sample =
      'Bonjour, écrivez-moi sur mathis@www.monmail.fr ou voyez https://www.monsite.fr/demo, http://exemple.com et www.vitrine-locale.fr.';
    expect(countExternalLinks(sample)).toBe(3);
    expect(countExternalLinks('Mail 100% texte pur sans aucun lien.')).toBe(0);
  });

  it('bloque un 1er mail sans custom_hook valide (< 8 caractères) mais autorise une relance', async () => {
    const mockMx = vi.fn(async () => [{ exchange: 'mx1.google.com', priority: 10 }]);

    const blockedFirst = await checkDeliverability(
      db,
      {
        email: 'patron@boulangerie-ivry.fr',
        body_text: 'Bonjour, je développe des outils de gestion.',
        custom_hook_used: 'court',
        is_first_email: true,
      },
      { resolveMx: mockMx }
    );

    expect(blockedFirst.valid).toBe(false);
    expect(blockedFirst.hasCustomHook).toBe(false);
    expect(blockedFirst.warnings.some((w) => w.code === 'CUSTOM_HOOK_REQUIRED')).toBe(true);

    const allowedFollowup = await checkDeliverability(
      db,
      {
        email: 'patron@boulangerie-ivry.fr',
        body_text: 'Bonjour, je me permets de revenir vers vous.',
        custom_hook_used: '',
        is_first_email: false,
      },
      { resolveMx: mockMx }
    );

    expect(allowedFollowup.valid).toBe(true);
  });

  it('émet un avertissement anti-phishing si > 1 lien au 1er mail et un warning si quota 24h atteint', async () => {
    const mockMx = vi.fn(async () => [{ exchange: 'mx.artisan.fr', priority: 10 }]);
    db.updateSettings({ max_new_per_day: 1 });

    const p = db.createProspect({
      company_name: 'Menuiserie Test',
      email: 'test@menuiserie.fr',
    });
    const m = db.createMessage({
      prospect_id: p.id,
      direction: 'outbound',
      sequence_step: 'initial',
      state: 'sent',
      subject: 'Bonjour',
      body_text: 'Texte',
    });
    db.recordQuotaSend({
      prospect_id: p.id,
      message_id: m.id,
      kind: 'new',
      is_dry_run: false,
    });

    const check = await checkDeliverability(
      db,
      {
        email: 'contact@autre-artisan.fr',
        body_text: 'Voici https://lien1.fr et aussi https://lien2.fr pour comparer.',
        custom_hook_used: "J'ai vu votre atelier rue Lénine à Ivry ce matin.",
        is_first_email: true,
      },
      { resolveMx: mockMx }
    );

    // Non bloquant (valid = true), mais warnings explicites remontés
    expect(check.valid).toBe(true);
    expect(check.linkCount).toBe(2);
    expect(check.warnings.some((w) => w.code === 'TOO_MANY_LINKS_FIRST_EMAIL')).toBe(true);
    expect(check.warnings.some((w) => w.code === 'DAILY_NEW_QUOTA_REACHED')).toBe(true);
  });

  it('bloque un domaine ENOTFOUND mais ne bloque pas en cas de panne DNS réseau', async () => {
    const enotfoundMx = vi.fn(async () => {
      const err = new Error('queryMx ENOTFOUND domaine-inexistant.invalid');
      (err as NodeJS.ErrnoException).code = 'ENOTFOUND';
      throw err;
    });

    const invalidDomainCheck = await checkDeliverability(
      db,
      {
        email: 'contact@domaine-inexistant.invalid',
        body_text: 'Bonjour',
        custom_hook_used: 'Votre chantier avenue Danielle Casanova a attiré mon attention.',
        is_first_email: true,
      },
      { resolveMx: enotfoundMx }
    );
    expect(invalidDomainCheck.valid).toBe(false);
    expect(invalidDomainCheck.mxValid).toBe(false);

    const offlineDnsMx = vi.fn(async () => {
      const err = new Error('getaddrinfo EAI_AGAIN');
      (err as NodeJS.ErrnoException).code = 'EAI_AGAIN';
      throw err;
    });

    const offlineCheck = await checkDeliverability(
      db,
      {
        email: 'contact@entreprise-reelle.fr',
        body_text: 'Bonjour',
        custom_hook_used: 'Votre chantier avenue Danielle Casanova a attiré mon attention.',
        is_first_email: true,
      },
      { resolveMx: offlineDnsMx }
    );
    expect(offlineCheck.valid).toBe(true);
    expect(offlineCheck.mxValid).toBeNull();
    expect(offlineCheck.warnings.some((w) => w.code === 'MX_LOOKUP_UNAVAILABLE')).toBe(true);
  });
});

describe('Générateur IA d’accroches personnalisées (Anthropic, Gemini, OpenAI mockés)', () => {
  it('génère une accroche propre via Anthropic, Gemini et OpenAI et teste la clé API', async () => {
    const anthropicFetch = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
      return new Response(
        JSON.stringify({
          content: [
            {
              type: 'text',
              text: '« J’ai vu vos réalisations de salles de bain à Ivry-sur-Seine sur votre site, notamment les chantiers de rénovation rapide. »',
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const hookAnthropic = await generateCustomHook(
      { provider: 'anthropic', model: 'claude-3-5-haiku-latest', apiKey: 'sk-ant-test' },
      { company_name: 'Plomberie Sud 94', city: 'Ivry-sur-Seine', niche: 'Plomberie' },
      anthropicFetch
    );
    expect(hookAnthropic).toContain('Ivry-sur-Seine');
    expect(hookAnthropic.startsWith('«')).toBe(false);

    const geminiFetch = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toContain(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent'
      );
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: "J'ai remarqué sur votre fiche locale que vous gérez beaucoup de dépannages urgents dans le Val-de-Marne.",
                  },
                ],
              },
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const hookGemini = await generateCustomHook(
      { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'AIza-test' },
      { company_name: 'Élec Express 94', city: 'Vitry-sur-Seine' },
      geminiFetch
    );
    expect(hookGemini).toContain('Val-de-Marne');

    const openaiFetch = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toBe('https://api.openai.com/v1/chat/completions');
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'OK' } }],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const keyCheck = await testAiKey(
      { provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-openai-test' },
      openaiFetch
    );
    expect(keyCheck).toEqual({ ok: true, error: null });
  });
});
