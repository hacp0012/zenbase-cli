#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
    BuiltinAgentId,
    GlobalCliFlags,
    McpAuthMode,
} from './types.js';
import { CliApiError } from './core/api-client.js';
import {
    ansi,
    logError,
    printBanner,
    PromptCancelledError,
} from './core/ui.js';
import { runBenchCommand } from './commands/bench.js';
import { runInitCommand } from './commands/init.js';
import { runLinkCommand, runUnlinkCommand } from './commands/link.js';
import {
    runLoginCommand,
    runLogoutCommand,
    runWhoamiCommand,
} from './commands/login.js';
import {
    type McpSubcommand,
    parseMcpAgentsList,
    runMcpCommand,
} from './commands/mcp.js';
import {
    parseSkillAgentsList,
    runSkillsCommand,
    type SkillsSubcommand,
} from './commands/skills.js';

function getPackageVersion(): string {
    try {
        const __filename = fileURLToPath(import.meta.url);
        const __dirname = path.dirname(__filename);
        const pkgPath = path.resolve(__dirname, '..', 'package.json');
        const parsed = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
            version?: string;
        };
        return parsed.version ?? '1.0.0';
    } catch {
        return '1.0.0';
    }
}

interface RawParsedArgs {
    positionals: string[];
    flags: Record<string, string | boolean>;
}

function parseRawArgs(argv: string[]): RawParsedArgs {
    const positionals: string[] = [];
    const flags: Record<string, string | boolean> = {};

    const valueFlags = new Set([
        'endpoint',
        'profile',
        'cwd',
        'app',
        'agents',
        'skills',
        'scope',
        'mode',
        'mcp-mode',
        'allow',
        'device-name',
        'path',
        'requests',
        'concurrency',
    ]);

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i]!;

        if (!arg.startsWith('-')) {
            positionals.push(arg);
            continue;
        }

        if (arg === '-h') {
            flags.help = true;
            continue;
        }
        if (arg === '-v') {
            flags.version = true;
            continue;
        }
        if (arg === '-y') {
            flags.yes = true;
            continue;
        }
        if (arg === '-g') {
            flags.scope = 'global';
            continue;
        }
        if (arg === '-q') {
            flags.quiet = true;
            continue;
        }

        const eqIdx = arg.indexOf('=');
        if (eqIdx !== -1) {
            const name = arg.slice(2, eqIdx);
            const value = arg.slice(eqIdx + 1);
            flags[name] = value;
            continue;
        }

        const name = arg.replace(/^--?/, '');
        if (valueFlags.has(name) && i + 1 < argv.length && !argv[i + 1]!.startsWith('-')) {
            flags[name] = argv[i + 1]!;
            i += 1;
            continue;
        }

        flags[name] = true;
    }

    return { positionals, flags };
}

function getStringFlag(
    flags: Record<string, string | boolean>,
    key: string,
): string | undefined {
    const val = flags[key];
    return typeof val === 'string' && val.trim() !== '' ? val.trim() : undefined;
}

function parseBuiltinAgents(raw?: string): BuiltinAgentId[] | undefined {
    if (!raw) {
        return undefined;
    }

    const allowed: BuiltinAgentId[] = [
        'antigravity',
        'cursor',
        'claude',
        'vscode',
        'windsurf',
        'codex',
        'copilot',
    ];
    const parts = raw
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);

    if (parts.includes('all')) {
        return [...allowed];
    }

    const filtered = parts.filter((p): p is BuiltinAgentId =>
        allowed.includes(p as BuiltinAgentId),
    );
    return filtered.length > 0 ? Array.from(new Set(filtered)) : undefined;
}

