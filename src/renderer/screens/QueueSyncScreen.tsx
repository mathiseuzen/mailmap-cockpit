import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckSquare,
  Edit3,
  FileSpreadsheet,
  Inbox,
  Pause,
  Play,
  RefreshCw,
  Send,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppSettings,
  AppToastNotification,
  CsvParseResult,
  GmailConnectionStatus,
  GmailImportCandidate,
  Offer,
  QueueOverview,
  QueuedMessageView,
} from '@shared/types';
import {
  MessageStateBadge,
  StatusBadge,
  formatDateTimeFr,
  fromLocalDatetimeInputValue,
  nextFollowupStep,
  toLocalDatetimeInputValue,
} from '../components/StatusBadge';

export type QueueTabId = 'queue' | 'gmail' | 'csv';

export interface QueueSyncScreenProps {
  queueOverview: QueueOverview | null;
  offers: Offer[];
  settings: AppSettings;
  gmailStatus: GmailConnectionStatus | null;
  initialTab: QueueTabId;
  syncing: boolean;
  onSyncNow: () => Promise<void>;
  onTogglePause: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onOpenProspectInCockpit: (prospectId: number) => void;
  onNavigateSettings: () => void;
  pushToast: (toast: Omit<AppToastNotification, 'id' | 'createdAt'>) => void;
}

