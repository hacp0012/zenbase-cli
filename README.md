# `@hacp0012/zenbase` — Official Zenbase CLI

Zero-dependency Node.js CLI to configure any Zenbase project **in one step**: secure browser authentication, API key setup, SDK installation, AI Agent Skills synchronization, and MCP server configuration.

---

## One-Step Setup (Recommended)

```bash
npx -y @hacp0012/zenbase init
```

No local npm dependency is required in your project (works seamlessly with **React / Vite / Next.js / Node.js / Flutter / PHP / Python**).

---

## Commands

| Command | Description |
| :--- | :--- |
| `zenbase init` | Interactive one-step wizard: login, link/create app, `.env`, SDK, AI Agent Skills, MCP server, and local CORS |
| `zenbase login [--device]` | Browser PKCE S256 sign-in (loopback) or RFC 8628 Device Flow (SSH/WSL/headless) |
| `zenbase whoami` | Display active account, instance endpoint, and app quotas |
| `zenbase logout [--all]` | Sign out and revoke the CLI session on the server |
| `zenbase link [--app <uuid>] [--env]` | Link the current directory to a Zenbase app (`zenbase.json`, zero secrets) |
| `zenbase unlink` | Remove the local project link (`zenbase.json`) |
| `zenbase mcp <setup\|status\|enable\|disable\|remove>` | Toggle/configure the remote MCP server and write IDE configs (OAuth 2.1 by default) |
| `zenbase skills <install\|update\|status\|list\|uninstall>` | Install and sync AI Agent Skills for Antigravity, Cursor, Claude Code, Windsurf, Codex, and Copilot |
| `zenbase bench [--requests 20] [--concurrency 4]` | Run a bounded HTTP response-time & throughput benchmark (`P50`, `P95`, `P99`, `req/s`, `jitter`) against any Zenbase instance |

---

## Quick Examples

```bash
# 1. Full onboarding on a self-hosted Zenbase instance
npx -y @hacp0012/zenbase init --endpoint https://zenbase.yourdomain.com

# 2. Sign in from SSH / headless terminal without a local browser
npx -y @hacp0012/zenbase login --endpoint https://zenbase.yourdomain.com --device

# 3. Enable MCP read/write (Web Functions + Storage) and configure Cursor & Antigravity
npx -y @hacp0012/zenbase mcp enable --read-write --allow functions,storage
npx -y @hacp0012/zenbase mcp setup --agents cursor,antigravity --mode oauth --yes

# 4. Inspect and update Agent Skills from your Zenbase instance
npx -y @hacp0012/zenbase skills status
npx -y @hacp0012/zenbase skills update --yes

# 5. Dry-run without modifying any files
npx -y @hacp0012/zenbase init --dry-run --yes --json
```

---

## Global Options

| Option | Description |
| :--- | :--- |
| `--endpoint <url>` | Zenbase instance URL (cloud or self-hosted) |
| `--profile <name>` | Profile name in `~/.config/zenbase/auth.json` (default: `default`) |
| `--cwd <path>` | Target project directory (default: current working directory) |
| `-y, --yes` | Non-interactive mode (accept defaults) |
| `--dry-run` | Simulate execution without writing files |
| `--json` | Structured JSON output |
| `-q, --quiet` | Minimal console output |
| `-v, --version` | Print CLI version |
| `-h, --help` | Display help message |

---

## Environment Variables

- `ZENBASE_ENDPOINT`: Default Zenbase instance URL.
- `ZENBASE_CLI_TOKEN`: CLI session token (`zb_cli_...`) for non-interactive CI/CD pipelines.
- `ZENBASE_CONFIG_DIR`: Custom directory for `auth.json` and `config.json`.

> For the complete platform guide covering security, OAuth 2.1 MCP, and CI/CD workflows, see [Zenbase CLI Documentation](../../docs/zenbase-cli.md).
