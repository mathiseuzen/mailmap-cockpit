import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as electron from 'electron';
import { SecretVault, VAULT_KEYS } from '../security/vault';
import { toBase64Url } from './mime';

export const GMAIL_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.compose',
] as const;

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const GMAIL_PROFILE_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/profile';
const TOKEN_REFRESH_MARGIN_MS = 60_000;

export function parseGoogleCredentialsJson(rawJson: string): {
  clientId: string;
  clientSecret: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Fichier credentials.json invalide (JSON mal formé).');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Contenu credentials.json invalide.');
  }

  const root = parsed as Record<string, unknown>;
  const container =
    (root.installed && typeof root.installed === 'object'
      ? (root.installed as Record<string, unknown>)
      : null) ??
    (root.web && typeof root.web === 'object' ? (root.web as Record<string, unknown>) : null) ??
    root;

  const clientIdRaw = container.client_id ?? container.clientId;
  const clientSecretRaw = container.client_secret ?? container.clientSecret;

  const clientId = typeof clientIdRaw === 'string' ? clientIdRaw.trim() : '';
  const clientSecret = typeof clientSecretRaw === 'string' ? clientSecretRaw.trim() : '';

  if (!clientId || !clientSecret) {
    throw new Error(
      'Identifiants OAuth Google incomplets : client_id et client_secret sont requis dans installed ou web.'
    );
  }

  return { clientId, clientSecret };
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = toBase64Url(crypto.randomBytes(48));
  const challengeHash = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest();
  const codeChallenge = toBase64Url(challengeHash);
  return { codeVerifier, codeChallenge };
}

