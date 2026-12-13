export type BuiltinAgentId =
    | 'antigravity'
    | 'cursor'
    | 'claude'
    | 'vscode'
    | 'windsurf'
    | 'codex'
    | 'copilot';

export type SkillAgentId =
    | 'antigravity'
    | 'cursor'
    | 'claude'
    | 'windsurf'
    | 'codex'
    | 'copilot';

export type McpAgentId =
    | 'antigravity'
    | 'cursor'
    | 'vscode'
    | 'claude'
    | 'windsurf'
    | 'codex';

export type McpAuthMode = 'oauth' | 'api-key';

export type ProjectStack =
    | 'vite'
    | 'nextjs'
    | 'nuxt'
    | 'astro'
    | 'node'
    | 'flutter'
    | 'php'
    | 'unknown';

export type PackageManager = 'pnpm' | 'yarn' | 'bun' | 'npm' | 'flutter' | 'composer' | 'none';

export interface StoredSession {
    profile: string;
    endpoint: string;
    accessToken: string;
    refreshToken: string | null;
    accessExpiresAt: string;
    refreshExpiresAt: string | null;
    scopes: string[];
    tokenId: string | null;
    user: {
        id: number;
        name: string;
        email: string;
    };
    updatedAt: string;
}

export interface AuthStoreFile {
    version: 1;
    sessions: Record<string, StoredSession>;
}

export interface GlobalConfigFile {
    version: 1;
    defaultProfile: string;
    defaultEndpoint: string;
    preferredAgents: BuiltinAgentId[];
}

export interface ProjectConfigFile {
    version: 1;
    endpoint: string;
    appId: string;
    appName: string;
    stack: ProjectStack;
    envFile: string;
    agents: BuiltinAgentId[];
    mcp: {
        mode: McpAuthMode;
        endpoint: string;
        agents: McpAgentId[];
    };
    updatedAt: string;
}

export interface CliApiEnvelope<T> {
    data: T | null;
    error: string | null;
    meta?: Record<string, unknown>;
}

export interface CliTokenResponse {
    token_type: string;
    access_token: string;
    refresh_token: string;
    expires_in: number;
    refresh_expires_in: number;
    scopes: string[];
    token_id: string;
    user: {
        id: number;
        name: string;
        email: string;
    };
}

export interface CliDeviceStartResponse {
    device_code: string;
    user_code: string;
    verification_uri: string;
    verification_uri_complete: string;
    expires_in: number;
    interval: number;
    scopes: string[];
}

export interface CliMeResponse {
    user: {
        id: number;
        name: string;
        email: string;
        is_admin: boolean;
        max_apps: number;
        apps_count: number;
    };
    session: {
        id: string;
        device_name: string;
        scopes: string[];
        access_expires_at: string;
        refresh_expires_at: string | null;
    } | null;
    instance: {
        endpoint: string;
        api_v1_url: string;
        mcp_url: string;
    };
}

export interface CliAppSummary {
    id: string;
    name: string;
    description: string | null;
    public_key: string;
    mcp_enabled: boolean;
    mcp_read_only: boolean;
    files_count: number;
    functions_count: number;
    cors_origins_count: number;
    created_at: string | null;
}

export interface CliAppListResponse {
    apps: CliAppSummary[];
    quota: {
        used: number;
        max: number;
        can_create: boolean;
    };
}

export interface CliMcpSettings {
    enabled: boolean;
    read_only: boolean;
    allow_functions: boolean;
    allow_auth_management: boolean;
    allow_storage_write: boolean;
    allow_realtime_push: boolean;
}

export interface CliAppDetail {
    id: string;
    name: string;
    description: string | null;
    public_key: string;
    endpoints: {
        base: string;
        api_v1: string;
        mcp_oauth: string;
        mcp_api_key: string;
    };
    mcp: CliMcpSettings;
    realtime: {
        enabled: boolean;
    };
    push: {
        enabled: boolean;
    };
    cors_origins: string[];
    files_count: number;
    functions_count: number;
    created_at: string | null;
}

export interface CliRevealKeysResponse {
    app_id: string;
    public_key: string;
    secret_key: string;
    push_key: string | null;
}

export interface CliSkillItem {
    slug: string;
    title: string;
    description: string;
    target_path: string;
    sha256: string;
    content: string;
}

export interface DetectedProject {
    cwd: string;
    stack: ProjectStack;
    stackLabel: string;
    isFrontendOnly: boolean;
    packageManager: PackageManager;
    envFile: string;
    envPrefix: string;
    devOrigin: string | null;
    hasGitignore: boolean;
    detectedAgents: BuiltinAgentId[];
    hasZenbaseSdk: boolean;
    isNodeProject: boolean;
}

export interface GlobalCliFlags {
    cwd: string;
    endpoint?: string;
    profile?: string;
    yes: boolean;
    dryRun: boolean;
    json: boolean;
    quiet: boolean;
}
