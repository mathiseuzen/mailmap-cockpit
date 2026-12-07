import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS as C, type MailMapAPI } from '../shared/ipc';
import type { AppToastNotification, CatchUpNotification, SyncReport } from '../shared/types';

async function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.value as T;
}

const call =
  (channel: string) =>
  <T>(...args: unknown[]) =>
    invoke<T>(channel, ...args);

function subscription<T>(channel: string, replayMissed = false) {
  const callbacks = new Set<(payload: T) => void>();
  let missed: { payload: T } | null = null;
  ipcRenderer.on(channel, (_event, payload: T) => {
    if (replayMissed && callbacks.size === 0) missed = { payload };
    callbacks.forEach((cb) => cb(payload));
  });
  return (cb: (payload: T) => void) => {
    callbacks.add(cb);
    if (missed) {
      cb(missed.payload);
      missed = null;
    }
    return () => {
      callbacks.delete(cb);
    };
  };
}

const api: MailMapAPI = {
  prospects: {
    list: call(C.PROSPECTS_LIST),
    getDetail: call(C.PROSPECTS_GET_DETAIL),
    create: call(C.PROSPECTS_CREATE),
    update: call(C.PROSPECTS_UPDATE),
    delete: call(C.PROSPECTS_DELETE),
    updateNotes: call(C.PROSPECTS_UPDATE_NOTES),
    updateStatus: call(C.PROSPECTS_UPDATE_STATUS),
    validateEmailMx: call(C.PROSPECTS_VALIDATE_MX),
  },
  messages: {
    listQueue: call(C.MESSAGES_LIST_QUEUE),
    scheduleInitial: call(C.MESSAGES_SCHEDULE_INITIAL),
    scheduleFollowup: call(C.MESSAGES_SCHEDULE_FOLLOWUP),
    scheduleAllDueFollowups: call(C.MESSAGES_SCHEDULE_ALL_DUE),
    updateQueued: call(C.MESSAGES_UPDATE_QUEUED),
    reschedule: call(C.MESSAGES_RESCHEDULE),
    cancel: call(C.MESSAGES_CANCEL),
    simulateSendNow: call(C.MESSAGES_SIMULATE_SEND_NOW),
    previewSchedule: call(C.MESSAGES_PREVIEW_SCHEDULE),
    checkDeliverability: call(C.MESSAGES_CHECK_DELIVERABILITY),
  },
  offers: {
    list: call(C.OFFERS_LIST),
    create: call(C.OFFERS_CREATE),
    update: call(C.OFFERS_UPDATE),
    delete: call(C.OFFERS_DELETE),
    getStats: call(C.OFFERS_GET_STATS),
  },
  geo: {
    searchCompanies: call(C.GEO_SEARCH_COMPANIES),
    geocodeAddress: call(C.GEO_GEOCODE_ADDRESS),
    reverseDistance: call(C.GEO_REVERSE_DISTANCE),
  },
  gmail: {
    getStatus: call(C.GMAIL_GET_STATUS),
    saveClientConfig: call(C.GMAIL_SAVE_CLIENT_CONFIG),
    importCredentialsFile: call(C.GMAIL_IMPORT_CREDENTIALS_FILE),
    startOAuth: call(C.GMAIL_START_OAUTH),
    disconnect: call(C.GMAIL_DISCONNECT),
    testConnection: call(C.GMAIL_TEST_CONNECTION),
    syncNow: call(C.GMAIL_SYNC_NOW),
    scanSentHistory: call(C.GMAIL_SCAN_SENT_HISTORY),
    importSentThreads: call(C.GMAIL_IMPORT_SENT_THREADS),
  },
  importExport: {
    pickAndParseCsv: call(C.IMPORT_PICK_AND_PARSE_CSV),
    commitCsvImport: call(C.IMPORT_COMMIT_CSV),
    backupDatabase: call(C.IMPORT_BACKUP_DB),
    openDataFolder: call(C.IMPORT_OPEN_DATA_FOLDER),
    seedDemoData: call(C.IMPORT_SEED_DEMO),
    clearDemoData: call(C.IMPORT_CLEAR_DEMO),
  },
  ai: {
    getConfig: call(C.AI_GET_CONFIG),
    saveConfig: call(C.AI_SAVE_CONFIG),
    testKey: call(C.AI_TEST_KEY),
    generateHook: call(C.AI_GENERATE_HOOK),
  },
  carto: {
    getStatus: call(C.CARTO_GET_STATUS),
    saveKey: call(C.CARTO_SAVE_KEY),
  },
  settings: {
    get: call(C.SETTINGS_GET),
    update: call(C.SETTINGS_UPDATE),
    setGlobalPause: call(C.SETTINGS_SET_GLOBAL_PAUSE),
    setDryRun: call(C.SETTINGS_SET_DRY_RUN),
    openExternal: call(C.SETTINGS_OPEN_EXTERNAL),
  },
  events: {
    onSyncUpdate: subscription<SyncReport>(C.EVT_SYNC_UPDATE),
    onNotification: subscription<AppToastNotification>(C.EVT_NOTIFICATION),
    onQueueChanged: subscription<void>(C.EVT_QUEUE_CHANGED),
    onCatchUpNotice: subscription<CatchUpNotification>(C.EVT_CATCHUP_NOTICE, true),
  },
};

contextBridge.exposeInMainWorld('mailmap', api);
