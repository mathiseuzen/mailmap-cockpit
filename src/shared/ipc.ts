import type {
  AIConfigStatus,
  AIProvider,
  AppSettings,
  AppToastNotification,
  CartoKeyStatus,
  CatchUpNotification,
  CompanySearchResult,
  CreateProspectInput,
  CsvImportRow,
  CsvParseResult,
  DeliverabilityCheck,
  GenerateHookInput,
  GeocodeResult,
  GmailConnectionStatus,
  GmailImportCandidate,
  LabStatsResponse,
  MessageRecord,
  MxCheckResult,
  Offer,
  OfferInput,
  Prospect,
  ProspectDetail,
  ProspectStatus,
  ProspectWithSummary,
  QueueOverview,
  ScheduleFollowupInput,
  ScheduleInitialInput,
  SchedulePreview,
  ScheduleProfile,
  SyncReport,
  UpdateProspectInput,
} from './types';

export const IPC_CHANNELS = {
  PROSPECTS_LIST: 'mailmap:prospects:list',
  PROSPECTS_GET_DETAIL: 'mailmap:prospects:getDetail',
  PROSPECTS_CREATE: 'mailmap:prospects:create',
  PROSPECTS_UPDATE: 'mailmap:prospects:update',
  PROSPECTS_DELETE: 'mailmap:prospects:delete',
  PROSPECTS_UPDATE_NOTES: 'mailmap:prospects:updateNotes',
  PROSPECTS_UPDATE_STATUS: 'mailmap:prospects:updateStatus',
  PROSPECTS_VALIDATE_MX: 'mailmap:prospects:validateEmailMx',

  MESSAGES_LIST_QUEUE: 'mailmap:messages:listQueue',
  MESSAGES_SCHEDULE_INITIAL: 'mailmap:messages:scheduleInitial',
  MESSAGES_SCHEDULE_FOLLOWUP: 'mailmap:messages:scheduleFollowup',
  MESSAGES_SCHEDULE_ALL_DUE: 'mailmap:messages:scheduleAllDueFollowups',
  MESSAGES_UPDATE_QUEUED: 'mailmap:messages:updateQueued',
  MESSAGES_RESCHEDULE: 'mailmap:messages:reschedule',
  MESSAGES_CANCEL: 'mailmap:messages:cancel',
  MESSAGES_SIMULATE_SEND_NOW: 'mailmap:messages:simulateSendNow',
  MESSAGES_PREVIEW_SCHEDULE: 'mailmap:messages:previewSchedule',
  MESSAGES_CHECK_DELIVERABILITY: 'mailmap:messages:checkDeliverability',

  OFFERS_LIST: 'mailmap:offers:list',
  OFFERS_CREATE: 'mailmap:offers:create',
  OFFERS_UPDATE: 'mailmap:offers:update',
  OFFERS_DELETE: 'mailmap:offers:delete',
  OFFERS_GET_STATS: 'mailmap:offers:getStats',

  GEO_SEARCH_COMPANIES: 'mailmap:geo:searchCompanies',
  GEO_GEOCODE_ADDRESS: 'mailmap:geo:geocodeAddress',
  GEO_REVERSE_DISTANCE: 'mailmap:geo:reverseDistance',

  GMAIL_GET_STATUS: 'mailmap:gmail:getStatus',
  GMAIL_SAVE_CLIENT_CONFIG: 'mailmap:gmail:saveClientConfig',
  GMAIL_IMPORT_CREDENTIALS_FILE: 'mailmap:gmail:importCredentialsFile',
  GMAIL_START_OAUTH: 'mailmap:gmail:startOAuth',
  GMAIL_DISCONNECT: 'mailmap:gmail:disconnect',
  GMAIL_TEST_CONNECTION: 'mailmap:gmail:testConnection',
  GMAIL_SYNC_NOW: 'mailmap:gmail:syncNow',
  GMAIL_SCAN_SENT_HISTORY: 'mailmap:gmail:scanSentHistory',
  GMAIL_IMPORT_SENT_THREADS: 'mailmap:gmail:importSentThreads',

  IMPORT_PICK_AND_PARSE_CSV: 'mailmap:importExport:pickAndParseCsv',
  IMPORT_COMMIT_CSV: 'mailmap:importExport:commitCsvImport',
  IMPORT_BACKUP_DB: 'mailmap:importExport:backupDatabase',
  IMPORT_OPEN_DATA_FOLDER: 'mailmap:importExport:openDataFolder',
  IMPORT_SEED_DEMO: 'mailmap:importExport:seedDemoData',
  IMPORT_CLEAR_DEMO: 'mailmap:importExport:clearDemoData',

  AI_GET_CONFIG: 'mailmap:ai:getConfig',
  AI_SAVE_CONFIG: 'mailmap:ai:saveConfig',
  AI_TEST_KEY: 'mailmap:ai:testKey',
  AI_GENERATE_HOOK: 'mailmap:ai:generateHook',

  CARTO_GET_STATUS: 'mailmap:carto:getStatus',
  CARTO_SAVE_KEY: 'mailmap:carto:saveKey',

  SETTINGS_GET: 'mailmap:settings:get',
  SETTINGS_UPDATE: 'mailmap:settings:update',
  SETTINGS_SET_GLOBAL_PAUSE: 'mailmap:settings:setGlobalPause',
  SETTINGS_SET_DRY_RUN: 'mailmap:settings:setDryRun',
  SETTINGS_OPEN_EXTERNAL: 'mailmap:settings:openExternal',

  EVT_SYNC_UPDATE: 'mailmap:event:syncUpdate',
  EVT_NOTIFICATION: 'mailmap:event:notification',
  EVT_QUEUE_CHANGED: 'mailmap:event:queueChanged',
  EVT_CATCHUP_NOTICE: 'mailmap:event:catchUpNotice',
} as const;

