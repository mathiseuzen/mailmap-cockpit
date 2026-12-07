// Validation pure des entrées IPC (aucune dépendance Electron, testable sous Vitest).
import type {
  AIProvider,
  AppSettings,
  CreateProspectInput,
  CsvImportRow,
  GenerateHookInput,
  GmailImportCandidate,
  OfferInput,
  ProspectStatus,
  ScheduleProfile,
  UpdateProspectInput,
} from '../shared/types';
import { isValidEmailSyntax } from './security/deliverability';

export const HARD_CAP_NEW = 15;
export const HARD_CAP_FOLLOWUPS = 10;

export const PROSPECT_STATUSES: readonly ProspectStatus[] = [
  'draft', 'scheduled', 'sent', 'followup_due', 'followed_up_1', 'followed_up_2',
  'replied', 'meeting', 'won', 'rejected', 'bounced', 'archived',
];
const PROFILES: readonly ScheduleProfile[] = ['artisan_terrain', 'bureau_pme'];
export const AI_PROVIDERS: readonly AIProvider[] = ['none', 'anthropic', 'gemini', 'openai'];

type Check = (value: unknown, name: string) => unknown;

function fail(name: string, why: string): never {
  throw new Error(`Champ « ${name} » invalide : ${why}.`);
}

export function id(value: unknown, name = 'id'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    fail(name, 'identifiant numérique attendu');
  }
  return value;
}

export function str(value: unknown, name: string, max = 500, min = 0): string {
  if (typeof value !== 'string') fail(name, 'texte attendu');
  if (value.length > max) fail(name, `${max} caractères maximum`);
  if (value.trim().length < min) fail(name, `${min} caractère(s) minimum`);
  return value;
}

export function bool(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') fail(name, 'booléen attendu');
  return value;
}

export function num(value: unknown, name: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    fail(name, `nombre entre ${min} et ${max} attendu`);
  }
  return value;
}

const int = (value: unknown, name: string, min: number, max: number): number => {
  const n = num(value, name, min, max);
  return Number.isInteger(n) ? n : fail(name, 'nombre entier attendu');
};

export function oneOf<T extends string>(value: unknown, name: string, allowed: readonly T[]): T {
  if (!allowed.includes(value as T)) fail(name, 'valeur non autorisée');
  return value as T;
}

export function email(value: unknown, name = 'email'): string {
  const clean = str(value, name, 254).trim().toLowerCase();
  if (!isValidEmailSyntax(clean)) fail(name, 'adresse email invalide');
  return clean;
}

export function isoDate(value: unknown, name: string): string {
  const ms = Date.parse(str(value, name, 40));
  if (Number.isNaN(ms)) fail(name, 'date invalide');
  return new Date(ms).toISOString();
}

export function httpUrl(value: unknown): string {
  let url: URL;
  try {
    url = new URL(str(value, 'url', 2048));
  } catch {
    fail('url', 'adresse web invalide');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    fail('url', 'seuls http:// et https:// sont autorisés');
  }
  return url.toString();
}

function obj(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(name, 'objet attendu');
  return value as Record<string, unknown>;
}

export function list<T>(value: unknown, name: string, max: number, item: (v: unknown) => T): T[] {
  if (!Array.isArray(value) || value.length > max) fail(name, `liste de ${max} éléments maximum`);
  return value.map(item);
}

/** Ne garde que les clés décrites ; les clés absentes restent absentes. */
function pick(value: unknown, name: string, shape: Record<string, Check>, partial: boolean) {
  const source = obj(value, name);
  const out: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(shape)) {
    if (source[key] === undefined && (partial || key in OPTIONAL)) continue;
    out[key] = check(source[key], key);
  }
  return out;
}

const text = (max: number, min = 0): Check => (v, n) => str(v, n, max, min);
const nullable = (check: Check): Check => (v, n) => (v === null ? null : check(v, n));

const PROSPECT_SHAPE: Record<string, Check> = {
  company_name: text(200, 1),
  contact_name: nullable(text(200)),
  contact_role: nullable(text(200)),
  email,
  phone: nullable(text(60)),
  website: nullable(text(500)),
  niche: nullable(text(200)),
  schedule_profile: (v, n) => oneOf(v, n, PROFILES),
  address_full: nullable(text(500)),
  city: nullable(text(200)),
  postal_code: nullable(text(20)),
  latitude: nullable((v, n) => num(v, n, -90, 90)),
  longitude: nullable((v, n) => num(v, n, -180, 180)),
  geocode_precision: (v, n) => oneOf(v, n, ['exact_street', 'city_center', 'unknown']),
  siret: nullable(text(20)),
  offer_id: nullable(id),
  notes: nullable(text(20_000)),
  source: (v, n) =>
    oneOf(v, n, ['manual', 'gmail_import', 'sheet_csv_import', 'map_discovery', 'demo']),
};

// Champs facultatifs à la création
const OPTIONAL: Record<string, true> = Object.fromEntries(
  Object.keys(PROSPECT_SHAPE)
    .filter((k) => k !== 'company_name' && k !== 'email')
    .map((k) => [k, true as const])
);

export const createProspectInput = (v: unknown) =>
  pick(v, 'prospect', PROSPECT_SHAPE, false) as unknown as CreateProspectInput;

