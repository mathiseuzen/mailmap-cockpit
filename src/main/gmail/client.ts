import { extractPlainTextFromGmailPayload } from './mime';

const DEFAULT_GMAIL_BASE_URL = 'https://gmail.googleapis.com/gmail/v1/users/me';

export interface GmailClientOptions {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

export interface GmailParsedMessage {
  id: string;
  threadId: string;
  from: string;
  to: string;
  subject: string;
  date: string;
  messageIdHeader: string | null;
  inReplyToHeader: string | null;
  referencesHeader: string | null;
  snippet: string;
  bodyText: string;
  labelIds: string[];
}

interface RawGmailHeader {
  name?: string;
  value?: string;
}

interface RawGmailMessage {
  id?: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: {
    mimeType?: string;
    headers?: RawGmailHeader[];
    body?: { data?: string; attachmentId?: string };
    parts?: unknown[];
  };
}

function getHeader(headers: RawGmailHeader[] | undefined, targetName: string): string | null {
  if (!Array.isArray(headers)) return null;
  const lower = targetName.toLowerCase();
  const found = headers.find((h) => (h.name ?? '').toLowerCase() === lower);
  return found && typeof found.value === 'string' ? found.value : null;
}

function parseGmailMessageDate(raw: RawGmailMessage, dateHeader: string | null): string {
  if (raw.internalDate) {
    const epochMs = Number(raw.internalDate);
    if (Number.isFinite(epochMs) && epochMs > 0) {
      return new Date(epochMs).toISOString();
    }
  }
  if (dateHeader) {
    const parsed = Date.parse(dateHeader);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

export function parseRawGmailMessage(raw: RawGmailMessage): GmailParsedMessage {
  const headers = raw.payload?.headers;
  const dateHeader = getHeader(headers, 'Date');

  return {
    id: raw.id ?? '',
    threadId: raw.threadId ?? '',
    from: getHeader(headers, 'From') ?? '',
    to: getHeader(headers, 'To') ?? '',
    subject: getHeader(headers, 'Subject') ?? '',
    date: parseGmailMessageDate(raw, dateHeader),
    messageIdHeader: getHeader(headers, 'Message-ID') ?? getHeader(headers, 'Message-Id'),
    inReplyToHeader: getHeader(headers, 'In-Reply-To'),
    referencesHeader: getHeader(headers, 'References'),
    snippet: raw.snippet ?? '',
    bodyText: extractPlainTextFromGmailPayload(raw.payload),
    labelIds: Array.isArray(raw.labelIds) ? raw.labelIds : [],
  };
}

export class GmailClient {
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly baseUrl: string;
  private readonly labelIdCache = new Map<string, string>();

  constructor(
    optionsOrGetToken: GmailClientOptions | (() => Promise<string>),
    fetchImpl?: typeof fetch
  ) {
    if (typeof optionsOrGetToken === 'function') {
      this.getAccessToken = optionsOrGetToken;
      this.fetchImpl = fetchImpl ?? globalThis.fetch;
      this.baseUrl = DEFAULT_GMAIL_BASE_URL;
    } else {
      this.getAccessToken = optionsOrGetToken.getAccessToken;
      this.fetchImpl = optionsOrGetToken.fetchImpl ?? globalThis.fetch;
      this.baseUrl = (optionsOrGetToken.baseUrl ?? DEFAULT_GMAIL_BASE_URL).replace(/\/+$/, '');
    }
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const token = await this.getAccessToken();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
    };

    if (init?.headers) {
      const extra = init.headers as Record<string, string>;
      for (const [k, v] of Object.entries(extra)) {
        headers[k] = v;
      }
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (!res.ok) {
      let detail = '';
      try {
        const errBody = await res.text();
        detail = errBody ? ` — ${errBody.slice(0, 240)}` : '';
      } catch {
        // Ignorer erreur de lecture body
      }
      throw new Error(`Erreur API Gmail (${res.status} sur ${path})${detail}`);
    }

    if (res.status === 204) {
      return undefined as unknown as T;
    }

    return (await res.json()) as T;
  }

  async getProfile(): Promise<{ emailAddress: string }> {
    const data = await this.request<{ emailAddress?: string }>('/profile', {
      method: 'GET',
    });
    if (!data.emailAddress) {
      throw new Error('Profil Gmail invalide : emailAddress manquant.');
    }
    return { emailAddress: data.emailAddress };
  }

  async ensureLabel(name = 'Prospection/MailMap'): Promise<string> {
    const cacheKey = name.toLowerCase();
    const cached = this.labelIdCache.get(cacheKey);
    if (cached) return cached;

    const listData = await this.request<{ labels?: Array<{ id: string; name: string }> }>(
      '/labels',
      { method: 'GET' }
    );
    const existing = (listData.labels ?? []).find(
      (label) => label.name.toLowerCase() === cacheKey
    );
    if (existing) {
      this.labelIdCache.set(cacheKey, existing.id);
      return existing.id;
    }

    const created = await this.request<{ id: string; name: string }>('/labels', {
      method: 'POST',
      body: JSON.stringify({
        name,
        labelListVisibility: 'labelShow',
        messageListVisibility: 'show',
      }),
    });
    this.labelIdCache.set(cacheKey, created.id);
    return created.id;
  }

  async sendMessage(params: {
    rawBase64Url: string;
    threadId?: string | null;
  }): Promise<{ id: string; threadId: string }> {
    const payload: Record<string, string> = {
      raw: params.rawBase64Url,
    };
    if (params.threadId && params.threadId.trim().length > 0) {
      payload.threadId = params.threadId.trim();
    }

    const sent = await this.request<{ id: string; threadId: string }>('/messages/send', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    return {
      id: sent.id,
      threadId: sent.threadId,
    };
  }

  async getMessage(id: string): Promise<GmailParsedMessage> {
    const raw = await this.request<RawGmailMessage>(
      `/messages/${encodeURIComponent(id)}?format=full`,
      { method: 'GET' }
    );
    return parseRawGmailMessage(raw);
  }

  async getThread(threadId: string): Promise<GmailParsedMessage[]> {
    const raw = await this.request<{ id?: string; messages?: RawGmailMessage[] }>(
      `/threads/${encodeURIComponent(threadId)}?format=full`,
      { method: 'GET' }
    );
    const parsed = (raw.messages ?? []).map((msg) =>
      parseRawGmailMessage({
        ...msg,
        threadId: msg.threadId ?? raw.id ?? threadId,
      })
    );
    return parsed.sort((a, b) => a.date.localeCompare(b.date));
  }

  async listMessages(query: string, maxResults = 30): Promise<string[]> {
    const params = new URLSearchParams({
      q: query,
      maxResults: String(maxResults),
    });
    const data = await this.request<{ messages?: Array<{ id: string; threadId?: string }> }>(
      `/messages?${params.toString()}`,
      { method: 'GET' }
    );
    return (data.messages ?? []).map((m) => m.id).filter(Boolean);
  }

  async applyLabel(messageId: string, labelId: string): Promise<void> {
    await this.request(`/messages/${encodeURIComponent(messageId)}/modify`, {
      method: 'POST',
      body: JSON.stringify({
        addLabelIds: [labelId],
      }),
    });
  }
}
