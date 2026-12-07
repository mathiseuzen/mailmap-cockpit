import { DatabaseSync } from 'node:sqlite';
import type {
  AppSettings,
  CreateProspectInput,
  GeocodingCacheEntry,
  MessageRecord,
  Offer,
  OfferInput,
  Prospect,
  ProspectDetail,
  ProspectStatus,
  ProspectWithSummary,
  QueuedMessageView,
  QuotaStatus,
  LabStatsResponse,
  OfferStats,
  NicheStats,
  UpdateProspectInput,
  ScheduleProfile,
  MessageState,
  SequenceStep,
} from '../../shared/types';
import { SCHEMA_SQL } from './schema';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  home_label: 'Ivry-sur-Seine (Domicile)',
  home_latitude: 48.8139,
  home_longitude: 2.3849,
  max_new_per_day: 15,
  max_followups_per_day: 10,
  global_pause: false,
  dry_run: true,
  signature_text: 'Mathis Euzen — Ivry-sur-Seine\nAutomatisation & logiciels sur mesure',
  video_ps_text: '',
  auto_sync_interval_minutes: 5,
  minimize_to_tray: true,
  launch_at_startup: false,
  followup_1_business_days: 4,
  followup_2_business_days: 10,
};

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

export class MailMapDB {
  public readonly raw: DatabaseSync;
  public readonly filePath: string;

  constructor(dbPath: string) {
    this.filePath = dbPath;
    this.raw = new DatabaseSync(dbPath);
    if (dbPath !== ':memory:') {
      this.raw.exec('PRAGMA journal_mode = WAL;');
    }
    this.raw.exec('PRAGMA foreign_keys = ON;');
    this.raw.exec('PRAGMA busy_timeout = 5000;');
    this.raw.exec(SCHEMA_SQL);
    this.ensureDefaultSettings();
  }

  close(): void {
    this.raw.close();
  }

  private ensureDefaultSettings(): void {
    const stmt = this.raw.prepare(
      'INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)'
    );
    stmt.run('config', JSON.stringify(DEFAULT_APP_SETTINGS));
  }