export function updateProspectInput(v: unknown): UpdateProspectInput {
  const { source: _source, ...shape } = PROSPECT_SHAPE;
  return pick(v, 'prospect', shape, true) as UpdateProspectInput;
}

const OFFER_SHAPE: Record<string, Check> = {
  name: text(200, 1),
  target_niche: text(200),
  default_schedule_profile: (v, n) => oneOf(v, n, PROFILES),
  subject_template: text(300, 1),
  body_template: text(20_000, 1),
  followup_1_template: text(20_000),
  followup_2_template: text(20_000),
};

export const offerInput = (v: unknown) => pick(v, 'offre', OFFER_SHAPE, false) as unknown as OfferInput;
export const offerPatch = (v: unknown) => pick(v, 'offre', OFFER_SHAPE, true) as Partial<OfferInput>;

const SETTINGS_SHAPE: Record<keyof AppSettings, Check> = {
  home_label: text(200),
  home_latitude: (v, n) => num(v, n, -90, 90),
  home_longitude: (v, n) => num(v, n, -180, 180),
  // Hard cap anti-spam : les réglages ne peuvent que le baisser.
  max_new_per_day: (v, n) => int(v, n, 0, HARD_CAP_NEW),
  max_followups_per_day: (v, n) => int(v, n, 0, HARD_CAP_FOLLOWUPS),
  global_pause: bool,
  dry_run: bool,
  signature_text: text(5000),
  video_ps_text: text(5000),
  auto_sync_interval_minutes: (v, n) => int(v, n, 1, 1440),
  minimize_to_tray: bool,
  launch_at_startup: bool,
  followup_1_business_days: (v, n) => int(v, n, 1, 90),
  followup_2_business_days: (v, n) => int(v, n, 1, 180),
};

export const settingsPatch = (v: unknown) =>
  pick(v, 'réglages', SETTINGS_SHAPE, true) as Partial<AppSettings>;

export function csvRow(value: unknown): CsvImportRow {
  const r = obj(value, 'ligne CSV');
  const opt = (key: string, max = 500) => (r[key] == null ? null : str(r[key], key, max));
  return {
    rowIndex: num(r.rowIndex, 'rowIndex', 0, 1_000_000),
    company_name: str(r.company_name, 'company_name', 500),
    contact_name: opt('contact_name'),
    // Une adresse invalide est ignorée par commitCsvRows, pas besoin de rejeter tout le lot.
    email: str(r.email, 'email', 500),
    city: opt('city'),
    address_full: opt('address_full', 1000),
    postal_code: opt('postal_code'),
    niche: opt('niche'),
    phone: opt('phone'),
    website: opt('website', 1000),
    status: oneOf(r.status, 'status', PROSPECT_STATUSES),
    notes: opt('notes', 20_000),
    duplicateInDb: bool(r.duplicateInDb, 'duplicateInDb'),
  };
}

export function gmailCandidate(value: unknown): GmailImportCandidate {
  const c = obj(value, 'fil Gmail');
  return {
    gmail_thread_id: str(c.gmail_thread_id, 'gmail_thread_id', 200, 1),
    gmail_message_id: str(c.gmail_message_id, 'gmail_message_id', 200, 1),
    recipient_email: str(c.recipient_email, 'recipient_email', 320, 3),
    recipient_name: c.recipient_name == null ? null : str(c.recipient_name, 'recipient_name', 500),
    subject: str(c.subject, 'subject', 2000),
    body_text: str(c.body_text, 'body_text', 500_000),
    sent_at: isoDate(c.sent_at, 'sent_at'),
    has_reply: bool(c.has_reply, 'has_reply'),
    is_bounced: bool(c.is_bounced, 'is_bounced'),
    already_in_db: bool(c.already_in_db, 'already_in_db'),
  };
}

export function hookInput(value: unknown): GenerateHookInput {
  const h = obj(value, 'accroche');
  const out: Record<string, string | null> = {
    company_name: str(h.company_name, 'company_name', 200, 1),
  };
  for (const key of ['contact_name', 'niche', 'city', 'website', 'notes', 'offer_name']) {
    out[key] = h[key] == null ? null : str(h[key], key, 5000);
  }
  return out as unknown as GenerateHookInput;
}

/** CARTO ne documente aucun format : on refuse seulement le vide, les blancs et les longueurs absurdes. */
export function cartoKey(value: unknown): string {
  const key = str(value, 'clé CARTO', 500, 6);
  if (/\s/.test(key)) fail('clé CARTO', 'ni espace ni retour à la ligne');
  return key;
}

/** Retire tout secret d'un message d'erreur avant de le renvoyer au renderer. */
export function redact(message: string, secrets: ReadonlyArray<string | null> = []): string {
  let out = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 6) out = out.split(secret).join('••••');
  }
  return out
    .replace(/([?&]key=)[^&\s"']+/gi, '$1••••')
    .replace(/Bearer\s+[\w.~+/=-]+/gi, 'Bearer ••••')
    .replace(/\b(sk-[\w-]{8,}|AIza[\w-]{20,}|ya29\.[\w-]+|GOCSPX-[\w-]+)/g, '••••')
    .slice(0, 500);
}
