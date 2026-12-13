import fs from 'node:fs';
import path from 'node:path';
import type {
    BuiltinAgentId,
    GlobalCliFlags,
    McpAgentId,
    McpAuthMode,
    SkillAgentId,
} from '../types.js';
import { detectProject } from '../core/detector.js';
import { ensureGitignoreEntry, upsertEnvFile } from '../core/env-manager.js';
import {
    MCP_ADAPTERS,
    toMcpServerName,
    writeMcpConfig,
} from '../core/mcp-adapters.js';
import { writeProjectConfig } from '../core/project-config.js';
import {
    installProjectSdk,
    writeStarterClientFile,
} from '../core/sdk-installer.js';
import {
    installSkillsForAgents,
    SKILL_AGENT_TARGETS,
} from '../core/skills-manager.js';
import {
    ansi,
    confirmPrompt,
    logInfo,
    logStep,
    logSuccess,
    logWarn,
    multiSelectPrompt,
    selectPrompt,
} from '../core/ui.js';
import { ensureAuthenticatedClient, selectOrCreateApp } from './link.js';
import { resolveSkillCatalog } from './skills.js';

export interface InitCommandOptions extends GlobalCliFlags {
    appId?: string;
    agents?: BuiltinAgentId[];
    mcpMode?: McpAuthMode;
    skipSdk?: boolean;
    skipSkills?: boolean;
    skipMcp?: boolean;
    skipCors?: boolean;
    includeSecret?: boolean;
    stubs?: boolean;
}

const ALL_SELECTABLE_AGENTS: Array<{ id: BuiltinAgentId; label: string }> = [
    { id: 'antigravity', label: 'Antigravity (.agents/)' },
    { id: 'cursor', label: 'Cursor (.cursor/)' },
    { id: 'claude', label: 'Claude Code (.claude/ & .mcp.json)' },
    { id: 'vscode', label: 'VS Code (.vscode/mcp.json)' },
    { id: 'windsurf', label: 'Windsurf (.windsurf/)' },
    { id: 'codex', label: 'OpenAI Codex (.codex/)' },
    { id: 'copilot', label: 'GitHub Copilot (.github/skills/)' },
];

