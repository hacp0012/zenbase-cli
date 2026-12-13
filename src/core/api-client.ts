import type {
    CliApiEnvelope,
    CliAppDetail,
    CliAppListResponse,
    CliDeviceStartResponse,
    CliMcpSettings,
    CliMeResponse,
    CliRevealKeysResponse,
    CliSkillItem,
    CliTokenResponse,
    StoredSession,
} from '../types.js';
import { normalizeEndpoint, saveSession } from './config-store.js';

export class CliApiError extends Error {
    constructor(
        message: string,
        public readonly status: number,
        public readonly errorCode?: string,
    ) {
        super(message);
        this.name = 'CliApiError';
    }
}

export class ZenbaseCliClient {
    private session: StoredSession | null;
    public readonly endpoint: string;

    constructor(endpoint: string, session: StoredSession | null = null) {
        this.endpoint = normalizeEndpoint(endpoint);
        this.session = session;
    }

    public getSession(): StoredSession | null {
        return this.session;
    }

    public async exchangePkceCode(params: {
        code: string;
        codeVerifier: string;
        redirectUri: string;
    }): Promise<CliTokenResponse> {
        return await this.requestJson<CliTokenResponse>('POST', '/api/cli/v1/auth/token', {
            body: {
                grant_type: 'authorization_code',
                code: params.code,
                code_verifier: params.codeVerifier,
                redirect_uri: params.redirectUri,
            },
            auth: false,
        });
    }

    public async startDeviceFlow(params: {
        deviceName: string;
        scope?: string;
    }): Promise<CliDeviceStartResponse> {
        return await this.requestJson<CliDeviceStartResponse>('POST', '/api/cli/v1/auth/device', {
            body: {
                device_name: params.deviceName,
                scope: params.scope,
            },
            auth: false,
        });
    }

    public async pollDeviceToken(deviceCode: string): Promise<CliTokenResponse> {
        return await this.requestJson<CliTokenResponse>('POST', '/api/cli/v1/auth/device/token', {
            body: {
                device_code: deviceCode,
            },
            auth: false,
        });
    }

    public async revokeToken(rawToken: string): Promise<void> {
        await this.requestJson<{ revoked: boolean }>('POST', '/api/cli/v1/auth/revoke', {
            body: { token: rawToken },
            auth: false,
        });
    }

    public async me(): Promise<CliMeResponse> {
        return await this.requestJson<CliMeResponse>('GET', '/api/cli/v1/me');
    }

    public async listApps(): Promise<CliAppListResponse> {
        return await this.requestJson<CliAppListResponse>('GET', '/api/cli/v1/apps');
    }

    public async createApp(name: string, description?: string): Promise<CliAppDetail> {
        return await this.requestJson<CliAppDetail>('POST', '/api/cli/v1/apps', {
            body: { name, description: description || null },
        });
    }

    public async getApp(appId: string): Promise<CliAppDetail> {
        return await this.requestJson<CliAppDetail>('GET', `/api/cli/v1/apps/${encodeURIComponent(appId)}`);
    }

    public async revealKeys(appId: string): Promise<CliRevealKeysResponse> {
        return await this.requestJson<CliRevealKeysResponse>(
            'POST',
            `/api/cli/v1/apps/${encodeURIComponent(appId)}/keys/reveal`,
        );
    }

    public async updateMcp(
        appId: string,
        settings: Partial<CliMcpSettings> & { enabled: boolean },
    ): Promise<{ app_id: string; mcp: CliMcpSettings; endpoints: { oauth: string; api_key: string } }> {
        return await this.requestJson(
            'PUT',
            `/api/cli/v1/apps/${encodeURIComponent(appId)}/mcp`,
            { body: settings },
        );
    }

    public async addCorsOrigin(
        appId: string,
        origin: string,
    ): Promise<{ id: number; origin: string; created: boolean }> {
        return await this.requestJson(
            'POST',
            `/api/cli/v1/apps/${encodeURIComponent(appId)}/cors`,
            { body: { origin } },
        );
    }

    public async listSkills(): Promise<{ skills: CliSkillItem[] }> {
        return await this.requestJson<{ skills: CliSkillItem[] }>('GET', '/api/cli/v1/skills');
    }

