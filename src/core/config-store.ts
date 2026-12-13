import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AuthStoreFile, GlobalConfigFile, StoredSession } from '../types.js';

export const DEFAULT_PROFILE = 'default';
export const DEFAULT_ENDPOINT = 'http://localhost:8000';

export function getConfigDir(): string {
    if (process.env.ZENBASE_CONFIG_DIR && process.env.ZENBASE_CONFIG_DIR.trim() !== '') {
        return path.resolve(process.env.ZENBASE_CONFIG_DIR.trim());
    }

    if (process.platform === 'win32' && process.env.APPDATA) {
        return path.join(process.env.APPDATA, 'zenbase');
    }

    const xdg = process.env.XDG_CONFIG_HOME;
    if (xdg && xdg.trim() !== '') {
        return path.join(xdg, 'zenbase');
    }

    return path.join(os.homedir(), '.config', 'zenbase');
}

export function normalizeEndpoint(raw: string): string {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (trimmed === '') {
        return DEFAULT_ENDPOINT;
    }

    if (!/^https?:\/\//i.test(trimmed)) {
        return `https://${trimmed}`;
    }

    return trimmed;
}

function getAuthPath(): string {
    return path.join(getConfigDir(), 'auth.json');
}

function getGlobalConfigPath(): string {
    return path.join(getConfigDir(), 'config.json');
}

function ensureConfigDir(): void {
    const dir = getConfigDir();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function writeJsonAtomic(filePath: string, payload: unknown, mode: number): void {
    ensureConfigDir();
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, {
        encoding: 'utf8',
        mode,
    });
    fs.renameSync(tmpPath, filePath);

    if (process.platform !== 'win32') {
        try {
            fs.chmodSync(filePath, mode);
        } catch {
            // Ignore chmod errors on filesystems that do not support POSIX permissions.
        }
    }
}

export function readGlobalConfig(): GlobalConfigFile {
    const filePath = getGlobalConfigPath();
    if (!fs.existsSync(filePath)) {
        return {
            version: 1,
            defaultProfile: DEFAULT_PROFILE,
            defaultEndpoint: normalizeEndpoint(process.env.ZENBASE_ENDPOINT || DEFAULT_ENDPOINT),
            preferredAgents: [],
        };
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<GlobalConfigFile>;
        return {
            version: 1,
            defaultProfile:
                typeof parsed.defaultProfile === 'string' && parsed.defaultProfile.trim() !== ''
                    ? parsed.defaultProfile.trim()
                    : DEFAULT_PROFILE,
            defaultEndpoint:
                typeof parsed.defaultEndpoint === 'string' && parsed.defaultEndpoint.trim() !== ''
                    ? normalizeEndpoint(parsed.defaultEndpoint)
                    : DEFAULT_ENDPOINT,
            preferredAgents: Array.isArray(parsed.preferredAgents) ? parsed.preferredAgents : [],
        };
    } catch {
        return {
            version: 1,
            defaultProfile: DEFAULT_PROFILE,
            defaultEndpoint: DEFAULT_ENDPOINT,
            preferredAgents: [],
        };
    }
}

export function writeGlobalConfig(config: GlobalConfigFile): void {
    writeJsonAtomic(getGlobalConfigPath(), config, 0o600);
}

export function readAuthStore(): AuthStoreFile {
    const filePath = getAuthPath();
    if (!fs.existsSync(filePath)) {
        return { version: 1, sessions: {} };
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<AuthStoreFile>;
        if (!parsed.sessions || typeof parsed.sessions !== 'object') {
            return { version: 1, sessions: {} };
        }

        return {
            version: 1,
            sessions: parsed.sessions,
        };
    } catch {
        return { version: 1, sessions: {} };
    }
}

export function writeAuthStore(store: AuthStoreFile): void {
    writeJsonAtomic(getAuthPath(), store, 0o600);
}

export function saveSession(session: StoredSession): void {
    const store = readAuthStore();
    store.sessions[session.profile] = {
        ...session,
        endpoint: normalizeEndpoint(session.endpoint),
        updatedAt: new Date().toISOString(),
    };
    writeAuthStore(store);

    const cfg = readGlobalConfig();
    if (!cfg.defaultProfile || cfg.defaultProfile === session.profile) {
        cfg.defaultProfile = session.profile;
        cfg.defaultEndpoint = normalizeEndpoint(session.endpoint);
        writeGlobalConfig(cfg);
    }
}

export function getSession(profile?: string, endpoint?: string): StoredSession | null {
    const envToken = process.env.ZENBASE_CLI_TOKEN?.trim();
    if (envToken) {
        const cfg = readGlobalConfig();
        return {
            profile: profile ?? 'env',
            endpoint: normalizeEndpoint(
                endpoint || process.env.ZENBASE_ENDPOINT || cfg.defaultEndpoint,
            ),
            accessToken: envToken,
            refreshToken: null,
            accessExpiresAt: new Date(Date.now() + 3600_000).toISOString(),
            refreshExpiresAt: null,
            scopes: ['apps:read', 'apps:write', 'apps:secrets', 'mcp:manage'],
            tokenId: null,
            user: { id: 0, name: 'CI / Environment Token', email: 'env@zenbase.local' },
            updatedAt: new Date().toISOString(),
        };
    }

    const store = readAuthStore();
    if (profile && store.sessions[profile]) {
        return store.sessions[profile] ?? null;
    }

    if (endpoint) {
        const normalized = normalizeEndpoint(endpoint);
        const byEndpoint = Object.values(store.sessions).find(
            (s) => normalizeEndpoint(s.endpoint) === normalized,
        );
        if (byEndpoint) {
            return byEndpoint;
        }
    }

    const cfg = readGlobalConfig();
    return store.sessions[cfg.defaultProfile] ?? Object.values(store.sessions)[0] ?? null;
}

export function removeSession(profile?: string, all = false): StoredSession[] {
    const store = readAuthStore();

    if (all) {
        const removed = Object.values(store.sessions);
        store.sessions = {};
        writeAuthStore(store);
        return removed;
    }

    const cfg = readGlobalConfig();
    const target = profile ?? cfg.defaultProfile;
    const existing = store.sessions[target];

    if (!existing) {
        return [];
    }

    delete store.sessions[target];
    writeAuthStore(store);
    return [existing];
}
