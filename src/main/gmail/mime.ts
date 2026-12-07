import crypto from 'node:crypto';

export function toBase64Url(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function decodeBase64UrlToUtf8(base64Url: string): string {
  if (!base64Url) return '';
  const normalized = base64Url.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function encodeMimeWordUtf8(text: string): string {
  const clean = sanitizeHeaderValue(text);
  if (clean.length === 0) return '';
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  const b64 = Buffer.from(clean, 'utf8').toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

function formatAddressHeader(rawAddress: string): string {
  const clean = sanitizeHeaderValue(rawAddress);
  const match = clean.match(/^(.+?)\s*<([^<>]+)>$/);
  if (!match) {
    return clean;
  }
  const rawName = match[1].trim().replace(/^["']+|["']+$/g, '').trim();
  const email = match[2].trim();
  if (!rawName) return `<${email}>`;
  if (/[^\x20-\x7E]/.test(rawName)) {
    return `${encodeMimeWordUtf8(rawName)} <${email}>`;
  }
  const escapedName = rawName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escapedName}" <${email}>`;
}

function normalizeMessageIdBracket(id: string): string {
  const clean = sanitizeHeaderValue(id);
  if (!clean) return clean;
  if (clean.startsWith('<') && clean.endsWith('>')) {
    return clean;
  }
  return `<${clean}>`;
}

function wrapBase64Lines(base64Str: string, lineLength = 76): string {
  if (!base64Str) return '';
  const lines: string[] = [];
  for (let i = 0; i < base64Str.length; i += lineLength) {
    lines.push(base64Str.slice(i, i + lineLength));
  }
  return lines.join('\r\n');
}

export interface BuildRfc2822Params {
  from: string;
  to: string;
  subject: string;
  bodyText: string;
  inReplyTo?: string | null;
  references?: string | null;
  messageId?: string;
}

export interface BuiltRfc2822Email {
  rawBase64Url: string;
  generatedMessageId: string;
  rawText: string;
}

export function buildRfc2822RawEmail(params: BuildRfc2822Params): BuiltRfc2822Email {
  const generatedMessageId = params.messageId?.trim()
    ? normalizeMessageIdBracket(params.messageId)
    : `<mailmap-${Date.now()}-${crypto.randomUUID()}@mailmap.local>`;

  const normalizedBody = (params.bodyText ?? '').replace(/\r?\n/g, '\r\n');
  const encodedBody = wrapBase64Lines(Buffer.from(normalizedBody, 'utf8').toString('base64'));

  const headers: string[] = [
    `From: ${formatAddressHeader(params.from)}`,
    `To: ${formatAddressHeader(params.to)}`,
    `Subject: ${encodeMimeWordUtf8(params.subject ?? '')}`,
    `Date: ${new Date().toUTCString()}`,
    `Message-ID: ${generatedMessageId}`,
  ];

  if (params.inReplyTo && params.inReplyTo.trim().length > 0) {
    headers.push(`In-Reply-To: ${normalizeMessageIdBracket(params.inReplyTo)}`);
  }

  if (params.references && params.references.trim().length > 0) {
    const formattedRefs = sanitizeHeaderValue(params.references)
      .split(/\s+/)
      .filter(Boolean)
      .map(normalizeMessageIdBracket)
      .join(' ');
    if (formattedRefs.length > 0) {
      headers.push(`References: ${formattedRefs}`);
    }
  }

  headers.push(
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64'
  );

  const rawText = `${headers.join('\r\n')}\r\n\r\n${encodedBody}`;
  const rawBase64Url = toBase64Url(rawText);

  return {
    rawBase64Url,
    generatedMessageId,
    rawText,
  };
}

function decodeHtmlEntities(html: string): string {
  return html
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isNaN(code) ? '' : String.fromCodePoint(code);
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isNaN(code) ? '' : String.fromCodePoint(code);
    });
}

function stripHtmlToPlainText(html: string): string {
  if (!html) return '';
  const withoutIgnoredBlocks = html
    .replace(/<head[\s\S]*?<\/head>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  const withLineBreaks = withoutIgnoredBlocks
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|blockquote|h[1-6]|section|article)>/gi, '\n');

  const strippedTags = withLineBreaks.replace(/<[^>]+>/g, '');
  const decoded = decodeHtmlEntities(strippedTags);

  return decoded
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface GmailPayloadLike {
  mimeType?: string;
  filename?: string;
  body?: {
    data?: string;
    attachmentId?: string;
  };
  parts?: GmailPayloadLike[];
}

function collectPartsByMime(
  node: GmailPayloadLike | null | undefined,
  plainChunks: string[],
  htmlChunks: string[]
): void {
  if (!node || typeof node !== 'object') return;

  const isAttachment = Boolean(node.filename && node.filename.length > 0 && node.body?.attachmentId);
  if (isAttachment) return;

  const mime = (node.mimeType ?? '').toLowerCase();

  if (Array.isArray(node.parts) && node.parts.length > 0) {
    for (const child of node.parts) {
      collectPartsByMime(child, plainChunks, htmlChunks);
    }
    return;
  }

  const rawData = node.body?.data;
  if (typeof rawData !== 'string' || rawData.length === 0) return;

  const decoded = decodeBase64UrlToUtf8(rawData);
  if (mime === 'text/plain' || mime === '') {
    plainChunks.push(decoded);
  } else if (mime === 'text/html') {
    htmlChunks.push(decoded);
  }
}

export function extractPlainTextFromGmailPayload(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';

  const plainChunks: string[] = [];
  const htmlChunks: string[] = [];
  collectPartsByMime(payload as GmailPayloadLike, plainChunks, htmlChunks);

  const joinedPlain = plainChunks
    .map((chunk) => chunk.replace(/\r\n/g, '\n').trim())
    .filter(Boolean)
    .join('\n\n');

  if (joinedPlain.length > 0) {
    return joinedPlain;
  }

  const joinedHtml = htmlChunks
    .map((chunk) => stripHtmlToPlainText(chunk))
    .filter(Boolean)
    .join('\n\n');

  return joinedHtml;
}

const BOUNCE_FROM_PATTERNS = [/\bmailer-daemon\b/i, /\bpostmaster\b/i];

const BOUNCE_TEXT_PATTERNS = [
  /mailer-daemon/i,
  /delivery status notification/i,
  /undelivered mail/i,
  /mail delivery failed/i,
  /mail delivery subsystem/i,
  /address not found/i,
  /adresse introuvable/i,
  /\b550[\s-]5\.1\.1\b/i,
  /\b550[\s-]5\.4\.1\b/i,
  /\b554[\s-]5\.7\.1\b/i,
  /recipient address rejected/i,
  /user unknown/i,
  /domain does not exist/i,
];

export function isBounceMessage(params: {
  from?: string;
  subject?: string;
  bodyText?: string;
  snippet?: string;
}): boolean {
  const from = params.from ?? '';
  for (const pattern of BOUNCE_FROM_PATTERNS) {
    if (pattern.test(from)) return true;
  }

  const combined = [params.from ?? '', params.subject ?? '', params.bodyText ?? '', params.snippet ?? ''].join(
    '\n'
  );
  for (const pattern of BOUNCE_TEXT_PATTERNS) {
    if (pattern.test(combined)) return true;
  }

  return false;
}
