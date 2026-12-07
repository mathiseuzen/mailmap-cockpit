import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  Edit3,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  Phone,
  Send,
  ShieldCheck,
  Trash2,
  Trophy,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppSettings,
  AppToastNotification,
  MessageRecord,
  Offer,
  ProspectDetail,
  ProspectStatus,
  ProspectWithSummary,
  ScheduleProfile,
} from '@shared/types';
import {
  StatusBadge,
  MessageStateBadge,
  PROSPECT_STATUS_META,
  composeFinalEmailBody,
  formatDateTimeFr,
  formatScheduleProfileShort,
  fromLocalDatetimeInputValue,
  interpolateMailTemplate,
  nextFollowupStep,
  toLocalDatetimeInputValue,
} from './StatusBadge';

export interface ContactDetailProps {
  prospectId: number;
  settings: AppSettings;
  offers: Offer[];
  onBack: () => void;
  onRefreshAll: () => Promise<void>;
  onEditDraftInComposer: (prospect: ProspectWithSummary) => void;
  pushToast: (toast: Omit<AppToastNotification, 'id' | 'createdAt'>) => void;
}

function renderBodyWithHighlightedHook(
  bodyText: string,
  customHook: string | null
): React.ReactNode {
  const hook = customHook?.trim();
  if (!hook) return bodyText;
  const idx = bodyText.indexOf(hook);
  if (idx === -1) return bodyText;
  const before = bodyText.slice(0, idx);
  const match = bodyText.slice(idx, idx + hook.length);
  const after = bodyText.slice(idx + hook.length);
  return (
    <>
      {before}
      <mark className="hook-surligne" title="Accroche personnalisée utilisée">
        {match}
      </mark>
      {after}
    </>
  );
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function ContactDetail({
  prospectId,
  settings,
  offers,
  onBack,
  onRefreshAll,
  onEditDraftInComposer,
  pushToast,
}: ContactDetailProps): React.ReactElement {
  const [detail, setDetail] = useState<ProspectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingMx, setCheckingMx] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Édition rapide des infos prospect
  const [editingInfo, setEditingInfo] = useState(false);
  const [editCompany, setEditCompany] = useState('');
  const [editContact, setEditContact] = useState('');
  const [editRole, setEditRole] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editWebsite, setEditWebsite] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editPostalCode, setEditPostalCode] = useState('');
  const [editNiche, setEditNiche] = useState('');
  const [editProfile, setEditProfile] = useState<ScheduleProfile>('artisan_terrain');
  const [editOfferId, setEditOfferId] = useState<number | ''>('');

  // Auto-save notes (debounce 400ms)
  const [notesText, setNotesText] = useState('');
  const [notesSaveState, setNotesSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const notesTimerRef = useRef<number | null>(null);
  const pendingNotesRef = useRef<string | null>(null);

  // Édition / reprogrammation d'un message en file d'attente
  const [editingMsgId, setEditingMsgId] = useState<number | null>(null);
  const [editMsgSubject, setEditMsgSubject] = useState('');
  const [editMsgBody, setEditMsgBody] = useState('');
  const [reschedulingMsgId, setReschedulingMsgId] = useState<number | null>(null);
  const [rescheduleLocalVal, setRescheduleLocalVal] = useState('');

  // Préparation relance contextuelle
  const [followupSubject, setFollowupSubject] = useState('');
  const [followupBody, setFollowupBody] = useState('');
  const [schedulingFollowup, setSchedulingFollowup] = useState(false);

  const loadDetail = useCallback(async (id: number) => {
    setLoading(true);
    try {
      const res = await window.mailmap.prospects.getDetail(id);
      setDetail(res);
      // Un rechargement de fond ne doit pas écraser une note en cours de frappe
      if (res && pendingNotesRef.current === null) {
        setNotesText(res.prospect.notes ?? '');
        setNotesSaveState('saved');
      }
    } catch (err) {
      console.error('Erreur chargement fiche contact :', err);
    } finally {
      setLoading(false);
    }
  }, []);

  const flushNotes = useCallback(async () => {
    if (notesTimerRef.current !== null) window.clearTimeout(notesTimerRef.current);
    const text = pendingNotesRef.current;
    if (text === null) return;
    try {
      await window.mailmap.prospects.updateNotes(prospectId, text);
      if (pendingNotesRef.current === text) {
        pendingNotesRef.current = null;
        setNotesSaveState('saved');
      }
    } catch (err) {
      setNotesSaveState('idle');
      pushToast({
        level: 'error',
        title: 'Notes non enregistrées',
        body: err instanceof Error ? err.message : String(err),
      });
    }
  }, [prospectId, pushToast]);

  // Fermer la fiche avant les 400 ms ne doit pas perdre la note
  useEffect(() => () => void flushNotes(), [flushNotes]);

  useEffect(() => {
    void loadDetail(prospectId);
    const reload = () => void loadDetail(prospectId);
    const offSync = window.mailmap.events.onSyncUpdate(reload);
    const offQueue = window.mailmap.events.onQueueChanged(reload);
    return () => {
      offSync();
      offQueue();
    };
  }, [loadDetail, prospectId]);

  // Initialise l'aperçu de relance quand detail change
  const followupEligibility = useMemo(() => {
    if (!detail) return null;
    const { prospect, offer, messages } = detail;
    const hasQueued = messages.some((m) => m.state === 'queued' || m.state === 'sending');
    if (hasQueued) return null;

    const eligibleStatuses: ProspectStatus[] = ['followup_due', 'sent', 'followed_up_1'];
    if (!eligibleStatuses.includes(prospect.status)) return null;

    const step = nextFollowupStep(prospect.status, messages);
    if (!step) return null;

    const firstOutbound = messages.find((m) => m.direction === 'outbound');
    const rawSubj = firstOutbound?.subject ?? `Question rapide — ${prospect.company_name}`;
    const cleanSubj = /^re\s*:/i.test(rawSubj) ? rawSubj : `Re: ${rawSubj}`;

    const defaultTemplate =
      step === 'followup_1'
        ? offer?.followup_1_template ??
          `Bonjour {{contact_name}},\n\nJe me permets de faire remonter mon précédent message au cas où il serait passé entre deux urgences.\nToujours partant pour vous envoyer l'aperçu en 45s si cela peut vous faire gagner du temps.\n\nBonne journée,`
        : offer?.followup_2_template ??
          `Bonjour {{contact_name}},\n\nJe comprends que ce n'est pas votre priorité du moment, je ne vous relancerai plus pour ne pas encombrer votre boîte.\nJe reste disponible juste à côté à Ivry si le sujet revient plus tard.\n\nBonne continuation !`;

    const interpolated = interpolateMailTemplate(defaultTemplate, {
      company_name: prospect.company_name,
      contact_name: prospect.contact_name,
      city: prospect.city,
      niche: prospect.niche,
    });
    const fullBody = composeFinalEmailBody(
      interpolated,
      settings.signature_text,
      settings.video_ps_text,
      false
    );

    return { step, defaultSubject: cleanSubj, defaultBody: fullBody };
  }, [detail, settings.signature_text, settings.video_ps_text]);

  useEffect(() => {
    if (followupEligibility) {
      setFollowupSubject(followupEligibility.defaultSubject);
      setFollowupBody(followupEligibility.defaultBody);
    }
  }, [followupEligibility?.defaultSubject, followupEligibility?.defaultBody]);

  const handleNotesChange = (val: string) => {
    setNotesText(val);
    setNotesSaveState('saving');
    if (notesTimerRef.current !== null) {
      window.clearTimeout(notesTimerRef.current);
    }
    pendingNotesRef.current = val;
    notesTimerRef.current = window.setTimeout(() => void flushNotes(), 400);
  };

  const handleValidateMx = async () => {
    if (!detail || checkingMx) return;
    setCheckingMx(true);
    try {
      const res = await window.mailmap.prospects.validateEmailMx(
        detail.prospect.email,
        detail.prospect.id
      );
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: res.mxValid ? 'success' : 'error',
        title: res.mxValid ? '✅ Serveur MX valide' : '❌ Domaine MX invalide',
        body: res.mxValid
          ? `${res.email} (${res.mxRecords[0] ?? 'MX vérifié'})`
          : res.error ?? 'Aucun enregistrement MX trouvé.',
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur vérification MX',
        body: err instanceof Error ? err.message : 'Échec DNS MX.',
      });
    } finally {
      setCheckingMx(false);
    }
  };

  const startEditInfo = () => {
    if (!detail) return;
    const p = detail.prospect;
    setEditCompany(p.company_name);
    setEditContact(p.contact_name ?? '');
    setEditRole(p.contact_role ?? '');
    setEditEmail(p.email);
    setEditPhone(p.phone ?? '');
    setEditWebsite(p.website ?? '');
    setEditAddress(p.address_full ?? '');
    setEditCity(p.city ?? '');
    setEditPostalCode(p.postal_code ?? '');
    setEditNiche(p.niche ?? '');
    setEditProfile(p.schedule_profile);
    setEditOfferId(p.offer_id ?? '');
    setEditingInfo(true);
  };

  const handleSaveInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      const p = detail.prospect;
      const addressChanged =
        editAddress.trim() !== (p.address_full ?? '') ||
        editCity.trim() !== (p.city ?? '') ||
        editPostalCode.trim() !== (p.postal_code ?? '');
      // Sans nouveau géocodage, le pin resterait à l'ancienne adresse
      const geo = addressChanged
        ? await window.mailmap.geo.geocodeAddress(
            [editAddress, editPostalCode, editCity].join(' ').trim()
          )
        : null;
      await window.mailmap.prospects.update(p.id, {
        ...(geo && {
          latitude: geo.latitude,
          longitude: geo.longitude,
          geocode_precision: geo.precision,
        }),
        company_name: editCompany.trim(),
        contact_name: editContact.trim() || null,
        contact_role: editRole.trim() || null,
        email: editEmail.trim(),
        phone: editPhone.trim() || null,
        website: editWebsite.trim() || null,
        address_full: editAddress.trim() || null,
        city: editCity.trim() || null,
        postal_code: editPostalCode.trim() || null,
        niche: editNiche.trim() || null,
        schedule_profile: editProfile,
        offer_id: editOfferId === '' ? null : Number(editOfferId),
      });
      setEditingInfo(false);
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Fiche mise à jour',
        body: `${editCompany.trim()} enregistré.`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur mise à jour',
        body: err instanceof Error ? err.message : 'Impossible de modifier ce prospect.',
      });
    }
  };

  const handleChangeStatus = async (status: ProspectStatus) => {
    if (!detail) return;
    try {
      await window.mailmap.prospects.updateStatus(detail.prospect.id, status);
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Statut mis à jour',
        body: `${detail.prospect.company_name} → ${PROSPECT_STATUS_META[status].label}`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur statut',
        body: err instanceof Error ? err.message : 'Impossible de changer le statut.',
      });
    }
  };

  const handleDeleteProspect = async () => {
    if (!detail) return;
    try {
      const name = detail.prospect.company_name;
      await window.mailmap.prospects.delete(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'info',
        title: 'Prospect supprimé',
        body: `${name} a été retiré de la base.`,
      });
      onBack();
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur suppression',
        body: err instanceof Error ? err.message : 'Impossible de supprimer ce prospect.',
      });
    }
  };

  const handleSaveQueuedMessage = async (msgId: number) => {
    if (!detail) return;
    try {
      await window.mailmap.messages.updateQueued(msgId, {
        subject: editMsgSubject.trim(),
        body_text: editMsgBody,
      });
      setEditingMsgId(null);
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Mail programmé modifié',
        body: 'Le texte final en file d’attente a été mis à jour.',
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur modification',
        body: err instanceof Error ? err.message : 'Échec de mise à jour du message.',
      });
    }
  };

  const handleRescheduleQueued = async (msgId: number) => {
    if (!detail) return;
    const iso = fromLocalDatetimeInputValue(rescheduleLocalVal);
    if (!iso) return;
    try {
      await window.mailmap.messages.reschedule(msgId, iso);
      setReschedulingMsgId(null);
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Créneau reprogrammé',
        body: `Nouvel horaire : ${formatDateTimeFr(iso)}`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur reprogrammation',
        body: err instanceof Error ? err.message : 'Impossible de décaler ce message.',
      });
    }
  };

  const handleCancelQueued = async (msgId: number) => {
    if (!detail) return;
    try {
      await window.mailmap.messages.cancel(msgId);
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'info',
        title: 'Envoi annulé',
        body: 'Le mail a été retiré de la file d’attente.',
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur annulation',
        body: err instanceof Error ? err.message : 'Impossible d’annuler ce message.',
      });
    }
  };

  const handleSimulateSend = async (msgId: number) => {
    if (!detail) return;
    try {
      const res = await window.mailmap.messages.simulateSendNow(msgId);
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      if (res.ok) {
        pushToast({
          level: 'success',
          title: '🧪 Envoi simulé avec succès',
          body: 'Message marqué envoyé en mode DRY_RUN (0 mail réel expédié).',
        });
      } else {
        pushToast({
          level: 'warning',
          title: 'Simulation bloquée',
          body: res.reason ?? 'Condition de sécurité déclenchée.',
        });
      }
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur simulation',
        body: err instanceof Error ? err.message : 'Échec de simulation.',
      });
    }
  };

  const handleScheduleFollowup = async () => {
    if (!detail || !followupEligibility || schedulingFollowup) return;
    setSchedulingFollowup(true);
    try {
      const msg = await window.mailmap.messages.scheduleFollowup({
        prospect_id: detail.prospect.id,
        sequence_step: followupEligibility.step,
        subject: followupSubject.trim(),
        body_text: followupBody.trim(),
      });
      await loadDetail(detail.prospect.id);
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: '⚡ Relance programmée',
        body: `Départ prévu : ${formatDateTimeFr(msg.scheduled_for)}`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Impossible de programmer la relance',
        body: err instanceof Error ? err.message : 'Erreur lors de la programmation.',
      });
    } finally {
      setSchedulingFollowup(false);
    }
  };

  const openGmailThread = (threadId: string) => {
    const url = `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(threadId)}`;
    void window.mailmap.settings.openExternal(url);
  };

  if (loading && !detail) {
    return (
      <div className="etat-vide">
        <span className="discret">Chargement de la fiche contact…</span>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="etat-vide">
        <p className="discret">Ce prospect est introuvable.</p>
        <button type="button" className="bouton-discret" onClick={onBack}>
          ← Retour à la liste
        </button>
      </div>
    );
  }

  const { prospect, offer, messages } = detail;
  const activeThreadId =
    prospect.gmail_thread_id ??
    messages.find((m) => m.gmail_thread_id)?.gmail_thread_id ??
    null;

  const sortedMessages: MessageRecord[] = [...messages].sort((a, b) => {
    const ta = new Date(a.sent_or_received_at ?? a.scheduled_for ?? a.created_at).getTime();
    const tb = new Date(b.sent_or_received_at ?? b.scheduled_for ?? b.created_at).getTime();
    return ta - tb;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {/* En-tête de fiche */}
      <div className="fiche-entete">
        <button type="button" className="bouton-discret" onClick={onBack}>
          <ArrowLeft size={14} />
          <span>Retour à la liste</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <StatusBadge status={prospect.status} />
          <button
            type="button"
            className="bouton-discret"
            onClick={editingInfo ? () => setEditingInfo(false) : startEditInfo}
            title="Modifier les coordonnées"
          >
            <Edit3 size={13} />
          </button>
          {!confirmDelete ? (
            <button
              type="button"
              className="bouton-danger"
              onClick={() => setConfirmDelete(true)}
              title="Supprimer ce prospect"
            >
              <Trash2 size={13} />
            </button>
          ) : (
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                className="bouton-danger"
                onClick={() => {
                  void handleDeleteProspect();
                }}
              >
                Confirmer
              </button>
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setConfirmDelete(false)}
              >
                Annuler
              </button>
            </div>
          )}
          <button
            type="button"
            className="bouton-discret"
            onClick={onBack}
            aria-label="Fermer la fiche"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      <div className="fiche-corps defile">
        {/* BLOC 1 : QUI */}
        <section className="fiche-bloc">
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
            <div>
              <div className="etiquette">1 · QUI — Identité & Entreprise</div>
              <h2 style={{ fontSize: '1.08rem', marginTop: 3 }}>{prospect.company_name}</h2>
              <div className="discret petit" style={{ marginTop: 2 }}>
                {prospect.contact_name ? (
                  <>
                    <strong style={{ color: 'var(--texte)' }}>{prospect.contact_name}</strong>
                    {prospect.contact_role ? ` — ${prospect.contact_role}` : ''}
                  </>
                ) : (
                  'Interlocuteur non renseigné'
                )}
                {prospect.siret ? ` · SIRET ${prospect.siret}` : ''}
              </div>
            </div>
          </div>

          {editingInfo ? (
            <form
              onSubmit={(e) => {
                void handleSaveInfo(e);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}
            >
              <div className="grille-champs-2">
                <div className="champ">
                  <span className="champ-label">Entreprise *</span>
                  <input
                    type="text"
                    required
                    value={editCompany}
                    onChange={(e) => setEditCompany(e.target.value)}
                  />
                </div>
                <div className="champ">
                  <span className="champ-label">Email *</span>
                  <input
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                  />
                </div>
              </div>
              <div className="grille-champs-2">
                <div className="champ">
                  <span className="champ-label">Contact</span>
                  <input
                    type="text"
                    value={editContact}
                    onChange={(e) => setEditContact(e.target.value)}
                  />
                </div>
                <div className="champ">
                  <span className="champ-label">Rôle</span>
                  <input
                    type="text"
                    value={editRole}
                    onChange={(e) => setEditRole(e.target.value)}
                  />
                </div>
              </div>
              <div className="grille-champs-2">
                <div className="champ">
                  <span className="champ-label">Téléphone</span>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                  />
                </div>
                <div className="champ">
                  <span className="champ-label">Site web</span>
                  <input
                    type="text"
                    value={editWebsite}
                    onChange={(e) => setEditWebsite(e.target.value)}
                  />
                </div>
              </div>
              <div className="grille-champs-3">
                <div className="champ">
                  <span className="champ-label">Adresse</span>
                  <input
                    type="text"
                    value={editAddress}
                    onChange={(e) => setEditAddress(e.target.value)}
                  />
                </div>
                <div className="champ">
                  <span className="champ-label">CP</span>
                  <input
                    type="text"
                    value={editPostalCode}
                    onChange={(e) => setEditPostalCode(e.target.value)}
                  />
                </div>
                <div className="champ">
                  <span className="champ-label">Ville</span>
                  <input
                    type="text"
                    value={editCity}
                    onChange={(e) => setEditCity(e.target.value)}
                  />
                </div>
              </div>
              <div className="grille-champs-2">
                <div className="champ">
                  <span className="champ-label">Niche</span>
                  <input
                    type="text"
                    value={editNiche}
                    onChange={(e) => setEditNiche(e.target.value)}
                  />
                </div>
                <div className="champ">
                  <span className="champ-label">Profil horaire</span>
                  <select
                    value={editProfile}
                    onChange={(e) => setEditProfile(e.target.value as ScheduleProfile)}
                  >
                    <option value="artisan_terrain">Artisan / Terrain</option>
                    <option value="bureau_pme">Bureau / PME</option>
                  </select>
                </div>
              </div>
              <div className="champ">
                <span className="champ-label">Offre proposée</span>
                <select
                  value={editOfferId}
                  onChange={(e) =>
                    setEditOfferId(e.target.value === '' ? '' : Number(e.target.value))
                  }
                >
                  <option value="">— Aucune offre associée —</option>
                  {offers.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="bouton-discret"
                  onClick={() => setEditingInfo(false)}
                >
                  Annuler
                </button>
                <button type="submit" className="bouton">
                  Enregistrer
                </button>
              </div>
            </form>
          ) : (
            <>
              {/* Email + MX */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: 8,
                  marginTop: 4,
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Mail size={14} className="discret" />
                  <strong style={{ fontSize: '0.84rem' }}>{prospect.email}</strong>
                </span>

                {prospect.email_mx_valid === 1 && (
                  <span
                    className="badge-statut"
                    style={{
                      color: 'var(--positif)',
                      background: 'var(--positif-fond)',
                      borderColor: 'rgba(48, 209, 88, 0.38)',
                    }}
                  >
                    ✅ MX valide
                  </span>
                )}
                {prospect.email_mx_valid === -1 && (
                  <span
                    className="badge-statut"
                    style={{
                      color: 'var(--negatif)',
                      background: 'var(--negatif-fond)',
                      borderColor: 'rgba(255, 69, 58, 0.38)',
                    }}
                  >
                    ❌ MX invalide
                  </span>
                )}
                {prospect.email_mx_valid === 0 && (
                  <span className="tag-discret">MX non vérifié</span>
                )}

                <button
                  type="button"
                  className="lien"
                  disabled={checkingMx}
                  onClick={() => {
                    void handleValidateMx();
                  }}
                >
                  <ShieldCheck size={13} />
                  <span>{checkingMx ? 'Vérification...' : 'Vérifier MX'}</span>
                </button>
              </div>

              {/* Téléphone & Site Web cliquables */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }} className="petit">
                {prospect.phone && (
                  <a
                    href={`tel:${prospect.phone.replace(/\s+/g, '')}`}
                    className="lien"
                    style={{ textDecoration: 'none' }}
                  >
                    <Phone size={13} />
                    <span>{prospect.phone}</span>
                  </a>
                )}
                {prospect.website && (
                  <button
                    type="button"
                    className="lien"
                    onClick={() => {
                      void window.mailmap.settings.openExternal(
                        normalizeUrl(prospect.website ?? '')
                      );
                    }}
                  >
                    <Globe size={13} />
                    <span>{prospect.website.replace(/^https?:\/\//i, '')}</span>
                    <ExternalLink size={11} />
                  </button>
                )}
              </div>

              {/* Adresse & Distance Ivry */}
              <div className="discret petit" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <MapPin size={13} style={{ flex: 'none' }} />
                <span>
                  {prospect.address_full ||
                    [prospect.postal_code, prospect.city].filter(Boolean).join(' ') ||
                    'Adresse non renseignée'}
                  {prospect.distance_km !== null
                    ? ` · à ${prospect.distance_km.toFixed(1)} km d'Ivry`
                    : ''}
                </span>
              </div>

              {/* Tags Niche / Profil horaire / Offre */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 }}>
                {prospect.niche && <span className="tag-discret">🏷️ {prospect.niche}</span>}
                <span className="tag-discret">
                  {formatScheduleProfileShort(prospect.schedule_profile)}
                </span>
                {(offer?.name ?? prospect.offer_name) && (
                  <span
                    className="tag-discret"
                    style={{
                      color: '#82c0ff',
                      borderColor: 'rgba(10, 132, 255, 0.3)',
                      background: 'rgba(10, 132, 255, 0.1)',
                    }}
                  >
                    🎯 {offer?.name ?? prospect.offer_name}
                  </span>
                )}
              </div>
            </>
          )}
        </section>

        {/* BLOC 2 : QUEL SUJET & LE MAIL EN DÉTAIL */}
        <section className="fiche-bloc">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              flexWrap: 'wrap',
            }}
          >
            <div className="etiquette">
              2 · QUEL SUJET & LE MAIL EN DÉTAIL ({sortedMessages.length})
            </div>
            {activeThreadId && (
              <button
                type="button"
                className="bouton-discret"
                onClick={() => openGmailThread(activeThreadId)}
                title={`Ouvrir le fil ${activeThreadId} dans Gmail Web`}
              >
                <ExternalLink size={13} />
                <span>Ouvrir dans Gmail Web</span>
              </button>
            )}
          </div>

          {sortedMessages.length === 0 ? (
            <div className="discret petit" style={{ padding: '8px 0' }}>
              Aucun message envoyé ni programmé pour l’instant (fiche en brouillon).
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {sortedMessages.map((msg) => {
                const isInbound = msg.direction === 'inbound' || msg.state === 'received';
                const isQueued = msg.state === 'queued';
                const isCancelled =
                  msg.state === 'cancelled_due_to_reply' || msg.state === 'cancelled_manual';
                const isFailed = msg.state === 'failed';
                const timestamp = isQueued
                  ? msg.scheduled_for
                  : msg.sent_or_received_at ?? msg.scheduled_for ?? msg.created_at;

                const hookNotExactInBody =
                  msg.custom_hook_used &&
                  msg.custom_hook_used.trim().length > 0 &&
                  !msg.body_text.includes(msg.custom_hook_used.trim());

                return (
                  <article
                    key={msg.id}
                    className={`timeline-msg ${isInbound ? 'inbound' : ''} ${
                      isQueued ? 'queued' : ''
                    } ${isCancelled ? 'cancelled' : ''} ${isFailed ? 'failed' : ''}`}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                      }}
                    >
                      <MessageStateBadge
                        state={msg.state}
                        direction={msg.direction}
                        step={msg.sequence_step}
                      />
                      <span className="discret petit">
                        {isQueued ? 'Prévu : ' : ''}
                        {formatDateTimeFr(timestamp)}
                      </span>
                    </div>

                    {editingMsgId === msg.id ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div className="champ">
                          <span className="champ-label">Objet du mail</span>
                          <input
                            type="text"
                            value={editMsgSubject}
                            onChange={(e) => setEditMsgSubject(e.target.value)}
                          />
                        </div>
                        <div className="champ">
                          <span className="champ-label">Corps intégral du mail</span>
                          <textarea
                            rows={7}
                            value={editMsgBody}
                            onChange={(e) => setEditMsgBody(e.target.value)}
                          />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                          <button
                            type="button"
                            className="bouton-discret"
                            onClick={() => setEditingMsgId(null)}
                          >
                            Annuler
                          </button>
                          <button
                            type="button"
                            className="bouton"
                            onClick={() => {
                              void handleSaveQueuedMessage(msg.id);
                            }}
                          >
                            Enregistrer le mail
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--texte)' }}>
                          Objet : {msg.subject}
                        </div>

                        {hookNotExactInBody && (
                          <div
                            className="petit"
                            style={{
                              padding: '4px 8px',
                              borderRadius: 6,
                              background: 'var(--orange-fond)',
                              color: '#ffd58a',
                            }}
                          >
                            🎯 Accroche utilisée : « {msg.custom_hook_used} »
                          </div>
                        )}

                        <div className="mail-corps-integral">
                          {renderBodyWithHighlightedHook(msg.body_text, msg.custom_hook_used)}
                        </div>
                      </>
                    )}

                    {msg.error_log && (
                      <div className="alerte-boite error">
                        <span>Erreur : {msg.error_log}</span>
                      </div>
                    )}

                    {reschedulingMsgId === msg.id && (
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          flexWrap: 'wrap',
                          paddingTop: 4,
                        }}
                      >
                        <input
                          type="datetime-local"
                          style={{ width: 'auto', flex: 1 }}
                          value={rescheduleLocalVal}
                          onChange={(e) => setRescheduleLocalVal(e.target.value)}
                        />
                        <button
                          type="button"
                          className="bouton"
                          onClick={() => {
                            void handleRescheduleQueued(msg.id);
                          }}
                        >
                          Valider l’horaire
                        </button>
                        <button
                          type="button"
                          className="bouton-discret"
                          onClick={() => setReschedulingMsgId(null)}
                        >
                          Annuler
                        </button>
                      </div>
                    )}

                    {/* Actions sur un message programmé */}
                    {isQueued && editingMsgId !== msg.id && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, paddingTop: 2 }}>
                        <button
                          type="button"
                          className="bouton-discret"
                          onClick={() => {
                            setEditingMsgId(msg.id);
                            setEditMsgSubject(msg.subject);
                            setEditMsgBody(msg.body_text);
                          }}
                        >
                          <Edit3 size={12} />
                          <span>Modifier</span>
                        </button>

                        <button
                          type="button"
                          className="bouton-discret"
                          onClick={() => {
                            setReschedulingMsgId(msg.id);
                            setRescheduleLocalVal(toLocalDatetimeInputValue(msg.scheduled_for));
                          }}
                        >
                          <Calendar size={12} />
                          <span>Reprogrammer</span>
                        </button>

                        {settings.dry_run && (
                          <button
                            type="button"
                            className="bouton-positif"
                            onClick={() => {
                              void handleSimulateSend(msg.id);
                            }}
                          >
                            <Send size={12} />
                            <span>🧪 Simuler l’envoi</span>
                          </button>
                        )}

                        <button
                          type="button"
                          className="bouton-danger"
                          onClick={() => {
                            void handleCancelQueued(msg.id);
                          }}
                        >
                          <X size={12} />
                          <span>Annuler</span>
                        </button>
                      </div>
                    )}

                    {msg.gmail_thread_id && !isQueued && (
                      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className="lien"
                          onClick={() => openGmailThread(msg.gmail_thread_id!)}
                        >
                          <span>Ouvrir dans Gmail Web</span>
                          <ExternalLink size={11} />
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* BLOC 3 : NOTES & ACTION CONTEXTUELLE */}
        <section className="fiche-bloc">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div className="etiquette">3 · NOTES LIBRES & PROCHAINE ACTION</div>
            <span className="discret petit">
              {notesSaveState === 'saving'
                ? 'Enregistrement…'
                : notesSaveState === 'saved'
                ? '✓ Enregistré'
                : ''}
            </span>
          </div>

          <textarea
            rows={3}
            placeholder="Observations rapides : site lent, avis Google, point d'accroche, compte-rendu d'appel..."
            value={notesText}
            onChange={(e) => handleNotesChange(e.target.value)}
          />

          {/* Bandeau contextuel : Brouillon */}
          {prospect.status === 'draft' && (
            <div
              className="alerte-boite info"
              style={{
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: 8,
              }}
            >
              <div>
                <strong>Ce prospect est en brouillon.</strong> Aucun premier mail n’est encore
                programmé.
              </div>
              <button
                type="button"
                className="bouton"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => onEditDraftInComposer({ ...prospect, notes: notesText })}
              >
                ✉️ Rédiger & Programmer
              </button>
            </div>
          )}

          {/* Bandeau contextuel : Éligible Relance 1 ou 2 */}
          {followupEligibility && (
            <div
              style={{
                border: '1px solid rgba(255, 159, 10, 0.42)',
                background: 'rgba(255, 159, 10, 0.08)',
                borderRadius: 'var(--rayon-moyen)',
                padding: 'var(--e3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <strong style={{ color: 'var(--orange)', fontSize: '0.86rem' }}>
                  🔔 Préparer la{' '}
                  {followupEligibility.step === 'followup_1'
                    ? 'Relance 1 (même fil Gmail)'
                    : 'Relance 2 (clôture polie)'}
                </strong>
                <span className="tag-discret">Max 2 relances</span>
              </div>

              <div className="champ">
                <span className="champ-label">Objet (conservé pour rester dans le même fil)</span>
                <input
                  type="text"
                  value={followupSubject}
                  onChange={(e) => setFollowupSubject(e.target.value)}
                />
              </div>

              <div className="champ">
                <span className="champ-label">Texte intégral de la relance (éditable)</span>
                <textarea
                  rows={5}
                  value={followupBody}
                  onChange={(e) => setFollowupBody(e.target.value)}
                />
              </div>

              <button
                type="button"
                className="bouton"
                disabled={schedulingFollowup || !followupBody.trim()}
                onClick={() => {
                  void handleScheduleFollowup();
                }}
              >
                <Zap size={15} />
                <span>
                  {schedulingFollowup
                    ? 'Programmation...'
                    : '⚡ Programmer la relance au meilleur créneau'}
                </span>
              </button>
            </div>
          )}

          {/* Bandeau contextuel : Réponse reçue ou RDV */}
          {(prospect.status === 'replied' || prospect.status === 'meeting') && (
            <div
              style={{
                border: '1px solid rgba(48, 209, 88, 0.4)',
                background: 'rgba(48, 209, 88, 0.09)',
                borderRadius: 'var(--rayon-moyen)',
                padding: 'var(--e3)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <strong style={{ color: 'var(--positif)', fontSize: '0.86rem' }}>
                🟢 Discussion engagée — qualifier la suite :
              </strong>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {prospect.status !== 'meeting' && (
                  <button
                    type="button"
                    className="bouton-positif"
                    onClick={() => {
                      void handleChangeStatus('meeting');
                    }}
                  >
                    <Calendar size={13} />
                    <span>📅 Marquer RDV pris</span>
                  </button>
                )}
                <button
                  type="button"
                  className="bouton-or"
                  onClick={() => {
                    void handleChangeStatus('won');
                  }}
                >
                  <Trophy size={13} />
                  <span>🏆 Client Signé !</span>
                </button>
                <button
                  type="button"
                  className="bouton-danger"
                  onClick={() => {
                    void handleChangeStatus('rejected');
                  }}
                >
                  <X size={13} />
                  <span>✕ Refus poli</span>
                </button>
              </div>
            </div>
          )}

          {/* Sélecteur manuel discret de statut */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              paddingTop: 4,
            }}
          >
            <span className="discret petit">Forcer le statut :</span>
            <select
              style={{ width: 'auto', minWidth: 185, padding: '5px 10px', fontSize: '0.78rem' }}
              value={prospect.status}
              onChange={(e) => {
                void handleChangeStatus(e.target.value as ProspectStatus);
              }}
            >
              {(Object.keys(PROSPECT_STATUS_META) as ProspectStatus[]).map((st) => (
                <option key={st} value={st}>
                  {PROSPECT_STATUS_META[st].label}
                </option>
              ))}
            </select>
          </div>
        </section>
      </div>
    </div>
  );
}

export default ContactDetail;