function printHelp(version: string): void {
    printBanner(version);
    console.log(`  ${ansi.bold('USAGE')}`);
    console.log(`    npx -y @hacp0012/zenbase <command> [options]`);
    console.log(`    zenbase <command> [options]`);
    console.log('');
    console.log(`  ${ansi.bold('COMMANDS')}`);
    console.log(`    ${ansi.emerald('init')}                       One-step project setup (auth, keys, SDK, skills, MCP, CORS)`);
    console.log(`    ${ansi.emerald('login')} [--device]           Secure browser sign-in (PKCE loopback or Device Code)`);
    console.log(`    ${ansi.emerald('whoami')}                     Show active session and account quotas`);
    console.log(`    ${ansi.emerald('logout')} [--all]             Sign out and revoke the CLI session`);
    console.log(`    ${ansi.emerald('link')} [--app <uuid>]        Link this folder to a Zenbase app (writes zenbase.json)`);
    console.log(`    ${ansi.emerald('unlink')}                     Remove the local project link (zenbase.json)`);
    console.log(`    ${ansi.emerald('mcp')} <action>               Manage MCP server & IDE configs (setup, status, enable, disable, remove)`);
    console.log(`    ${ansi.emerald('skills')} <action>            Manage AI Agent Skills (install, update, status, list, uninstall)`);
    console.log(`    ${ansi.emerald('bench')} [options]            Run a safe HTTP network & response-speed benchmark (P50/P95/P99/req/s)`);
    console.log('');
    console.log(`  ${ansi.bold('GLOBAL OPTIONS')}`);
    console.log(`    --endpoint <url>           Zenbase instance URL (cloud or self-hosted)`);
    console.log(`    --profile <name>           Session profile name (default: default)`);
    console.log(`    --cwd <path>               Target project directory (default: current directory)`);
    console.log(`    -y, --yes                  Non-interactive mode (accept defaults)`);
    console.log(`    --dry-run                  Simulate actions without writing to disk`);
    console.log(`    --json                     Structured JSON output`);
    console.log(`    -q, --quiet                Minimal console output`);
    console.log(`    -v, --version              Print CLI version`);
    console.log(`    -h, --help                 Show this help message`);
    console.log('');
    console.log(`  ${ansi.bold('EXAMPLES')}`);
    console.log(`    ${ansi.dim('# Interactive one-step setup (recommended)')}`);
    console.log(`    npx -y @hacp0012/zenbase init`);
    console.log(`    ${ansi.dim('# Sign in over SSH / headless environment')}`);
    console.log(`    zenbase login --endpoint https://zenbase.yourdomain.com --device`);
    console.log(`    ${ansi.dim('# Enable MCP read/write + configure Cursor & Antigravity')}`);
    console.log(`    zenbase mcp enable --read-write --allow functions,storage`);
    console.log(`    zenbase mcp setup --agents cursor,antigravity --mode oauth --yes`);
    console.log('');
}

