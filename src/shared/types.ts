export type ProspectStatus =
  | 'draft'
  | 'scheduled'
  | 'sent'
  | 'followup_due'
  | 'followed_up_1'
  | 'followed_up_2'
  | 'replied'
  | 'meeting'
  | 'won'
  | 'rejected'
  | 'bounced'
  | 'archived';

export type ScheduleProfile = 'artisan_terrain' | 'bureau_pme';

export type GeocodePrecision = 'exact_street' | 'city_center' | 'unknown';

export type ProspectSource =
  | 'manual'
  | 'gmail_import'
  | 'sheet_csv_import'
  | 'map_discovery'
  | 'demo';

export type MessageDirection = 'outbound' | 'inbound';

export type SequenceStep = 'initial' | 'followup_1' | 'followup_2' | 'manual_reply';

export type MessageState =
  | 'draft'
  | 'queued'
  | 'sending'
  | 'sent'
  | 'received'
  | 'cancelled_due_to_reply'
  | 'cancelled_manual'
  | 'failed';

export type AIProvider = 'none' | 'anthropic' | 'gemini' | 'openai';

export interface Offer {
  id: number;
  name: string;
  target_niche: string;
  default_schedule_profile: ScheduleProfile;
  subject_template: string;
  body_template: string;
  followup_1_template: string;
  followup_2_template: string;
  created_at: string;
}

export interface OfferInput {
  name: string;
  target_niche: string;
  default_schedule_profile: ScheduleProfile;
  subject_template: string;
  body_template: string;
  followup_1_template: string;
  followup_2_template: string;
}

export interface Prospect {
  id: number;
  company_name: string;
  contact_name: string | null;
  contact_role: string | null;
  email: string;
  email_mx_valid: number; // 0 = unknown/unchecked, 1 = valid, -1 = invalid
  phone: string | null;
  website: string | null;
  niche: string | null;
  schedule_profile: ScheduleProfile;
  address_full: string | null;
  city: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  geocode_precision: GeocodePrecision;
  siret: string | null;
  status: ProspectStatus;
  offer_id: number | null;
  gmail_thread_id: string | null;
  last_contacted_at: string | null;
  next_followup_due_at: string | null;
  replied_at: string | null;
  notes: string | null;
  source: ProspectSource;
  created_at: string;
  updated_at: string;
}

export interface ProspectWithSummary extends Prospect {
  offer_name: string | null;
  last_subject: string | null;
  last_body_preview: string | null;
  next_scheduled_for: string | null;
  next_scheduled_step: SequenceStep | null;
  message_count: number;
  distance_km: number | null;
}

export interface ProspectDetail {
  prospect: ProspectWithSummary;
  offer: Offer | null;
  messages: MessageRecord[];
}

export interface CreateProspectInput {
  company_name: string;
  contact_name?: string | null;
  contact_role?: string | null;
  email: string;
  phone?: string | null;
  website?: string | null;
  niche?: string | null;
  schedule_profile?: ScheduleProfile;
  address_full?: string | null;
  city?: string | null;
  postal_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  geocode_precision?: GeocodePrecision;
  siret?: string | null;
  offer_id?: number | null;
  notes?: string | null;
  source?: ProspectSource;
}

export interface UpdateProspectInput {
  company_name?: string;
  contact_name?: string | null;
  contact_role?: string | null;
  email?: string;
  phone?: string | null;
  website?: string | null;
  niche?: string | null;
  schedule_profile?: ScheduleProfile;
  address_full?: string | null;
  city?: string | null;
  postal_code?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  geocode_precision?: GeocodePrecision;
  siret?: string | null;
  offer_id?: number | null;
  notes?: string | null;
}

export interface MessageRecord {
  id: number;
  prospect_id: number;
  direction: MessageDirection;
  sequence_step: SequenceStep;
  state: MessageState;
  subject: string;
  body_text: string;
  custom_hook_used: string | null;
  scheduled_for: string | null;
  sent_or_received_at: string | null;
  gmail_message_id: string | null;
  gmail_thread_id: string | null;
  rfc_message_id_header: string | null;
  error_log: string | null;
  created_at: string;
}

export interface QueuedMessageView extends MessageRecord {
  company_name: string;
  contact_name: string | null;
  email: string;
  niche: string | null;
  schedule_profile: ScheduleProfile;
  prospect_status: ProspectStatus;
  offer_name: string | null;
}

export interface GeocodingCacheEntry {
  query_hash: string;
  raw_query: string;
  latitude: number | null;
  longitude: number | null;
  normalized_address: string | null;
  city: string | null;
  postal_code: string | null;
  precision: GeocodePrecision;
  cached_at: string;
}

export interface AppSettings {
  home_label: string;
  home_latitude: number;
  home_longitude: number;
  max_new_per_day: number;
  max_followups_per_day: number;
  global_pause: boolean;
  dry_run: boolean;
  signature_text: string;
  video_ps_text: string;
  auto_sync_interval_minutes: number;
  minimize_to_tray: boolean;
  launch_at_startup: boolean;
  followup_1_business_days: number;
  followup_2_business_days: number;
}

