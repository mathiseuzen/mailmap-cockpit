import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type {
  AIConfigStatus,
  AppSettings,
  AppToastNotification,
  CatchUpNotification,
  GmailConnectionStatus,
  Offer,
  ProspectWithSummary,
  QueueOverview,
} from '@shared/types';
import { Sidebar, type ScreenId } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { CockpitScreen } from './screens/CockpitScreen';
import { NewProspectScreen } from './screens/NewProspectScreen';
import { QueueSyncScreen, type QueueTabId } from './screens/QueueSyncScreen';
import { OffersLabScreen } from './screens/OffersLabScreen';
import { SettingsScreen } from './screens/SettingsScreen';

const FALLBACK_SETTINGS: AppSettings = {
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

export function App(): React.ReactElement {
  const [activeScreen, setActiveScreen] = useState<ScreenId>('cockpit');
  const [selectedProspectId, setSelectedProspectId] = useState<number | null>(null);
  const [draftProspectForComposer, setDraftProspectForComposer] =
    useState<ProspectWithSummary | null>(null);
  const [queueInitialTab, setQueueInitialTab] = useState<QueueTabId>('queue');

  const [prospects, setProspects] = useState<ProspectWithSummary[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [gmailStatus, setGmailStatus] = useState<GmailConnectionStatus | null>(null);
  const [aiConfig, setAiConfig] = useState<AIConfigStatus | null>(null);
  const [queueOverview, setQueueOverview] = useState<QueueOverview | null>(null);

  const [syncing, setSyncing] = useState(false);
  const [catchUpNotice, setCatchUpNotice] = useState<CatchUpNotification | null>(null);
  const [toasts, setToasts] = useState<AppToastNotification[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (input: Omit<AppToastNotification, 'id' | 'createdAt'>) => {
      const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const toast: AppToastNotification = {
        ...input,
        id,
        createdAt: new Date().toISOString(),
      };
      setToasts((prev) => [...prev.slice(-4), toast]);
      window.setTimeout(() => {
        dismissToast(id);
      }, 6000);
    },
    [dismissToast]
  );

  const refreshAll = useCallback(async () => {
    if (!window.mailmap) return;
    try {
      // En premier et seul : le badge Simulation/Réel ne doit pas dépendre de Gmail ou de l'IA
      setSettings(await window.mailmap.settings.get());
      const [
        loadedProspects,
        loadedOffers,
        loadedGmail,
        loadedAi,
        loadedQueue,
      ] = await Promise.all([
        window.mailmap.prospects.list(),
        window.mailmap.offers.list(),
        window.mailmap.gmail.getStatus(),
        window.mailmap.ai.getConfig(),
        window.mailmap.messages.listQueue(),
      ]);
      setProspects(loadedProspects);
      setOffers(loadedOffers);
      setGmailStatus(loadedGmail);
      setAiConfig(loadedAi);
      setQueueOverview(loadedQueue);
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Chargement des données impossible',
        body: err instanceof Error ? err.message : String(err),
      });
    }
  }, [pushToast]);

  const refreshOffersOnly = useCallback(async () => {
    if (!window.mailmap) return;
    const [loadedOffers, loadedProspects] = await Promise.all([
      window.mailmap.offers.list(),
      window.mailmap.prospects.list(),
    ]);
    setOffers(loadedOffers);
    setProspects(loadedProspects);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (!window.mailmap?.events) return;

    const unsubSync = window.mailmap.events.onSyncUpdate(() => {
      void refreshAll();
    });

    const unsubQueue = window.mailmap.events.onQueueChanged(() => {
      void refreshAll();
    });

    const unsubNotif = window.mailmap.events.onNotification((toast) => {
      setToasts((prev) => [...prev.slice(-4), toast]);
      window.setTimeout(() => {
        dismissToast(toast.id);
      }, 6500);
    });

    const unsubCatchUp = window.mailmap.events.onCatchUpNotice((notice) => {
      setCatchUpNotice(notice);
      void refreshAll();
    });

    return () => {
      unsubSync();
      unsubQueue();
      unsubNotif();
      unsubCatchUp();
    };
  }, [dismissToast, refreshAll]);

  const handleTogglePause = useCallback(async () => {
    if (!window.mailmap) return;
    try {
      const nextPaused = !settings.global_pause;
      const updated = await window.mailmap.settings.setGlobalPause(nextPaused);
      setSettings(updated);
      const gStatus = await window.mailmap.gmail.getStatus();
      setGmailStatus(gStatus);
      pushToast({
        level: nextPaused ? 'warning' : 'success',
        title: nextPaused ? 'File en pause globale' : 'File active',
        body: nextPaused
          ? 'Aucun mail programmé ne partira tant que la pause est active.'
          : "Les prochains mails programmés partiront normalement à l'heure prévue.",
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur',
        body: err instanceof Error ? err.message : 'Impossible de modifier la pause globale.',
      });
    }
  }, [pushToast, settings.global_pause]);

  const handleSyncNow = useCallback(async () => {
    if (!window.mailmap || syncing) return;
    setSyncing(true);
    try {
      const report = await window.mailmap.gmail.syncNow();
      await refreshAll();
      if (report.errors.length > 0) {
        pushToast({
          level: 'warning',
          title: 'Synchro terminée avec avertissement',
          body: report.errors[0],
        });
      } else {
        pushToast({
          level: report.newRepliesDetected > 0 ? 'success' : 'info',
          title:
            report.newRepliesDetected > 0
              ? `🟢 ${report.newRepliesDetected} nouvelle(s) réponse(s) !`
              : 'Synchronisation terminée',
          body: `${report.checkedThreads} fil(s) vérifié(s) · ${report.movedToFollowupDue} à relancer · ${report.bouncesDetected} bounce(s).`,
        });
      }
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Échec de synchronisation',
        body: err instanceof Error ? err.message : 'Erreur lors de la synchro Gmail.',
      });
    } finally {
      setSyncing(false);
    }
  }, [pushToast, refreshAll, syncing]);

  const actionNeededCount = useMemo(
    () =>
      prospects.filter(
        (p) => p.status === 'replied' || p.status === 'followup_due'
      ).length,
    [prospects]
  );

  const queuedCount = queueOverview?.quotas.queuedCount ?? queueOverview?.queued.length ?? 0;

  const handleNavigate = useCallback((screen: ScreenId) => {
    if (screen === 'queue') {
      setQueueInitialTab('queue');
    }
    setActiveScreen(screen);
  }, []);

  return (
    <div className="appli">
      <Sidebar
        activeScreen={activeScreen}
        onNavigate={handleNavigate}
        actionNeededCount={actionNeededCount}
        queuedCount={queuedCount}
      />

      <div className="contenu">
        <TopBar
          activeScreen={activeScreen}
          settings={settings}
          gmailStatus={gmailStatus}
          quotas={queueOverview?.quotas ?? null}
          syncing={syncing}
          onNavigate={handleNavigate}
          onTogglePause={() => {
            void handleTogglePause();
          }}
          onSyncNow={() => {
            void handleSyncNow();
          }}
        />

        {catchUpNotice && (
          <div className="banniere-rattrapage" role="status">
            <div className="banniere-rattrapage-texte">
              <Sparkles size={16} style={{ color: 'var(--accent)', flex: 'none' }} />
              <span>
                <strong>Rattrapage automatique au réveil :</strong> {catchUpNotice.summary} (
                {catchUpNotice.count} message{catchUpNotice.count > 1 ? 's' : ''})
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                className="bouton-discret"
                onClick={() => {
                  setQueueInitialTab('queue');
                  setActiveScreen('queue');
                  setCatchUpNotice(null);
                }}
              >
                Voir la file
              </button>
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setCatchUpNotice(null)}
                aria-label="Fermer la notification de rattrapage"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        <main className="zone-principale">
          {activeScreen === 'cockpit' && (
            <CockpitScreen
              prospects={prospects}
              offers={offers}
              settings={settings}
              selectedProspectId={selectedProspectId}
              onSelectProspect={setSelectedProspectId}
              onNavigateNew={(draftProspect) => {
                setDraftProspectForComposer(draftProspect ?? null);
                setActiveScreen('new');
              }}
              onNavigateImport={(tab) => {
                setQueueInitialTab(tab);
                setActiveScreen('queue');
              }}
              onRefreshAll={refreshAll}
              pushToast={pushToast}
            />
          )}

          {activeScreen === 'new' && (
            <NewProspectScreen
              offers={offers}
              settings={settings}
              aiConfig={aiConfig}
              draftProspect={draftProspectForComposer}
              onClearDraftProspect={() => setDraftProspectForComposer(null)}
              onNavigateSettings={() => setActiveScreen('settings')}
              onSavedProspect={async (prospectId, goCockpit) => {
                await refreshAll();
                setDraftProspectForComposer(null);
                if (goCockpit) {
                  setSelectedProspectId(prospectId);
                  setActiveScreen('cockpit');
                }
              }}
              pushToast={pushToast}
            />
          )}

          {activeScreen === 'queue' && (
            <QueueSyncScreen
              queueOverview={queueOverview}
              offers={offers}
              settings={settings}
              gmailStatus={gmailStatus}
              initialTab={queueInitialTab}
              syncing={syncing}
              onSyncNow={handleSyncNow}
              onTogglePause={handleTogglePause}
              onRefreshAll={refreshAll}
              onOpenProspectInCockpit={(prospectId) => {
                setSelectedProspectId(prospectId);
                setActiveScreen('cockpit');
              }}
              onNavigateSettings={() => setActiveScreen('settings')}
              pushToast={pushToast}
            />
          )}

          {activeScreen === 'offers' && (
            <OffersLabScreen
              offers={offers}
              onRefreshOffers={refreshOffersOnly}
              pushToast={pushToast}
            />
          )}

          {activeScreen === 'settings' && (
            <SettingsScreen
              settings={settings}
              gmailStatus={gmailStatus}
              aiConfig={aiConfig}
              onRefreshAll={refreshAll}
              pushToast={pushToast}
            />
          )}
        </main>

        {toasts.length > 0 && (
          <div className="toasts-pile" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className={`toast-carte ${t.level}`}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: '0.84rem' }}>{t.title}</div>
                  <div className="discret petit" style={{ marginTop: 2 }}>
                    {t.body}
                  </div>
                  {t.prospectId !== undefined && (
                    <button
                      type="button"
                      className="lien"
                      style={{ marginTop: 5 }}
                      onClick={() => {
                        setSelectedProspectId(t.prospectId ?? null);
                        setActiveScreen('cockpit');
                        dismissToast(t.id);
                      }}
                    >
                      Ouvrir la fiche contact →
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  className="lien"
                  style={{ color: 'var(--texte-2)' }}
                  onClick={() => dismissToast(t.id)}
                  aria-label="Fermer"
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export default App;
