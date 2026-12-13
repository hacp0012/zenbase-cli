import type {
    GlobalCliFlags,
    McpAgentId,
    McpAuthMode,
} from '../types.js';
import { detectProject } from '../core/detector.js';
import {
    inspectMcpConfigs,
    MCP_ADAPTERS,
    removeMcpConfig,
    toMcpServerName,
    writeMcpConfig,
} from '../core/mcp-adapters.js';
import { readProjectConfig, writeProjectConfig } from '../core/project-config.js';
import {
    ansi,
    confirmPrompt,
    logInfo,
    logSuccess,
    logWarn,
    multiSelectPrompt,
    selectPrompt,
} from '../core/ui.js';
import { ensureAuthenticatedClient, runLinkCommand } from './link.js';

export type McpSubcommand = 'setup' | 'status' | 'enable' | 'disable' | 'remove';

export interface McpCommandOptions extends GlobalCliFlags {
    subcommand: McpSubcommand;
    agents?: McpAgentId[];
    scope?: 'project' | 'global';
    mode?: McpAuthMode;
    readOnly?: boolean;
    readWrite?: boolean;
    allow?: string[];
    appId?: string;
}

const ALL_MCP_AGENTS: McpAgentId[] = [
    'antigravity',
    'cursor',
    'vscode',
    'claude',
    'windsurf',
    'codex',
];

export function parseMcpAgentsList(raw?: string): McpAgentId[] | undefined {
    if (!raw || raw.trim() === '') {
        return undefined;
    }

    const parts = raw
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);

    if (parts.includes('all')) {
        return [...ALL_MCP_AGENTS];
    }

    const valid = parts.filter((p): p is McpAgentId =>
        ALL_MCP_AGENTS.includes(p as McpAgentId),
    );
    return valid.length > 0 ? Array.from(new Set(valid)) : undefined;
}

