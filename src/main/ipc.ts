import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, Notification, app, dialog, ipcMain, shell } from 'electron';
import { IPC_CHANNELS as C } from '../shared/ipc';
import type {
  AIConfigStatus,
  AIProvider,
  AppSettings,
  AppToastNotification,
  CartoKeyStatus,
  GmailConnectionStatus,
  SyncReport,
} from '../shared/types';
import * as actions from './actions';
import * as v from './ipcValidation';
import { generateCustomHook, testAiKey } from './ai/hookGenerator';
import type { MailMapDB } from './db/database';
import { clearDemoData, seedDemoData } from './db/seed';
import { formatDistanceEstimate, calculateDistanceKm } from './geo/distance';
import { geocodeAddress } from './geo/geocoder';
import { searchCompanies } from './geo/sirene';
import type { GmailClient } from './gmail/client';
import { commitCsvRows, parseCsvContent } from './gmail/csvImport';
import type { GmailOAuthManager } from './gmail/oauth';
import { importSentThreads, scanSentHistory, syncActiveThreads } from './gmail/sync';
import { refreshDueFollowups } from './lifecycle/stateMachine';
import { computeNextSlot } from './scheduler/smartScheduler';
import type { SchedulerWorker } from './scheduler/worker';
import { checkDeliverability, checkEmailMx, isDefinitiveNoMxError } from './security/deliverability';
import { type SecretVault, VAULT_KEYS } from './security/vault';

export interface AppContext {
  db: MailMapDB;
  vault: SecretVault;
  oauth: GmailOAuthManager;
  gmail: GmailClient;
  worker: SchedulerWorker;
  getWindow: () => BrowserWindow | null;
}

export function createEmitter(getWindow: AppContext['getWindow']) {
  const send = (channel: string, payload?: unknown) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
  };
  return {
    send,
    queueChanged: () => send(C.EVT_QUEUE_CHANGED),
    notify(level: AppToastNotification['level'], title: string, body: string, prospectId?: number) {
      const toast: AppToastNotification = {
        id: randomUUID(),
        level,
        title,
        body,
        prospectId,
        createdAt: new Date().toISOString(),
      };
      send(C.EVT_NOTIFICATION, toast);
      if (!getWindow()?.isVisible() && Notification.isSupported()) {
        new Notification({ title, body }).show();
      }
    },
  };
}

let syncInFlight: Promise<SyncReport> | null = null;

export function runSync(ctx: AppContext): Promise<SyncReport> {
  syncInFlight ??= (async () => {
    const { db, oauth, gmail } = ctx;
    const events = createEmitter(ctx.getWindow);
    const userEmail = oauth.getConnectedEmail();
    const report: SyncReport =
      oauth.isConnected() && userEmail
        ? await syncActiveThreads(db, gmail, userEmail)
        : {
            checkedThreads: 0,
            newRepliesDetected: 0,
            bouncesDetected: 0,
            cancelledFollowups: 0,
            movedToFollowupDue: 0,
            syncedAt: new Date().toISOString(),
            dryRun: db.getSettings().dry_run,
            errors: ['Gmail non connecté : aucune réponse vérifiée.'],
          };
    report.movedToFollowupDue += refreshDueFollowups(db);
    events.send(C.EVT_SYNC_UPDATE, report);
    if (report.newRepliesDetected > 0) {
      events.notify('success', 'Nouvelle réponse', `${report.newRepliesDetected} réponse(s) détectée(s).`);
    }
    return report;
  })().finally(() => {
    syncInFlight = null;
  });
  return syncInFlight;
}

