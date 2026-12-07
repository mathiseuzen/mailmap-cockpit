import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, Tray, app, dialog, session, shell } from 'electron';
import { IPC_CHANNELS as C } from '../shared/ipc';
import type { AppSettings } from '../shared/types';
import { handleCartoTiles, registerCartoScheme } from './cartoProtocol';
import { MailMapDB } from './db/database';
import { ensureDefaultOffers } from './db/seed';
import { GmailClient } from './gmail/client';
import { GmailOAuthManager } from './gmail/oauth';
import { createGmailTransport } from './gmailTransport';
import { httpUrl } from './ipcValidation';
import { type AppContext, createEmitter, registerIpc, runSync } from './ipc';
import { SchedulerWorker } from './scheduler/worker';
import { SecretVault } from './security/vault';

const root = path.join(__dirname, '..');
const devUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL;

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let db: MailMapDB | null = null;
let worker: SchedulerWorker | null = null;
let quitting = false;

function showWindow(): void {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function openHttpExternally(url: string): void {
  try {
    void shell.openExternal(httpUrl(url));
  } catch {
    // Protocole non autorisé : ignoré
  }
}

function createWindow(onReady: () => void): BrowserWindow {
  const window = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#f7f7f8',
    icon: path.join(root, 'build/icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    openHttpExternally(url);
    return { action: 'deny' };
  });
  const appUrl = devUrl ?? pathToFileURL(path.join(root, 'dist/index.html')).toString();
  window.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(appUrl)) return;
    event.preventDefault();
    openHttpExternally(url);
  });
  window.webContents.once('did-finish-load', onReady);
  window.on('close', (event) => {
    if (!quitting && db?.getSettings().minimize_to_tray) {
      event.preventDefault();
      window.hide();
    }
  });
  window.on('closed', () => {
    win = null;
  });

  void window.loadURL(appUrl);
  return window;
}

function applyLoginItem(settings: AppSettings): void {
  // En développement, cela enregistrerait electron.exe au démarrage de Windows.
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.launch_at_startup });
}

function bootstrap(): void {
  db = new MailMapDB(path.join(app.getPath('userData'), 'mailmap.db'));
  const database = db;
  ensureDefaultOffers(database);

  // Sans DPAPI, le coffre refuse d'écrire plutôt que de retomber sur un stockage lisible.
  const noDpapi = (): never => {
    throw new Error('Chiffrement Windows (DPAPI) indisponible : secret non enregistré.');
  };
  const vault = new SecretVault(database, { crypto: { encrypt: noDpapi, decrypt: noDpapi } });
  const oauth = new GmailOAuthManager(vault);
  const gmail = new GmailClient(() => oauth.getValidAccessToken());

  const getWindow = () => win;
  const events = createEmitter(getWindow);

  const scheduler = new SchedulerWorker({
    db: database,
    ...createGmailTransport(database, oauth, gmail),
    onSendSuccess: (prospect, _message, isDryRun) => {
      events.notify(
        'success',
        isDryRun ? 'Envoi simulé' : 'Mail envoyé',
        `${prospect.company_name} (${prospect.email})`,
        prospect.id
      );
      events.queueChanged();
    },
    onCircuitBreakerTripped: (prospect, reason) => {
      events.notify(
        'warning',
        'Envoi annulé',
        `${prospect.company_name} : ${reason === 'replied' ? 'réponse reçue' : 'adresse en échec'}.`,
        prospect.id
      );
      events.queueChanged();
    },
    onCatchUp: (notice) => {
      events.send(C.EVT_CATCHUP_NOTICE, notice);
      events.queueChanged();
    },
  });
  worker = scheduler;

  // Les reports et échecs d'un tick n'ont pas de callback : on compare la file avant/après.
  const snapshot = () =>
    JSON.stringify(database.listQueuedMessages().map((m) => [m.id, m.state, m.scheduled_for]));
  const tick = scheduler.tick.bind(scheduler);
  scheduler.tick = async () => {
    const before = snapshot();
    await tick();
    if (snapshot() !== before) events.queueChanged();
  };

  const ctx: AppContext = { db: database, vault, oauth, gmail, worker: scheduler, getWindow };
  registerIpc(ctx, applyLoginItem);
  handleCartoTiles(vault);

  let lastSyncMs = 0;
  const autoSync = () => {
    const intervalMs = database.getSettings().auto_sync_interval_minutes * 60_000;
    if (!oauth.isConnected() || Date.now() - lastSyncMs < intervalMs) return;
    lastSyncMs = Date.now();
    runSync(ctx).catch((err) => console.error('[sync]', err instanceof Error ? err.message : err));
  };

  session.defaultSession.setPermissionRequestHandler((_wc, permission, done) =>
    done(permission === 'clipboard-sanitized-write')
  );
  Menu.setApplicationMenu(null);

  // Le worker démarre une fois l'interface chargée, pour que l'avis de rattrapage lui parvienne.
  win = createWindow(() => {
    scheduler.start();
    autoSync();
    setInterval(autoSync, 60_000);
  });

  tray = new Tray(path.join(root, 'build/tray.png'));
  tray.setToolTip('MailMap Prospection');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Ouvrir MailMap', click: showWindow },
      { label: 'Quitter', click: () => app.quit() },
    ])
  );
  tray.on('click', showWindow);
}

app.setName('MailMap Prospection'); // fixe %APPDATA%\MailMap Prospection, en dev comme en production
app.setAppUserModelId('com.euzen.mailmap-prospection');
registerCartoScheme();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    worker?.stop();
    tray?.destroy();
    db?.close();
    db = null;
  });
  app
    .whenReady()
    .then(bootstrap)
    .catch((err) => {
      dialog.showErrorBox('MailMap Prospection', err instanceof Error ? err.message : String(err));
      app.quit();
    });
}
