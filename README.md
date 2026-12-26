# `@hacp0012/zenbase` — Zenbase CLI officiel

Le **Zenbase CLI** permet de configurer n'importe quel projet (**Vite / React / Vue / Next.js / Node.js / Flutter / PHP / Python**) avec Zenbase **en une seule commande** : connexion sécurisée à votre compte dans le navigateur, sélection ou création d'application, écriture de `.env`, installation du SDK, synchronisation des **Agent Skills IA**, configuration du **serveur MCP** et ajout des origines **CORS** locales.

---

## Démarrage en une étape (`init`)

Exécutez le CLI sans installation permanente grâce à `npx` (zéro dépendance npm ajoutée dans les projets Flutter, PHP ou Python) :

```bash
npx -y @hacp0012/zenbase init
```

Pour pointer directement vers une instance Zenbase (cloud ou self-hosted) et une application précise :

```bash
npx -y @hacp0012/zenbase init \
  --endpoint https://votre-instance-zenbase.tld \
  --app <APP_UUID>
```

### Ce que `zenbase init` configure automatiquement

1. **Analyse du projet local** : détecte la stack (`Vite`, `Next.js`, `Nuxt`, `Astro`, `Node.js`, `Flutter / Dart`, `PHP`), le gestionnaire de paquets (`pnpm`, `npm`, `yarn`, `bun`, `flutter`), le préfixe `.env` (`VITE_ZENBASE_*`, `NEXT_PUBLIC_ZENBASE_*`, `ZENBASE_*`), l'origine locale dev (`http://localhost:5173`, `3000`, etc.) et vos IDE / assistants IA déjà présents.
2. **Authentification sécurisée via le navigateur** : aucun mot de passe saisi dans le terminal, compatible **2FA** et **Passkeys**.
3. **Sélection ou création d'application** : choisissez une application existante ou créez-en une directement depuis le CLI.
4. **Variables d'environnement (`.env` / `.env.local`)** : fusion non destructive des clés publiques (`ENDPOINT` + `zb_pub_...`) avec vérification automatique de `.gitignore`. Sur les projets serveur/fullstack, la clé secrète `zb_sec_...` n'est récupérée qu'après confirmation explicite.
5. **Installation du SDK** : installe `@hacp0012/zenbase-sdk` (JS/TS) ou `zenbase_sdk` (Flutter) et génère un fichier d'initialisation prêt à l'emploi (`src/lib/zenbase.ts` ou `lib/services/zenbase.dart`).
6. **Agent Skills IA** : installe et synchronise les skills Zenbase dans les dossiers de vos assistants (**Antigravity**, **Cursor**, **Claude Code**, **Windsurf**, **Codex**, **GitHub Copilot**).
7. **Serveur MCP** : active le serveur MCP de votre application (en lecture seule par défaut) et fusionne la configuration dans vos IDE en mode **OAuth 2.1 (`/mcp/<APP_ID>`)** — sans écrire de clé secrète sur disque.
8. **CORS & Stubs IDE** : propose d'ajouter automatiquement votre `http://localhost:<port>` aux origines CORS de l'application et peut télécharger `zenbase-functions.d.ts` / `zenbase-stubs.php` (`--stubs`).
9. **Fichier projet `zenbase.json`** : crée un fichier léger **sans aucun secret** que vous pouvez commiter dans Git pour faciliter l'onboarding de votre équipe.

### Installation globale (optionnelle)

```bash
npm install -g @hacp0012/zenbase
zenbase --version
```

---

## Résumé des commandes

| Commande | Description |
| :--- | :--- |
| `zenbase init` | Assistant interactif complet : connexion, liaison/création d'app, `.env`, SDK, Skills IA, serveur MCP et CORS local |
| `zenbase login [--device]` | Connexion navigateur PKCE S256 (loopback) ou Device Flow RFC 8628 (SSH/WSL/headless) |
| `zenbase whoami` | Affiche le compte actif, l'endpoint et les quotas |
| `zenbase logout [--all]` | Déconnecte et révoque la session CLI côté serveur |
| `zenbase link [--app <uuid>] [--env]` | Lie le dossier courant à une application (`zenbase.json`, zéro secret) |
| `zenbase unlink` | Retire la liaison locale (`zenbase.json`) |
| `zenbase mcp <setup\|status\|enable\|disable\|remove>` | Active/configure le serveur MCP distant et les fichiers IDE (OAuth 2.1 par défaut) |
| `zenbase skills <install\|update\|status\|list\|uninstall>` | Installe et synchronise les Agent Skills IA pour Antigravity, Cursor, Claude Code, Windsurf, Codex et Copilot |
| `zenbase bench [--requests 20] [--concurrency 4]` | Exécute un benchmark HTTP borné (`P50`, `P95`, `P99`, `req/s`, `jitter`) contre une instance Zenbase |

---

## Détail des commandes

### 1. `login`, `whoami`, `logout`

