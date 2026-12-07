import React, { useMemo, useState } from 'react';
import { Download, Plus, Search, Sparkles, X } from 'lucide-react';
import type {
  AppSettings,
  AppToastNotification,
  Offer,
  ProspectStatus,
  ProspectWithSummary,
} from '@shared/types';
import { ProspectMap } from '../components/ProspectMap';
import { ContactDetail } from '../components/ContactDetail';
import {
  PROSPECT_STATUS_META,
  StatusBadge,
  formatDateTimeFr,
} from '../components/StatusBadge';

export interface CockpitScreenProps {
  prospects: ProspectWithSummary[];
  offers: Offer[];
  settings: AppSettings;
  selectedProspectId: number | null;
  onSelectProspect: (id: number | null) => void;
  onNavigateNew: (draftProspect?: ProspectWithSummary | null) => void;
  onNavigateImport: (tab: 'gmail' | 'csv') => void;
  onRefreshAll: () => Promise<void>;
  pushToast: (toast: Omit<AppToastNotification, 'id' | 'createdAt'>) => void;
}

export function CockpitScreen({
  prospects,
  offers,
  settings,
  selectedProspectId,
  onSelectProspect,
  onNavigateNew,
  onNavigateImport,
  onRefreshAll,
  pushToast,
}: CockpitScreenProps): React.ReactElement {
  const [activeStatusFilter, setActiveStatusFilter] = useState<
    ProspectStatus | 'all' | 'action_needed'
  >('all');
  const [activeNicheFilter, setActiveNicheFilter] = useState<string>('all');
  const [activeOfferFilter, setActiveOfferFilter] = useState<number | 'all'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [seedingDemo, setSeedingDemo] = useState(false);

  const kpis = useMemo(() => {
    let replied = 0;
    let followupDue = 0;
    let scheduled = 0;
    let waitingSent = 0;
    for (const p of prospects) {
      if (p.status === 'replied') replied += 1;
      else if (p.status === 'followup_due') followupDue += 1;
      else if (p.status === 'scheduled') scheduled += 1;
      else if (
        p.status === 'sent' ||
        p.status === 'followed_up_1' ||
        p.status === 'followed_up_2'
      ) {
        waitingSent += 1;
      }
    }
    return { replied, followupDue, scheduled, waitingSent };
  }, [prospects]);

  const toggleStatusKpi = (target: ProspectStatus) => {
    setActiveStatusFilter((prev) => (prev === target ? 'all' : target));
  };

  const filteredAndSortedProspects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = prospects.filter((p) => {
      if (activeStatusFilter !== 'all') {
        if (activeStatusFilter === 'action_needed') {
          if (
            p.status !== 'replied' &&
            p.status !== 'followup_due' &&
            p.status !== 'meeting'
          ) {
            return false;
          }
        } else if (activeStatusFilter === 'sent') {
          if (
            p.status !== 'sent' &&
            p.status !== 'followed_up_1' &&
            p.status !== 'followed_up_2'
          ) {
            return false;
          }
        } else if (p.status !== activeStatusFilter) {
          return false;
        }
      }

      if (activeNicheFilter && activeNicheFilter !== 'all') {
        if ((p.niche ?? '').toLowerCase() !== activeNicheFilter.toLowerCase()) {
          return false;
        }
      }

      if (activeOfferFilter !== 'all') {
        if (p.offer_id !== activeOfferFilter) {
          return false;
        }
      }

      if (q) {
        const hay = [
          p.company_name,
          p.contact_name,
          p.email,
          p.city,
          p.postal_code,
          p.niche,
          p.last_subject,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    return filtered.sort((a, b) => {
      const rankA = PROSPECT_STATUS_META[a.status]?.urgencyRank ?? 99;
      const rankB = PROSPECT_STATUS_META[b.status]?.urgencyRank ?? 99;
      if (rankA !== rankB) return rankA - rankB;

      const dateA =
        a.replied_at ?? a.next_followup_due_at ?? a.next_scheduled_for ?? a.updated_at;
      const dateB =
        b.replied_at ?? b.next_followup_due_at ?? b.next_scheduled_for ?? b.updated_at;
      const delta = new Date(dateB).getTime() - new Date(dateA).getTime();
      // Programmés et relances : le plus proche / le plus en retard d'abord
      return a.status === 'scheduled' || a.status === 'followup_due' ? -delta : delta;
    });
  }, [activeNicheFilter, activeOfferFilter, activeStatusFilter, prospects, searchQuery]);

  // ProspectMap filtre sur un statut exact : « En attente » inclut aussi les relancés
  // Mémorisé : ProspectMap recentre la carte à chaque nouveau tableau
  const mapProspects = useMemo(() => {
    const waiting: ProspectStatus[] = ['sent', 'followed_up_1', 'followed_up_2'];
    return activeStatusFilter === 'sent'
      ? prospects.filter((p) => waiting.includes(p.status))
      : prospects;
  }, [activeStatusFilter, prospects]);

  const hasActiveFilter =
    activeStatusFilter !== 'all' ||
    (activeNicheFilter !== 'all' && activeNicheFilter !== '') ||
    activeOfferFilter !== 'all' ||
    searchQuery.trim() !== '';

  const resetAllFilters = () => {
    setActiveStatusFilter('all');
    setActiveNicheFilter('all');
    setActiveOfferFilter('all');
    setSearchQuery('');
  };

  const handleSeedDemo = async () => {
    if (seedingDemo) return;
    setSeedingDemo(true);
    try {
      const res = await window.mailmap.importExport.seedDemoData();
      await onRefreshAll();
      pushToast({
        level: 'success',
        title: 'Prospects de démo chargés',
        body: `${res.insertedCount} entreprises locales (Ivry / 94 / Paris 13) ajoutées sur la carte.`,
      });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Erreur chargement démo',
        body: err instanceof Error ? err.message : 'Impossible de charger les données de démo.',
      });
    } finally {
      setSeedingDemo(false);
    }
  };

  return (
    <div className="ecran">
      {/* Bandeau KPI supérieur compact à 4 compteurs cliquables */}
      <div className="kpi-bandeau">
        <button
          type="button"
          className={`kpi-carte kpi-vert ${
            activeStatusFilter === 'replied' ? 'actif' : ''
          }`}
          onClick={() => toggleStatusKpi('replied')}
        >
          <span className="kpi-libelle"><span className="point-etat" style={{ background: 'var(--positif)' }} />Réponses à traiter</span>
          <span className="kpi-valeur">
            {kpis.replied}
          </span>
        </button>

        <button
          type="button"
          className={`kpi-carte kpi-orange ${
            activeStatusFilter === 'followup_due' ? 'actif' : ''
          }`}
          onClick={() => toggleStatusKpi('followup_due')}
        >
          <span className="kpi-libelle"><span className="point-etat" style={{ background: 'var(--orange)' }} />À relancer aujourd’hui</span>
          <span className="kpi-valeur">
            {kpis.followupDue}
          </span>
        </button>

        <button
          type="button"
          className={`kpi-carte kpi-violet ${
            activeStatusFilter === 'scheduled' ? 'actif' : ''
          }`}
          onClick={() => toggleStatusKpi('scheduled')}
        >
          <span className="kpi-libelle"><span className="point-etat" style={{ background: 'var(--violet)' }} />Mails programmés</span>
          <span className="kpi-valeur">
            {kpis.scheduled}
          </span>
        </button>

        <button
          type="button"
          className={`kpi-carte ${activeStatusFilter === 'sent' ? 'actif' : ''}`}
          onClick={() => toggleStatusKpi('sent')}
        >
          <span className="kpi-libelle"><span className="point-etat" style={{ background: 'var(--bleu)' }} />En attente / Envoyés</span>
          <span className="kpi-valeur">
            {kpis.waitingSent}
          </span>
        </button>
      </div>

      {/* Split-View 60% Carte / 40% Liste ou Fiche Contact */}
      <div className="cockpit-split">
        <div className="cockpit-carte-zone">
          <ProspectMap
            prospects={mapProspects}
            selectedProspectId={selectedProspectId}
            onSelectProspect={(id) => onSelectProspect(id)}
            homeLat={settings.home_latitude}
            homeLng={settings.home_longitude}
            homeLabel={settings.home_label}
            activeStatusFilter={activeStatusFilter === 'sent' ? 'all' : activeStatusFilter}
            onStatusFilterChange={setActiveStatusFilter}
            activeNicheFilter={activeNicheFilter}
            onNicheFilterChange={setActiveNicheFilter}
            activeOfferFilter={activeOfferFilter}
            onOfferFilterChange={setActiveOfferFilter}
            offers={offers}
          />
        </div>

        <div className="cockpit-droite">
          {selectedProspectId !== null ? (
            <ContactDetail
              key={selectedProspectId}
              prospectId={selectedProspectId}
              settings={settings}
              offers={offers}
              onBack={() => onSelectProspect(null)}
              onRefreshAll={onRefreshAll}
              onEditDraftInComposer={(draft) => onNavigateNew(draft)}
              pushToast={pushToast}
            />
          ) : prospects.length === 0 ? (
            <div className="etat-vide">
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 'var(--rayon)',
                  background: 'var(--surface-2)',
                  color: 'var(--texte-2)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Sparkles size={24} />
              </div>
              <div>
                <h2>Bienvenue dans ton Cockpit MailMap</h2>
                <p className="discret petit" style={{ marginTop: 6, maxWidth: '42ch' }}>
                  Aucun prospect dans la base locale pour l’instant. Charge le jeu de démo autour
                  d’Ivry-sur-Seine pour explorer la carte ou ajoute ton premier prospect réel.
                </p>
              </div>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  width: '100%',
                  maxWidth: 310,
                }}
              >
                <button
                  type="button"
                  className="bouton"
                  disabled={seedingDemo}
                  onClick={() => {
                    void handleSeedDemo();
                  }}
                >
                  Charger les prospects de démo
                </button>
                <button
                  type="button"
                  className="bouton-accent"
                  onClick={() => onNavigateNew(null)}
                >
                  <Plus size={15} />
                  <span>Ajouter un prospect</span>
                </button>
                <button
                  type="button"
                  className="bouton-discret"
                  onClick={() => onNavigateImport('gmail')}
                >
                  <Download size={14} />
                  <span>Importer Gmail / CSV</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="liste-entete">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                  }}
                >
                  <span className="etiquette">
                    Contacts triés par urgence ({filteredAndSortedProspects.length} /{' '}
                    {prospects.length})
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {hasActiveFilter && (
                      <button
                        type="button"
                        className="lien"
                        onClick={resetAllFilters}
                        title="Réinitialiser les filtres"
                      >
                        <X size={12} />
                        <span>Tout afficher</span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="bouton-discret"
                      onClick={() => onNavigateNew(null)}
                    >
                      <Plus size={13} />
                      <span>Nouveau</span>
                    </button>
                  </div>
                </div>

                <div className="recherche-boite">
                  <Search size={15} />
                  <input
                    type="search"
                    placeholder="Filtrer entreprise, contact, ville, niche, sujet..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>

              {filteredAndSortedProspects.length === 0 ? (
                <div className="etat-vide">
                  <p className="discret petit">Aucun prospect ne correspond aux filtres actifs.</p>
                  <button type="button" className="bouton-discret" onClick={resetAllFilters}>
                    Réinitialiser les filtres
                  </button>
                </div>
              ) : (
                <div className="defile">
                  {filteredAndSortedProspects.map((p) => {
                    const urgencyClass =
                      p.status === 'replied'
                        ? 'urgence-replied'
                        : p.status === 'followup_due'
                        ? 'urgence-followup'
                        : '';

                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`prospect-item ${urgencyClass}`}
                        onClick={() => onSelectProspect(p.id)}
                      >
                        <div className="prospect-item-ligne1">
                          <span className="prospect-nom">{p.company_name}</span>
                          <StatusBadge status={p.status} compact />
                        </div>

                        <div className="prospect-meta">
                          {p.contact_name && <span>{p.contact_name}</span>}
                          {p.city && (
                            <span>
                              · {p.city}
                              {p.distance_km !== null ? ` (${p.distance_km.toFixed(1)} km)` : ''}
                            </span>
                          )}
                          {p.niche && <span className="tag-discret">{p.niche}</span>}
                        </div>

                        <div className="prospect-sujet">
                          {p.next_scheduled_for ? (
                            <span style={{ color: 'var(--violet)' }}>
                              Départ prévu {formatDateTimeFr(p.next_scheduled_for)} —{' '}
                              {p.last_subject ?? 'Mail programmé'}
                            </span>
                          ) : p.last_subject ? (
                            <span>{p.last_subject}</span>
                          ) : (
                            <span className="discret">Brouillon — aucun mail envoyé</span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default CockpitScreen;