export async function runMcpCommand(options: McpCommandOptions): Promise<void> {
    const scope = options.scope ?? 'project';
    const project = detectProject(options.cwd);
    let projectConfig = readProjectConfig(project.cwd);

    if (!projectConfig && !options.appId) {
        if (options.subcommand === 'remove') {
            throw new Error(
                'No zenbase.json found. Pass --app or run `zenbase link` first.',
            );
        }

        const linked = await runLinkCommand({
            ...options,
            syncEnv: false,
        });
        projectConfig = linked.projectConfig;
    }

    const targetAppId = options.appId ?? projectConfig!.appId;
    const { client } = await ensureAuthenticatedClient({
        ...options,
        endpoint: options.endpoint ?? projectConfig?.endpoint,
    });

    const app = await client.getApp(targetAppId);
    const serverName = toMcpServerName(app.name);

    if (options.subcommand === 'status') {
        const localStatus = inspectMcpConfigs({
            cwd: project.cwd,
            scope,
            serverName,
        });

        if (options.json) {
            console.log(
                JSON.stringify(
                    {
                        app: { id: app.id, name: app.name },
                        remote: app.mcp,
                        endpoints: {
                            oauth: app.endpoints.mcp_oauth,
                            apiKey: app.endpoints.mcp_api_key,
                        },
                        local: localStatus,
                    },
                    null,
                    2,
                ),
            );
            return;
        }

        logInfo(
            `Application: ${ansi.bold(app.name)} (${ansi.dim(app.id)})`,
            options.quiet,
        );
        logInfo(
            `Remote MCP server: ${app.mcp.enabled ? ansi.emerald('Enabled') : ansi.yellow('Disabled')} (${app.mcp.read_only ? 'Read-only' : 'Read / Write'})`,
            options.quiet,
        );
        logInfo(`OAuth 2.1 endpoint: ${ansi.cyan(app.endpoints.mcp_oauth)}`, options.quiet);
        console.log('');
        for (const item of localStatus) {
            const state = item.configured
                ? ansi.emerald('configured')
                : ansi.dim('not configured');
            console.log(`    • ${item.label.padEnd(14)} ${state} ${ansi.dim(item.filePath)}`);
        }
        return;
    }

    if (options.subcommand === 'disable') {
        const updated = options.dryRun
            ? { mcp: { ...app.mcp, enabled: false } }
            : await client.updateMcp(app.id, { enabled: false });

        if (options.json) {
            console.log(JSON.stringify({ dryRun: options.dryRun, mcp: updated.mcp }, null, 2));
            return;
        }

        logSuccess(`Disabled MCP server for ${ansi.bold(app.name)}.`, options.quiet);
        return;
    }

    if (options.subcommand === 'enable') {
        const readOnly = options.readWrite ? false : true;
        const allowSet = new Set((options.allow ?? []).map((s) => s.toLowerCase()));
        const payload = {
            enabled: true,
            read_only: readOnly,
            allow_functions: !readOnly && (allowSet.has('functions') || allowSet.has('all')),
            allow_auth_management: !readOnly && (allowSet.has('auth') || allowSet.has('all')),
            allow_storage_write: !readOnly && (allowSet.has('storage') || allowSet.has('all')),
            allow_realtime_push:
                !readOnly &&
                (allowSet.has('realtime') || allowSet.has('push') || allowSet.has('all')),
        };

        const updated = options.dryRun
            ? { mcp: payload }
            : await client.updateMcp(app.id, payload);

        if (options.json) {
            console.log(JSON.stringify({ dryRun: options.dryRun, mcp: updated.mcp }, null, 2));
            return;
        }

        logSuccess(
            `Enabled MCP server (${payload.read_only ? 'Read-only' : 'Read / Write'}) for ${ansi.bold(app.name)}.`,
            options.quiet,
        );
        return;
    }

    if (options.subcommand === 'remove') {
        const targetAgents = options.agents ?? ALL_MCP_AGENTS;
        const results = targetAgents.map((agent) =>
            removeMcpConfig({
                cwd: project.cwd,
                scope,
                agent,
                serverName,
                dryRun: options.dryRun,
            }),
        );

        if (options.json) {
            console.log(JSON.stringify({ dryRun: options.dryRun, results }, null, 2));
            return;
        }

        const removedCount = results.filter((r) => r.action === 'removed').length;
        logSuccess(
            `Removed ${removedCount} local MCP config(s) for ${serverName}.`,
            options.quiet,
        );
        return;
    }

    // Subcommand: setup
    let mcpEnabled = app.mcp.enabled;
    if (!mcpEnabled) {
        const shouldEnable =
            options.yes ||
            (await confirmPrompt({
                message: `MCP server is currently disabled on "${app.name}". Enable it in read-only mode now?`,
                defaultValue: true,
            }));

        if (shouldEnable) {
            if (!options.dryRun) {
                await client.updateMcp(app.id, {
                    enabled: true,
                    read_only: !options.readWrite,
                });
            }
            mcpEnabled = true;
            logSuccess('MCP server enabled on your Zenbase application.', options.quiet);
        }
    }

    let mode: McpAuthMode = options.mode ?? 'oauth';
    if (!options.mode && !options.yes && !options.json) {
        mode = await selectPrompt<McpAuthMode>({
            message: 'MCP authentication mode for your IDEs',
            choices: [
                {
                    value: 'oauth',
                    label: 'OAuth 2.1 browser sign-in (Recommended — no secret written to disk)',
                    hint: app.endpoints.mcp_oauth,
                },
                {
                    value: 'api-key',
                    label: 'Secret API key (zb_sec_...)',
                    hint: 'Fallback for MCP clients without OAuth 2.1 support',
                },
            ],
        });
    }

    let selectedAgents: McpAgentId[] = options.agents ?? [];
    if (selectedAgents.length === 0) {
        const detectedMcp = project.detectedAgents.filter((a): a is McpAgentId =>
            ALL_MCP_AGENTS.includes(a as McpAgentId),
        );

        if (options.yes) {
            selectedAgents = detectedMcp.length > 0 ? detectedMcp : ['cursor', 'antigravity'];
        } else {
            selectedAgents = await multiSelectPrompt<McpAgentId>({
                message: 'Which IDEs / AI assistants should be configured for MCP?',
                choices: ALL_MCP_AGENTS.map((id) => ({
                    value: id,
                    label: MCP_ADAPTERS[id].label,
                    hint: MCP_ADAPTERS[id].resolveConfigPath(project.cwd, scope),
                    selected:
                        detectedMcp.length > 0
                            ? detectedMcp.includes(id)
                            : id === 'antigravity' || id === 'cursor',
                })),
            });
        }
    }

    let secretKey: string | undefined;
    if (mode === 'api-key') {
        const keys = await client.revealKeys(app.id);
        secretKey = keys.secret_key;
        logWarn(
            'API key mode selected: make sure MCP config files containing zb_sec_... are never committed to Git.',
            options.quiet || options.json,
        );
    }

    const writeResults = selectedAgents.map((agent) =>
        writeMcpConfig({
            cwd: project.cwd,
            scope,
            agent,
            serverName,
            mode,
            oauthUrl: app.endpoints.mcp_oauth,
            apiKeyUrl: app.endpoints.mcp_api_key,
            secretKey,
            dryRun: options.dryRun,
        }),
    );

    if (projectConfig && !options.dryRun) {
        writeProjectConfig(project.cwd, {
            ...projectConfig,
            mcp: {
                mode,
                endpoint: mode === 'oauth' ? app.endpoints.mcp_oauth : app.endpoints.mcp_api_key,
                agents: selectedAgents,
            },
        });
    }

    if (options.json) {
        console.log(
            JSON.stringify(
                {
                    dryRun: options.dryRun,
                    mcpEnabled,
                    mode,
                    serverName,
                    results: writeResults,
                },
                null,
                2,
            ),
        );
        return;
    }

    for (const res of writeResults) {
        logSuccess(
            `${MCP_ADAPTERS[res.agent].label} (${res.action}) → ${ansi.cyan(res.filePath)}`,
            options.quiet,
        );
    }

    if (options.dryRun) {
        logWarn('Dry-run mode: no files were written.', options.quiet);
    }
}
