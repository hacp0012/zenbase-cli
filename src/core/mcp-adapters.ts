import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { McpAgentId, McpAuthMode } from '../types.js';

export interface McpAdapterInfo {
    id: McpAgentId;
    label: string;
    supportsOAuth: boolean;
    resolveConfigPath: (cwd: string, scope: 'project' | 'global') => string;
}

export interface McpWriteInput {
    cwd: string;
    scope: 'project' | 'global';
    agent: McpAgentId;
    serverName: string;
    mode: McpAuthMode;
    oauthUrl: string;
    apiKeyUrl: string;
    secretKey?: string;
    dryRun?: boolean;
}

export interface McpWriteResult {
    agent: McpAgentId;
    filePath: string;
    serverName: string;
    mode: McpAuthMode;
    action: 'created' | 'updated' | 'removed' | 'unchanged';
}

export const MCP_ADAPTERS: Record<McpAgentId, McpAdapterInfo> = {
    cursor: {
        id: 'cursor',
        label: 'Cursor',
        supportsOAuth: true,
        resolveConfigPath: (cwd, scope) =>
            scope === 'global'
                ? path.join(os.homedir(), '.cursor', 'mcp.json')
                : path.join(cwd, '.cursor', 'mcp.json'),
    },
    vscode: {
        id: 'vscode',
        label: 'VS Code',
        supportsOAuth: true,
        resolveConfigPath: (cwd, scope) =>
            scope === 'global'
                ? path.join(os.homedir(), '.vscode', 'mcp.json')
                : path.join(cwd, '.vscode', 'mcp.json'),
    },
    antigravity: {
        id: 'antigravity',
        label: 'Antigravity',
        supportsOAuth: true,
        resolveConfigPath: (cwd, scope) =>
            scope === 'global'
                ? path.join(os.homedir(), '.gemini', 'antigravity', 'mcp_config.json')
                : path.join(cwd, '.agents', 'mcp_config.json'),
    },
    claude: {
        id: 'claude',
        label: 'Claude Code',
        supportsOAuth: true,
        resolveConfigPath: (cwd, scope) =>
            scope === 'global'
                ? path.join(os.homedir(), '.claude.json')
                : path.join(cwd, '.mcp.json'),
    },
    windsurf: {
        id: 'windsurf',
        label: 'Windsurf',
        supportsOAuth: true,
        resolveConfigPath: (cwd, scope) =>
            scope === 'global'
                ? path.join(os.homedir(), '.codeium', 'windsurf', 'mcp_config.json')
                : path.join(cwd, '.windsurf', 'mcp_config.json'),
    },
    codex: {
        id: 'codex',
        label: 'OpenAI Codex',
        supportsOAuth: true,
        resolveConfigPath: (cwd, scope) =>
            scope === 'global'
                ? path.join(os.homedir(), '.codex', 'config.toml')
                : path.join(cwd, '.codex', 'config.toml'),
    },
};

export function toMcpServerName(appName: string): string {
    const slug = appName
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32);

    return slug ? `zenbase-${slug}` : 'zenbase-app';
}

function readJsonObject(filePath: string): Record<string, unknown> {
    if (!fs.existsSync(filePath)) {
        return {};
    }

    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (raw === '') {
        return {};
    }

    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`JSON file ${filePath} does not contain a valid root object.`);
    }

    return parsed as Record<string, unknown>;
}

function buildJsonEntry(input: McpWriteInput): Record<string, unknown> {
    const isApiKey = input.mode === 'api-key';

    if (input.agent === 'vscode') {
        const base: Record<string, unknown> = {
            type: 'http',
            url: isApiKey ? input.apiKeyUrl : input.oauthUrl,
        };
        if (isApiKey && input.secretKey) {
            base.headers = { Authorization: `Bearer ${input.secretKey}` };
        }
        return base;
    }

    if (input.agent === 'antigravity' || input.agent === 'windsurf') {
        const base: Record<string, unknown> = {
            serverUrl: isApiKey ? input.apiKeyUrl : input.oauthUrl,
        };
        if (isApiKey && input.secretKey) {
            base.headers = { 'X-Zenbase-Api-Key': input.secretKey };
        }
        return base;
    }

    if (input.agent === 'claude') {
        const base: Record<string, unknown> = {
            type: 'http',
            url: isApiKey ? input.apiKeyUrl : input.oauthUrl,
        };
        if (isApiKey && input.secretKey) {
            base.headers = { Authorization: `Bearer ${input.secretKey}` };
        }
        return base;
    }

    // Cursor default format
    const base: Record<string, unknown> = {
        url: isApiKey ? input.apiKeyUrl : input.oauthUrl,
    };
    if (isApiKey && input.secretKey) {
        base.headers = { Authorization: `Bearer ${input.secretKey}` };
    }
    return base;
}

function upsertCodexToml(input: McpWriteInput, filePath: string): McpWriteResult {
    const existed = fs.existsSync(filePath);
    const existing = existed ? fs.readFileSync(filePath, 'utf8') : '';
    const sectionHeader = `[mcp_servers."${input.serverName}"]`;
    const url = input.mode === 'api-key' ? input.apiKeyUrl : input.oauthUrl;

    const lines = [sectionHeader, `url = "${url}"`];
    if (input.mode === 'api-key' && input.secretKey) {
        lines.push(
            `http_headers = { "Authorization" = "Bearer ${input.secretKey}" }`,
        );
    }
    const block = `${lines.join('\n')}\n`;

    const escaped = input.serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const sectionRegex = new RegExp(
        `\\[mcp_servers\\.(?:"${escaped}"|${escaped})\\][\\s\\S]*?(?=\\n\\[|$)`,
        'g',
    );

    const hasExisting = sectionRegex.test(existing);
    const nextContent = hasExisting
        ? existing.replace(sectionRegex, block.trimEnd())
        : `${existing.trimEnd()}${existing.trim() ? '\n\n' : ''}${block}`;

    if (!input.dryRun) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, `${nextContent.trimEnd()}\n`, 'utf8');
    }

    return {
        agent: input.agent,
        filePath,
        serverName: input.serverName,
        mode: input.mode,
        action: !existed ? 'created' : 'updated',
    };
}