    public async downloadStub(runtime: 'js' | 'php'): Promise<string> {
        return await this.requestText('GET', `/api/cli/v1/stubs/${runtime}`);
    }

    public async downloadServiceWorker(appId: string): Promise<string> {
        return await this.requestText(
            'GET',
            `/api/cli/v1/apps/${encodeURIComponent(appId)}/push/service-worker.js`,
        );
    }

    private async tryRefreshSession(): Promise<boolean> {
        if (!this.session?.refreshToken) {
            return false;
        }

        try {
            const refreshed = await this.requestJson<CliTokenResponse>(
                'POST',
                '/api/cli/v1/auth/token',
                {
                    body: {
                        grant_type: 'refresh_token',
                        refresh_token: this.session.refreshToken,
                    },
                    auth: false,
                    allowRefresh: false,
                },
            );

            const updated: StoredSession = {
                ...this.session,
                accessToken: refreshed.access_token,
                refreshToken: refreshed.refresh_token,
                accessExpiresAt: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
                refreshExpiresAt: new Date(
                    Date.now() + refreshed.refresh_expires_in * 1000,
                ).toISOString(),
                scopes: refreshed.scopes,
                tokenId: refreshed.token_id,
                user: refreshed.user,
                updatedAt: new Date().toISOString(),
            };

            this.session = updated;
            if (!process.env.ZENBASE_CLI_TOKEN) {
                saveSession(updated);
            }
            return true;
        } catch {
            return false;
        }
    }

    private async requestJson<T>(
        method: string,
        apiPath: string,
        options: {
            body?: unknown;
            auth?: boolean;
            allowRefresh?: boolean;
        } = {},
    ): Promise<T> {
        const useAuth = options.auth ?? true;
        const allowRefresh = options.allowRefresh ?? true;

        const headers: Record<string, string> = {
            Accept: 'application/json',
        };

        if (options.body !== undefined) {
            headers['Content-Type'] = 'application/json';
        }

        if (useAuth) {
            if (!this.session?.accessToken) {
                throw new CliApiError(
                    'No active Zenbase session. Run `zenbase login`.',
                    401,
                    'unauthenticated',
                );
            }
            headers.Authorization = `Bearer ${this.session.accessToken}`;
        }

        let response: Response;
        try {
            response = await fetch(`${this.endpoint}${apiPath}`, {
                method,
                headers,
                body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
            });
        } catch (err) {
            throw new CliApiError(
                `Unable to reach Zenbase instance (${this.endpoint}): ${err instanceof Error ? err.message : String(err)}`,
                0,
                'network_error',
            );
        }

        if (response.status === 401 && useAuth && allowRefresh) {
            const refreshed = await this.tryRefreshSession();
            if (refreshed) {
                return await this.requestJson<T>(method, apiPath, {
                    ...options,
                    allowRefresh: false,
                });
            }
        }

        let parsed: CliApiEnvelope<T> | null = null;
        try {
            parsed = (await response.json()) as CliApiEnvelope<T>;
        } catch {
            // Non-JSON error body
        }

        if (!response.ok || !parsed || parsed.error) {
            const errorCode =
                typeof parsed?.meta?.error_code === 'string'
                    ? parsed.meta.error_code
                    : undefined;
            const message =
                parsed?.error ||
                (parsed as { message?: string } | null)?.message ||
                `HTTP ${response.status} error on ${apiPath}`;
            throw new CliApiError(message, response.status, errorCode);
        }

        return parsed.data as T;
    }

    private async requestText(
        method: string,
        apiPath: string,
        allowRefresh = true,
    ): Promise<string> {
        if (!this.session?.accessToken) {
            throw new CliApiError(
                'No active Zenbase session. Run `zenbase login`.',
                401,
                'unauthenticated',
            );
        }

        const response = await fetch(`${this.endpoint}${apiPath}`, {
            method,
            headers: {
                Authorization: `Bearer ${this.session.accessToken}`,
            },
        });

        if (response.status === 401 && allowRefresh) {
            const refreshed = await this.tryRefreshSession();
            if (refreshed) {
                return await this.requestText(method, apiPath, false);
            }
        }

        if (!response.ok) {
            throw new CliApiError(`HTTP ${response.status} error on ${apiPath}`, response.status);
        }

        return await response.text();
    }
}