export interface GmailConnectionStatus {
  hasClientConfig: boolean;
  clientIdMasked: string | null;
  connected: boolean;
  emailAddress: string | null;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  dryRun: boolean;
  globalPause: boolean;
}

export interface AIConfigStatus {
  provider: AIProvider;
  model: string;
  hasApiKey: boolean;
  apiKeyMasked: string | null;
}

export interface CartoKeyStatus {
  hasApiKey: boolean;
  apiKeyMasked: string | null;
}

export interface QuotaStatus {
  sentNew24h: number;
  sentFollowups24h: number;
  maxNewPerDay: number;
  maxFollowupsPerDay: number;
  queuedCount: number;
  dryRunSent24h: number;
}

export interface QueueOverview {
  queued: QueuedMessageView[];
  recentSentOrFailed: QueuedMessageView[];
  dueFollowups: ProspectWithSummary[];
  quotas: QuotaStatus;
}

export interface OfferStats {
  offer_id: number;
  offer_name: string;
  target_niche: string;
  total_prospects: number;
  sent_count: number;
  followed_up_count: number;
  replied_count: number;
  meeting_count: number;
  won_count: number;
  bounced_count: number;
  reply_rate_pct: number;
}

export interface NicheStats {
  niche: string;
  total_prospects: number;
  sent_count: number;
  replied_count: number;
  won_count: number;
  reply_rate_pct: number;
}

export interface LabStatsResponse {
  byOffer: OfferStats[];
  byNiche: NicheStats[];
}

export interface CompanySearchResult {
  siret: string;
  siren: string;
  company_name: string;
  contact_name: string | null;
  contact_role: string | null;
  address_full: string | null;
  city: string | null;
  postal_code: string | null;
  latitude: number | null;
  longitude: number | null;
  naf_code: string | null;
  niche_label: string;
  suggested_profile: ScheduleProfile;
  employee_range: string | null;
}

export interface GeocodeResult {
  latitude: number | null;
  longitude: number | null;
  normalized_address: string | null;
  city: string | null;
  postal_code: string | null;
  precision: GeocodePrecision;
  fromCache: boolean;
}

export interface DeliverabilityWarning {
  level: 'info' | 'warning' | 'error';
  code: string;
  message: string;
}

export interface DeliverabilityCheck {
  valid: boolean;
  syntaxValid: boolean;
  mxValid: boolean | null;
  mxRecords: string[];
  linkCount: number;
  hasCustomHook: boolean;
  warnings: DeliverabilityWarning[];
}

export interface SchedulePreview {
  scheduled_for: string;
  human_label: string;
  slot_index_in_day: number;
  window_label: string;
  shifted_reason: string | null;
}

export interface ScheduleInitialInput {
  prospect_id: number;
  offer_id?: number | null;
  subject: string;
  body_text: string;
  custom_hook_used: string;
  manual_scheduled_for?: string | null;
}

export interface ScheduleFollowupInput {
  prospect_id: number;
  sequence_step: 'followup_1' | 'followup_2';
  subject?: string;
  body_text?: string;
  manual_scheduled_for?: string | null;
}

export interface GmailImportCandidate {
  gmail_thread_id: string;
  gmail_message_id: string;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  body_text: string;
  sent_at: string;
  has_reply: boolean;
  is_bounced: boolean;
  already_in_db: boolean;
}

export interface CsvImportRow {
  rowIndex: number;
  company_name: string;
  contact_name: string | null;
  email: string;
  city: string | null;
  address_full: string | null;
  postal_code: string | null;
  niche: string | null;
  phone: string | null;
  website: string | null;
  status: ProspectStatus;
  notes: string | null;
  duplicateInDb: boolean;
}

export interface CsvParseResult {
  filePath: string;
  fileName: string;
  separator: string;
  headers: string[];
  rows: CsvImportRow[];
  totalRows: number;
}

export interface SyncReport {
  checkedThreads: number;
  newRepliesDetected: number;
  bouncesDetected: number;
  cancelledFollowups: number;
  movedToFollowupDue: number;
  syncedAt: string;
  dryRun: boolean;
  errors: string[];
}

export interface CatchUpNotification {
  count: number;
  summary: string;
  rescheduledIds: number[];
  timestamp: string;
}

export interface AppToastNotification {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body: string;
  prospectId?: number;
  createdAt: string;
}

export interface MxCheckResult {
  email: string;
  syntaxValid: boolean;
  mxValid: boolean;
  mxRecords: string[];
  error: string | null;
}

export interface GenerateHookInput {
  company_name: string;
  contact_name?: string | null;
  niche?: string | null;
  city?: string | null;
  website?: string | null;
  notes?: string | null;
  offer_name?: string | null;
}
