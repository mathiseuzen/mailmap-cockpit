# CLAUDE.md

Avant toute lecture ou édition sur ce projet, **lis et applique intégralement [AGENTS.md](./AGENTS.md)** (et pour la vision métier complète, `C:\2.DEV\Coffre\Projets perso\MailMap Prospection\`).

## Rappel rapide des garde-fous critiques
1. **100 % local Windows** : Electron + TypeScript + `node:sqlite` (WAL) + React 19 + MapLibre GL JS + `electron-builder` NSIS.
2. **Anti-spam strict** : `dry_run: true` par défaut, Hard Cap `15/10` par 24h, coupe-circuit synchrone `threads.get` avant envoi, 1 envoi max par tick, texte pur sans pixel espion, `custom_hook_used` obligatoire.
3. **Secrets & Electron** : `electron.safeStorage` (DPAPI) obligatoire ; `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
4. **Contrats verrouillés** : respecter `src/shared/types.ts` et `src/shared/ipc.ts`.
5. **PowerShell 5.1** : toujours lancer `npm.cmd` / `npx.cmd` avec `;` (`npx.cmd tsc --noEmit`, `npm.cmd test`, `npm.cmd run build`).
