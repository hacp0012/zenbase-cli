import path from 'node:path';
import type {
    CliAppDetail,
    GlobalCliFlags,
    ProjectConfigFile,
} from '../types.js';
import { ZenbaseCliClient } from '../core/api-client.js';
import { getSession } from '../core/config-store.js';
import { detectProject } from '../core/detector.js';
import { ensureGitignoreEntry, upsertEnvFile } from '../core/env-manager.js';
import {
    readProjectConfig,
    removeProjectConfig,
    writeProjectConfig,
} from '../core/project-config.js';
import {
    ansi,
    confirmPrompt,
    inputPrompt,
    logInfo,
    logSuccess,
    logWarn,
    selectPrompt,
} from '../core/ui.js';
import { runLoginCommand } from './login.js';

export interface LinkCommandOptions extends GlobalCliFlags {
    appId?: string;
    syncEnv?: boolean;
    includeSecret?: boolean;
}

export async function ensureAuthenticatedClient(
    options: GlobalCliFlags,
): Promise<{ client: ZenbaseCliClient; endpoint: string }> {
    let session = getSession(options.profile, options.endpoint);

    if (!session) {
        if (options.yes) {
            throw new Error(
                'No active Zenbase session. Run `zenbase login` or set `ZENBASE_CLI_TOKEN`.',
            );
        }

        logInfo('Sign-in required for your Zenbase account...', options.quiet);
        session = await runLoginCommand(options);
    }

    const endpoint = options.endpoint ?? session.endpoint;
    return {
        client: new ZenbaseCliClient(endpoint, session),
        endpoint,
    };
}

export async function selectOrCreateApp(
    client: ZenbaseCliClient,
    options: {
        appId?: string;
        cwd: string;
        yes: boolean;
        quiet: boolean;
    },
): Promise<CliAppDetail> {
    if (options.appId) {
        return await client.getApp(options.appId);
    }

    const list = await client.listApps();

    if (list.apps.length === 0) {
        if (!list.quota.can_create) {
            throw new Error(
                'No Zenbase applications available and account app quota has been reached.',
            );
        }

        if (options.yes) {
            const folderName = path.basename(path.resolve(options.cwd)) || 'zenbase-app';
            return await client.createApp(folderName);
        }

        logInfo('No applications found on this account. Let us create one:', options.quiet);
        const name = await inputPrompt({
            message: 'New Zenbase application name',
            defaultValue: path.basename(path.resolve(options.cwd)) || 'my-app',
            validate: (v) => (v.trim() === '' ? 'Application name is required.' : null),
        });
        const description = await inputPrompt({
            message: 'Description (optional)',
            defaultValue: '',
        });
        return await client.createApp(name, description || undefined);
    }

    if (options.yes) {
        return await client.getApp(list.apps[0]!.id);
    }

    const choices: Array<{ value: string; label: string; hint?: string }> = list.apps.map(
        (app) => ({
            value: app.id,
            label: app.name,
            hint: `${app.id.slice(0, 8)}… · MCP ${app.mcp_enabled ? 'enabled' : 'disabled'}`,
        }),
    );

    if (list.quota.can_create) {
        choices.push({
            value: '__create__',
            label: '+ Create a new Zenbase application',
            hint: `Quota ${list.quota.used}/${list.quota.max}`,
        });
    }

    const chosen = await selectPrompt({
        message: 'Select the Zenbase application to link to this project',
        choices,
    });

    if (chosen === '__create__') {
        const name = await inputPrompt({
            message: 'New Zenbase application name',
            defaultValue: path.basename(path.resolve(options.cwd)) || 'my-app',
            validate: (v) => (v.trim() === '' ? 'Application name is required.' : null),
        });
        const description = await inputPrompt({
            message: 'Description (optional)',
            defaultValue: '',
        });
        return await client.createApp(name, description || undefined);
    }

    return await client.getApp(chosen);
}

export async function runLinkCommand(
    options: LinkCommandOptions,
): Promise<{ app: CliAppDetail; projectConfig: ProjectConfigFile }> {
    const project = detectProject(options.cwd);
    const { client, endpoint } = await ensureAuthenticatedClient(options);

    const app = await selectOrCreateApp(client, {
        appId: options.appId,
        cwd: project.cwd,
        yes: options.yes,
        quiet: options.quiet || options.json,
    });

    const existing = readProjectConfig(project.cwd);
    const projectConfig: ProjectConfigFile = {
        version: 1,
        endpoint: app.endpoints.base || endpoint,
        appId: app.id,
        appName: app.name,
        stack: project.stack,
        envFile: existing?.envFile ?? project.envFile,
        agents: existing?.agents?.length ? existing.agents : project.detectedAgents,
        mcp: existing?.mcp ?? {
            mode: 'oauth',
            endpoint: app.endpoints.mcp_oauth,
            agents: [],
        },
        updatedAt: new Date().toISOString(),
    };

    if (!options.dryRun) {
        writeProjectConfig(project.cwd, projectConfig);
    }

    let envResult = null;
    const shouldSyncEnv =
        options.syncEnv ??
        (!options.yes && !options.json
            ? await confirmPrompt({
                  message: `Update ${projectConfig.envFile} with the endpoint and public key?`,
                  defaultValue: true,
              })
            : false);

    if (shouldSyncEnv) {
        const entries = [
            { key: `${project.envPrefix}ENDPOINT`, value: app.endpoints.base },
            { key: `${project.envPrefix}PUBLIC_KEY`, value: app.public_key },
        ];

        if (options.includeSecret) {
            const keys = await client.revealKeys(app.id);
            entries.push({ key: 'ZENBASE_SECRET_KEY', value: keys.secret_key });
        }

        envResult = upsertEnvFile({
            cwd: project.cwd,
            envFile: projectConfig.envFile,
            entries,
            dryRun: options.dryRun,
        });

        if (!envResult.gitignoreSafe) {
            ensureGitignoreEntry(project.cwd, projectConfig.envFile, options.dryRun);
        }
    }

    if (options.json) {
        console.log(
            JSON.stringify(
                {
                    dryRun: options.dryRun,
                    projectConfig,
                    envResult,
                },
                null,
                2,
            ),
        );
    } else {
        logSuccess(
            `Linked project to ${ansi.bold(app.name)} (${ansi.dim(app.id)}) → ${ansi.cyan('zenbase.json')}`,
            options.quiet,
        );
        if (envResult) {
            logSuccess(
                `Synced environment variables in ${ansi.cyan(projectConfig.envFile)}`,
                options.quiet,
            );
        }
        if (options.dryRun) {
            logWarn('Dry-run mode: no files were written.', options.quiet);
        }
    }

    return { app, projectConfig };
}

export async function runUnlinkCommand(options: GlobalCliFlags): Promise<void> {
    const removed = options.dryRun ? false : removeProjectConfig(options.cwd);

    if (options.json) {
        console.log(JSON.stringify({ removed, dryRun: options.dryRun }, null, 2));
        return;
    }

    if (removed) {
        logSuccess('Unlinked local project (zenbase.json removed).', options.quiet);
    } else {
        logInfo('No zenbase.json file found in this project.', options.quiet);
    }
}