export function QueueSyncScreen({
  queueOverview,
  offers,
  settings,
  gmailStatus,
  initialTab,
  syncing,
  onSyncNow,
  onTogglePause,
  onRefreshAll,
  onOpenProspectInCockpit,
  onNavigateSettings,
  pushToast,
}: QueueSyncScreenProps): React.ReactElement {
  const [activeTab, setActiveTab] = useState<QueueTabId>(initialTab);

  // Modales d'édition / décalage d'un message programmé
  const [editingMsg, setEditingMsg] = useState<QueuedMessageView | null>(null);
  const [modalSubject, setModalSubject] = useState('');
  const [modalBody, setModalBody] = useState('');
  const [reschedulingMsg, setReschedulingMsg] = useState<QueuedMessageView | null>(null);
  const [modalDatetime, setModalDatetime] = useState('');
  const [validatingAllDue, setValidatingAllDue] = useState(false);

  // Onglet 2 : Rattrapage Gmail (in:sent)
  const [scanDays, setScanDays] = useState<30 | 60 | 90>(60);
  const [scanningSent, setScanningSent] = useState(false);
  const [gmailCandidates, setGmailCandidates] = useState<GmailImportCandidate[]>([]);
  const [selectedThreadIds, setSelectedThreadIds] = useState<Set<string>>(new Set());
  const [importingGmail, setImportingGmail] = useState(false);

  // Onglet 3 : Import CSV
  const [csvResult, setCsvResult] = useState<CsvParseResult | null>(null);
  const [excludeCsvDuplicates, setExcludeCsvDuplicates] = useState(true);
  // undefined = pas encore choisi (1re offre), null = « sans offre » choisi
  const [csvOfferChoice, setCsvOfferChoice] = useState<number | null | undefined>(undefined);
  const csvDefaultOfferId = csvOfferChoice === undefined ? offers[0]?.id ?? null : csvOfferChoice;
  const [committingCsv, setCommittingCsv] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const quotas = queueOverview?.quotas ?? {
    sentNew24h: 0,
    sentFollowups24h: 0,
    maxNewPerDay: settings.max_new_per_day,
    maxFollowupsPerDay: settings.max_followups_per_day,
    queuedCount: 0,
    dryRunSent24h: 0,
  };

  const queuedSorted = useMemo(() => {
    const list = queueOverview?.queued ?? [];
    return [...list].sort((a, b) => {
      const ta = new Date(a.scheduled_for ?? a.created_at).getTime();
      const tb = new Date(b.scheduled_for ?? b.created_at).getTime();
      return ta - tb;
    });
  }, [queueOverview?.queued]);

  const dueFollowups = queueOverview?.dueFollowups ?? [];
  const recentHistory = queueOverview?.recentSentOrFailed ?? [];

  const handleValidateAllDueFollowups = async () => {
    if (validatingAllDue || dueFollowups.length === 0) return;
    setValidatingAllDue(true);
    try {
      const res = await window.mailmap.messages.scheduleAllDueFollowups();
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: `⚡ ${res.scheduledCount} relance(s) programmée(s)`,
        body: 'Les relances ont été réparties automatiquement sur les meilleurs créneaux.',
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur validation relances',
        body: err instanceof Error ? err.message : 'Impossible de programmer les relances dues.',
      });
    } finally {
      setValidatingAllDue(false);
    }
  };

  const handleScheduleSingleDue = async (prospectId: number) => {
    try {
      const detail = await window.mailmap.prospects.getDetail(prospectId);
      const step = detail && nextFollowupStep(detail.prospect.status, detail.messages);
      if (!step) throw new Error('Maximum de 2 relances déjà atteint.');
      const msg = await window.mailmap.messages.scheduleFollowup({
        prospect_id: prospectId,
        sequence_step: step,
      });
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Relance programmée',
        body: `Prévue pour ${formatDateTimeFr(msg.scheduled_for)}`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur relance',
        body: err instanceof Error ? err.message : 'Impossible de programmer cette relance.',
      });
    }
  };

  const handleSaveEditedQueued = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMsg) return;
    try {
      await window.mailmap.messages.updateQueued(editingMsg.id, {
        subject: modalSubject.trim(),
        body_text: modalBody,
      });
      setEditingMsg(null);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Mail mis à jour',
        body: `Le message pour ${editingMsg.company_name} a été modifié.`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur modification',
        body: err instanceof Error ? err.message : 'Échec de sauvegarde.',
      });
    }
  };

  const handleSaveReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedulingMsg) return;
    const iso = fromLocalDatetimeInputValue(modalDatetime);
    if (!iso) return;
    try {
      await window.mailmap.messages.reschedule(reschedulingMsg.id, iso);
      setReschedulingMsg(null);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Horaire décalé',
        body: `Nouveau départ : ${formatDateTimeFr(iso)}`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur reprogrammation',
        body: err instanceof Error ? err.message : 'Échec du décalage horaire.',
      });
    }
  };

  const handleCancelQueued = async (msg: QueuedMessageView) => {
    try {
      await window.mailmap.messages.cancel(msg.id);
      await onRefreshAll();
      pushToast({
        level: 'info',
        title: 'Mail annulé',
        body: `Envoi vers ${msg.company_name} retiré de la file.`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur annulation',
        body: err instanceof Error ? err.message : 'Impossible d’annuler.',
      });
    }
  };

  const handleSimulateNow = async (msg: QueuedMessageView) => {
    try {
      const res = await window.mailmap.messages.simulateSendNow(msg.id);
      await onRefreshAll();
      if (res.ok) {
        pushToast({
          level: 'success',
          title: '🧪 Envoi simulé (DRY_RUN)',
          body: `${msg.company_name} marqué comme envoyé sans expédition réelle.`,
        });
      } else {
        pushToast({
          level: 'warning',
          title: 'Simulation stoppée',
          body: res.reason ?? 'Coupe-circuit déclenché.',
        });
      }
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur simulation',
        body: err instanceof Error ? err.message : 'Échec simulation.',
      });
    }
  };

  // Onglet 2 : Scan Gmail in:sent
  const handleScanSentHistory = async () => {
    if (scanningSent) return;
    setScanningSent(true);
    try {
      const list = await window.mailmap.gmail.scanSentHistory(scanDays);
      setGmailCandidates(list);
      const initialSel = new Set<string>();
      for (const c of list) {
        if (!c.already_in_db) {
          initialSel.add(c.gmail_thread_id);
        }
      }
      setSelectedThreadIds(initialSel);
      pushToast({
        level: 'info',
        title: 'Scan Gmail terminé',
        body: `${list.length} fil(s) détecté(s) sur les ${scanDays} derniers jours.`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Impossible de scanner Gmail',
        body:
          err instanceof Error
            ? err.message
            : 'Vérifiez que votre compte Gmail est connecté dans les Réglages.',
      });
    } finally {
      setScanningSent(false);
    }
  };

  const toggleCandidate = (threadId: string) => {
    setSelectedThreadIds((prev) => {
      const next = new Set(prev);
      if (next.has(threadId)) next.delete(threadId);
      else next.add(threadId);
      return next;
    });
  };

  const handleImportSelectedGmail = async () => {
    const selected = gmailCandidates.filter((c) => selectedThreadIds.has(c.gmail_thread_id));
    if (selected.length === 0 || importingGmail) return;
    setImportingGmail(true);
    try {
      const res = await window.mailmap.gmail.importSentThreads(selected);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: `📥 ${res.importedCount} prospect(s) importé(s) depuis Gmail`,
        body: 'Leurs fils et messages sont désormais suivis dans MailMap.',
      });
      await handleScanSentHistory();
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur import Gmail',
        body: err instanceof Error ? err.message : 'Échec de l’importation.',
      });
    } finally {
      setImportingGmail(false);
    }
  };

  // Onglet 3 : Import CSV
  const handlePickCsv = async () => {
    try {
      const parsed = await window.mailmap.importExport.pickAndParseCsv();
      if (parsed) {
        setCsvResult(parsed);
      }
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur lecture CSV',
        body: err instanceof Error ? err.message : 'Fichier CSV invalide.',
      });
    }
  };

  const csvRowsToImport = useMemo(() => {
    if (!csvResult) return [];
    return excludeCsvDuplicates
      ? csvResult.rows.filter((r) => !r.duplicateInDb)
      : csvResult.rows;
  }, [csvResult, excludeCsvDuplicates]);

  const handleCommitCsv = async () => {
    if (!csvResult || csvRowsToImport.length === 0 || committingCsv) return;
    setCommittingCsv(true);
    try {
      const res = await window.mailmap.importExport.commitCsvImport(
        csvRowsToImport,
        csvDefaultOfferId
      );
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: `📊 ${res.importedCount} prospect(s) importé(s)`,
        body:
          res.skippedDuplicates > 0
            ? `${res.skippedDuplicates} doublon(s) ignoré(s).`
            : 'Tous les prospects ont été ajoutés et géolocalisés.',
      });
      setCsvResult(null);
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur import CSV',
        body: err instanceof Error ? err.message : 'Impossible d’importer le CSV.',
      });
    } finally {
      setCommittingCsv(false);
    }
  };

  const newPct = Math.min(
    100,
    Math.round((quotas.sentNew24h / Math.max(1, quotas.maxNewPerDay)) * 100)
  );
  const fuPct = Math.min(
    100,
    Math.round((quotas.sentFollowups24h / Math.max(1, quotas.maxFollowupsPerDay)) * 100)
  );

  return (
    <div className="ecran">
      {/* Barre d'onglets */}
      <div className="onglets-barre">
        <div className="onglets" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            className={`onglet-btn ${activeTab === 'queue' ? 'actif' : ''}`}
            onClick={() => setActiveTab('queue')}
          >
            ⏱️ File d’envoi & Relances dues ({queuedSorted.length + dueFollowups.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'gmail'}
            className={`onglet-btn ${activeTab === 'gmail' ? 'actif' : ''}`}
            onClick={() => setActiveTab('gmail')}
          >
            📥 Rattrapage Gmail (in:sent)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'csv'}
            className={`onglet-btn ${activeTab === 'csv' ? 'actif' : ''}`}
            onClick={() => setActiveTab('csv')}
          >
            📊 Import CSV (Google Sheet)
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className={`bouton-discret ${settings.global_pause ? 'actif' : ''}`}
            onClick={() => {
              void onTogglePause();
            }}
          >
            {settings.global_pause ? (
              <>
                <Play size={14} />
                <span>Reprendre la file</span>
              </>
            ) : (
              <>
                <Pause size={14} />
                <span>Pause Globale</span>
              </>
            )}
          </button>

          <button
            type="button"
            className="bouton-accent"
            disabled={syncing}
            onClick={() => {
              void onSyncNow();
            }}
          >
            <RefreshCw size={14} className={syncing ? 'spin' : undefined} />
            <span>{syncing ? 'Synchronisation…' : 'Synchroniser Gmail'}</span>
          </button>
        </div>
      </div>

      {/* ONGLET 1 : FILE D'ENVOI & RELANCES DUES */}
      {activeTab === 'queue' && (
        <div className="defile" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Jauges Quotas 24h */}
          <div className="grille-champs-2">
            <div className="carte-compacte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="etiquette">Quota 24h — Premiers contacts</span>
                <strong>
                  {quotas.sentNew24h} / {quotas.maxNewPerDay} nouveaux
                  {settings.dry_run && quotas.dryRunSent24h > 0
                    ? ` (${quotas.dryRunSent24h} simulés)`
                    : ''}
                </strong>
              </div>
              <div className="jauge-piste">
                <div
                  className="jauge-remplissage"
                  style={{
                    width: `${newPct}%`,
                    background: newPct >= 90 ? 'var(--orange)' : 'var(--accent)',
                  }}
                />
              </div>
            </div>

            <div className="carte-compacte" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="etiquette">Quota 24h — Relances dans le fil</span>
                <strong>
                  {quotas.sentFollowups24h} / {quotas.maxFollowupsPerDay} relances
                </strong>
              </div>
              <div className="jauge-piste">
                <div
                  className="jauge-remplissage"
                  style={{
                    width: `${fuPct}%`,
                    background: fuPct >= 90 ? 'var(--orange)' : 'var(--violet)',
                  }}
                />
              </div>
            </div>
          </div>

          {/* Bloc À relancer aujourd'hui */}
          <section className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <h2>🔔 À relancer aujourd’hui ({dueFollowups.length})</h2>
                <p className="discret petit">
                  Prospects sans réponse après le délai ouvré (J+{settings.followup_1_business_days}{' '}
                  / J+{settings.followup_2_business_days}) prêts à recevoir une relance courte dans
                  le même fil.
                </p>
              </div>
              <button
                type="button"
                className="bouton"
                disabled={dueFollowups.length === 0 || validatingAllDue}
                onClick={() => {
                  void handleValidateAllDueFollowups();
                }}
              >
                <Zap size={15} />
                <span>
                  {validatingAllDue
                    ? 'Programmation…'
                    : `⚡ Valider toutes les relances dues (${dueFollowups.length})`}
                </span>
              </button>
            </div>

            {dueFollowups.length === 0 ? (
              <div className="discret petit">
                Aucune relance en attente de validation pour aujourd’hui.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {dueFollowups.map((p) => (
                  <div
                    key={p.id}
                    className="carte-compacte"
                    style={{
                      background: 'var(--surface-2)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <strong>{p.company_name}</strong>
                        <StatusBadge status={p.status} compact />
                        {p.city && <span className="discret petit">{p.city}</span>}
                      </div>
                      <div className="discret petit" style={{ marginTop: 2 }}>
                        {p.contact_name ? `${p.contact_name} · ` : ''}
                        {p.email}
                        {p.last_subject ? ` — « ${p.last_subject} »` : ''}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        className="bouton-discret"
                        onClick={() => onOpenProspectInCockpit(p.id)}
                      >
                        Relire la fiche
                      </button>
                      <button
                        type="button"
                        className="bouton-discret actif"
                        onClick={() => {
                          void handleScheduleSingleDue(p.id);
                        }}
                      >
                        ⚡ Programmer relance
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Timeline heure par heure des mails programmés */}
          <section className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h2>🟣 Timeline des prochains départs ({queuedSorted.length})</h2>
              {settings.global_pause && (
                <span className="badge-statut" style={{ color: 'var(--orange)', background: 'var(--orange-fond)' }}>
                  ⏸ Envois suspendus (Pause Globale)
                </span>
              )}
            </div>

            {queuedSorted.length === 0 ? (
              <div className="discret petit" style={{ padding: '8px 0' }}>
                Aucun mail en file d’attente pour le moment.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {queuedSorted.map((msg) => {
                  const dt = msg.scheduled_for ? new Date(msg.scheduled_for) : null;
                  const hourLabel =
                    dt && !Number.isNaN(dt.getTime())
                      ? dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
                      : '--:--';
                  const dayLabel =
                    dt && !Number.isNaN(dt.getTime())
                      ? dt.toLocaleDateString('fr-FR', {
                          weekday: 'short',
                          day: '2-digit',
                          month: '2-digit',
                        })
                      : '';

                  return (
                    <div
                      key={msg.id}
                      className="carte-compacte"
                      style={{
                        background: 'var(--surface-2)',
                        display: 'grid',
                        gridTemplateColumns: '94px minmax(0, 1fr) auto',
                        gap: 12,
                        alignItems: 'center',
                      }}
                    >
                      <div
                        style={{
                          textAlign: 'center',
                          padding: '6px 8px',
                          borderRadius: 'var(--rayon-petit)',
                          background: 'var(--violet-fond)',
                          border: '1px solid rgba(191, 90, 242, 0.35)',
                        }}
                      >
                        <div style={{ fontWeight: 700, fontSize: '1.05rem', color: 'var(--violet)' }}>
                          {hourLabel}
                        </div>
                        <div className="discret" style={{ fontSize: '0.68rem' }}>
                          {dayLabel}
                        </div>
                      </div>

                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="lien"
                            style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--texte)' }}
                            onClick={() => onOpenProspectInCockpit(msg.prospect_id)}
                          >
                            {msg.company_name}
                          </button>
                          <MessageStateBadge
                            state={msg.state}
                            direction={msg.direction}
                            step={msg.sequence_step}
                          />
                          {msg.offer_name && <span className="tag-discret">{msg.offer_name}</span>}
                        </div>
                        <div style={{ fontWeight: 600, fontSize: '0.83rem', marginTop: 3 }}>
                          {msg.subject}
                        </div>
                        <div
                          className="discret petit"
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                            marginTop: 2,
                          }}
                        >
                          À {msg.email} — {msg.body_text.replace(/\s+/g, ' ').slice(0, 120)}…
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="bouton-discret"
                          onClick={() => {
                            setEditingMsg(msg);
                            setModalSubject(msg.subject);
                            setModalBody(msg.body_text);
                          }}
                        >
                          <Edit3 size={12} />
                          <span>Modifier</span>
                        </button>

                        <button
                          type="button"
                          className="bouton-discret"
                          onClick={() => {
                            setReschedulingMsg(msg);
                            setModalDatetime(toLocalDatetimeInputValue(msg.scheduled_for));
                          }}
                        >
                          <Calendar size={12} />
                          <span>Décaler</span>
                        </button>

                        {settings.dry_run && (
                          <button
                            type="button"
                            className="bouton-positif"
                            onClick={() => {
                              void handleSimulateNow(msg);
                            }}
                          >
                            <Send size={12} />
                            <span>🧪 Simuler l’envoi maintenant</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="bouton-danger"
                          onClick={() => {
                            void handleCancelQueued(msg);
                          }}
                        >
                          <X size={12} />
                          <span>Annuler</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Historique récent */}
          <section className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <h2>📜 Historique récent (envoyés, stoppés par réponse ou échecs)</h2>
            {recentHistory.length === 0 ? (
              <div className="discret petit">Aucun événement récent enregistré.</div>
            ) : (
              <div className="tableau-zone">
                <table className="tableau">
                  <thead>
                    <tr>
                      <th>Date / Heure</th>
                      <th>Entreprise</th>
                      <th>État</th>
                      <th>Objet</th>
                      <th>Détail / Coupe-circuit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentHistory.map((h) => (
                      <tr key={h.id}>
                        <td className="discret">
                          {formatDateTimeFr(h.sent_or_received_at ?? h.scheduled_for ?? h.created_at)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className="lien"
                            style={{ color: 'var(--texte)', fontWeight: 600 }}
                            onClick={() => onOpenProspectInCockpit(h.prospect_id)}
                          >
                            {h.company_name}
                          </button>
                          <div className="discret" style={{ fontSize: '0.7rem' }}>
                            {h.email}
                          </div>
                        </td>
                        <td>
                          <MessageStateBadge
                            state={h.state}
                            direction={h.direction}
                            step={h.sequence_step}
                          />
                        </td>
                        <td>{h.subject}</td>
                        <td className="discret">
                          {h.error_log ? (
                            <span style={{ color: 'var(--negatif)' }}>{h.error_log}</span>
                          ) : h.state === 'cancelled_due_to_reply' ? (
                            <span style={{ color: 'var(--positif)' }}>
                              Réponse détectée avant le départ : relance bloquée automatiquement
                            </span>
                          ) : (
                            'OK'
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* ONGLET 2 : RATTRAPAGE GMAIL (in:sent) */}
      {activeTab === 'gmail' && (
        <div className="carte ecran" style={{ minHeight: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h2>📥 Rattrapage de mes mails déjà envoyés sur Gmail (in:sent)</h2>
              <p className="discret petit">
                Rapatrie tes anciens mails de prospection envoyés à la main sur Gmail pour savoir
                qui a répondu et qui relancer.
              </p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <select
                style={{ width: 'auto' }}
                value={scanDays}
                onChange={(e) => setScanDays(Number(e.target.value) as 30 | 60 | 90)}
              >
                <option value={30}>30 derniers jours</option>
                <option value={60}>60 derniers jours</option>
                <option value={90}>90 derniers jours</option>
              </select>

              <button
                type="button"
                className="bouton"
                disabled={scanningSent}
                onClick={() => {
                  void handleScanSentHistory();
                }}
              >
                <Inbox size={15} />
                <span>{scanningSent ? 'Scan en cours…' : 'Scanner mes mails envoyés'}</span>
              </button>
            </div>
          </div>

          {!gmailStatus?.connected && (
            <div className="alerte-boite warning" style={{ flex: 'none', alignItems: 'center', justifyContent: 'space-between' }}>
              <span>
                Compte Gmail non connecté : connecte ton compte OAuth dans API & Réglages pour
                scanner ta vraie boîte d’envoi.
              </span>
              <button type="button" className="bouton-discret" onClick={onNavigateSettings}>
                Ouvrir les Réglages Gmail →
              </button>
            </div>
          )}

          {gmailCandidates.length === 0 ? (
            <div className="etat-vide">
              <p className="discret">
                Clique sur « Scanner mes mails envoyés » pour analyser tes fils Gmail des{' '}
                {scanDays} derniers jours.
              </p>
            </div>
          ) : (
            <>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button
                    type="button"
                    className="bouton-discret"
                    onClick={() => {
                      const selectable = gmailCandidates.filter((c) => !c.already_in_db);
                      if (selectedThreadIds.size >= selectable.length) {
                        setSelectedThreadIds(new Set());
                      } else {
                        setSelectedThreadIds(new Set(selectable.map((c) => c.gmail_thread_id)));
                      }
                    }}
                  >
                    <CheckSquare size={13} />
                    <span>Tout cocher / décocher</span>
                  </button>
                  <span className="discret petit">
                    {selectedThreadIds.size} fil(s) sélectionné(s) sur {gmailCandidates.length}
                  </span>
                </div>

                <button
                  type="button"
                  className="bouton"
                  disabled={selectedThreadIds.size === 0 || importingGmail}
                  onClick={() => {
                    void handleImportSelectedGmail();
                  }}
                >
                  <Upload size={14} />
                  <span>
                    {importingGmail
                      ? 'Importation…'
                      : `Importer la sélection dans MailMap (${selectedThreadIds.size})`}
                  </span>
                </button>
              </div>

              <div className="tableau-zone">
                <table className="tableau">
                  <thead>
                    <tr>
                      <th style={{ width: 38 }} />
                      <th>Destinataire</th>
                      <th>Sujet</th>
                      <th>Envoyé le</th>
                      <th>État détecté</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gmailCandidates.map((c) => {
                      const checked = selectedThreadIds.has(c.gmail_thread_id);
                      return (
                        <tr key={c.gmail_thread_id}>
                          <td>
                            <input
                              type="checkbox"
                              disabled={c.already_in_db}
                              checked={checked}
                              onChange={() => toggleCandidate(c.gmail_thread_id)}
                            />
                          </td>
                          <td>
                            <strong>{c.recipient_name || c.recipient_email}</strong>
                            {c.recipient_name && (
                              <div className="discret" style={{ fontSize: '0.72rem' }}>
                                {c.recipient_email}
                              </div>
                            )}
                          </td>
                          <td>{c.subject}</td>
                          <td className="discret">{formatDateTimeFr(c.sent_at)}</td>
                          <td>
                            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                              {c.already_in_db && (
                                <span className="tag-discret">✓ Déjà suivi</span>
                              )}
                              {c.has_reply && (
                                <span
                                  className="badge-statut"
                                  style={{
                                    color: 'var(--positif)',
                                    background: 'var(--positif-fond)',
                                  }}
                                >
                                  🟢 Déjà répondu
                                </span>
                              )}
                              {c.is_bounced && (
                                <span
                                  className="badge-statut"
                                  style={{
                                    color: 'var(--negatif)',
                                    background: 'var(--negatif-fond)',
                                  }}
                                >
                                  ⚫ Bounce
                                </span>
                              )}
                              {!c.already_in_db && !c.has_reply && !c.is_bounced && (
                                <span
                                  className="badge-statut"
                                  style={{
                                    color: 'var(--orange)',
                                    background: 'var(--orange-fond)',
                                  }}
                                >
                                  🟠 Sans réponse (à suivre)
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* ONGLET 3 : IMPORT CSV (GOOGLE SHEET) */}
      {activeTab === 'csv' && (
        <div className="carte ecran" style={{ minHeight: 0 }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
            }}
          >
            <div>
              <h2>📊 Import CSV (ancien Google Sheet ou extraction locale)</h2>
              <p className="discret petit">
                Colonnes reconnues automatiquement : entreprise, contact, email, ville, adresse,
                code postal, niche, téléphone, site web, notes.
              </p>
            </div>

            <button
              type="button"
              className="bouton"
              onClick={() => {
                void handlePickCsv();
              }}
            >
              <FileSpreadsheet size={15} />
              <span>Choisir un fichier CSV</span>
            </button>
          </div>

          {!csvResult ? (
            <div className="etat-vide">
              <p className="discret">
                Exporte ton Google Sheet au format <code>.csv</code> puis clique sur « Choisir un
                fichier CSV » pour prévisualiser les lignes et détecter les doublons avant import.
              </p>
            </div>
          ) : (
            <>
              <div
                className="carte-compacte"
                style={{
                  background: 'var(--surface-2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                  <span>
                    📄 <strong>{csvResult.fileName}</strong> ({csvResult.totalRows} ligne
                    {csvResult.totalRows > 1 ? 's' : ''})
                  </span>
                  <span className="tag-discret">
                    Doublons détectés : {csvResult.rows.filter((r) => r.duplicateInDb).length}
                  </span>
                  <label
                    className="petit"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                  >
                    <input
                      type="checkbox"
                      checked={excludeCsvDuplicates}
                      onChange={(e) => setExcludeCsvDuplicates(e.target.checked)}
                    />
                    <span>Ignorer les doublons déjà présents</span>
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <select
                    style={{ width: 'auto', maxWidth: 260 }}
                    value={csvDefaultOfferId ?? ''}
                    onChange={(e) =>
                      setCsvOfferChoice(e.target.value === '' ? null : Number(e.target.value))
                    }
                  >
                    <option value="">— Sans offre par défaut —</option>
                    {offers.map((o) => (
                      <option key={o.id} value={o.id}>
                        Offre : {o.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    className="bouton"
                    disabled={csvRowsToImport.length === 0 || committingCsv}
                    onClick={() => {
                      void handleCommitCsv();
                    }}
                  >
                    <Upload size={14} />
                    <span>
                      {committingCsv
                        ? 'Importation…'
                        : `Importer ${csvRowsToImport.length} nouveaux prospects`}
                    </span>
                  </button>
                </div>
              </div>

              <div className="tableau-zone">
                <table className="tableau">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Entreprise</th>
                      <th>Contact</th>
                      <th>Email</th>
                      <th>Ville</th>
                      <th>Niche</th>
                      <th>Statut import</th>
                    </tr>
                  </thead>
                  <tbody>
                    {csvResult.rows.map((r) => (
                      <tr
                        key={r.rowIndex}
                        style={{ opacity: r.duplicateInDb && excludeCsvDuplicates ? 0.45 : 1 }}
                      >
                        <td className="discret">{r.rowIndex}</td>
                        <td>
                          <strong>{r.company_name}</strong>
                        </td>
                        <td>{r.contact_name ?? '—'}</td>
                        <td>{r.email}</td>
                        <td>{[r.postal_code, r.city].filter(Boolean).join(' ') || '—'}</td>
                        <td>{r.niche ?? '—'}</td>
                        <td>
                          {r.duplicateInDb ? (
                            <span
                              className="badge-statut"
                              style={{
                                color: 'var(--orange)',
                                background: 'var(--orange-fond)',
                              }}
                            >
                              Doublon en base
                            </span>
                          ) : (
                            <StatusBadge status={r.status} compact />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* MODALE : Éditer un mail programmé */}
      {editingMsg && (
        <div className="modale-fond" role="dialog" aria-modal="true">
          <form
            className="modale-boite"
            onSubmit={(e) => {
              void handleSaveEditedQueued(e);
            }}
          >
            <div className="modale-entete">
              <h2>✏️ Modifier le mail programmé — {editingMsg.company_name}</h2>
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setEditingMsg(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="modale-corps">
              <div className="champ">
                <span className="champ-label">Destinataire : {editingMsg.email}</span>
                <input
                  type="text"
                  required
                  value={modalSubject}
                  onChange={(e) => setModalSubject(e.target.value)}
                />
              </div>
              <div className="champ">
                <span className="champ-label">Corps intégral du mail qui partira</span>
                <textarea
                  rows={10}
                  required
                  value={modalBody}
                  onChange={(e) => setModalBody(e.target.value)}
                />
              </div>
            </div>
            <div className="modale-pied">
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setEditingMsg(null)}
              >
                Annuler
              </button>
              <button type="submit" className="bouton">
                Enregistrer les modifications
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODALE : Décaler l'horaire d'un mail programmé */}
      {reschedulingMsg && (
        <div className="modale-fond" role="dialog" aria-modal="true">
          <form
            className="modale-boite"
            style={{ maxWidth: 440 }}
            onSubmit={(e) => {
              void handleSaveReschedule(e);
            }}
          >
            <div className="modale-entete">
              <h2>🕒 Décaler l’envoi — {reschedulingMsg.company_name}</h2>
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setReschedulingMsg(null)}
              >
                <X size={14} />
              </button>
            </div>
            <div className="modale-corps">
              <div className="champ">
                <span className="champ-label">Nouvelle date et heure d’envoi</span>
                <input
                  type="datetime-local"
                  required
                  value={modalDatetime}
                  onChange={(e) => setModalDatetime(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="bouton-discret"
                  onClick={() => {
                    const base = reschedulingMsg.scheduled_for
                      ? new Date(reschedulingMsg.scheduled_for)
                      : new Date();
                    base.setHours(base.getHours() + 1);
                    setModalDatetime(toLocalDatetimeInputValue(base.toISOString()));
                  }}
                >
                  + 1 heure
                </button>
                <button
                  type="button"
                  className="bouton-discret"
                  onClick={() => {
                    void window.mailmap.messages
                      .previewSchedule(
                        reschedulingMsg.schedule_profile,
                        reschedulingMsg.niche,
                        reschedulingMsg.sequence_step !== 'initial'
                      )
                      .then((p) => setModalDatetime(toLocalDatetimeInputValue(p.scheduled_for)));
                  }}
                >
                  Meilleur créneau
                </button>
              </div>
            </div>
            <div className="modale-pied">
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setReschedulingMsg(null)}
              >
                Annuler
              </button>
              <button type="submit" className="bouton">
                Valider le nouvel horaire
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default QueueSyncScreen;