export function registerIpc(ctx: AppContext, onSettingsChanged: (s: AppSettings) => void): void {
  const { db, vault, oauth, gmail, worker, getWindow } = ctx;
  const events = createEmitter(getWindow);

  const secrets = () =>
    [
      VAULT_KEYS.AI_API_KEY,
      VAULT_KEYS.CARTO_API_KEY,
      VAULT_KEYS.GMAIL_CLIENT_SECRET,
      VAULT_KEYS.GMAIL_ACCESS_TOKEN,
      VAULT_KEYS.GMAIL_REFRESH_TOKEN,
    ].map((key) => vault.getSecret(key));

  const safeError = (err: unknown) =>
    v.redact(err instanceof Error ? err.message : String(err), secrets());

  // Les erreurs voyagent dans une enveloppe : message propre côté renderer, jamais de secret.
  const handle = (channel: string, fn: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        if (event.sender !== getWindow()?.webContents) throw new Error('Appel refusé.');
        return { ok: true, value: await fn(...args) };
      } catch (err) {
        console.error(`[ipc] ${channel}`, safeError(err));
        return { ok: false, error: safeError(err) };
      }
    });
  };

  /** Commande qui modifie la file : prévient le renderer. */
  const mutate = (channel: string, fn: (...args: unknown[]) => unknown) =>
    handle(channel, async (...args) => {
      const result = await fn(...args);
      events.queueChanged();
      return result;
    });

  const summary = (prospectId: number) => {
    const detail = db.getProspectDetail(prospectId);
    if (!detail) throw new Error(`Prospect #${prospectId} introuvable`);
    return detail.prospect;
  };

  // -------------------- PROSPECTS --------------------
  handle(C.PROSPECTS_LIST, () => db.listProspects());
  handle(C.PROSPECTS_GET_DETAIL, (id) => db.getProspectDetail(v.id(id)));
  handle(C.PROSPECTS_CREATE, (input) => summary(db.createProspect(v.createProspectInput(input)).id));
  mutate(C.PROSPECTS_UPDATE, (rawId, rawPatch) => {
    const id = v.id(rawId);
    const patch = v.updateProspectInput(rawPatch);
    const before = summary(id);
    if (patch.email && patch.email !== before.email.toLowerCase()) {
      if (db.getProspectByEmail(patch.email)) throw new Error('Un autre prospect utilise déjà cet email.');
      db.setProspectMxStatus(id, 0);
    }
    db.updateProspect(id, patch);
    return summary(id);
  });
  mutate(C.PROSPECTS_DELETE, (id) => db.deleteProspect(v.id(id)));
  handle(C.PROSPECTS_UPDATE_NOTES, (id, notes) =>
    db.updateProspectNotes(v.id(id), v.str(notes, 'notes', 20_000))
  );
  mutate(C.PROSPECTS_UPDATE_STATUS, (id, status) =>
    actions.updateStatus(db, v.id(id), v.oneOf(status, 'statut', v.PROSPECT_STATUSES))
  );
  handle(C.PROSPECTS_VALIDATE_MX, async (email, prospectId) => {
    const result = await checkEmailMx(v.str(email, 'email', 254));
    if (prospectId != null) {
      const prospect = db.getProspectById(v.id(prospectId));
      // Une panne DNS ne doit pas marquer l'adresse comme invalide.
      if (
        prospect?.email.toLowerCase() === result.email &&
        (result.mxValid || !result.syntaxValid || isDefinitiveNoMxError(result.error))
      ) {
        db.setProspectMxStatus(prospect.id, result.mxValid ? 1 : -1);
      }
    }
    return result;
  });

  // -------------------- MESSAGES --------------------
  handle(C.MESSAGES_LIST_QUEUE, () => {
    refreshDueFollowups(db);
    return {
      queued: db.listQueuedMessages(),
      recentSentOrFailed: db.listRecentSentOrFailedMessages(),
      dueFollowups: db
        .listProspects()
        .filter((p) => p.status === 'followup_due' && !p.next_scheduled_for),
      quotas: db.getQuotaStatus(),
    };
  });
  const manualDate = (value: unknown) => (value ? v.isoDate(value, 'horaire manuel') : null);
  mutate(C.MESSAGES_SCHEDULE_INITIAL, (raw) => {
    const i = Object(raw) as Record<string, unknown>;
    return actions.scheduleInitial(db, {
      prospect_id: v.id(i.prospect_id, 'prospect_id'),
      offer_id: i.offer_id == null ? null : v.id(i.offer_id, 'offer_id'),
      subject: v.str(i.subject, 'objet', 300, 1),
      body_text: v.str(i.body_text, 'message', 20_000, 1),
      custom_hook_used: v.str(i.custom_hook_used, 'accroche', 2000),
      manual_scheduled_for: manualDate(i.manual_scheduled_for),
    });
  });
  mutate(C.MESSAGES_SCHEDULE_FOLLOWUP, (raw) => {
    const i = Object(raw) as Record<string, unknown>;
    return actions.scheduleFollowup(db, {
      prospect_id: v.id(i.prospect_id, 'prospect_id'),
      sequence_step: v.oneOf(i.sequence_step, 'étape', ['followup_1', 'followup_2']),
      subject: i.subject == null ? undefined : v.str(i.subject, 'objet', 300),
      body_text: i.body_text == null ? undefined : v.str(i.body_text, 'message', 20_000),
      manual_scheduled_for: manualDate(i.manual_scheduled_for),
    });
  });
  mutate(C.MESSAGES_SCHEDULE_ALL_DUE, () => actions.scheduleAllDueFollowups(db));
  mutate(C.MESSAGES_UPDATE_QUEUED, (id, raw) => {
    const patch = Object(raw) as Record<string, unknown>;
    return actions.updateQueued(db, v.id(id), {
      subject: v.str(patch.subject, 'objet', 300, 1),
      body_text: v.str(patch.body_text, 'message', 20_000, 1),
    });
  });
  mutate(C.MESSAGES_RESCHEDULE, (id, iso) => actions.reschedule(db, v.id(id), v.isoDate(iso, 'horaire')));
  mutate(C.MESSAGES_CANCEL, (id) => actions.cancelMessage(db, v.id(id)));
  mutate(C.MESSAGES_SIMULATE_SEND_NOW, (id) => worker.simulateImmediateSend(v.id(id)));
  handle(C.MESSAGES_PREVIEW_SCHEDULE, (profile, niche, isFollowup, manualIso) =>
    computeNextSlot({
      db,
      profile: v.oneOf(profile, 'profil', ['artisan_terrain', 'bureau_pme']),
      niche: niche == null ? null : v.str(niche, 'niche', 200),
      isFollowup: isFollowup === true,
      manualIso: manualDate(manualIso),
    })
  );
  handle(C.MESSAGES_CHECK_DELIVERABILITY, (raw) => {
    const p = Object(raw) as Record<string, unknown>;
    return checkDeliverability(db, {
      email: v.str(p.email, 'email', 254),
      body_text: v.str(p.body_text, 'message', 20_000),
      custom_hook_used: v.str(p.custom_hook_used, 'accroche', 2000),
      is_first_email: v.bool(p.is_first_email, 'is_first_email'),
    });
  });

  // -------------------- OFFRES --------------------
  handle(C.OFFERS_LIST, () => db.listOffers());
  handle(C.OFFERS_CREATE, (input) => db.createOffer(v.offerInput(input)));
  handle(C.OFFERS_UPDATE, (id, input) => db.updateOffer(v.id(id), v.offerPatch(input)));
  handle(C.OFFERS_DELETE, (id) => db.deleteOffer(v.id(id)));
  handle(C.OFFERS_GET_STATS, () => db.getLabStats());

  // -------------------- GEO --------------------
  handle(C.GEO_SEARCH_COMPANIES, (query) => searchCompanies(v.str(query, 'recherche', 200)));
  handle(C.GEO_GEOCODE_ADDRESS, (query) => geocodeAddress(db, v.str(query, 'adresse', 500)));
  handle(C.GEO_REVERSE_DISTANCE, (lat, lon) => {
    const home = db.getSettings();
    const distance_km = calculateDistanceKm(
      home.home_latitude,
      home.home_longitude,
      v.num(lat, 'latitude', -90, 90),
      v.num(lon, 'longitude', -180, 180)
    );
    return { distance_km, label: formatDistanceEstimate(distance_km) };
  });

  // -------------------- GMAIL --------------------
  const gmailStatus = (): GmailConnectionStatus => {
    const settings = db.getSettings();
    return {
      hasClientConfig: oauth.hasClientConfig(),
      clientIdMasked: oauth.getClientIdMasked(),
      connected: oauth.isConnected(),
      emailAddress: oauth.getConnectedEmail(),
      lastSyncAt: db.getRawSetting('gmail_last_sync_at'),
      lastSyncError: db.getRawSetting('gmail_last_sync_error'),
      dryRun: settings.dry_run,
      globalPause: settings.global_pause,
    };
  };
  const connectedEmail = () => {
    const email = oauth.getConnectedEmail();
    if (!oauth.isConnected() || !email) throw new Error('Connectez d’abord votre compte Gmail.');
    return email;
  };
  const pickFile = async (name: string, extensions: string[], maxBytes: number) => {
    const win = getWindow();
    if (!win) return null;
    const res = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      filters: [{ name, extensions }],
    });
    const filePath = res.filePaths[0];
    if (res.canceled || !filePath) return null;
    if (fs.statSync(filePath).size > maxBytes) throw new Error('Fichier trop volumineux.');
    return { filePath, content: fs.readFileSync(filePath, 'utf8') };
  };

  handle(C.GMAIL_GET_STATUS, gmailStatus);
  handle(C.GMAIL_SAVE_CLIENT_CONFIG, (clientId, clientSecret) => {
    oauth.saveClientConfig(v.str(clientId, 'client_id', 500, 1), v.str(clientSecret, 'client_secret', 500, 1));
    return gmailStatus();
  });
  handle(C.GMAIL_IMPORT_CREDENTIALS_FILE, async () => {
    const file = await pickFile('credentials.json', ['json'], 100_000);
    if (file) oauth.importCredentialsJson(file.content);
    return gmailStatus();
  });
  handle(C.GMAIL_START_OAUTH, async () => {
    await oauth.startOAuth();
    return gmailStatus();
  });
  handle(C.GMAIL_DISCONNECT, () => {
    oauth.disconnect();
    return gmailStatus();
  });
  handle(C.GMAIL_TEST_CONNECTION, async () => {
    try {
      const { emailAddress } = await gmail.getProfile();
      return { ok: true, emailAddress, error: null };
    } catch (err) {
      return { ok: false, emailAddress: null, error: safeError(err) };
    }
  });
  handle(C.GMAIL_SYNC_NOW, () => runSync(ctx));
  handle(C.GMAIL_SCAN_SENT_HISTORY, (days) =>
    scanSentHistory(db, gmail, connectedEmail(), v.num(days, 'jours', 1, 365))
  );
  mutate(C.GMAIL_IMPORT_SENT_THREADS, (candidates) =>
    importSentThreads(db, v.list(candidates, 'fils', 200, v.gmailCandidate))
  );

  // -------------------- IMPORT / EXPORT --------------------
  handle(C.IMPORT_PICK_AND_PARSE_CSV, async () => {
    const file = await pickFile('CSV', ['csv', 'tsv', 'txt'], 5_000_000);
    return file ? parseCsvContent(file.content, file.filePath, db) : null;
  });
  mutate(C.IMPORT_COMMIT_CSV, (rows, offerId) =>
    commitCsvRows(db, v.list(rows, 'lignes', 10_000, v.csvRow), offerId == null ? null : v.id(offerId, 'offre'))
  );
  handle(C.IMPORT_BACKUP_DB, async () => {
    const win = getWindow();
    if (!win) return { savedPath: null };
    const res = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `mailmap-${new Date().toISOString().slice(0, 10)}.db`),
      filters: [{ name: 'Base SQLite', extensions: ['db'] }],
    });
    if (res.canceled || !res.filePath) return { savedPath: null };
    if (path.resolve(res.filePath).toLowerCase() === path.resolve(db.filePath).toLowerCase()) {
      throw new Error('Choisissez un autre fichier que la base active.');
    }
    // Copie temporaire puis renommage : une sauvegarde précédente n'est jamais perdue sur échec.
    const tmp = `${res.filePath}.tmp`;
    fs.rmSync(tmp, { force: true });
    db.raw.prepare('VACUUM INTO ?').run(tmp);
    fs.renameSync(tmp, res.filePath);
    return { savedPath: res.filePath };
  });
  handle(C.IMPORT_OPEN_DATA_FOLDER, async () => {
    const error = await shell.openPath(path.dirname(db.filePath));
    if (error) throw new Error(error);
  });
  mutate(C.IMPORT_SEED_DEMO, () => {
    if (db.getSettings().dry_run === false) {
      throw new Error('Les données de démonstration ne se chargent qu’en mode Simulation.');
    }
    return seedDemoData(db);
  });
  mutate(C.IMPORT_CLEAR_DEMO, () => clearDemoData(db));

  // -------------------- IA --------------------
  const aiConfig = (): AIConfigStatus => {
    const apiKey = vault.getSecret(VAULT_KEYS.AI_API_KEY);
    return {
      provider: (vault.getSecret(VAULT_KEYS.AI_PROVIDER) as AIProvider | null) ?? 'none',
      model: vault.getSecret(VAULT_KEYS.AI_MODEL) ?? '',
      hasApiKey: Boolean(apiKey),
      apiKeyMasked: vault.maskSecret(apiKey),
    };
  };
  const aiCredentials = () => {
    const { provider, model } = aiConfig();
    return { provider, model, apiKey: vault.getSecret(VAULT_KEYS.AI_API_KEY) ?? '' };
  };
  handle(C.AI_GET_CONFIG, aiConfig);
  handle(C.AI_SAVE_CONFIG, (raw) => {
    const p = Object(raw) as Record<string, unknown>;
    const provider = v.oneOf(p.provider, 'fournisseur', v.AI_PROVIDERS);
    const model = v.str(p.model, 'modèle', 200).trim();
    const apiKey = p.apiKey == null ? '' : v.str(p.apiKey, 'clé API', 500).trim();
    // La clé d'un fournisseur ne doit jamais partir chez un autre.
    if (provider === 'none' || provider !== aiConfig().provider) vault.deleteSecret(VAULT_KEYS.AI_API_KEY);
    if (apiKey && provider !== 'none') vault.setSecret(VAULT_KEYS.AI_API_KEY, apiKey);
    vault.setSecret(VAULT_KEYS.AI_PROVIDER, provider);
    vault.setSecret(VAULT_KEYS.AI_MODEL, model);
    return aiConfig();
  });
  handle(C.AI_TEST_KEY, async () => {
    const res = await testAiKey(aiCredentials());
    return { ok: res.ok, error: res.error && v.redact(res.error, secrets()) };
  });
  handle(C.AI_GENERATE_HOOK, async (input) => ({
    hook: await generateCustomHook(aiCredentials(), v.hookInput(input)),
  }));

  // -------------------- CARTE --------------------
  const cartoStatus = (): CartoKeyStatus => {
    const apiKey = vault.getSecret(VAULT_KEYS.CARTO_API_KEY);
    return { hasApiKey: Boolean(apiKey), apiKeyMasked: vault.maskSecret(apiKey) };
  };
  handle(C.CARTO_GET_STATUS, cartoStatus);
  handle(C.CARTO_SAVE_KEY, (apiKey) => {
    vault.setSecret(VAULT_KEYS.CARTO_API_KEY, v.cartoKey(apiKey));
    return cartoStatus();
  });

  // -------------------- RÉGLAGES --------------------
  const saveSettings = (patch: Partial<AppSettings>) => {
    const saved = actions.applySettings(db, patch);
    onSettingsChanged(saved);
    return saved;
  };
  handle(C.SETTINGS_GET, () => db.getSettings());
  mutate(C.SETTINGS_UPDATE, (patch) => saveSettings(v.settingsPatch(patch)));
  mutate(C.SETTINGS_SET_GLOBAL_PAUSE, (paused) => saveSettings({ global_pause: v.bool(paused, 'pause') }));
  mutate(C.SETTINGS_SET_DRY_RUN, (dryRun) => saveSettings({ dry_run: v.bool(dryRun, 'simulation') }));
  handle(C.SETTINGS_OPEN_EXTERNAL, (url) => shell.openExternal(v.httpUrl(url)));
}
