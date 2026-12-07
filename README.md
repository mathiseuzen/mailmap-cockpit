# MailMap Prospection

> **Projet en cours de développement.** Le code avance, mais l'application n'est pas encore testée de bout en bout et n'est pas prête pour un usage réel.

Cockpit local de prospection : il programme les mails de prospection aux bons horaires, suit qui a été contacté et qui a répondu, et affiche chaque prospect sur une carte.

## Fonctionnement

- **100 % local** sur Windows : les données restent sur ton PC, dans une base SQLite.
- **Gmail** : connexion OAuth2 pour lire l'historique et envoyer les mails.
- **Anti-spam** : mode simulation par défaut, plafond d'envois par jour, coupe-circuit avant chaque envoi.
- **Secrets** (clés API, identifiants Gmail) : chiffrés par Windows (DPAPI), jamais écrits en clair.
- **Carte** : fond CARTO, géocodage et entreprises via les API publiques de l'État (sans clé).

## Stack

Electron, TypeScript, `node:sqlite` (WAL), React 19, MapLibre GL JS, installateur NSIS (electron-builder).

## Développement

Prérequis : Node.js et npm sous Windows.

```powershell
npm.cmd install
npm.cmd run dev          # lancement en développement
npm.cmd test             # tests
npm.cmd run dist:win     # installateur dans release\
```

## Documentation

Les règles de développement sont dans [AGENTS.md](AGENTS.md).

## Données et confidentialité

Le dépôt ne contient ni base de données, ni identifiants, ni clés API. Ces éléments restent sur la machine de l'utilisateur.

## Licence

Tous droits réservés, pour l'instant.