export function writeMcpConfig(input: McpWriteInput): McpWriteResult {
    const adapter = MCP_ADAPTERS[input.agent];
    const filePath = adapter.resolveConfigPath(path.resolve(input.cwd), input.scope);

    if (input.agent === 'codex') {
        return upsertCodexToml(input, filePath);
    }

    const existed = fs.existsSync(filePath);
    const root = readJsonObject(filePath);
    const containerKey = input.agent === 'vscode' ? 'servers' : 'mcpServers';

    const existingServers =
        root[containerKey] && typeof root[containerKey] === 'object' && !Array.isArray(root[containerKey])
            ? { ...(root[containerKey] as Record<string, unknown>) }
            : {};

    existingServers[input.serverName] = buildJsonEntry(input);
    root[containerKey] = existingServers;

    if (!input.dryRun) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, `${JSON.stringify(root, null, 2)}\n`, 'utf8');
    }

    return {
        agent: input.agent,
        filePath,
        serverName: input.serverName,
        mode: input.mode,
        action: !existed ? 'created' : 'updated',
    };
}

export function removeMcpConfig(options: {
    cwd: string;
    scope: 'project' | 'global';
    agent: McpAgentId;
    serverName: string;
    dryRun?: boolean;
}): McpWriteResult {
    const adapter = MCP_ADAPTERS[options.agent];
    const filePath = adapter.resolveConfigPath(path.resolve(options.cwd), options.scope);

    if (!fs.existsSync(filePath)) {
        return {
            agent: options.agent,
            filePath,
            serverName: options.serverName,
            mode: 'oauth',
            action: 'unchanged',
        };
    }

    if (options.agent === 'codex') {
        const existing = fs.readFileSync(filePath, 'utf8');
        const escaped = options.serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const sectionRegex = new RegExp(
            `\\n?\\[mcp_servers\\.(?:"${escaped}"|${escaped})\\][\\s\\S]*?(?=\\n\\[|$)`,
            'g',
        );
        if (!sectionRegex.test(existing)) {
            return {
                agent: options.agent,
                filePath,
                serverName: options.serverName,
                mode: 'oauth',
                action: 'unchanged',
            };
        }

        const nextContent = existing.replace(sectionRegex, '').trim();
        if (!options.dryRun) {
            fs.writeFileSync(filePath, nextContent ? `${nextContent}\n` : '', 'utf8');
        }

        return {
            agent: options.agent,
            filePath,
            serverName: options.serverName,
            mode: 'oauth',
            action: 'removed',
        };
    }

    const root = readJsonObject(filePath);
    const containerKey = options.agent === 'vscode' ? 'servers' : 'mcpServers';
    const servers = root[containerKey] as Record<string, unknown> | undefined;

    if (!servers || typeof servers !== 'object' || !(options.serverName in servers)) {
        return {
            agent: options.agent,
            filePath,
            serverName: options.serverName,
            mode: 'oauth',
            action: 'unchanged',
        };
    }

    delete servers[options.serverName];
    root[containerKey] = servers;

    if (!options.dryRun) {
        fs.writeFileSync(filePath, `${JSON.stringify(root, null, 2)}\n`, 'utf8');
    }

    return {
        agent: options.agent,
        filePath,
        serverName: options.serverName,
        mode: 'oauth',
        action: 'removed',
    };
}

export function inspectMcpConfigs(options: {
    cwd: string;
    scope: 'project' | 'global';
    serverName: string;
}): Array<{ agent: McpAgentId; label: string; filePath: string; configured: boolean; url: string | null }> {
    const results: Array<{
        agent: McpAgentId;
        label: string;
        filePath: string;
        configured: boolean;
        url: string | null;
    }> = [];

    for (const adapter of Object.values(MCP_ADAPTERS)) {
        const filePath = adapter.resolveConfigPath(path.resolve(options.cwd), options.scope);
        let configured = false;
        let url: string | null = null;

        if (fs.existsSync(filePath)) {
            try {
                if (adapter.id === 'codex') {
                    const content = fs.readFileSync(filePath, 'utf8');
                    const escaped = options.serverName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    const match = content.match(
                        new RegExp(
                            `\\[mcp_servers\\.(?:"${escaped}"|${escaped})\\][\\s\\S]*?url\\s*=\\s*"([^"]+)"`,
                        ),
                    );
                    if (match) {
                        configured = true;
                        url = match[1] ?? null;
                    }
                } else {
                    const root = readJsonObject(filePath);
                    const containerKey = adapter.id === 'vscode' ? 'servers' : 'mcpServers';
                    const servers = root[containerKey] as Record<string, Record<string, unknown>> | undefined;
                    const entry = servers?.[options.serverName];
                    if (entry && typeof entry === 'object') {
                        configured = true;
                        url =
                            (typeof entry.url === 'string' && entry.url) ||
                            (typeof entry.serverUrl === 'string' && entry.serverUrl) ||
                            null;
                    }
                }
            } catch {
                // Ignore malformed third-party file during status inspection
            }
        }

        results.push({
            agent: adapter.id,
            label: adapter.label,
            filePath,
            configured,
            url,
        });
    }

    return results;
}
