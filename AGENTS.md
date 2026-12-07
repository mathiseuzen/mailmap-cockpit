# AGENTS.md — MailMap Prospection

Référence technique et garde-fous permanents pour tout agent ou modèle travaillant sur ce dépôt.

## 1. Source Produit (Obsidian)
- La vision produit, l'UX, les offres et les choix business sont documentés dans le coffre Obsidian :
  `C:\2.DEV\Coffre\Projets perso\MailMap Prospection\`
- **Ne pas modifier le coffre Obsidian** sauf demande explicite de l'utilisateur.

## 2. Stack & Architecture 100 % Locale
- **Runtime Desktop** : Electron 35+ (Windows) + TypeScript strict de bout en bout.
- **Base de données** : SQLite local natif via `node:sqlite` (`DatabaseSync`, mode `WAL`, clé étrangère activée) dans `%APPDATA%\MailMap Prospection\mailmap.db`. Zéro serveur distant, zéro dépendance C++ native.
- **Interface** : React 19 + Vite (`base: './'`) + MapLibre GL JS + Supercluster + `lucide-react` + `@fontsource-variable/inter` (police embarquée hors-ligne).
- **Packaging Windows** : `electron-builder` (NSIS `.exe` en français, `signAndEditExecutable: false`).

## 3. Contrats Partagés (Source de Vérité)
- `src/shared/types.ts` : tous les types métier partagés.
- `src/shared/ipc.ts` : canaux IPC (`IPC_CHANNELS`) et contrat `MailMapAPI`.
- `src/main/db/` : schéma SQLite (`schema.ts`), accès DB (`database.ts`) et seed (`seed.ts`).
- Les modules parallèles ou worktrees ne doivent jamais casser ou diverger de ces contrats sans mise à jour coordonnée entre Main (`src/main/ipc.ts`), Preload (`src/preload/index.ts`) et Renderer (`src/renderer/`).

## 4. Invariants de Sécurité & Anti-Spam (NON NÉGOCIABLES)
1. **`dry_run: true` par défaut** : au premier lancement, aucun email réel ne part vers Gmail tant que l'utilisateur n'a pas activé le mode Réel dans les réglages.
2. **Hard Cap journalier strict** : 15 nouveaux prospects + 10 relances par tranche de 24h glissantes (`daily_quotas_log`).
3. **Coupe-circuit synchrone** : juste avant chaque `gmail.send`, interrogation directe du fil Gmail (`threads.get`). Si une réponse entrante ou un bounce existe, annulation immédiate de l'envoi et bascule du statut.
4. **Anti-rafale** : verrou single-flight dans `SchedulerWorker`, transition atomique `queued -> sending` (`claimQueuedMessageForSending`), maximum 1 envoi par tick + cooldown + jitter humain (`6m15s` à `14m45s`).
5. **Délivrabilité propre** : emails texte pur UTF-8 RFC 2822 (`Content-Type: text/plain`), **zéro pixel espion**, `In-Reply-To`/`References` obligatoires pour les relances, `custom_hook_used` (>= 8 caractères) requis sur le 1er email, maximum 2 relances (J+4 / J+10 ouvrés).
6. **Secrets chiffrés localement** : tous tokens OAuth2 Gmail et clés API IA passent par Windows DPAPI (`electron.safeStorage` dans `src/main/security/vault.ts`). Aucun secret en clair dans le renderer ou les logs.
7. **Isolation Electron** : `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, validation stricte `https://` / `http://` sur `shell.openExternal`.

## 5. Charte Visuelle (« Épuré »)
- Blanc / gris / anthracite : fond `#f7f7f8`, surfaces blanches, bordures 1px `#e5e5e7`, texte `#1f2225`, accent unique anthracite, police `Inter Variable` locale. Jetons dans `:root` de `src/renderer/styles.css`.
- Ni dégradé, ni halo, ni emoji décoratif ; couleurs de statut désaturées, en point ou petite pastille uniquement ; icônes `lucide-react` monochromes.
- Viewport desktop fixe (`overflow: hidden` sur `body`, zones internes scrollables), rail latéral compact (60px → 216px au survol), interface intégralement en français.

## 6. Environnement Windows PowerShell 5.1 & Commandes
- `npm.ps1` est bloqué par la politique d'exécution PowerShell : **toujours utiliser `npm.cmd` et `npx.cmd`** (et `;` au lieu de `&&`).
- Vérifications obligatoires après toute modification :
  - `npx.cmd tsc --noEmit`
  - `npm.cmd test`
  - `npm.cmd run build`
  - `npm.cmd run dist:win` (avec `$env:CSC_IDENTITY_AUTO_DISCOVERY = "false"`)

## 7. Convention Git
- `main` reste propre.
- Développement actif sur la branche `feat/mailmap-v1` (ou sous-branches worktree fusionnées proprement dans `feat/mailmap-v1`).
- Ne jamais commiter `node_modules/`, `dist/`, `dist-electron/`, `release/`, `*.db*`, `credentials.json`, `token*.json` ou `.env`.