export async function runInitCommand(options: InitCommandOptions): Promise<void> {
    const quiet = options.quiet || options.json;
    const project = detectProject(options.cwd);

    // Step 1 — Detect workspace
    logStep('1/6', 'Detecting local project', quiet);
    logInfo(`Directory: ${ansi.cyan(project.cwd)}`, quiet);
    logInfo(
        `Detected stack: ${ansi.bold(project.stackLabel)} · Package manager: ${project.packageManager} · Env: ${project.envFile}`,
        quiet,
    );
    if (project.detectedAgents.length > 0) {
        logInfo(
            `Detected AI assistants: ${project.detectedAgents.join(', ')}`,
            quiet,
        );
    }

    // Step 2 — Auth & App selection
    logStep('2/6', 'Account sign-in & application selection', quiet);
    const { client, endpoint } = await ensureAuthenticatedClient(options);
    const app = await selectOrCreateApp(client, {
        appId: options.appId,
        cwd: project.cwd,
        yes: options.yes,
        quiet,
    });
    logSuccess(`Selected application: ${ansi.bold(app.name)} (${app.id})`, quiet);

    // Choose AI agents once for both Skills & MCP
    let selectedAgents: BuiltinAgentId[] = options.agents ?? [];
    if (selectedAgents.length === 0) {
        if (options.yes) {
            selectedAgents =
                project.detectedAgents.length > 0
                    ? project.detectedAgents
                    : ['antigravity', 'cursor'];
        } else {
            selectedAgents = await multiSelectPrompt<BuiltinAgentId>({
                message: 'Which AI assistants / IDEs do you use in this project?',
                choices: ALL_SELECTABLE_AGENTS.map((a) => ({
                    value: a.id,
                    label: a.label,
                    selected:
                        project.detectedAgents.length > 0
                            ? project.detectedAgents.includes(a.id)
                            : a.id === 'antigravity' || a.id === 'cursor',
                })),
            });
        }
    }

    // Step 3 — Keys & .env
    logStep('3/6', `Configuring API keys (${project.envFile})`, quiet);
    const includeSecret =
        options.includeSecret ??
        (!project.isFrontendOnly && !options.yes
            ? await confirmPrompt({
                  message:
                      'Server/fullstack project detected: also write the secret key (ZENBASE_SECRET_KEY) to your local .env?',
                  defaultValue: false,
              })
            : false);

    let revealedSecretKey: string | undefined;
    const envEntries = [
        { key: `${project.envPrefix}ENDPOINT`, value: app.endpoints.base },
        { key: `${project.envPrefix}PUBLIC_KEY`, value: app.public_key },
    ];

    if (includeSecret) {
        const revealed = await client.revealKeys(app.id);
        revealedSecretKey = revealed.secret_key;
        envEntries.push({ key: 'ZENBASE_SECRET_KEY', value: revealed.secret_key });
    }

    const envResult = upsertEnvFile({
        cwd: project.cwd,
        envFile: project.envFile,
        entries: envEntries,
        dryRun: options.dryRun,
    });

    let gitignoreUpdated = false;
    if (!envResult.gitignoreSafe) {
        gitignoreUpdated = ensureGitignoreEntry(
            project.cwd,
            project.envFile,
            options.dryRun,
        );
    }

    logSuccess(
        `Updated ${project.envFile} (${envEntries.map((e) => e.key).join(', ')})`,
        quiet,
    );
    if (gitignoreUpdated) {
        logSuccess(`Added ${project.envFile} to .gitignore for safety.`, quiet);
    }

    // Step 4 — SDK installation
    logStep('4/6', 'Zenbase SDK', quiet);
    let sdkSummary: { installed: boolean; command: string | null; helperFile: string | null } = {
        installed: project.hasZenbaseSdk,
        command: null,
        helperFile: null,
    };

    if (options.skipSdk) {
        logInfo('Skipped SDK installation (--skip-sdk).', quiet);
    } else if (project.hasZenbaseSdk) {
        logSuccess('Zenbase SDK is already installed in this project.', quiet);
    } else if (project.isNodeProject || project.stack === 'flutter') {
        const doInstallSdk =
            options.yes ||
            (await confirmPrompt({
                message: `Install the Zenbase SDK (${project.stack === 'flutter' ? 'zenbase_sdk' : '@hacp0012/zenbase-sdk'})?`,
                defaultValue: true,
            }));

        if (doInstallSdk) {
            const installRes = installProjectSdk(project, { dryRun: options.dryRun });
            sdkSummary.installed = installRes.installed;
            sdkSummary.command = installRes.command;

            if (installRes.installed) {
                logSuccess(
                    `Installed SDK via ${ansi.cyan(installRes.command ?? '')}`,
                    quiet,
                );
                const helperPath = writeStarterClientFile(project, {
                    dryRun: options.dryRun,
                });
                sdkSummary.helperFile = helperPath;
                if (helperPath) {
                    logSuccess(
                        `Created ready-to-use Zenbase client: ${ansi.cyan(path.relative(project.cwd, helperPath))}`,
                        quiet,
                    );
                }
            } else if (installRes.error) {
                logWarn(`SDK installation skipped: ${installRes.error}`, quiet);
            }
        }
    } else {
        logInfo('Non-Node/Flutter stack: skipped automatic SDK installation.', quiet);
    }

    // Step 5 — Agent Skills
    logStep('5/6', 'Installing Zenbase Agent Skills', quiet);
    const skillAgents = selectedAgents.filter(
        (id): id is SkillAgentId => id in SKILL_AGENT_TARGETS,
    );
    let installedSkillsCount = 0;

    if (!options.skipSkills && skillAgents.length > 0) {
        const { source, skills } = await resolveSkillCatalog({
            endpoint: app.endpoints.base || endpoint,
            profile: options.profile,
        });
        const skillResults = installSkillsForAgents({
            cwd: project.cwd,
            scope: 'project',
            agents: skillAgents,
            skills,
            dryRun: options.dryRun,
        });
        installedSkillsCount = skillResults.length;
        logSuccess(
            `Synced ${skills.length} skill(s) (${source}) for: ${skillAgents.join(', ')}`,
            quiet,
        );
    } else {
        logInfo('Skipped Agent Skills installation.', quiet);
    }

    // Step 6 — MCP Server + CORS + Optional assets
    logStep('6/6', 'Configuring MCP server & extras', quiet);
    const mcpAgents = selectedAgents.filter(
        (id): id is McpAgentId => id in MCP_ADAPTERS,
    );
    let mcpMode: McpAuthMode = options.mcpMode ?? 'oauth';
    const mcpResults: Array<{ agent: McpAgentId; filePath: string; action: string }> = [];

    if (!options.skipMcp && mcpAgents.length > 0) {
        if (!app.mcp.enabled) {
            const enableNow =
                options.yes ||
                (await confirmPrompt({
                    message: `Enable the MCP server on "${app.name}" (read-only mode recommended)?`,
                    defaultValue: true,
                }));

            if (enableNow && !options.dryRun) {
                await client.updateMcp(app.id, { enabled: true, read_only: true });
                logSuccess('Enabled MCP server in read-only mode on Zenbase.', quiet);
            }
        }

        if (!options.mcpMode && !options.yes) {
            mcpMode = await selectPrompt<McpAuthMode>({
                message: 'MCP authentication mode',
                choices: [
                    {
                        value: 'oauth',
                        label: 'OAuth 2.1 browser sign-in (Recommended — no secret written)',
                        hint: app.endpoints.mcp_oauth,
                    },
                    {
                        value: 'api-key',
                        label: 'Secret API key (zb_sec_...)',
                        hint: 'Fallback for clients without OAuth 2.1 support',
                    },
                ],
            });
        }

        if (mcpMode === 'api-key' && !revealedSecretKey) {
            const revealed = await client.revealKeys(app.id);
            revealedSecretKey = revealed.secret_key;
        }

        const serverName = toMcpServerName(app.name);
        for (const agent of mcpAgents) {
            const res = writeMcpConfig({
                cwd: project.cwd,
                scope: 'project',
                agent,
                serverName,
                mode: mcpMode,
                oauthUrl: app.endpoints.mcp_oauth,
                apiKeyUrl: app.endpoints.mcp_api_key,
                secretKey: mcpMode === 'api-key' ? revealedSecretKey : undefined,
                dryRun: options.dryRun,
            });
            mcpResults.push({
                agent: res.agent,
                filePath: res.filePath,
                action: res.action,
            });
            logSuccess(
                `MCP ${MCP_ADAPTERS[agent].label} (${mcpMode}) → ${ansi.cyan(path.relative(project.cwd, res.filePath))}`,
                quiet,
            );
        }
    }

    // Optional CORS registration for local dev web origin
    let corsAdded: string | null = null;
    if (
        !options.skipCors &&
        project.devOrigin &&
        !app.cors_origins.includes(project.devOrigin) &&
        !app.cors_origins.includes('*')
    ) {
        const shouldAddCors =
            options.yes ||
            (await confirmPrompt({
                message: `Add local dev origin ${project.devOrigin} to CORS for "${app.name}"?`,
                defaultValue: true,
            }));

        if (shouldAddCors) {
            if (!options.dryRun) {
                await client.addCorsOrigin(app.id, project.devOrigin);
            }
            corsAdded = project.devOrigin;
            logSuccess(`Added CORS origin: ${project.devOrigin}`, quiet);
        }
    }

    // Optional IDE stubs for Web Functions
    const downloadedExtras: string[] = [];
    if (options.stubs && !options.dryRun) {
        const stubRuntime = project.stack === 'php' ? 'php' : 'js';
        const stubContent = await client.downloadStub(stubRuntime);
        const stubFile =
            stubRuntime === 'php'
                ? path.join(project.cwd, 'zenbase-stubs.php')
                : path.join(project.cwd, 'types', 'zenbase-functions.d.ts');
        fs.mkdirSync(path.dirname(stubFile), { recursive: true });
        fs.writeFileSync(stubFile, stubContent, 'utf8');
        downloadedExtras.push(path.relative(project.cwd, stubFile));
        logSuccess(`Downloaded Web Functions stub: ${path.relative(project.cwd, stubFile)}`, quiet);
    }

    // Persist zenbase.json (zero secrets)
    const projectConfig = {
        version: 1 as const,
        endpoint: app.endpoints.base || endpoint,
        appId: app.id,
        appName: app.name,
        stack: project.stack,
        envFile: project.envFile,
        agents: selectedAgents,
        mcp: {
            mode: mcpMode,
            endpoint: mcpMode === 'oauth' ? app.endpoints.mcp_oauth : app.endpoints.mcp_api_key,
            agents: mcpAgents,
        },
        updatedAt: new Date().toISOString(),
    };

    if (!options.dryRun) {
        writeProjectConfig(project.cwd, projectConfig);
    }

    if (options.json) {
        console.log(
            JSON.stringify(
                {
                    dryRun: options.dryRun,
                    projectConfig,
                    envFile: project.envFile,
                    gitignoreUpdated,
                    sdk: sdkSummary,
                    skillsWritten: installedSkillsCount,
                    mcp: mcpResults,
                    corsAdded,
                    extras: downloadedExtras,
                },
                null,
                2,
            ),
        );
        return;
    }

    console.log('');
    console.log(
        `  ${ansi.bgEmerald(' READY ')}  ${ansi.bold(`Your project is configured for "${app.name}"!`)}`,
    );
    console.log(`  ${ansi.dim('• Project config (Git-safe):')} zenbase.json`);
    console.log(`  ${ansi.dim('• Local environment file:')}    ${project.envFile}`);
    console.log(
        `  ${ansi.dim('• Useful commands:')}           zenbase mcp status · zenbase skills status · zenbase whoami`,
    );
    if (options.dryRun) {
        logWarn('Dry-run mode active: no changes were written to disk.');
    }
    console.log('');
}