export interface MailMapAPI {
  prospects: {
    list: () => Promise<ProspectWithSummary[]>;
    getDetail: (id: number) => Promise<ProspectDetail | null>;
    create: (input: CreateProspectInput) => Promise<ProspectWithSummary>;
    update: (id: number, patch: UpdateProspectInput) => Promise<ProspectWithSummary>;
    delete: (id: number) => Promise<void>;
    updateNotes: (id: number, notes: string) => Promise<Prospect>;
    updateStatus: (id: number, status: ProspectStatus) => Promise<Prospect>;
    validateEmailMx: (email: string, prospectId?: number) => Promise<MxCheckResult>;
  };
  messages: {
    listQueue: () => Promise<QueueOverview>;
    scheduleInitial: (input: ScheduleInitialInput) => Promise<MessageRecord>;
    scheduleFollowup: (input: ScheduleFollowupInput) => Promise<MessageRecord>;
    scheduleAllDueFollowups: () => Promise<{ scheduledCount: number; messages: MessageRecord[] }>;
    updateQueued: (messageId: number, patch: { subject: string; body_text: string }) => Promise<MessageRecord>;
    reschedule: (messageId: number, scheduledForIso: string) => Promise<MessageRecord>;
    cancel: (messageId: number) => Promise<void>;
    simulateSendNow: (messageId: number) => Promise<{ ok: boolean; reason?: string }>;
    previewSchedule: (
      profile: ScheduleProfile,
      niche?: string | null,
      isFollowup?: boolean,
      manualIso?: string | null
    ) => Promise<SchedulePreview>;
    checkDeliverability: (params: {
      email: string;
      body_text: string;
      custom_hook_used: string;
      is_first_email: boolean;
    }) => Promise<DeliverabilityCheck>;
  };
  offers: {
    list: () => Promise<Offer[]>;
    create: (input: OfferInput) => Promise<Offer>;
    update: (id: number, input: Partial<OfferInput>) => Promise<Offer>;
    delete: (id: number) => Promise<void>;
    getStats: () => Promise<LabStatsResponse>;
  };
  geo: {
    searchCompanies: (query: string) => Promise<CompanySearchResult[]>;
    geocodeAddress: (query: string) => Promise<GeocodeResult>;
    reverseDistance: (lat: number, lon: number) => Promise<{ distance_km: number; label: string }>;
  };
  gmail: {
    getStatus: () => Promise<GmailConnectionStatus>;
    saveClientConfig: (clientId: string, clientSecret: string) => Promise<GmailConnectionStatus>;
    importCredentialsFile: () => Promise<GmailConnectionStatus>;
    startOAuth: () => Promise<GmailConnectionStatus>;
    disconnect: () => Promise<GmailConnectionStatus>;
    testConnection: () => Promise<{ ok: boolean; emailAddress: string | null; error: string | null }>;
    syncNow: () => Promise<SyncReport>;
    scanSentHistory: (days: number) => Promise<GmailImportCandidate[]>;
    importSentThreads: (candidates: GmailImportCandidate[]) => Promise<{ importedCount: number }>;
  };
  importExport: {
    pickAndParseCsv: () => Promise<CsvParseResult | null>;
    commitCsvImport: (rows: CsvImportRow[], offerId: number | null) => Promise<{ importedCount: number; skippedDuplicates: number }>;
    backupDatabase: () => Promise<{ savedPath: string | null }>;
    openDataFolder: () => Promise<void>;
    seedDemoData: () => Promise<{ insertedCount: number }>;
    clearDemoData: () => Promise<{ deletedCount: number }>;
  };
  ai: {
    getConfig: () => Promise<AIConfigStatus>;
    saveConfig: (params: { provider: AIProvider; model: string; apiKey?: string }) => Promise<AIConfigStatus>;
    testKey: () => Promise<{ ok: boolean; error: string | null }>;
    generateHook: (input: GenerateHookInput) => Promise<{ hook: string }>;
  };
  carto: {
    getStatus: () => Promise<CartoKeyStatus>;
    saveKey: (apiKey: string) => Promise<CartoKeyStatus>;
  };
  settings: {
    get: () => Promise<AppSettings>;
    update: (patch: Partial<AppSettings>) => Promise<AppSettings>;
    setGlobalPause: (paused: boolean) => Promise<AppSettings>;
    setDryRun: (dryRun: boolean) => Promise<AppSettings>;
    openExternal: (url: string) => Promise<void>;
  };
  events: {
    onSyncUpdate: (cb: (report: SyncReport) => void) => () => void;
    onNotification: (cb: (toast: AppToastNotification) => void) => () => void;
    onQueueChanged: (cb: () => void) => () => void;
    onCatchUpNotice: (cb: (notice: CatchUpNotification) => void) => () => void;
  };
}
