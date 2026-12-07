import React, { useEffect, useState } from 'react';
import { Edit3, Plus, Trash2, X } from 'lucide-react';
import type {
  AppToastNotification,
  LabStatsResponse,
  Offer,
  OfferInput,
  ScheduleProfile,
} from '@shared/types';
import { formatScheduleProfileShort } from '../components/StatusBadge';

export interface OffersLabScreenProps {
  offers: Offer[];
  onRefreshOffers: () => Promise<void>;
  pushToast: (toast: Omit<AppToastNotification, 'id' | 'createdAt'>) => void;
}

const EMPTY_OFFER: OfferInput = {
  name: '',
  target_niche: '',
  default_schedule_profile: 'artisan_terrain',
  subject_template: 'Question rapide — {{company_name}}',
  body_template: 'Bonjour {{contact_name}},\n\n{{custom_hook}}\n\nBonne journée,',
  followup_1_template: 'Bonjour {{contact_name}},\n\n',
  followup_2_template: 'Bonjour {{contact_name}},\n\n',
};

const TEMPLATE_FIELDS = [
  ['body_template', '1er mail (garder {{custom_hook}})', 8],
  ['followup_1_template', 'Relance 1', 5],
  ['followup_2_template', 'Relance 2 (clôture polie)', 5],
] as const;

function Rate({ pct }: { pct: number }): React.ReactElement {
  return (
    <>
      <span className="barre-taux" aria-hidden="true">
        <span style={{ width: `${Math.min(100, pct)}%`, background: 'var(--positif)' }} />
      </span>
      <strong>{pct} %</strong>
    </>
  );
}

