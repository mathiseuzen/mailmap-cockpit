import React from 'react';
import { Pause, Play, RefreshCw } from 'lucide-react';
import type { AppSettings, GmailConnectionStatus, QuotaStatus } from '@shared/types';
import type { ScreenId } from './Sidebar';

export interface TopBarProps {
  activeScreen: ScreenId;
  settings: AppSettings;
  gmailStatus: GmailConnectionStatus | null;
  quotas: QuotaStatus | null;
  syncing: boolean;
  onNavigate: (screen: ScreenId) => void;
  onTogglePause: () => void;
  onSyncNow: () => void;
}

const SCREEN_TITLES: Record<ScreenId, { title: string; subtitle: string }> = {
  cockpit: {
    title: 'Cockpit Carte & Contacts',
    subtitle: 'Vue géographique temps réel, réponses prioritaires et suivi mot pour mot',
  },
  new: {
    title: 'Nouveau Prospect & Programmation',
    subtitle: 'Recherche SIRENE en 1 clic, accroche sur mesure et créneau anti-spam optimal',
  },
  queue: {
    title: "File d'Envoi & Synchronisation Gmail",
    subtitle: 'Départs programmés, relances dues, rattrapage Gmail et import CSV',
  },
  offers: {
    title: "Labo d'Offres & Templates",
    subtitle: 'Comparatif factuel des taux de réponse par offre et par niche',
  },
  settings: {
    title: 'API Gmail, IA & Réglages',
    subtitle: 'Connexion OAuth locale, garde-fous anti-spam, identité Ivry et sauvegarde SQLite',
  },
};

export function TopBar({
  activeScreen,
  settings,
  gmailStatus,
  quotas,
  syncing,
  onNavigate,
  onTogglePause,
  onSyncNow,
}: TopBarProps): React.ReactElement {
  const headerInfo = SCREEN_TITLES[activeScreen];
  const sentNew = quotas?.sentNew24h ?? 0;
  const maxNew = quotas?.maxNewPerDay ?? settings.max_new_per_day;
  const sentFollowups = quotas?.sentFollowups24h ?? 0;
  const maxFollowups = quotas?.maxFollowupsPerDay ?? settings.max_followups_per_day;

  return (
    <header className="topbar">
      <div className="topbar-gauche">
        <div>
          <h1>{headerInfo.title}</h1>
          <div className="topbar-sous-titre">{headerInfo.subtitle}</div>
        </div>
      </div>

      <div className="topbar-droite">
        <button
          type="button"
          className={`mode-pilule ${settings.dry_run ? 'simulation' : 'reel'}`}
          onClick={() => onNavigate('settings')}
          title="Cliquer pour configurer le mode Simulation / Réel dans les Réglages"
        >
          {settings.dry_run
            ? '🧪 MODE SIMULATION (0 mail réel)'
            : '🟢 MODE RÉEL'}
        </button>

        <button
          type="button"
          className="statut-pilule cliquable"
          onClick={() => onNavigate('settings')}
          title={
            gmailStatus?.lastSyncAt
              ? `Dernière synchro : ${new Date(gmailStatus.lastSyncAt).toLocaleTimeString('fr-FR')}`
              : 'Configurer la connexion OAuth Gmail'
          }
        >
          <span
            className={`point-etat ${
              gmailStatus?.connected ? 'ok' : gmailStatus?.hasClientConfig ? 'warn' : 'off'
            }`}
          />
          <span>
            {gmailStatus?.connected && gmailStatus.emailAddress
              ? `Connecté : ${gmailStatus.emailAddress}`
              : 'Gmail non connecté'}
          </span>
        </button>

        <div
          className="statut-pilule"
          title={`Nouveaux 24h : ${sentNew}/${maxNew} · Relances 24h : ${sentFollowups}/${maxFollowups}${
            quotas && quotas.dryRunSent24h > 0
              ? ` · Simulés 24h : ${quotas.dryRunSent24h}`
              : ''
          }`}
        >
          <span>Quota 24h :</span>
          <strong style={{ color: sentNew >= maxNew ? 'var(--orange)' : 'var(--texte)' }}>
            {sentNew} / {maxNew}
          </strong>
        </div>

        <button
          type="button"
          className={`bouton-discret ${settings.global_pause ? 'actif' : ''}`}
          onClick={onTogglePause}
          title={
            settings.global_pause
              ? "La file d'envoi est en pause — cliquer pour reprendre"
              : "File d'envoi active — cliquer pour mettre en pause globale"
          }
        >
          {settings.global_pause ? (
            <>
              <Play size={14} />
              <span>En pause (Reprendre)</span>
            </>
          ) : (
            <>
              <Pause size={14} />
              <span>Actif</span>
            </>
          )}
        </button>

        <button
          type="button"
          className="bouton-discret"
          onClick={onSyncNow}
          disabled={syncing}
          title="Synchroniser les réponses et bounces Gmail maintenant"
        >
          <RefreshCw size={14} className={syncing ? 'spin' : undefined} />
          <span>{syncing ? 'Synchro...' : 'Synchro'}</span>
        </button>
      </div>
    </header>
  );
}

export default TopBar;