```bash
# Connexion navigateur PKCE S256 (callback loopback local)
zenbase login --endpoint https://votre-instance-zenbase.tld

# Connexion en SSH, WSL, container ou environnement sans navigateur (Device Code RFC 8628)
zenbase login --endpoint https://votre-instance-zenbase.tld --device

# Utiliser plusieurs profils (ex. staging, prod)
zenbase login --profile prod --endpoint https://prod.zenbase.tld

# Vérifier la session active et les quotas du compte
zenbase whoami

# Révoquer la session locale et côté serveur
zenbase logout
zenbase logout --all
```

> Toutes les sessions CLI actives sont visibles et révocables individuellement ou en masse dans **Paramètres → Sécurité → Sessions Zenbase CLI**.

### 2. `link` & `unlink`

```bash
zenbase link
zenbase link --app <APP_UUID> --env
zenbase unlink
```

### 3. `mcp`

```bash
zenbase mcp setup
zenbase mcp setup --agents antigravity,cursor,vscode --mode oauth --yes
zenbase mcp status
zenbase mcp enable --read-only
zenbase mcp enable --read-write --allow functions,storage,auth,realtime
zenbase mcp disable
zenbase mcp remove --agents cursor
```

| IDE / Assistant | Fichier projet (`--scope project`) | Fichier global (`--scope global`) |
| :--- | :--- | :--- |
| **Antigravity** | `.agents/mcp_config.json` | `~/.gemini/antigravity/mcp_config.json` |
| **Cursor** | `.cursor/mcp.json` | `~/.cursor/mcp.json` |
| **VS Code** | `.vscode/mcp.json` | `~/.vscode/mcp.json` |
| **Claude Code** | `.mcp.json` | `~/.claude.json` |
| **Windsurf** | `.windsurf/mcp_config.json` | `~/.codeium/windsurf/mcp_config.json` |
| **OpenAI Codex** | `.codex/config.toml` | `~/.codex/config.toml` |

### 4. `skills`

```bash
zenbase skills list
zenbase skills install --all --agents antigravity,cursor,claude --yes
zenbase skills update --yes
zenbase skills status
zenbase skills uninstall --skills zenbase-realtime-push --agents cursor --yes
```

---

## Options globales

| Option | Description |
| :--- | :--- |
| `--endpoint <url>` | URL de l'instance Zenbase (cloud ou self-hosted) |
| `--profile <name>` | Nom du profil dans `~/.config/zenbase/auth.json` (défaut : `default`) |
| `--cwd <path>` | Dossier projet cible (défaut : répertoire courant) |
| `-y, --yes` | Mode non interactif (accepte les valeurs par défaut) |
| `--dry-run` | Simule l'exécution sans écrire de fichier |
| `--json` | Sortie JSON structurée |
| `-q, --quiet` | Sortie console minimale |
| `-v, --version` | Affiche la version du CLI |
| `-h, --help` | Affiche l'aide |

---

## Fichiers de configuration & Sécurité

| Fichier | Emplacement | Commitable Git ? | Rôle |
| :--- | :--- | :---: | :--- |
| `auth.json` | `~/.config/zenbase/auth.json` (Windows : `%APPDATA%\zenbase\auth.json`) | **Non** (`0600`) | Tokens CLI (`zb_cli_...` / `zb_clir_...`) rotatifs et révocables |
| `config.json` | `~/.config/zenbase/config.json` | **Non** | Profil et endpoint par défaut |
| `zenbase.json` | Racine du projet | **Oui** (aucun secret) | `endpoint`, `appId`, `appName`, `stack`, `envFile`, `agents`, config MCP |
| `.env` / `.env.local` | Racine du projet | **Non** | Clé publique `zb_pub_...` (et `zb_sec_...` uniquement si backend confirmé) |

- **OAuth 2.1 MCP par défaut** : utilise l'URL dédiée `/mcp/<APP_ID>` sans écrire de clé secrète en clair dans les fichiers IDE.
- **Révélation explicite et auditée des secrets** : `zb_sec_...` n'est jamais renvoyée dans les listes d'applications ; son accès passe par un endpoint dédié (`POST /api/cli/v1/apps/{app}/keys/reveal`).
- **Rotation automatique des tokens** : le token d'accès `zb_cli_...` expire après 24 h et se renouvelle automatiquement via son refresh token rotatif (`zb_clir_...`, 30 jours).

---

## Automatisation, CI/CD & Variables d'environnement du CLI

```bash
export ZENBASE_ENDPOINT="https://votre-instance-zenbase.tld"
export ZENBASE_CLI_TOKEN="zb_cli_..."

npx -y @hacp0012/zenbase init \
  --app 0196a3f0-0000-7000-8000-000000000001 \
  --agents antigravity,cursor \
  --mcp-mode oauth \
  --yes \
  --json
```

- `ZENBASE_ENDPOINT` : URL par défaut de votre instance Zenbase.
- `ZENBASE_CLI_TOKEN` : jeton de session CLI (`zb_cli_...`) pour les pipelines CI/CD non interactifs.
- `ZENBASE_CONFIG_DIR` : dossier personnalisé pour `auth.json` et `config.json`.
