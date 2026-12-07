import React, { useEffect, useState } from 'react';
import type {
  AIConfigStatus,
  AIProvider,
  AppSettings,
  AppToastNotification,
  CartoKeyStatus,
  GmailConnectionStatus,
} from '@shared/types';

export interface SettingsScreenProps {
  settings: AppSettings;
  gmailStatus: GmailConnectionStatus | null;
  aiConfig: AIConfigStatus | null;
  onRefreshAll: () => Promise<void>;
  pushToast: (toast: Omit<AppToastNotification, 'id' | 'createdAt'>) => void;
}

const MODEL_PLACEHOLDERS: Record<AIProvider, string> = {
  none: '',
  anthropic: 'claude-3-5-haiku-latest',
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

export function SettingsScreen({
  settings,
  gmailStatus,
  aiConfig,
  onRefreshAll,
  pushToast,
}: SettingsScreenProps): React.ReactElement {
  const [form, setForm] = useState<AppSettings>(settings);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [provider, setProvider] = useState<AIProvider>(aiConfig?.provider ?? 'none');
  const [model, setModel] = useState(aiConfig?.model ?? '');
  const [apiKey, setApiKey] = useState('');
  const [cartoKey, setCartoKey] = useState('');
  const [carto, setCarto] = useState<CartoKeyStatus | null>(null);
  const [confirmReal, setConfirmReal] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  // Un rafraîchissement de fond (synchro, file) ne doit pas écraser une saisie en cours
  useEffect(() => {
    if (!dirty) setForm(settings);
  }, [settings, dirty]);

  useEffect(() => {
    if (!aiConfig) return;
    setProvider(aiConfig.provider);
    setModel(aiConfig.model);
  }, [aiConfig?.provider, aiConfig?.model]);

  useEffect(() => {
    window.mailmap.carto.getStatus().then(setCarto, () => {});
  }, []);

  const edit = (change: Partial<AppSettings>) => {
    setForm((prev) => ({ ...prev, ...change }));
    setDirty(true);
  };

  // Toute action passe ici : verrou anti double-clic, rafraîchissement, erreur affichée
  const run = async (action: () => Promise<string | void>) => {
    if (busy) return;
    setBusy(true);
    try {
      const message = await action();
      if (message) pushToast({ level: 'success', title: message, body: '' });
    } catch (err) {
      pushToast({
        level: 'error',
        title: 'Action impossible',
        body: err instanceof Error ? err.message : String(err),
      });
    } finally {
      await onRefreshAll();
      setBusy(false);
    }
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      // dry_run et global_pause ont leurs propres commandes : ne pas les renvoyer ici
      const { dry_run: _dryRun, global_pause: _pause, ...patch } = form;
      await window.mailmap.settings.update(patch);
      setDirty(false);
      return 'Réglages enregistrés';
    });
  };

  const setDryRun = (dryRun: boolean) =>
    void run(async () => {
      await window.mailmap.settings.setDryRun(dryRun);
      setConfirmReal(false);
      return dryRun ? 'Mode Simulation activé' : 'Mode RÉEL activé';
    });

  const number = (
    key:
      | 'max_new_per_day'
      | 'max_followups_per_day'
      | 'followup_1_business_days'
      | 'followup_2_business_days'
      | 'auto_sync_interval_minutes'
      | 'home_latitude'
      | 'home_longitude',
    label: string,
    props: React.InputHTMLAttributes<HTMLInputElement>
  ) => (
    <label className="champ">
      <span className="champ-label">{label}</span>
      <input
        type="number"
        required
        {...props}
        value={Number.isNaN(form[key]) ? '' : form[key]}
        onChange={(e) => edit({ [key]: e.target.valueAsNumber })}
      />
    </label>
  );

  const toggle = (key: 'minimize_to_tray' | 'launch_at_startup', label: string) => (
    <div className="switch-ligne">
      <span>{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={form[key]}
        aria-label={label}
        className="switch-btn"
        onClick={() => edit({ [key]: !form[key] })}
      />
    </div>
  );

  const connected = gmailStatus?.connected ?? false;

  return (
    <div className="ecran">
      <div className="defile pile">
        {/* GMAIL */}
        <section className="carte pile">
          <div className="ligne-entre">
            <h2>Connexion Gmail</h2>
            <span className="statut-pilule">
              <span className={`point-etat ${connected ? 'ok' : 'off'}`} />
              {connected ? `Connecté : ${gmailStatus?.emailAddress ?? ''}` : 'Non connecté'}
            </span>
          </div>
          {gmailStatus?.lastSyncError && (
            <div className="alerte-boite error">{gmailStatus.lastSyncError}</div>
          )}
          <p className="discret petit">
            {gmailStatus?.hasClientConfig
              ? `Client OAuth enregistré : ${gmailStatus.clientIdMasked ?? ''}`
              : 'Aucun client OAuth : importe credentials.json ou colle le Client ID et le Secret.'}
          </p>

          <div className="ligne">
            <button
              type="button"
              className="bouton-discret"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await window.mailmap.gmail.importCredentialsFile();
                })
              }
            >
              Importer credentials.json
            </button>
            <button
              type="button"
              className="bouton-accent"
              disabled={busy || !gmailStatus?.hasClientConfig}
              onClick={() =>
                void run(async () => {
                  const status = await window.mailmap.gmail.startOAuth();
                  return status.connected ? 'Compte Gmail connecté' : undefined;
                })
              }
            >
              Connecter
            </button>
            <button
              type="button"
              className="bouton-discret"
              disabled={busy || !connected}
              onClick={() =>
                void run(async () => {
                  const res = await window.mailmap.gmail.testConnection();
                  if (!res.ok) throw new Error(res.error ?? 'Connexion refusée par Gmail.');
                  return `Connexion OK : ${res.emailAddress ?? ''}`;
                })
              }
            >
              Tester
            </button>
            <button
              type="button"
              className="bouton-danger"
              disabled={busy || !connected}
              onClick={() =>
                void run(async () => {
                  await window.mailmap.gmail.disconnect();
                  return 'Compte Gmail déconnecté';
                })
              }
            >
              Déconnecter
            </button>
          </div>

          <form
            className="grille-champs-3"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await window.mailmap.gmail.saveClientConfig(clientId.trim(), clientSecret.trim());
                setClientId('');
                setClientSecret('');
                return 'Client OAuth enregistré';
              });
            }}
          >
            <input
              type="text"
              required
              aria-label="Client ID"
              placeholder="Client ID (….apps.googleusercontent.com)"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
            />
            <input
              type="password"
              required
              autoComplete="off"
              aria-label="Client Secret"
              placeholder="Client Secret"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
            />
            <button type="submit" className="bouton-discret" disabled={busy}>
              Enregistrer le client
            </button>
          </form>

          <details className="petit">
            <summary>Guide Google Cloud en 5 étapes</summary>
            <ol>
              <li>
                <button
                  type="button"
                  className="lien"
                  onClick={() =>
                    void window.mailmap.settings.openExternal('https://console.cloud.google.com/')
                  }
                >
                  Ouvrir Google Cloud Console
                </button>{' '}
                et créer un projet.
              </li>
              <li>APIs et services → Bibliothèque → activer « Gmail API ».</li>
              <li>
                Écran de consentement OAuth : type « Externe », puis ajouter ton adresse Gmail en
                « test user » (utilisateur test). Sans cela, Google refuse la connexion.
              </li>
              <li>Identifiants → Créer → ID client OAuth → type « Application de bureau ».</li>
              <li>Télécharger credentials.json, l’importer ci-dessus, puis cliquer « Connecter ».</li>
            </ol>
          </details>
        </section>

        {/* IA */}
        <section className="carte pile">
          <h2>Clé API IA (accroches)</h2>
          <form
            className="pile"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                await window.mailmap.ai.saveConfig({
                  provider,
                  model: model.trim(),
                  apiKey: apiKey.trim() || undefined,
                });
                setApiKey('');
                return 'Configuration IA enregistrée';
              });
            }}
          >
            <div className="grille-champs-3">
              <label className="champ">
                <span className="champ-label">Fournisseur</span>
                <select
                  value={provider}
                  onChange={(e) => {
                    setProvider(e.target.value as AIProvider);
                    setModel('');
                    setApiKey('');
                  }}
                >
                  <option value="none">Aucune</option>
                  <option value="anthropic">Claude (Anthropic)</option>
                  <option value="gemini">Gemini (Google)</option>
                  <option value="openai">OpenAI</option>
                </select>
              </label>
              <label className="champ">
                <span className="champ-label">Modèle</span>
                <input
                  type="text"
                  disabled={provider === 'none'}
                  placeholder={MODEL_PLACEHOLDERS[provider]}
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                />
              </label>
              <label className="champ">
                <span className="champ-label">Clé API</span>
                <input
                  type="password"
                  autoComplete="off"
                  disabled={provider === 'none'}
                  placeholder={
                    aiConfig?.provider === provider && aiConfig.hasApiKey
                      ? aiConfig.apiKeyMasked ?? 'Clé enregistrée'
                      : 'Coller la clé'
                  }
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </label>
            </div>
            <div className="ligne">
              <button type="submit" className="bouton" disabled={busy}>
                Enregistrer
              </button>
              <button
                type="button"
                className="bouton-discret"
                disabled={busy || !aiConfig?.hasApiKey || aiConfig.provider === 'none'}
                onClick={() =>
                  void run(async () => {
                    const res = await window.mailmap.ai.testKey();
                    if (!res.ok) throw new Error(res.error ?? 'Clé refusée.');
                    return 'Clé IA valide';
                  })
                }
              >
                Tester la clé enregistrée
              </button>
            </div>
          </form>
        </section>

        {/* CARTE */}
        <section className="carte pile">
          <div className="ligne-entre">
            <h2>Fond de carte</h2>
            {carto && (
              <span className="statut-pilule">
                <span className={`point-etat ${carto.hasApiKey ? 'ok' : 'off'}`} />
                {carto.hasApiKey ? 'Clé présente' : 'Clé absente'}
              </span>
            )}
          </div>
          <form
            className="pile"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                setCarto(await window.mailmap.carto.saveKey(cartoKey.trim()));
                setCartoKey('');
                return 'Clé CARTO enregistrée';
              });
            }}
          >
            <label className="champ">
              <span className="champ-label">Clé API CARTO</span>
              <input
                type="password"
                required
                autoComplete="off"
                placeholder={carto?.apiKeyMasked ?? 'Coller la clé'}
                value={cartoKey}
                onChange={(e) => setCartoKey(e.target.value)}
              />
            </label>
            <div className="ligne">
              <button type="submit" className="bouton" disabled={busy}>
                Enregistrer
              </button>
              <button
                type="button"
                className="lien"
                onClick={() =>
                  void window.mailmap.settings.openExternal('https://carto.com/basemaps/apikey/')
                }
              >
                Obtenir une clé
              </button>
            </div>
          </form>
        </section>

        {/* MODE D'ENVOI */}
        <section className="carte pile">
          <div className="switch-ligne">
            <div>
              <h2>Mode Simulation (DRY_RUN)</h2>
              <p className="discret petit">
                {settings.dry_run
                  ? 'Aucun email réel ne part.'
                  : 'MODE RÉEL : les mails programmés partent vraiment via Gmail.'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.dry_run}
              aria-label="Mode Simulation"
              className="switch-btn orange"
              disabled={busy}
              onClick={() => (settings.dry_run ? setConfirmReal(true) : setDryRun(true))}
            />
          </div>
          {confirmReal && settings.dry_run && (
            <div className="alerte-boite error ligne-entre" role="alertdialog">
              <span>
                Passer en MODE RÉEL ? Les mails en file partiront à de vrais destinataires depuis ton
                compte Gmail.
              </span>
              <div className="ligne">
                <button type="button" className="bouton-discret" onClick={() => setConfirmReal(false)}>
                  Rester en simulation
                </button>
                <button type="button" className="bouton-danger" onClick={() => setDryRun(false)}>
                  Oui, envoyer pour de vrai
                </button>
              </div>
            </div>
          )}
        </section>

        {/* RÉGLAGES GÉNÉRAUX */}
        <form className="carte pile" onSubmit={handleSaveSettings}>
          <h2>Plafonds, relances & synchro</h2>
          <div className="grille-champs-2">
            {number('max_new_per_day', 'Nouveaux prospects max / 24h', { min: 0 })}
            {number('max_followups_per_day', 'Relances max / 24h', { min: 0 })}
          </div>
          {(form.max_new_per_day > 30 || form.max_followups_per_day > 30) && (
            <div className="alerte-boite error" role="alert">
              Plus de 30 envois par jour : risque élevé de classement en spam ou de blocage du
              compte Gmail.
            </div>
          )}
          <div className="grille-champs-3">
            {number('followup_1_business_days', 'Relance 1 (jours ouvrés)', { min: 1 })}
            {number('followup_2_business_days', 'Relance 2 (jours ouvrés)', { min: 1 })}
            {number('auto_sync_interval_minutes', 'Synchro Gmail (minutes)', { min: 1 })}
          </div>

          <h2>Identité, domicile & signature</h2>
          <div className="grille-champs-3">
            <label className="champ">
              <span className="champ-label">Libellé du domicile</span>
              <input
                type="text"
                value={form.home_label}
                onChange={(e) => edit({ home_label: e.target.value })}
              />
            </label>
            {number('home_latitude', 'Latitude', { min: -90, max: 90, step: 'any' })}
            {number('home_longitude', 'Longitude', { min: -180, max: 180, step: 'any' })}
          </div>
          <label className="champ">
            <span className="champ-label">Signature</span>
            <textarea
              rows={3}
              value={form.signature_text}
              onChange={(e) => edit({ signature_text: e.target.value })}
            />
          </label>
          <label className="champ">
            <span className="champ-label">P.S. vidéo (optionnel)</span>
            <textarea
              rows={2}
              value={form.video_ps_text}
              onChange={(e) => edit({ video_ps_text: e.target.value })}
            />
          </label>

          <h2>Windows</h2>
          {toggle('minimize_to_tray', 'Réduire dans la zone de notification (tray)')}
          {toggle('launch_at_startup', 'Lancer au démarrage de Windows')}

          <div className="ligne">
            <button type="submit" className="bouton" disabled={busy || !dirty}>
              Enregistrer les réglages
            </button>
            {dirty && <span className="discret petit">Modifications non enregistrées</span>}
          </div>
        </form>

        {/* DONNÉES */}
        <section className="carte pile">
          <h2>Données locales</h2>
          <div className="ligne">
            <button
              type="button"
              className="bouton-discret"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const { savedPath } = await window.mailmap.importExport.backupDatabase();
                  return savedPath ? `Sauvegarde : ${savedPath}` : undefined;
                })
              }
            >
              Sauvegarder la base
            </button>
            <button
              type="button"
              className="bouton-discret"
              onClick={() => void run(() => window.mailmap.importExport.openDataFolder())}
            >
              Ouvrir le dossier des données
            </button>
            <button
              type="button"
              className="bouton-discret"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const res = await window.mailmap.importExport.seedDemoData();
                  return `${res.insertedCount} prospects de démo ajoutés`;
                })
              }
            >
              Charger la démo
            </button>
            <button
              type="button"
              className="bouton-danger"
              disabled={busy}
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true);
                  return;
                }
                setConfirmClear(false);
                void run(async () => {
                  const res = await window.mailmap.importExport.clearDemoData();
                  return `${res.deletedCount} prospects de démo supprimés`;
                })
              }}
            >
              {confirmClear ? 'Confirmer : vider la démo' : 'Vider la démo'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
