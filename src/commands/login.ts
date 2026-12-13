import type { GlobalCliFlags, StoredSession } from '../types.js';
import { ZenbaseCliClient } from '../core/api-client.js';
import {
    loginWithDeviceFlow,
    loginWithPkceLoopback,
} from '../core/auth-flow.js';
import {
    DEFAULT_PROFILE,
    getSession,
    normalizeEndpoint,
    readGlobalConfig,
    removeSession,
} from '../core/config-store.js';
import {
    ansi,
    inputPrompt,
    logInfo,
    logSuccess,
    logWarn,
} from '../core/ui.js';

export interface LoginCommandOptions extends GlobalCliFlags {
    device?: boolean;
    deviceName?: string;
}

export async function runLoginCommand(
    options: LoginCommandOptions,
): Promise<StoredSession> {
    const cfg = readGlobalConfig();
    let endpoint = options.endpoint
        ? normalizeEndpoint(options.endpoint)
        : cfg.defaultEndpoint;

    if (!options.endpoint && !options.yes && !options.json) {
        endpoint = normalizeEndpoint(
            await inputPrompt({
                message: 'Your Zenbase instance URL',
                defaultValue: endpoint,
                validate: (val) =>
                    val.trim() === '' ? 'Please enter a valid URL.' : null,
            }),
        );
    }

    const profile = options.profile ?? DEFAULT_PROFILE;
    const useDevice =
        Boolean(options.device) ||
        Boolean(process.env.SSH_CONNECTION) ||
        Boolean(process.env.CODESPACES);

    const session = useDevice
        ? await loginWithDeviceFlow({
              endpoint,
              profile,
              deviceName: options.deviceName,
              quiet: options.json || options.quiet,
          })
        : await loginWithPkceLoopback({
              endpoint,
              profile,
              deviceName: options.deviceName,
              quiet: options.json || options.quiet,
          });

    if (options.json) {
        console.log(
            JSON.stringify(
                {
                    profile: session.profile,
                    endpoint: session.endpoint,
                    user: session.user,
                    scopes: session.scopes,
                    accessExpiresAt: session.accessExpiresAt,
                },
                null,
                2,
            ),
        );
    } else {
        logSuccess(
            `Signed in as ${ansi.bold(session.user.name)} (${session.user.email}) on ${ansi.cyan(session.endpoint)}`,
            options.quiet,
        );
    }

    return session;
}

export async function runWhoamiCommand(options: GlobalCliFlags): Promise<void> {
    const session = getSession(options.profile, options.endpoint);
    if (!session) {
        if (options.json) {
            console.log(JSON.stringify({ authenticated: false }, null, 2));
        } else {
            logWarn('Not signed in. Run `zenbase login`.', options.quiet);
        }
        process.exitCode = 1;
        return;
    }

    const client = new ZenbaseCliClient(session.endpoint, session);
    const me = await client.me();

    if (options.json) {
        console.log(JSON.stringify({ authenticated: true, ...me }, null, 2));
        return;
    }

    logSuccess(
        `Signed in: ${ansi.bold(me.user.name)} (${me.user.email})`,
        options.quiet,
    );
    logInfo(`Instance: ${ansi.cyan(me.instance.endpoint)}`, options.quiet);
    logInfo(
        `Applications: ${me.user.apps_count} / ${me.user.max_apps}`,
        options.quiet,
    );
    if (me.session) {
        logInfo(
            `Session: ${me.session.device_name} · Scopes: ${me.session.scopes.join(', ')}`,
            options.quiet,
        );
    }
}

export async function runLogoutCommand(
    options: GlobalCliFlags & { all?: boolean },
): Promise<void> {
    const removed = removeSession(options.profile, Boolean(options.all));

    for (const session of removed) {
        try {
            const client = new ZenbaseCliClient(session.endpoint);
            await client.revokeToken(session.accessToken);
        } catch {
            // Best-effort remote revocation; local credentials are already cleared.
        }
    }

    if (options.json) {
        console.log(
            JSON.stringify({ revokedCount: removed.length }, null, 2),
        );
        return;
    }

    if (removed.length === 0) {
        logInfo('No local CLI session found.', options.quiet);
        return;
    }

    logSuccess(
        `Signed out and revoked ${removed.length} Zenbase CLI session(s).`,
        options.quiet,
    );
}
