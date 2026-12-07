import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Link2,
  MapPin,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Wand2,
  Zap,
} from 'lucide-react';
import type {
  AIConfigStatus,
  AppSettings,
  AppToastNotification,
  CompanySearchResult,
  DeliverabilityCheck,
  GeocodePrecision,
  MxCheckResult,
  Offer,
  ProspectWithSummary,
  SchedulePreview,
  ScheduleProfile,
} from '@shared/types';
import { MiniMap } from '../components/MiniMap';
import {
  composeFinalEmailBody,
  formatScheduleProfile,
  fromLocalDatetimeInputValue,
  interpolateMailTemplate,
  toLocalDatetimeInputValue,
} from '../components/StatusBadge';

export interface NewProspectScreenProps {
  offers: Offer[];
  settings: AppSettings;
  aiConfig: AIConfigStatus | null;
  draftProspect: ProspectWithSummary | null;
  onClearDraftProspect: () => void;
  onNavigateSettings: () => void;
  onSavedProspect: (prospectId: number, goCockpit: boolean) => Promise<void>;
  pushToast: (toast: Omit<AppToastNotification, 'id' | 'createdAt'>) => void;
}

export function NewProspectScreen({
  offers,
  settings,
  aiConfig,
  draftProspect,
  onClearDraftProspect,
  onNavigateSettings,
  onSavedProspect,
  pushToast,
}: NewProspectScreenProps): React.ReactElement {
  // Recherche magique SIRENE
  const [sireneQuery, setSireneQuery] = useState('');
  const [sireneResults, setSireneResults] = useState<CompanySearchResult[]>([]);
  const [sireneLoading, setSireneLoading] = useState(false);
  const [sireneOpen, setSireneOpen] = useState(false);
  const sireneBoxRef = useRef<HTMLDivElement | null>(null);

  // Champs Prospect
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactRole, setContactRole] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [niche, setNiche] = useState('');
  const [scheduleProfile, setScheduleProfile] = useState<ScheduleProfile>('artisan_terrain');
  const [addressFull, setAddressFull] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [city, setCity] = useState('Ivry-sur-Seine');
  const [latitude, setLatitude] = useState<number | null>(null);
  const [longitude, setLongitude] = useState<number | null>(null);
  const [geocodePrecision, setGeocodePrecision] = useState<GeocodePrecision>('unknown');
  const [distanceLabel, setDistanceLabel] = useState<string | null>(null);
  const [siret, setSiret] = useState('');
  const [notes, setNotes] = useState('');
  const [geocoding, setGeocoding] = useState(false);

  // Validation DNS MX en direct
  const [mxResult, setMxResult] = useState<MxCheckResult | null>(null);
  const [mxChecking, setMxChecking] = useState(false);

  // Offre, Accroche & Trame mail
  const [selectedOfferId, setSelectedOfferId] = useState<number | null>(
    offers[0]?.id ?? null
  );
  const [customHook, setCustomHook] = useState('');
  const [generatingHook, setGeneratingHook] = useState(false);
  const [subjectTemplate, setSubjectTemplate] = useState(
    offers[0]?.subject_template ?? 'Question rapide — {{company_name}}'
  );
  const [bodyTemplate, setBodyTemplate] = useState(
    offers[0]?.body_template ??
      `Bonjour {{contact_name}},\n\nJe suis étudiant ingénieur à Ivry-sur-Seine et j'ai repéré {{company_name}} à {{city}}.\n{{custom_hook}}\n\nJ'ai préparé un exemple concret de 45 secondes adapté à votre activité — puis-je vous l'envoyer ici ?\n\nBonne journée,`
  );
  const [includeVideoPs, setIncludeVideoPs] = useState(false);

  // Délivrabilité & Créneau
  const [deliverability, setDeliverability] = useState<DeliverabilityCheck | null>(null);
  const [schedulePreview, setSchedulePreview] = useState<SchedulePreview | null>(null);
  const [useManualSchedule, setUseManualSchedule] = useState(false);
  const [manualDatetime, setManualDatetime] = useState(() => toLocalDatetimeInputValue());
  const [chainMode, setChainMode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Fiche déjà créée : un nouvel essai après échec de programmation la met à jour au lieu d'en créer une 2e
  const savedIdRef = useRef<number | null>(null);

  const selectedOffer = useMemo(
    () => offers.find((o) => o.id === selectedOfferId) ?? null,
    [offers, selectedOfferId]
  );

  // Synchronise la 1re offre si chargée de façon asynchrone
  useEffect(() => {
    if (selectedOfferId === null && offers.length > 0) {
      const first = offers[0];
      setSelectedOfferId(first.id);
      setSubjectTemplate(first.subject_template);
      setBodyTemplate(first.body_template);
      setScheduleProfile(first.default_schedule_profile);
    }
  }, [offers, selectedOfferId]);

  // Pré-remplit si on ouvre depuis un prospect en brouillon
  useEffect(() => {
    if (!draftProspect) return;
    savedIdRef.current = draftProspect.id;
    setCompanyName(draftProspect.company_name);
    setContactName(draftProspect.contact_name ?? '');
    setContactRole(draftProspect.contact_role ?? '');
    setEmail(draftProspect.email);
    setPhone(draftProspect.phone ?? '');
    setWebsite(draftProspect.website ?? '');
    setNiche(draftProspect.niche ?? '');
    setScheduleProfile(draftProspect.schedule_profile);
    setAddressFull(draftProspect.address_full ?? '');
    setPostalCode(draftProspect.postal_code ?? '');
    setCity(draftProspect.city ?? '');
    setLatitude(draftProspect.latitude);
    setLongitude(draftProspect.longitude);
    setGeocodePrecision(draftProspect.geocode_precision);
    setSiret(draftProspect.siret ?? '');
    setNotes(draftProspect.notes ?? '');
    if (draftProspect.offer_id) {
      const matchingOffer = offers.find((o) => o.id === draftProspect.offer_id);
      if (matchingOffer) {
        setSelectedOfferId(matchingOffer.id);
        setSubjectTemplate(matchingOffer.subject_template);
        setBodyTemplate(matchingOffer.body_template);
      }
    }
    // offers volontairement hors dépendances : un rafraîchissement écraserait la saisie
  }, [draftProspect]);

  // Ferme le menu SIRENE au clic extérieur
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (sireneBoxRef.current && !sireneBoxRef.current.contains(e.target as Node)) {
        setSireneOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  // Autocomplétion SIRENE avec debounce
  useEffect(() => {
    const q = sireneQuery.trim();
    if (q.length < 2) {
      setSireneResults([]);
      setSireneLoading(false);
      return;
    }
    setSireneLoading(true);
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.mailmap.geo.searchCompanies(q);
        if (stale) return;
        setSireneResults(res);
        setSireneOpen(true);
      } catch {
        if (!stale) setSireneResults([]);
      } finally {
        if (!stale) setSireneLoading(false);
      }
    }, 320);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [sireneQuery]);

  // Calcul distance domicile quand lat/lon changent
  useEffect(() => {
    if (latitude === null || longitude === null) {
      setDistanceLabel(null);
      return;
    }
    let cancelled = false;
    void window.mailmap.geo
      .reverseDistance(latitude, longitude)
      .then((res) => {
        if (!cancelled) {
          setDistanceLabel(res.label || `${res.distance_km.toFixed(1)} km d'Ivry`);
        }
      })
      .catch(() => {
        if (!cancelled) setDistanceLabel(null);
      });
    return () => {
      cancelled = true;
    };
  }, [latitude, longitude]);

  const handleSelectCompany = async (item: CompanySearchResult) => {
    setSireneOpen(false);
    setSireneQuery('');
    setCompanyName(item.company_name);
    setContactName(item.contact_name ?? '');
    setContactRole(item.contact_role ?? '');
    setLatitude(null);
    setLongitude(null);
    setGeocodePrecision('unknown');
    setAddressFull(item.address_full ?? '');
    setPostalCode(item.postal_code ?? '');
    setCity(item.city ?? '');
    setSiret(item.siret);
    setNiche(item.niche_label);
    setScheduleProfile(item.suggested_profile);

    if (item.latitude !== null && item.longitude !== null) {
      setLatitude(item.latitude);
      setLongitude(item.longitude);
      setGeocodePrecision('exact_street');
    } else {
      const query = [item.address_full, item.postal_code, item.city]
        .filter(Boolean)
        .join(' ');
      if (query) {
        try {
          const geo = await window.mailmap.geo.geocodeAddress(query);
          setLatitude(geo.latitude);
          setLongitude(geo.longitude);
          setGeocodePrecision(geo.precision);
        } catch {
          // ignore
        }
      }
    }
  };

  const handleManualGeocode = async () => {
    const query = [addressFull, postalCode, city].filter(Boolean).join(' ').trim();
    if (!query || geocoding) return;
    setGeocoding(true);
    try {
      const geo = await window.mailmap.geo.geocodeAddress(query);
      setLatitude(geo.latitude);
      setLongitude(geo.longitude);
      setGeocodePrecision(geo.precision);
      if (geo.city && !city) setCity(geo.city);
      if (geo.postal_code && !postalCode) setPostalCode(geo.postal_code);
      if (geo.latitude !== null && geo.longitude !== null) {
        pushToast({
          level: 'success',
          title: '📍 Adresse géolocalisée',
          body: geo.normalized_address ?? `${geo.latitude.toFixed(4)}, ${geo.longitude.toFixed(4)}`,
        });
      } else {
        pushToast({
          level: 'warning',
          title: 'Adresse introuvable',
          body: 'Vérifiez le numéro de rue, le code postal ou la ville.',
        });
      }
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur géocodage',
        body: err instanceof Error ? err.message : 'Échec de géocodage BAN.',
      });
    } finally {
      setGeocoding(false);
    }
  };

  // Validation DNS MX en direct dès la saisie de l'email
  useEffect(() => {
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setMxResult(null);
      setMxChecking(false);
      return;
    }
    setMxChecking(true);
    setMxResult(null);
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.mailmap.prospects.validateEmailMx(trimmed);
        if (!stale) setMxResult(res);
      } catch {
        // la vérification qui fait foi reste checkDeliverability
      } finally {
        if (!stale) setMxChecking(false);
      }
    }, 450);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [email]);

  const handleOfferChange = (offerIdStr: string) => {
    if (!offerIdStr) {
      setSelectedOfferId(null);
      return;
    }
    const id = Number(offerIdStr);
    setSelectedOfferId(id);
    const offer = offers.find((o) => o.id === id);
    if (offer) {
      setSubjectTemplate(offer.subject_template);
      setBodyTemplate(offer.body_template);
      setScheduleProfile(offer.default_schedule_profile);
      if (!niche.trim() && offer.target_niche) {
        setNiche(offer.target_niche);
      }
    }
  };

  const resetTemplatesFromOffer = () => {
    if (!selectedOffer) return;
    setSubjectTemplate(selectedOffer.subject_template);
    setBodyTemplate(selectedOffer.body_template);
  };

  // Interpolation temps réel du vrai mail final
  const finalSubject = useMemo(
    () =>
      interpolateMailTemplate(subjectTemplate, {
        company_name: companyName,
        contact_name: contactName,
        city,
        niche,
        custom_hook: customHook,
      }),
    [city, companyName, contactName, customHook, niche, subjectTemplate]
  );

  const finalBody = useMemo(() => {
    const core = interpolateMailTemplate(bodyTemplate, {
      company_name: companyName,
      contact_name: contactName,
      city,
      niche,
      custom_hook: customHook,
    });
    return composeFinalEmailBody(
      core,
      settings.signature_text,
      settings.video_ps_text,
      includeVideoPs
    );
  }, [
    bodyTemplate,
    city,
    companyName,
    contactName,
    customHook,
    includeVideoPs,
    niche,
    settings.signature_text,
    settings.video_ps_text,
  ]);

  // Check délivrabilité anti-spam en direct
  useEffect(() => {
    setDeliverability(null);
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const res = await window.mailmap.messages.checkDeliverability({
          email: email.trim(),
          body_text: finalBody,
          custom_hook_used: customHook.trim(),
          is_first_email: true,
        });
        if (!stale) setDeliverability(res);
      } catch {
        // reste null : programmation bloquée tant que le contrôle n'a pas répondu
      }
    }, 320);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [customHook, email, finalBody]);

  // Aperçu du prochain créneau optimal
  useEffect(() => {
    const manualIso = useManualSchedule ? fromLocalDatetimeInputValue(manualDatetime) : null;
    const timer = window.setTimeout(async () => {
      try {
        const preview = await window.mailmap.messages.previewSchedule(
          scheduleProfile,
          niche.trim() || null,
          false,
          manualIso
        );
        setSchedulePreview(preview);
      } catch {
        setSchedulePreview(null);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [manualDatetime, niche, scheduleProfile, useManualSchedule]);

  const handleGenerateAiHook = async () => {
    if (!companyName.trim()) {
      pushToast({
        level: 'warning',
        title: 'Nom d’entreprise requis',
        body: 'Renseigne au moins le nom de l’entreprise avant de générer l’accroche.',
      });
      return;
    }
    setGeneratingHook(true);
    try {
      const res = await window.mailmap.ai.generateHook({
        company_name: companyName.trim(),
        contact_name: contactName.trim() || null,
        niche: niche.trim() || null,
        city: city.trim() || null,
        website: website.trim() || null,
        notes: notes.trim() || null,
        offer_name: selectedOffer?.name ?? null,
      });
      setCustomHook(res.hook.trim());
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur génération IA',
        body: err instanceof Error ? err.message : 'Vérifiez votre clé API IA dans Réglages.',
      });
    } finally {
      setGeneratingHook(false);
    }
  };

  const resetForm = useCallback(() => {
    setSireneQuery('');
    setCompanyName('');
    setContactName('');
    setContactRole('');
    setEmail('');
    setPhone('');
    setWebsite('');
    setAddressFull('');
    setPostalCode('');
    setLatitude(null);
    setLongitude(null);
    setGeocodePrecision('unknown');
    setSiret('');
    setNotes('');
    setCustomHook('');
    setMxResult(null);
    savedIdRef.current = null;
    onClearDraftProspect();
  }, [onClearDraftProspect]);

  const upsertProspectRecord = async (): Promise<ProspectWithSummary> => {
    const payload = {
      company_name: companyName.trim(),
      contact_name: contactName.trim() || null,
      contact_role: contactRole.trim() || null,
      email: email.trim(),
      phone: phone.trim() || null,
      website: website.trim() || null,
      niche: niche.trim() || null,
      schedule_profile: scheduleProfile,
      address_full: addressFull.trim() || null,
      city: city.trim() || null,
      postal_code: postalCode.trim() || null,
      latitude,
      longitude,
      geocode_precision: geocodePrecision,
      siret: siret.trim() || null,
      offer_id: selectedOfferId,
      notes: notes.trim() || null,
    };

    if (savedIdRef.current !== null) {
      return window.mailmap.prospects.update(savedIdRef.current, payload);
    }
    const created = await window.mailmap.prospects.create({ ...payload, source: 'manual' });
    savedIdRef.current = created.id;
    return created;
  };

  const handleSaveAsDraft = async () => {
    if (!companyName.trim() || !email.trim() || submitting) return;
    setSubmitting(true);
    try {
      const saved = await upsertProspectRecord();
      pushToast({
        level: 'info',
        title: '💾 Brouillon enregistré',
        body: `${saved.company_name} a été ajouté sans mail programmé.`,
        prospectId: saved.id,
      });
      await onSavedProspect(saved.id, !chainMode);
      if (chainMode) resetForm();
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur enregistrement',
        body: err instanceof Error ? err.message : 'Impossible de créer ce prospect.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveAndSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSchedule || submitting) return;
    setSubmitting(true);
    try {
      const saved = await upsertProspectRecord();
      const manualIso = useManualSchedule ? fromLocalDatetimeInputValue(manualDatetime) : null;
      const msg = await window.mailmap.messages.scheduleInitial({
        prospect_id: saved.id,
        offer_id: selectedOfferId,
        subject: finalSubject,
        body_text: finalBody,
        custom_hook_used: customHook.trim(),
        manual_scheduled_for: manualIso,
      });

      pushToast({
        level: 'success',
        title: '⚡ Prospect enregistré & programmé !',
        body: `${saved.company_name} — départ prévu : ${
          schedulePreview?.human_label ??
          (msg.scheduled_for ? new Date(msg.scheduled_for).toLocaleString('fr-FR') : 'bientôt')
        }`,
        prospectId: saved.id,
      });

      await onSavedProspect(saved.id, !chainMode);
      if (chainMode) resetForm();
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Impossible de programmer cet envoi',
        body: err instanceof Error ? err.message : 'Vérifiez l’adresse email et l’accroche.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const aiConfigured = Boolean(aiConfig && aiConfig.provider !== 'none' && aiConfig.hasApiKey);
  const canSchedule =
    companyName.trim().length > 0 &&
    email.trim().includes('@') &&
    customHook.trim().length >= 8 &&
    finalBody.includes(customHook.trim()) &&
    deliverability?.valid === true;

  return (
    <form
      className="ecran"
      onKeyDown={(e) => {
        // Entrée dans un champ ne doit jamais programmer un envoi
        if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault();
      }}
      onSubmit={(e) => {
        void handleSaveAndSchedule(e);
      }}
    >
      {draftProspect && (
        <div
          className="alerte-boite info"
          style={{ flex: 'none', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <span>
            ✏️ <strong>Complétion du brouillon :</strong> {draftProspect.company_name} (
            {draftProspect.email})
          </span>
          <button type="button" className="bouton-discret" onClick={resetForm}>
            Nouveau formulaire vierge
          </button>
        </div>
      )}

      <div className="nouveau-grille">
        {/* COLONNE GAUCHE : Recherche SIRENE, Coordonnées, Offre & Accroche */}
        <div className="carte defile" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Recherche magique SIRENE */}
          <div className="sirene-boite" ref={sireneBoxRef}>
            <div className="champ">
              <span className="champ-label">
                <span>
                  <Building2 size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                  Recherche magique Entreprise SIRENE (1 clic)
                </span>
                {sireneLoading && <span className="discret">Recherche API Gouv…</span>}
              </span>
              <div className="recherche-boite">
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Ex : Menuiserie Ivry, Plomberie Martin 94200, Agence Immo Vitry..."
                  value={sireneQuery}
                  onFocus={() => {
                    if (sireneResults.length > 0) setSireneOpen(true);
                  }}
                  onChange={(e) => setSireneQuery(e.target.value)}
                />
              </div>
            </div>

            {sireneOpen && sireneResults.length > 0 && (
              <div className="sirene-resultats">
                {sireneResults.map((r) => (
                  <button
                    key={r.siret}
                    type="button"
                    className="sirene-item"
                    onClick={() => {
                      void handleSelectCompany(r);
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        width: '100%',
                      }}
                    >
                      <strong style={{ color: 'var(--texte)' }}>{r.company_name}</strong>
                      <span className="tag-discret">{r.niche_label}</span>
                    </div>
                    <div className="discret petit">
                      {[r.postal_code, r.city].filter(Boolean).join(' ')}
                      {r.contact_name ? ` · Dirigeant : ${r.contact_name}` : ''}
                      {` · SIRET ${r.siret}`}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Identité & Email avec validation MX */}
          <div className="grille-champs-2">
            <div className="champ">
              <span className="champ-label">Nom de l’entreprise *</span>
              <input
                type="text"
                required
                placeholder="Menuiserie Val-de-Marne"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
              />
            </div>

            <div className="champ">
              <span className="champ-label">
                <span>Email du prospect *</span>
                {mxChecking && <span className="discret">Vérif. MX…</span>}
                {!mxChecking && mxResult && mxResult.syntaxValid && mxResult.mxValid && (
                  <span style={{ color: 'var(--positif)', fontSize: '0.73rem' }}>
                    ✅ MX valide
                  </span>
                )}
                {!mxChecking && mxResult && (!mxResult.syntaxValid || !mxResult.mxValid) && (
                  <span style={{ color: 'var(--negatif)', fontSize: '0.73rem' }}>
                    ❌ {mxResult.syntaxValid ? 'MX introuvable' : 'Syntaxe invalide'}
                  </span>
                )}
              </span>
              <input
                type="email"
                required
                placeholder="contact@entreprise.fr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
          </div>

          <div className="grille-champs-3">
            <div className="champ">
              <span className="champ-label">Interlocuteur (Prénom Nom)</span>
              <input
                type="text"
                placeholder="Marc Lefèvre"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
              />
            </div>
            <div className="champ">
              <span className="champ-label">Rôle</span>
              <input
                type="text"
                placeholder="Gérant"
                value={contactRole}
                onChange={(e) => setContactRole(e.target.value)}
              />
            </div>
            <div className="champ">
              <span className="champ-label">Téléphone</span>
              <input
                type="tel"
                placeholder="01 46 72 00 00"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </div>

          {/* Adresse + bouton Géocoder */}
          <div className="grille-champs-3">
            <div className="champ">
              <span className="champ-label">Adresse rue</span>
              <input
                type="text"
                placeholder="42 Avenue Maurice Thorez"
                value={addressFull}
                onChange={(e) => setAddressFull(e.target.value)}
              />
            </div>
            <div className="champ">
              <span className="champ-label">Code postal</span>
              <input
                type="text"
                placeholder="94200"
                value={postalCode}
                onChange={(e) => setPostalCode(e.target.value)}
              />
            </div>
            <div className="champ">
              <span className="champ-label">
                <span>Ville</span>
                <button
                  type="button"
                  className="lien"
                  disabled={geocoding}
                  onClick={() => {
                    void handleManualGeocode();
                  }}
                >
                  <MapPin size={12} />
                  <span>{geocoding ? 'Géocodage…' : 'Géocoder adresse'}</span>
                </button>
              </span>
              <input
                type="text"
                placeholder="Ivry-sur-Seine"
                value={city}
                onChange={(e) => setCity(e.target.value)}
              />
            </div>
          </div>

          <div className="grille-champs-3">
            <div className="champ">
              <span className="champ-label">Site web</span>
              <input
                type="text"
                placeholder="https://..."
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </div>
            <div className="champ">
              <span className="champ-label">Niche / Métier</span>
              <input
                type="text"
                placeholder="Artisan BTP, Agence Immo..."
                value={niche}
                onChange={(e) => setNiche(e.target.value)}
              />
            </div>
            <div className="champ">
              <span className="champ-label">Profil horaire intelligent</span>
              <select
                value={scheduleProfile}
                onChange={(e) => setScheduleProfile(e.target.value as ScheduleProfile)}
              >
                <option value="artisan_terrain">🛠️ Artisan / Terrain (matin tôt · midi)</option>
                <option value="bureau_pme">🏢 Bureau / PME (08h30 · 14h)</option>
              </select>
            </div>
          </div>

          <hr style={{ border: 0, borderTop: '1px solid var(--bordure)', margin: '2px 0' }} />

          {/* Sélecteur d'Offre */}
          <div className="champ">
            <span className="champ-label">
              <span>Template d’Offre (remplit l’objet et le corps)</span>
              {selectedOffer && (
                <button type="button" className="lien" onClick={resetTemplatesFromOffer}>
                  <RotateCcw size={11} />
                  <span>Réinitialiser le texte</span>
                </button>
              )}
            </span>
            <select
              value={selectedOfferId ?? ''}
              onChange={(e) => handleOfferChange(e.target.value)}
            >
              {offers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>

          {/* Accroche personnalisée obligatoire + IA */}
          <div className="champ">
            <span className="champ-label">
              <strong style={{ color: 'var(--orange)' }}>
                Accroche personnalisée ({'{{custom_hook}}'}) * — obligatoire anti-spam
              </strong>
              {aiConfigured ? (
                <button
                  type="button"
                  className="bouton-discret actif"
                  style={{ padding: '3px 10px', fontSize: '0.74rem' }}
                  disabled={generatingHook}
                  onClick={() => {
                    void handleGenerateAiHook();
                  }}
                >
                  <Wand2 size={12} />
                  <span>{generatingHook ? 'Génération…' : '✨ Générer avec l’IA'}</span>
                </button>
              ) : (
                <button type="button" className="lien" onClick={onNavigateSettings}>
                  <Sparkles size={12} />
                  <span>Configurer clé IA dans Réglages →</span>
                </button>
              )}
            </span>
            <textarea
              rows={2}
              required
              placeholder="Ex : J'ai vu vos chantiers de verrières sur mesure rue Maurice Thorez et vos avis clients..."
              value={customHook}
              onChange={(e) => setCustomHook(e.target.value)}
            />
            {customHook.trim().length < 8 ? (
              <span className="discret petit">{customHook.trim().length} / 8 caractères minimum</span>
            ) : (
              !finalBody.includes(customHook.trim()) && (
                <div className="alerte-boite error">
                  La trame doit contenir {'{{custom_hook}}'}, sinon l’accroche ne part pas.
                </div>
              )
            )}
          </div>

          {/* Objet & Trame éditables */}
          <div className="champ">
            <span className="champ-label">Objet du mail (variables remplacées en direct à droite)</span>
            <input
              type="text"
              value={subjectTemplate}
              onChange={(e) => setSubjectTemplate(e.target.value)}
            />
          </div>

          <div className="champ">
            <span className="champ-label">
              <span>Trame du mail</span>
              {settings.video_ps_text.trim().length > 0 && (
                <label
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    cursor: 'pointer',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={includeVideoPs}
                    onChange={(e) => setIncludeVideoPs(e.target.checked)}
                  />
                  <span>Ajouter le P.S. vidéo</span>
                </label>
              )}
            </span>
            <textarea
              rows={5}
              value={bodyTemplate}
              onChange={(e) => setBodyTemplate(e.target.value)}
            />
          </div>

          <div className="champ">
            <span className="champ-label">Notes internes (sauvegardées sur la fiche)</span>
            <input
              type="text"
              placeholder="Ex : Formulaire de contact lent, pas de prise de RDV en ligne..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </div>

        {/* COLONNE DROITE : MiniMap + Délivrabilité + Aperçu Vrai Mail Final + Créneau */}
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            minHeight: 0,
            height: '100%',
          }}
        >
          {/* MiniMap */}
          <div
            className="carte-compacte"
            style={{
              flex: 'none',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span className="etiquette">Position sur la carte</span>
              <span className="discret petit">
                {latitude !== null && longitude !== null
                  ? distanceLabel ?? `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`
                  : 'Non géolocalisé'}
              </span>
            </div>
            <div
              style={{
                height: 165,
                borderRadius: 'var(--rayon-petit)',
                overflow: 'hidden',
                border: '1px solid var(--bordure)',
              }}
            >
              <MiniMap
                latitude={latitude}
                longitude={longitude}
                label={companyName.trim() || addressFull.trim() || null}
                homeLat={settings.home_latitude}
                homeLng={settings.home_longitude}
              />
            </div>
          </div>

          {/* Aperçu en direct du VRAI mail final + Garde-fous + Créneau */}
          <div
            className="carte defile"
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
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
              <span className="etiquette">Aperçu en direct du vrai mail final</span>
              <span
                className="tag-discret"
                style={{
                  color:
                    (deliverability?.linkCount ?? 0) > 1
                      ? 'var(--negatif)'
                      : (deliverability?.linkCount ?? 0) === 1
                      ? 'var(--orange)'
                      : 'var(--positif)',
                }}
              >
                <Link2 size={11} />
                <span>{deliverability?.linkCount ?? 0} lien(s) détecté(s)</span>
              </span>
            </div>

            {deliverability &&
              deliverability.warnings.map((w, idx) => (
                <div key={`${w.code}-${idx}`} className={`alerte-boite ${w.level}`}>
                  <AlertTriangle size={14} style={{ flex: 'none', marginTop: 2 }} />
                  <span>{w.message}</span>
                </div>
              ))}

            {deliverability &&
              deliverability.warnings.length === 0 &&
              customHook.trim().length > 0 && (
                <div className="alerte-boite success">
                  <CheckCircle2 size={14} style={{ flex: 'none', marginTop: 1 }} />
                  <span>
                    Délivrabilité optimale : 0 lien suspect, accroche unique présente.
                  </span>
                </div>
              )}

            <div className="apercu-mail-final">
              <div className="petit discret">
                À : <strong style={{ color: 'var(--texte)' }}>{email || 'contact@...'}</strong>
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                Objet : {finalSubject}
              </div>
              <div className="mail-corps-integral">{finalBody}</div>
            </div>

            {/* Créneau calculé par le Moteur Horaires Intelligents */}
            <div
              style={{
                background: 'var(--surface-2)',
                border: '1px solid var(--bordure-forte)',
                borderRadius: 'var(--rayon-moyen)',
                padding: '10px 12px',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    fontWeight: 600,
                    color: 'var(--violet)',
                    fontSize: '0.84rem',
                  }}
                >
                  <Clock size={14} />
                  <span>
                    {schedulePreview
                      ? `Programmé pour ${schedulePreview.human_label}`
                      : 'Calcul du meilleur créneau…'}
                  </span>
                </span>
                <label
                  className="petit discret"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}
                >
                  <input
                    type="checkbox"
                    checked={useManualSchedule}
                    onChange={(e) => setUseManualSchedule(e.target.checked)}
                  />
                  <span>Horaire manuel</span>
                </label>
              </div>

              <div className="discret petit">
                {schedulePreview
                  ? `${schedulePreview.window_label} · ${formatScheduleProfile(scheduleProfile)}`
                  : formatScheduleProfile(scheduleProfile)}
              </div>

              {schedulePreview?.shifted_reason && (
                <div className="petit" style={{ color: 'var(--orange)' }}>
                  ↪ {schedulePreview.shifted_reason}
                </div>
              )}

              {useManualSchedule && (
                <input
                  type="datetime-local"
                  value={manualDatetime}
                  onChange={(e) => setManualDatetime(e.target.value)}
                />
              )}
            </div>

            {/* Mode série + Boutons d'action */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 'auto' }}>
              <label
                className="petit discret"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}
              >
                <input
                  type="checkbox"
                  checked={chainMode}
                  onChange={(e) => setChainMode(e.target.checked)}
                />
                <span>Rester sur cet écran pour enchaîner plusieurs prospects à la suite</span>
              </label>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="submit"
                  className="bouton"
                  style={{ flex: 1 }}
                  disabled={!canSchedule || submitting}
                >
                  <Zap size={16} />
                  <span>
                    {submitting
                      ? 'Programmation…'
                      : '⚡ Enregistrer & Programmer au meilleur horaire'}
                  </span>
                </button>

                <button
                  type="button"
                  className="bouton-discret"
                  disabled={!companyName.trim() || !email.trim() || submitting}
                  onClick={() => {
                    void handleSaveAsDraft();
                  }}
                >
                  <Save size={14} />
                  <span>Enregistrer en brouillon</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
}

export default NewProspectScreen;