export function OffersLabScreen({
  offers,
  onRefreshOffers,
  pushToast,
}: OffersLabScreenProps): React.ReactElement {
  const [stats, setStats] = useState<LabStatsResponse | null>(null);
  // id null = création
  const [editing, setEditing] = useState<{ id: number | null; form: OfferInput } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const fail = (title: string, err: unknown) =>
    pushToast({ level: 'error', title, body: err instanceof Error ? err.message : String(err) });

  useEffect(() => {
    window.mailmap.offers.getStats().then(setStats, (err) => fail('Statistiques indisponibles', err));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offers]);

  const patch = (change: Partial<OfferInput>) =>
    setEditing((prev) => prev && { ...prev, form: { ...prev.form, ...change } });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    try {
      if (editing.id === null) await window.mailmap.offers.create(editing.form);
      else await window.mailmap.offers.update(editing.id, editing.form);
      setEditing(null);
      await onRefreshOffers();
      pushToast({ level: 'success', title: 'Offre enregistrée', body: editing.form.name });
    } catch (err) {
      fail('Enregistrement impossible', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (offer: Offer) => {
    try {
      await window.mailmap.offers.delete(offer.id);
      setConfirmDeleteId(null);
      await onRefreshOffers();
      pushToast({ level: 'info', title: 'Offre supprimée', body: offer.name });
    } catch (err) {
      fail('Suppression impossible', err);
    }
  };

  return (
    <div className="ecran">
      <div className="defile pile">
        <section className="carte pile">
          <h2>Comparatif par offre</h2>
          {!stats || stats.byOffer.length === 0 ? (
            <div className="discret petit">Pas encore de données.</div>
          ) : (
            <div className="tableau-zone">
              <table className="tableau">
                <thead>
                  <tr>
                    <th>Offre</th>
                    <th>Prospects</th>
                    <th>Envoyés</th>
                    <th>Relancés</th>
                    <th>Réponses</th>
                    <th>RDV</th>
                    <th>Signés</th>
                    <th>Bounces</th>
                    <th>Taux de réponse</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.byOffer.map((s) => (
                    <tr key={s.offer_id}>
                      <td>
                        <strong>{s.offer_name}</strong>
                        <div className="discret">{s.target_niche}</div>
                      </td>
                      <td>{s.total_prospects}</td>
                      <td>{s.sent_count}</td>
                      <td>{s.followed_up_count}</td>
                      <td>{s.replied_count}</td>
                      <td>{s.meeting_count}</td>
                      <td>{s.won_count}</td>
                      <td>{s.bounced_count}</td>
                      <td>
                        <Rate pct={s.reply_rate_pct} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="carte pile">
          <h2>Comparatif par niche</h2>
          {!stats || stats.byNiche.length === 0 ? (
            <div className="discret petit">Pas encore de données.</div>
          ) : (
            <div className="tableau-zone">
              <table className="tableau">
                <thead>
                  <tr>
                    <th>Niche</th>
                    <th>Prospects</th>
                    <th>Envoyés</th>
                    <th>Réponses</th>
                    <th>Signés</th>
                    <th>Taux de réponse</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.byNiche.map((s) => (
                    <tr key={s.niche}>
                      <td>
                        <strong>{s.niche}</strong>
                      </td>
                      <td>{s.total_prospects}</td>
                      <td>{s.sent_count}</td>
                      <td>{s.replied_count}</td>
                      <td>{s.won_count}</td>
                      <td>
                        <Rate pct={s.reply_rate_pct} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="carte pile">
          <div className="ligne-entre">
            <h2>Templates d’offres ({offers.length})</h2>
            <button
              type="button"
              className="bouton"
              onClick={() => setEditing({ id: null, form: EMPTY_OFFER })}
            >
              <Plus size={14} />
              <span>Nouvelle offre</span>
            </button>
          </div>
          {offers.map((o) => (
            <div key={o.id} className="carte-compacte ligne-entre">
              <div style={{ minWidth: 0 }}>
                <strong>{o.name}</strong>
                <div className="discret petit">
                  {o.target_niche} · {formatScheduleProfileShort(o.default_schedule_profile)} ·{' '}
                  {o.subject_template}
                </div>
              </div>
              <div className="ligne">
                <button
                  type="button"
                  className="bouton-discret"
                  onClick={() => {
                    const { id, created_at: _createdAt, ...form } = o;
                    setEditing({ id, form });
                  }}
                >
                  <Edit3 size={12} />
                  <span>Modifier</span>
                </button>
                <button
                  type="button"
                  className="bouton-danger"
                  onClick={() => {
                    if (confirmDeleteId === o.id) void handleDelete(o);
                    else setConfirmDeleteId(o.id);
                  }}
                >
                  <Trash2 size={12} />
                  <span>{confirmDeleteId === o.id ? 'Confirmer la suppression' : 'Supprimer'}</span>
                </button>
              </div>
            </div>
          ))}
        </section>
      </div>

      {editing && (
        <div className="modale-fond" role="dialog" aria-modal="true" aria-label="Template d’offre">
          <form className="modale-boite" onSubmit={(e) => void handleSave(e)}>
            <div className="modale-entete">
              <h2>{editing.id === null ? 'Nouvelle offre' : 'Modifier l’offre'}</h2>
              <button
                type="button"
                className="bouton-discret"
                onClick={() => setEditing(null)}
                aria-label="Fermer"
              >
                <X size={14} />
              </button>
            </div>
            <div className="modale-corps">
              <label className="champ">
                <span className="champ-label">Nom de l’offre</span>
                <input
                  type="text"
                  required
                  value={editing.form.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              <div className="grille-champs-2">
                <label className="champ">
                  <span className="champ-label">Niche ciblée</span>
                  <input
                    type="text"
                    required
                    value={editing.form.target_niche}
                    onChange={(e) => patch({ target_niche: e.target.value })}
                  />
                </label>
                <label className="champ">
                  <span className="champ-label">Profil horaire</span>
                  <select
                    value={editing.form.default_schedule_profile}
                    onChange={(e) =>
                      patch({ default_schedule_profile: e.target.value as ScheduleProfile })
                    }
                  >
                    <option value="artisan_terrain">Artisan / Terrain</option>
                    <option value="bureau_pme">Bureau / PME</option>
                  </select>
                </label>
              </div>
              <label className="champ">
                <span className="champ-label">Objet</span>
                <input
                  type="text"
                  required
                  value={editing.form.subject_template}
                  onChange={(e) => patch({ subject_template: e.target.value })}
                />
              </label>
              {TEMPLATE_FIELDS.map(([key, label, rows]) => (
                <label key={key} className="champ">
                  <span className="champ-label">{label}</span>
                  <textarea
                    rows={rows}
                    required
                    value={editing.form[key]}
                    onChange={(e) => patch({ [key]: e.target.value })}
                  />
                </label>
              ))}
              <p className="discret petit">
                Variables : {'{{company_name}}'}, {'{{contact_name}}'}, {'{{city}}'},{' '}
                {'{{niche}}'}, {'{{custom_hook}}'}.
              </p>
            </div>
            <div className="modale-pied">
              <button type="button" className="bouton-discret" onClick={() => setEditing(null)}>
                Annuler
              </button>
              <button type="submit" className="bouton" disabled={saving}>
                Enregistrer l’offre
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