export function generateOAuthState(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function isValidOAuthState(expectedState: string, receivedState: string | null): boolean {
  if (!expectedState || !receivedState) return false;
  const expectedBuf = Buffer.from(expectedState, 'utf8');
  const receivedBuf = Buffer.from(receivedState, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

export function buildGoogleAuthUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: readonly string[];
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', (params.scopes ?? GMAIL_OAUTH_SCOPES).join(' '));
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');
  url.searchParams.set('state', params.state);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

function renderOAuthHtmlPage(params: { success: boolean; title: string; message: string }): string {
  const accent = params.success ? '#10b981' : '#ef4444';
  const badge = params.success ? '✓' : '✕';
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${params.title} — MailMap Prospection</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0f172a;
      color: #f8fafc;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    .card {
      max-width: 480px;
      padding: 32px;
      border-radius: 16px;
      background: #1e293b;
      border: 1px solid #334155;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.35);
      text-align: center;
    }
    .icon {
      width: 56px;
      height: 56px;
      margin: 0 auto 18px;
      border-radius: 50%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 26px;
      font-weight: 700;
      background: ${accent}22;
      color: ${accent};
      border: 1px solid ${accent}55;
    }
    h1 {
      margin: 0 0 12px;
      font-size: 20px;
      line-height: 1.4;
    }
    p {
      margin: 0;
      color: #cbd5e1;
      font-size: 15px;
      line-height: 1.6;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${badge}</div>
    <h1>${params.title}</h1>
    <p>${params.message}</p>
  </div>
</body>
</html>`;
}

async function defaultOpenExternalUrl(url: string): Promise<void> {
  const mod = electron as unknown as { shell?: { openExternal?: (target: string) => Promise<void> } } | string | null;
  if (mod && typeof mod === 'object' && mod.shell && typeof mod.shell.openExternal === 'function') {
    await mod.shell.openExternal(url);
    return;
  }
  throw new Error('Aucun navigateur disponible hors Electron (fournir openUrl dans GmailOAuthManager).');
}

export interface GmailOAuthManagerOptions {
  fetchImpl?: typeof fetch;
  openUrl?: (url: string) => Promise<void> | void;
  timeoutMs?: number;
}

export interface OAuthConnectResult {
  emailAddress: string;
  accessToken: string;
}

interface GoogleTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

export class GmailOAuthManager {
  private readonly vault: SecretVault;
  private readonly fetchImpl: typeof fetch;
  private readonly openUrlFn: (url: string) => Promise<void> | void;
  private readonly timeoutMs: number;
  private refreshInFlight: Promise<string> | null = null;

  constructor(vault: SecretVault, options?: GmailOAuthManagerOptions) {
    this.vault = vault;
    this.fetchImpl = options?.fetchImpl ?? globalThis.fetch;
    this.openUrlFn = options?.openUrl ?? defaultOpenExternalUrl;
    this.timeoutMs = options?.timeoutMs ?? 180_000;
  }

  saveClientConfig(clientId: string, clientSecret: string): void {
    const cleanId = clientId.trim();
    const cleanSecret = clientSecret.trim();
    if (!cleanId || !cleanSecret) {
      throw new Error('Le Client ID et le Client Secret Google sont obligatoires.');
    }
    this.vault.setSecret(VAULT_KEYS.GMAIL_CLIENT_ID, cleanId);
    this.vault.setSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET, cleanSecret);
  }

  importCredentialsJson(rawJson: string): { clientId: string; clientSecret: string } {
    const parsed = parseGoogleCredentialsJson(rawJson);
    this.saveClientConfig(parsed.clientId, parsed.clientSecret);
    return parsed;
  }

  hasClientConfig(): boolean {
    return (
      this.vault.hasSecret(VAULT_KEYS.GMAIL_CLIENT_ID) &&
      this.vault.hasSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET)
    );
  }

  isConnected(): boolean {
    return (
      this.vault.hasSecret(VAULT_KEYS.GMAIL_REFRESH_TOKEN) ||
      this.vault.hasSecret(VAULT_KEYS.GMAIL_ACCESS_TOKEN)
    );
  }

  getConnectedEmail(): string | null {
    return this.vault.getSecret(VAULT_KEYS.GMAIL_EMAIL_ADDRESS);
  }

  getClientIdMasked(): string | null {
    return this.vault.maskSecret(this.vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_ID));
  }

  disconnect(): void {
    this.vault.deleteSecret(VAULT_KEYS.GMAIL_REFRESH_TOKEN);
    this.vault.deleteSecret(VAULT_KEYS.GMAIL_ACCESS_TOKEN);
    this.vault.deleteSecret(VAULT_KEYS.GMAIL_TOKEN_EXPIRY);
    this.vault.deleteSecret(VAULT_KEYS.GMAIL_EMAIL_ADDRESS);
  }

  async startOAuth(overrideOptions?: Partial<GmailOAuthManagerOptions>): Promise<OAuthConnectResult> {
    const clientId = this.vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_ID);
    const clientSecret = this.vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET);
    if (!clientId || !clientSecret) {
      throw new Error(
        'Veuillez d’abord configurer votre Client ID / Client Secret Google (ou importer credentials.json).'
      );
    }

    const fetchFn = overrideOptions?.fetchImpl ?? this.fetchImpl;
    const openUrl = overrideOptions?.openUrl ?? this.openUrlFn;
    const timeoutMs = overrideOptions?.timeoutMs ?? this.timeoutMs;

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const expectedState = generateOAuthState();

    return new Promise<OAuthConnectResult>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;

      const server = http.createServer();

      const cleanup = () => {
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        try {
          server.close();
          server.closeAllConnections?.();
        } catch {
          // Serveur déjà fermé
        }
      };

      const rejectOnce = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const resolveOnce = (result: OAuthConnectResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      server.on('request', async (req, res) => {
        try {
          const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');

          if (reqUrl.pathname === '/favicon.ico') {
            res.writeHead(404, { Connection: 'close' });
            res.end();
            return;
          }

          if (reqUrl.pathname !== '/oauth2callback') {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
            res.end('Route OAuth inconnue');
            return;
          }

          const oauthError = reqUrl.searchParams.get('error');
          if (oauthError) {
            const html = renderOAuthHtmlPage({
              success: false,
              title: 'Connexion Gmail annulée ou refusée',
              message: `Google a renvoyé l’erreur : ${oauthError}. Vous pouvez fermer cet onglet.`,
            });
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
            res.end(html);
            rejectOnce(new Error(`Autorisation Google OAuth refusée (${oauthError}).`));
            return;
          }

          const receivedState = reqUrl.searchParams.get('state');
          if (!isValidOAuthState(expectedState, receivedState)) {
            const html = renderOAuthHtmlPage({
              success: false,
              title: 'Erreur de sécurité OAuth2',
              message:
                'Validation du jeton anti-CSRF (state) échouée. Veuillez relancer la connexion depuis MailMap Prospection.',
            });
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
            res.end(html);
            rejectOnce(new Error('Validation OAuth2 échouée : paramètre state CSRF invalide.'));
            return;
          }

          const code = reqUrl.searchParams.get('code');
          if (!code || code.trim().length === 0) {
            const html = renderOAuthHtmlPage({
              success: false,
              title: 'Code OAuth2 manquant',
              message: 'Aucun code d’autorisation reçu depuis Google.',
            });
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
            res.end(html);
            rejectOnce(new Error('Code OAuth2 manquant sur le callback local.'));
            return;
          }

          const addr = server.address() as AddressInfo;
          const redirectUri = `http://127.0.0.1:${addr.port}/oauth2callback`;

          const tokenBody = new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            code,
            code_verifier: codeVerifier,
            grant_type: 'authorization_code',
            redirect_uri: redirectUri,
          });

          const tokenRes = await fetchFn(GOOGLE_TOKEN_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: tokenBody.toString(),
          });

          const tokenData = (await tokenRes.json()) as GoogleTokenResponse;
          if (!tokenRes.ok || !tokenData.access_token) {
            const reason =
              tokenData.error_description || tokenData.error || `HTTP ${tokenRes.status}`;
            throw new Error(`Échec de l’échange du code OAuth2 Google : ${reason}`);
          }

          const accessToken = tokenData.access_token;
          const expiresInSec = Number(tokenData.expires_in ?? 3600);
          const expiryEpochMs = Date.now() + expiresInSec * 1000;

          this.vault.setSecret(VAULT_KEYS.GMAIL_ACCESS_TOKEN, accessToken);
          this.vault.setSecret(VAULT_KEYS.GMAIL_TOKEN_EXPIRY, String(expiryEpochMs));
          if (tokenData.refresh_token) {
            this.vault.setSecret(VAULT_KEYS.GMAIL_REFRESH_TOKEN, tokenData.refresh_token);
          }

          const profileRes = await fetchFn(GMAIL_PROFILE_ENDPOINT, {
            method: 'GET',
            headers: { Authorization: `Bearer ${accessToken}` },
          });

          if (!profileRes.ok) {
            throw new Error(
              `Impossible de lire le profil Gmail après connexion (HTTP ${profileRes.status}).`
            );
          }

          const profileJson = (await profileRes.json()) as { emailAddress?: string };
          const emailAddress = (profileJson.emailAddress ?? '').trim();
          if (!emailAddress) {
            throw new Error('Adresse email absente de la réponse users/me/profile.');
          }

          this.vault.setSecret(VAULT_KEYS.GMAIL_EMAIL_ADDRESS, emailAddress);

          const successHtml = renderOAuthHtmlPage({
            success: true,
            title: 'Connexion Gmail réussie',
            message:
              'Connexion Gmail réussie — vous pouvez fermer cet onglet et revenir dans MailMap Prospection',
          });
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
          res.end(successHtml);

          resolveOnce({ emailAddress, accessToken });
        } catch (err) {
          const errorObj = err instanceof Error ? err : new Error(String(err));
          if (!res.headersSent) {
            const errHtml = renderOAuthHtmlPage({
              success: false,
              title: 'Échec de connexion Gmail',
              message: errorObj.message,
            });
            res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
            res.end(errHtml);
          }
          rejectOnce(errorObj);
        }
      });

      server.on('error', (err) => {
        rejectOnce(err instanceof Error ? err : new Error(String(err)));
      });

      server.listen(0, '127.0.0.1', () => {
        const address = server.address() as AddressInfo | null;
        if (!address) {
          rejectOnce(new Error('Impossible d’ouvrir le serveur local OAuth2 sur 127.0.0.1.'));
          return;
        }

        timer = setTimeout(() => {
          rejectOnce(new Error('Délai de connexion OAuth2 Gmail dépassé.'));
        }, timeoutMs);

        const redirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;
        const authUrl = buildGoogleAuthUrl({
          clientId,
          redirectUri,
          state: expectedState,
          codeChallenge,
        });

        Promise.resolve(openUrl(authUrl)).catch((err) => {
          rejectOnce(err instanceof Error ? err : new Error(String(err)));
        });
      });
    });
  }

  async startOAuthFlow(overrideOptions?: Partial<GmailOAuthManagerOptions>): Promise<OAuthConnectResult> {
    return this.startOAuth(overrideOptions);
  }

  async getValidAccessToken(): Promise<string> {
    const currentAccess = this.vault.getSecret(VAULT_KEYS.GMAIL_ACCESS_TOKEN);
    const expiryRaw = this.vault.getSecret(VAULT_KEYS.GMAIL_TOKEN_EXPIRY);
    const expiryMs = expiryRaw ? Number(expiryRaw) : 0;

    if (
      currentAccess &&
      Number.isFinite(expiryMs) &&
      expiryMs - Date.now() >= TOKEN_REFRESH_MARGIN_MS
    ) {
      return currentAccess;
    }

    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }

    this.refreshInFlight = this.refreshAccessToken().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async refreshAccessToken(): Promise<string> {
    const refreshToken = this.vault.getSecret(VAULT_KEYS.GMAIL_REFRESH_TOKEN);
    const clientId = this.vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_ID);
    const clientSecret = this.vault.getSecret(VAULT_KEYS.GMAIL_CLIENT_SECRET);

    if (!refreshToken) {
      throw new Error(
        'Session Gmail expirée ou non connectée (refresh_token absent). Veuillez reconnecter votre compte Gmail.'
      );
    }
    if (!clientId || !clientSecret) {
      throw new Error('Identifiants OAuth Google manquants dans le coffre local.');
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const response = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const data = (await response.json()) as GoogleTokenResponse;
    if (!response.ok || !data.access_token) {
      const reason = data.error_description || data.error || `HTTP ${response.status}`;
      throw new Error(`Impossible de rafraîchir le jeton Gmail : ${reason}`);
    }

    const expiresInSec = Number(data.expires_in ?? 3600);
    const nextExpiryMs = Date.now() + expiresInSec * 1000;

    this.vault.setSecret(VAULT_KEYS.GMAIL_ACCESS_TOKEN, data.access_token);
    this.vault.setSecret(VAULT_KEYS.GMAIL_TOKEN_EXPIRY, String(nextExpiryMs));
    if (data.refresh_token) {
      this.vault.setSecret(VAULT_KEYS.GMAIL_REFRESH_TOKEN, data.refresh_token);
    }

    return data.access_token;
  }
}