export async function runCli(argv: string[]): Promise<number> {
    const version = getPackageVersion();
    const { positionals, flags } = parseRawArgs(argv);

    if (flags.version) {
        console.log(version);
        return 0;
    }

    const command = positionals[0]?.toLowerCase();
    if (!command || command === 'help' || flags.help) {
        printHelp(version);
        return 0;
    }

    const globalFlags: GlobalCliFlags = {
        cwd: path.resolve(getStringFlag(flags, 'cwd') ?? process.cwd()),
        endpoint: getStringFlag(flags, 'endpoint'),
        profile: getStringFlag(flags, 'profile'),
        yes: Boolean(flags.yes),
        dryRun: Boolean(flags['dry-run']),
        json: Boolean(flags.json),
        quiet: Boolean(flags.quiet),
    };

    if (!globalFlags.json && !globalFlags.quiet) {
        printBanner(version);
    }

    try {
        switch (command) {
            case 'login':
                await runLoginCommand({
                    ...globalFlags,
                    device: Boolean(flags.device),
                    deviceName: getStringFlag(flags, 'device-name'),
                });
                return 0;

            case 'whoami':
                await runWhoamiCommand(globalFlags);
                return process.exitCode === 1 ? 1 : 0;

            case 'logout':
                await runLogoutCommand({
                    ...globalFlags,
                    all: Boolean(flags.all),
                });
                return 0;

            case 'link':
                await runLinkCommand({
                    ...globalFlags,
                    appId: getStringFlag(flags, 'app'),
                    syncEnv: flags.env !== undefined ? Boolean(flags.env) : undefined,
                    includeSecret: Boolean(flags['include-secret']),
                });
                return 0;

            case 'unlink':
                await runUnlinkCommand(globalFlags);
                return 0;

            case 'mcp': {
                const sub = (positionals[1]?.toLowerCase() ?? 'setup') as McpSubcommand;
                const validSubs: McpSubcommand[] = [
                    'setup',
                    'status',
                    'enable',
                    'disable',
                    'remove',
                ];
                if (!validSubs.includes(sub)) {
                    logError(
                        `Unknown mcp subcommand: "${sub}". Use one of: ${validSubs.join(', ')}.`,
                    );
                    return 1;
                }

                const rawMode = getStringFlag(flags, 'mode');
                const mode: McpAuthMode | undefined =
                    rawMode === 'oauth' || rawMode === 'api-key' ? rawMode : undefined;

                await runMcpCommand({
                    ...globalFlags,
                    subcommand: sub,
                    appId: getStringFlag(flags, 'app'),
                    agents: parseMcpAgentsList(getStringFlag(flags, 'agents')),
                    scope:
                        getStringFlag(flags, 'scope') === 'global'
                            ? 'global'
                            : 'project',
                    mode,
                    readOnly: Boolean(flags['read-only']),
                    readWrite: Boolean(flags['read-write']),
                    allow: getStringFlag(flags, 'allow')?.split(',').filter(Boolean),
                });
                return 0;
            }

            case 'skills': {
                const sub = (positionals[1]?.toLowerCase() ?? 'install') as SkillsSubcommand;
                const validSubs: SkillsSubcommand[] = [
                    'install',
                    'update',
                    'status',
                    'list',
                    'uninstall',
                ];
                if (!validSubs.includes(sub)) {
                    logError(
                        `Unknown skills subcommand: "${sub}". Use one of: ${validSubs.join(', ')}.`,
                    );
                    return 1;
                }

                await runSkillsCommand({
                    ...globalFlags,
                    subcommand: sub,
                    agents: parseSkillAgentsList(getStringFlag(flags, 'agents')),
                    skills: getStringFlag(flags, 'skills')?.split(',').filter(Boolean),
                    scope:
                        getStringFlag(flags, 'scope') === 'global'
                            ? 'global'
                            : 'project',
                    all: Boolean(flags.all),
                    offline: Boolean(flags.offline),
                });
                return 0;
            }

            case 'bench': {
                const rawReq = getStringFlag(flags, 'requests');
                const rawConc = getStringFlag(flags, 'concurrency');
                await runBenchCommand({
                    ...globalFlags,
                    path: getStringFlag(flags, 'path'),
                    requests: rawReq ? Number.parseInt(rawReq, 10) : undefined,
                    concurrency: rawConc ? Number.parseInt(rawConc, 10) : undefined,
                });
                return 0;
            }

            case 'init': {
                const rawMode = getStringFlag(flags, 'mcp-mode') ?? getStringFlag(flags, 'mode');
                const mcpMode: McpAuthMode | undefined =
                    rawMode === 'oauth' || rawMode === 'api-key' ? rawMode : undefined;

                await runInitCommand({
                    ...globalFlags,
                    appId: getStringFlag(flags, 'app'),
                    agents: parseBuiltinAgents(getStringFlag(flags, 'agents')),
                    mcpMode,
                    skipSdk: Boolean(flags['skip-sdk']),
                    skipSkills: Boolean(flags['skip-skills']),
                    skipMcp: Boolean(flags['skip-mcp']),
                    skipCors: Boolean(flags['skip-cors']),
                    includeSecret:
                        flags['include-secret'] !== undefined
                            ? Boolean(flags['include-secret'])
                            : undefined,
                    stubs: Boolean(flags.stubs),
                });
                return 0;
            }

            default:
                logError(`Unknown command: "${command}". Run \`zenbase --help\`.`);
                return 1;
        }
    } catch (err) {
        if (err instanceof PromptCancelledError) {
            logError(err.message);
            return 130;
        }

        if (err instanceof CliApiError) {
            if (globalFlags.json) {
                console.log(
                    JSON.stringify(
                        {
                            error: err.message,
                            status: err.status,
                            errorCode: err.errorCode ?? null,
                        },
                        null,
                        2,
                    ),
                );
            } else {
                logError(err.message);
            }
            return 1;
        }

        const message = err instanceof Error ? err.message : String(err);
        if (globalFlags.json) {
            console.log(JSON.stringify({ error: message }, null, 2));
        } else {
            logError(message);
        }
        return 1;
    }
}

const isMain =
    process.argv[1] &&
    path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
    runCli(process.argv.slice(2)).then((code) => {
        process.exit(code);
    });
}