  getSettings(): AppSettings {
    const row = this.raw
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get('config') as { value: string } | undefined;
    if (!row) return { ...DEFAULT_APP_SETTINGS };
    try {
      return { ...DEFAULT_APP_SETTINGS, ...JSON.parse(row.value) };
    } catch {
      return { ...DEFAULT_APP_SETTINGS };
    }
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const next = { ...this.getSettings(), ...patch };
    this.raw
      .prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)')
      .run('config', JSON.stringify(next));
    return next;
  }

  getRawSetting(key: string): string | null {
    const row = this.raw
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setRawSetting(key: string, value: string): void {
    this.raw
      .prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)')
      .run(key, value);
  }

  deleteRawSetting(key: string): void {
    this.raw.prepare('DELETE FROM app_settings WHERE key = ?').run(key);
  }

  // -------------------- OFFERS --------------------
  listOffers(): Offer[] {
    return this.raw
      .prepare('SELECT * FROM offers ORDER BY id ASC')
      .all() as unknown as Offer[];
  }

  getOfferById(id: number): Offer | null {
    const row = this.raw
      .prepare('SELECT * FROM offers WHERE id = ?')
      .get(id) as unknown as Offer | undefined;
    return row ?? null;
  }

  createOffer(input: OfferInput): Offer {
    const info = this.raw
      .prepare(
        `INSERT INTO offers (
          name, target_niche, default_schedule_profile,
          subject_template, body_template, followup_1_template, followup_2_template
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.name,
        input.target_niche,
        input.default_schedule_profile,
        input.subject_template,
        input.body_template,
        input.followup_1_template,
        input.followup_2_template
      );
    return this.getOfferById(Number(info.lastInsertRowid))!;
  }

  updateOffer(id: number, patch: Partial<OfferInput>): Offer {
    const current = this.getOfferById(id);
    if (!current) {
      throw new Error(`Offre #${id} introuvable`);
    }
    const merged = { ...current, ...patch };
    this.raw
      .prepare(
        `UPDATE offers SET
          name = ?, target_niche = ?, default_schedule_profile = ?,
          subject_template = ?, body_template = ?,
          followup_1_template = ?, followup_2_template = ?
         WHERE id = ?`
      )
      .run(
        merged.name,
        merged.target_niche,
        merged.default_schedule_profile,
        merged.subject_template,
        merged.body_template,
        merged.followup_1_template,
        merged.followup_2_template,
        id
      );
    return this.getOfferById(id)!;
  }

  deleteOffer(id: number): void {
    this.raw.prepare('DELETE FROM offers WHERE id = ?').run(id);
  }

  // -------------------- PROSPECTS --------------------
  listProspects(): ProspectWithSummary[] {
    const settings = this.getSettings();
    const rows = this.raw
      .prepare(
        `SELECT
          p.*,
          o.name AS offer_name,
          (SELECT m.subject FROM messages m WHERE m.prospect_id = p.id ORDER BY COALESCE(m.sent_or_received_at, m.scheduled_for, m.created_at) DESC, m.id DESC LIMIT 1) AS last_subject,
          (SELECT SUBSTR(m.body_text, 1, 140) FROM messages m WHERE m.prospect_id = p.id ORDER BY COALESCE(m.sent_or_received_at, m.scheduled_for, m.created_at) DESC, m.id DESC LIMIT 1) AS last_body_preview,
          (SELECT m.scheduled_for FROM messages m WHERE m.prospect_id = p.id AND m.state = 'queued' ORDER BY m.scheduled_for ASC LIMIT 1) AS next_scheduled_for,
          (SELECT m.sequence_step FROM messages m WHERE m.prospect_id = p.id AND m.state = 'queued' ORDER BY m.scheduled_for ASC LIMIT 1) AS next_scheduled_step,
          (SELECT COUNT(*) FROM messages m WHERE m.prospect_id = p.id) AS message_count
         FROM prospects p
         LEFT JOIN offers o ON o.id = p.offer_id
         ORDER BY
           CASE p.status
             WHEN 'replied' THEN 1
             WHEN 'followup_due' THEN 2
             WHEN 'meeting' THEN 3
             WHEN 'scheduled' THEN 4
             WHEN 'sent' THEN 5
             WHEN 'followed_up_1' THEN 6
             WHEN 'followed_up_2' THEN 7
             WHEN 'draft' THEN 8
             WHEN 'won' THEN 9
             WHEN 'bounced' THEN 10
             WHEN 'rejected' THEN 11
             ELSE 12
           END ASC,
           p.updated_at DESC,
           p.id DESC`
      )
      .all() as unknown as Array<Omit<ProspectWithSummary, 'distance_km'>>;

    return rows.map((row) => ({
      ...row,
      distance_km:
        row.latitude != null && row.longitude != null
          ? haversineKm(settings.home_latitude, settings.home_longitude, row.latitude, row.longitude)
          : null,
    }));
  }

  getProspectById(id: number): Prospect | null {
    const row = this.raw
      .prepare('SELECT * FROM prospects WHERE id = ?')
      .get(id) as unknown as Prospect | undefined;
    return row ?? null;
  }

  getProspectByEmail(email: string): Prospect | null {
    const row = this.raw
      .prepare('SELECT * FROM prospects WHERE email = ? COLLATE NOCASE')
      .get(email.trim()) as unknown as Prospect | undefined;
    return row ?? null;
  }

  getProspectByThreadId(threadId: string): Prospect | null {
    const row = this.raw
      .prepare('SELECT * FROM prospects WHERE gmail_thread_id = ?')
      .get(threadId) as unknown as Prospect | undefined;
    return row ?? null;
  }

  getProspectDetail(id: number): ProspectDetail | null {
    const all = this.listProspects();
    const prospect = all.find((p) => p.id === id);
    if (!prospect) return null;
    const offer = prospect.offer_id ? this.getOfferById(prospect.offer_id) : null;
    const messages = this.listMessagesForProspect(id);
    return { prospect, offer, messages };
  }

  createProspect(input: CreateProspectInput): Prospect {
    const cleanEmail = input.email.trim().toLowerCase();
    const existing = this.getProspectByEmail(cleanEmail);
    if (existing) {
      throw new Error(`Un prospect avec l'email "${cleanEmail}" existe déjà (#${existing.id} — ${existing.company_name}).`);
    }
    const now = new Date().toISOString();
    const info = this.raw
      .prepare(
        `INSERT INTO prospects (
          company_name, contact_name, contact_role, email, phone, website,
          niche, schedule_profile, address_full, city, postal_code,
          latitude, longitude, geocode_precision, siret, status, offer_id,
          notes, source, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`
      )
      .run(
        input.company_name.trim(),
        input.contact_name ?? null,
        input.contact_role ?? null,
        cleanEmail,
        input.phone ?? null,
        input.website ?? null,
        input.niche ?? null,
        input.schedule_profile ?? 'artisan_terrain',
        input.address_full ?? null,
        input.city ?? null,
        input.postal_code ?? null,
        input.latitude ?? null,
        input.longitude ?? null,
        input.geocode_precision ?? (input.latitude != null ? 'exact_street' : 'unknown'),
        input.siret ?? null,
        input.offer_id ?? null,
        input.notes ?? null,
        input.source ?? 'manual',
        now,
        now
      );
    return this.getProspectById(Number(info.lastInsertRowid))!;
  }

  updateProspect(id: number, patch: UpdateProspectInput): Prospect {
    const current = this.getProspectById(id);
    if (!current) throw new Error(`Prospect #${id} introuvable`);
    const merged = { ...current, ...patch };
    const now = new Date().toISOString();
    this.raw
      .prepare(
        `UPDATE prospects SET
          company_name = ?, contact_name = ?, contact_role = ?, email = ?,
          phone = ?, website = ?, niche = ?, schedule_profile = ?,
          address_full = ?, city = ?, postal_code = ?,
          latitude = ?, longitude = ?, geocode_precision = ?,
          siret = ?, offer_id = ?, notes = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        merged.company_name,
        merged.contact_name,
        merged.contact_role,
        merged.email.trim().toLowerCase(),
        merged.phone,
        merged.website,
        merged.niche,
        merged.schedule_profile,
        merged.address_full,
        merged.city,
        merged.postal_code,
        merged.latitude,
        merged.longitude,
        merged.geocode_precision,
        merged.siret,
        merged.offer_id,
        merged.notes,
        now,
        id
      );
    return this.getProspectById(id)!;
  }

  updateProspectNotes(id: number, notes: string): Prospect {
    const now = new Date().toISOString();
    this.raw
      .prepare('UPDATE prospects SET notes = ?, updated_at = ? WHERE id = ?')
      .run(notes, now, id);
    const updated = this.getProspectById(id);
    if (!updated) throw new Error(`Prospect #${id} introuvable`);
    return updated;
  }

  setProspectStatus(
    id: number,
    status: ProspectStatus,
    extra?: {
      gmail_thread_id?: string | null;
      last_contacted_at?: string | null;
      next_followup_due_at?: string | null;
      replied_at?: string | null;
    }
  ): Prospect {
    const current = this.getProspectById(id);
    if (!current) throw new Error(`Prospect #${id} introuvable`);
    const now = new Date().toISOString();
    this.raw
      .prepare(
        `UPDATE prospects SET
          status = ?,
          gmail_thread_id = ?,
          last_contacted_at = ?,
          next_followup_due_at = ?,
          replied_at = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        status,
        extra?.gmail_thread_id !== undefined ? extra.gmail_thread_id : current.gmail_thread_id,
        extra?.last_contacted_at !== undefined ? extra.last_contacted_at : current.last_contacted_at,
        extra?.next_followup_due_at !== undefined
          ? extra.next_followup_due_at
          : current.next_followup_due_at,
        extra?.replied_at !== undefined ? extra.replied_at : current.replied_at,
        now,
        id
      );
    return this.getProspectById(id)!;
  }

  setProspectMxStatus(id: number, mxValid: number): void {
    this.raw
      .prepare('UPDATE prospects SET email_mx_valid = ?, updated_at = ? WHERE id = ?')
      .run(mxValid, new Date().toISOString(), id);
  }

  deleteProspect(id: number): void {
    this.raw.prepare('DELETE FROM prospects WHERE id = ?').run(id);
  }

  // -------------------- MESSAGES --------------------
  listMessagesForProspect(prospectId: number): MessageRecord[] {
    return this.raw
      .prepare(
        `SELECT * FROM messages
         WHERE prospect_id = ?
         ORDER BY COALESCE(sent_or_received_at, scheduled_for, created_at) ASC, id ASC`
      )
      .all(prospectId) as unknown as MessageRecord[];
  }

  getMessageById(id: number): MessageRecord | null {
    const row = this.raw
      .prepare('SELECT * FROM messages WHERE id = ?')
      .get(id) as unknown as MessageRecord | undefined;
    return row ?? null;
  }

  getMessageByGmailId(gmailMessageId: string): MessageRecord | null {
    const row = this.raw
      .prepare('SELECT * FROM messages WHERE gmail_message_id = ?')
      .get(gmailMessageId) as unknown as MessageRecord | undefined;
    return row ?? null;
  }

  createMessage(params: {
    prospect_id: number;
    direction: 'outbound' | 'inbound';
    sequence_step: SequenceStep;
    state: MessageState;
    subject: string;
    body_text: string;
    custom_hook_used?: string | null;
    scheduled_for?: string | null;
    sent_or_received_at?: string | null;
    gmail_message_id?: string | null;
    gmail_thread_id?: string | null;
    rfc_message_id_header?: string | null;
    error_log?: string | null;
  }): MessageRecord {
    const now = new Date().toISOString();
    const info = this.raw
      .prepare(
        `INSERT INTO messages (
          prospect_id, direction, sequence_step, state, subject, body_text,
          custom_hook_used, scheduled_for, sent_or_received_at,
          gmail_message_id, gmail_thread_id, rfc_message_id_header, error_log, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        params.prospect_id,
        params.direction,
        params.sequence_step,
        params.state,
        params.subject,
        params.body_text,
        params.custom_hook_used ?? null,
        params.scheduled_for ?? null,
        params.sent_or_received_at ?? null,
        params.gmail_message_id ?? null,
        params.gmail_thread_id ?? null,
        params.rfc_message_id_header ?? null,
        params.error_log ?? null,
        now
      );
    return this.getMessageById(Number(info.lastInsertRowid))!;
  }

  updateMessage(
    id: number,
    patch: Partial<{
      state: MessageState;
      subject: string;
      body_text: string;
      scheduled_for: string | null;
      sent_or_received_at: string | null;
      gmail_message_id: string | null;
      gmail_thread_id: string | null;
      rfc_message_id_header: string | null;
      error_log: string | null;
    }>
  ): MessageRecord {
    const current = this.getMessageById(id);
    if (!current) throw new Error(`Message #${id} introuvable`);
    const merged = { ...current, ...patch };
    this.raw
      .prepare(
        `UPDATE messages SET
          state = ?, subject = ?, body_text = ?, scheduled_for = ?,
          sent_or_received_at = ?, gmail_message_id = ?, gmail_thread_id = ?,
          rfc_message_id_header = ?, error_log = ?
         WHERE id = ?`
      )
      .run(
        merged.state,
        merged.subject,
        merged.body_text,
        merged.scheduled_for,
        merged.sent_or_received_at,
        merged.gmail_message_id,
        merged.gmail_thread_id,
        merged.rfc_message_id_header,
        merged.error_log,
        id
      );
    return this.getMessageById(id)!;
  }

  /** Transition atomique pour éviter tout double-envoi concurrent */
  claimQueuedMessageForSending(messageId: number): boolean {
    const info = this.raw
      .prepare(
        `UPDATE messages SET state = 'sending'
         WHERE id = ? AND state = 'queued'`
      )
      .run(messageId);
    return info.changes === 1;
  }

  cancelPendingMessagesForProspect(prospectId: number, reasonState: 'cancelled_due_to_reply' | 'cancelled_manual'): number {
    const info = this.raw
      .prepare(
        `UPDATE messages SET state = ?
         WHERE prospect_id = ? AND state IN ('draft', 'queued')`
      )
      .run(reasonState, prospectId);
    return Number(info.changes);
  }

  listQueuedMessages(): QueuedMessageView[] {
    return this.raw
      .prepare(
        `SELECT
          m.*,
          p.company_name, p.contact_name, p.email, p.niche,
          p.schedule_profile, p.status AS prospect_status,
          o.name AS offer_name
         FROM messages m
         JOIN prospects p ON p.id = m.prospect_id
         LEFT JOIN offers o ON o.id = p.offer_id
         WHERE m.state IN ('queued', 'sending')
         ORDER BY m.scheduled_for ASC, m.id ASC`
      )
      .all() as unknown as QueuedMessageView[];
  }

  listRecentSentOrFailedMessages(limit = 30): QueuedMessageView[] {
    return this.raw
      .prepare(
        `SELECT
          m.*,
          p.company_name, p.contact_name, p.email, p.niche,
          p.schedule_profile, p.status AS prospect_status,
          o.name AS offer_name
         FROM messages m
         JOIN prospects p ON p.id = m.prospect_id
         LEFT JOIN offers o ON o.id = p.offer_id
         WHERE m.state IN ('sent', 'failed', 'cancelled_due_to_reply')
         ORDER BY COALESCE(m.sent_or_received_at, m.created_at) DESC, m.id DESC
         LIMIT ?`
      )
      .all(limit) as unknown as QueuedMessageView[];
  }

  getDueQueuedMessages(nowIso: string): QueuedMessageView[] {
    return this.raw
      .prepare(
        `SELECT
          m.*,
          p.company_name, p.contact_name, p.email, p.niche,
          p.schedule_profile, p.status AS prospect_status,
          o.name AS offer_name
         FROM messages m
         JOIN prospects p ON p.id = m.prospect_id
         LEFT JOIN offers o ON o.id = p.offer_id
         WHERE m.state = 'queued' AND m.scheduled_for IS NOT NULL AND m.scheduled_for <= ?
         ORDER BY m.scheduled_for ASC, m.id ASC`
      )
      .all(nowIso) as unknown as QueuedMessageView[];
  }

  listScheduledDateStrings(): string[] {
    const rows = this.raw
      .prepare(
        `SELECT scheduled_for FROM messages
         WHERE state IN ('queued', 'sending') AND scheduled_for IS NOT NULL
         ORDER BY scheduled_for ASC`
      )
      .all() as Array<{ scheduled_for: string }>;
    return rows.map((r) => r.scheduled_for);
  }

  countScheduledOnLocalDate(localDateYYYYMMDD: string, kind: 'new' | 'followup'): number {
    const stepClause = kind === 'new' ? "sequence_step = 'initial'" : "sequence_step IN ('followup_1', 'followup_2')";
    const row = this.raw
      .prepare(
        `SELECT COUNT(*) AS cnt FROM messages
         WHERE state IN ('queued', 'sending')
           AND ${stepClause}
           AND substr(scheduled_for, 1, 10) = ?`
      )
      .get(localDateYYYYMMDD) as { cnt: number };
    return row.cnt;
  }

  // -------------------- QUOTAS --------------------
  recordQuotaSend(params: {
    prospect_id: number;
    message_id: number;
    kind: 'new' | 'followup';
    is_dry_run: boolean;
    sent_at?: string;
  }): void {
    this.raw
      .prepare(
        `INSERT INTO daily_quotas_log (prospect_id, message_id, kind, is_dry_run, sent_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        params.prospect_id,
        params.message_id,
        params.kind,
        params.is_dry_run ? 1 : 0,
        params.sent_at ?? new Date().toISOString()
      );
  }

  getQuotaStatus(now: Date = new Date()): QuotaStatus {
    const settings = this.getSettings();
    const sinceIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();

    const realNew = (
      this.raw
        .prepare(
          `SELECT COUNT(*) AS cnt FROM daily_quotas_log
           WHERE kind = 'new' AND is_dry_run = 0 AND sent_at >= ?`
        )
        .get(sinceIso) as { cnt: number }
    ).cnt;

    const realFollowups = (
      this.raw
        .prepare(
          `SELECT COUNT(*) AS cnt FROM daily_quotas_log
           WHERE kind = 'followup' AND is_dry_run = 0 AND sent_at >= ?`
        )
        .get(sinceIso) as { cnt: number }
    ).cnt;

    const dryRunSent = (
      this.raw
        .prepare(
          `SELECT COUNT(*) AS cnt FROM daily_quotas_log
           WHERE is_dry_run = 1 AND sent_at >= ?`
        )
        .get(sinceIso) as { cnt: number }
    ).cnt;

    const queuedCount = (
      this.raw
        .prepare(`SELECT COUNT(*) AS cnt FROM messages WHERE state IN ('queued', 'sending')`)
        .get() as { cnt: number }
    ).cnt;

    return {
      sentNew24h: realNew,
      sentFollowups24h: realFollowups,
      maxNewPerDay: settings.max_new_per_day,
      maxFollowupsPerDay: settings.max_followups_per_day,
      queuedCount,
      dryRunSent24h: dryRunSent,
    };
  }

  // -------------------- GEOCODING CACHE --------------------
  getCachedGeocode(queryHash: string): GeocodingCacheEntry | null {
    const row = this.raw
      .prepare('SELECT * FROM geocoding_cache WHERE query_hash = ?')
      .get(queryHash) as unknown as GeocodingCacheEntry | undefined;
    return row ?? null;
  }

  saveCachedGeocode(entry: Omit<GeocodingCacheEntry, 'cached_at'>): void {
    this.raw
      .prepare(
        `INSERT OR REPLACE INTO geocoding_cache (
          query_hash, raw_query, latitude, longitude,
          normalized_address, city, postal_code, precision, cached_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.query_hash,
        entry.raw_query,
        entry.latitude,
        entry.longitude,
        entry.normalized_address,
        entry.city,
        entry.postal_code,
        entry.precision,
        new Date().toISOString()
      );
  }

  // -------------------- LAB STATS --------------------
  getLabStats(): LabStatsResponse {
    const byOfferRaw = this.raw
      .prepare(
        `SELECT
          o.id AS offer_id,
          o.name AS offer_name,
          o.target_niche AS target_niche,
          COUNT(p.id) AS total_prospects,
          SUM(CASE WHEN p.status IN ('sent','followup_due','followed_up_1','followed_up_2','replied','meeting','won','rejected','archived') THEN 1 ELSE 0 END) AS sent_count,
          SUM(CASE WHEN p.status IN ('followed_up_1','followed_up_2','replied','meeting','won') THEN 1 ELSE 0 END) AS followed_up_count,
          SUM(CASE WHEN p.status IN ('replied','meeting','won') THEN 1 ELSE 0 END) AS replied_count,
          SUM(CASE WHEN p.status = 'meeting' THEN 1 ELSE 0 END) AS meeting_count,
          SUM(CASE WHEN p.status = 'won' THEN 1 ELSE 0 END) AS won_count,
          SUM(CASE WHEN p.status = 'bounced' THEN 1 ELSE 0 END) AS bounced_count
         FROM offers o
         LEFT JOIN prospects p ON p.offer_id = o.id
         GROUP BY o.id
         ORDER BY o.id ASC`
      )
      .all() as Array<Omit<OfferStats, 'reply_rate_pct'>>;

    const byOffer: OfferStats[] = byOfferRaw.map((row) => ({
      ...row,
      reply_rate_pct:
        row.sent_count > 0
          ? Math.round((row.replied_count / row.sent_count) * 1000) / 10
          : 0,
    }));

    const byNicheRaw = this.raw
      .prepare(
        `SELECT
          COALESCE(NULLIF(TRIM(niche), ''), 'Non classé') AS niche,
          COUNT(*) AS total_prospects,
          SUM(CASE WHEN status IN ('sent','followup_due','followed_up_1','followed_up_2','replied','meeting','won','rejected','archived') THEN 1 ELSE 0 END) AS sent_count,
          SUM(CASE WHEN status IN ('replied','meeting','won') THEN 1 ELSE 0 END) AS replied_count,
          SUM(CASE WHEN status = 'won' THEN 1 ELSE 0 END) AS won_count
         FROM prospects
         GROUP BY COALESCE(NULLIF(TRIM(niche), ''), 'Non classé')
         ORDER BY replied_count DESC, total_prospects DESC`
      )
      .all() as Array<Omit<NicheStats, 'reply_rate_pct'>>;

    const byNiche: NicheStats[] = byNicheRaw.map((row) => ({
      ...row,
      reply_rate_pct:
        row.sent_count > 0
          ? Math.round((row.replied_count / row.sent_count) * 1000) / 10
          : 0,
    }));

    return { byOffer, byNiche };
  }

  /** Utile pour savoir si le profil horaire par défaut doit utiliser le créneau restaurateur */
  getProspectScheduleContext(prospectId: number): { profile: ScheduleProfile; niche: string | null } | null {
    const p = this.getProspectById(prospectId);
    if (!p) return null;
    return { profile: p.schedule_profile, niche: p.niche };
  }
}
