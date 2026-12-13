import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
    buildBrowserLaunchSpec,
    detectProject,
    ensureGitignoreEntry,
    getSession,
    inspectMcpConfigs,
    installSkillsForAgents,
    isEnvIgnoredByGit,
    loadBundledSkills,
    readProjectConfig,
    removeMcpConfig,
    runCli,
    saveSession,
    toMcpServerName,
    upsertEnvFile,
    writeMcpConfig,
    ZenbaseCliClient,
} from '../dist/index.js';

function makeTempDir(prefix = 'zenbase-cli-test-') {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe('Zenbase CLI core utilities', () => {
    it('detects Vite + React project, pnpm, env prefix, and AI agents', () => {
        const dir = makeTempDir();
        try {
            fs.writeFileSync(
                path.join(dir, 'package.json'),
                JSON.stringify({
                    name: 'demo-web',
                    dependencies: { react: '^19.0.0' },
                    devDependencies: { vite: '^6.0.0' },
                }),
            );
            fs.writeFileSync(path.join(dir, 'pnpm-lock.yaml'), 'lockfileVersion: 9.0\n');
            fs.mkdirSync(path.join(dir, '.cursor'), { recursive: true });
            fs.mkdirSync(path.join(dir, '.agents'), { recursive: true });

            const detected = detectProject(dir);
            assert.equal(detected.stack, 'vite');
            assert.equal(detected.packageManager, 'pnpm');
            assert.equal(detected.envFile, '.env.local');
            assert.equal(detected.envPrefix, 'VITE_ZENBASE_');
            assert.equal(detected.devOrigin, 'http://localhost:5173');
            assert.equal(detected.isFrontendOnly, true);
            assert.ok(detected.detectedAgents.includes('cursor'));
            assert.ok(detected.detectedAgents.includes('antigravity'));
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('detects Flutter project without Node artifacts', () => {
        const dir = makeTempDir();
        try {
            fs.writeFileSync(
                path.join(dir, 'pubspec.yaml'),
                'name: my_flutter_app\ndependencies:\n  flutter:\n    sdk: flutter\n',
            );

            const detected = detectProject(dir);
            assert.equal(detected.stack, 'flutter');
            assert.equal(detected.packageManager, 'flutter');
            assert.equal(detected.isNodeProject, false);
            assert.equal(detected.isFrontendOnly, true);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('merges .env non-destructively and safeguards .gitignore', () => {
        const dir = makeTempDir();
        try {
            fs.writeFileSync(path.join(dir, '.env.local'), 'EXISTING_KEY=keepme\nVITE_ZENBASE_ENDPOINT=https://old\n');
            fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\n');

            const res = upsertEnvFile({
                cwd: dir,
                envFile: '.env.local',
                entries: [
                    { key: 'VITE_ZENBASE_ENDPOINT', value: 'https://new.zenbase.dev' },
                    { key: 'VITE_ZENBASE_PUBLIC_KEY', value: 'zb_pub_123456' },
                ],
            });

            assert.equal(res.created, false);
            assert.deepEqual(res.updatedKeys, ['VITE_ZENBASE_ENDPOINT']);
            assert.deepEqual(res.addedKeys, ['VITE_ZENBASE_PUBLIC_KEY']);
            assert.equal(res.gitignoreSafe, false);

            const envText = fs.readFileSync(path.join(dir, '.env.local'), 'utf8');
            assert.match(envText, /EXISTING_KEY=keepme/);
            assert.match(envText, /VITE_ZENBASE_ENDPOINT=https:\/\/new\.zenbase\.dev/);
            assert.match(envText, /VITE_ZENBASE_PUBLIC_KEY=zb_pub_123456/);

            ensureGitignoreEntry(dir, '.env.local');
            assert.equal(isEnvIgnoredByGit(dir, '.env.local'), true);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('merges MCP configs non-destructively across Cursor, VS Code, Antigravity, and Codex', () => {
        const dir = makeTempDir();
        try {
            fs.mkdirSync(path.join(dir, '.cursor'), { recursive: true });
            fs.writeFileSync(
                path.join(dir, '.cursor', 'mcp.json'),
                JSON.stringify({ mcpServers: { other: { url: 'https://other.tld/mcp' } } }),
            );

            const serverName = toMcpServerName('Mon App CRM');
            assert.equal(serverName, 'zenbase-mon-app-crm');

            writeMcpConfig({
                cwd: dir,
                scope: 'project',
                agent: 'cursor',
                serverName,
                mode: 'oauth',
                oauthUrl: 'https://api.zenbase.dev/mcp/app-uuid',
                apiKeyUrl: 'https://api.zenbase.dev/mcp',
            });

            writeMcpConfig({
                cwd: dir,
                scope: 'project',
                agent: 'vscode',
                serverName,
                mode: 'oauth',
                oauthUrl: 'https://api.zenbase.dev/mcp/app-uuid',
                apiKeyUrl: 'https://api.zenbase.dev/mcp',
            });

            writeMcpConfig({
                cwd: dir,
                scope: 'project',
                agent: 'codex',
                serverName,
                mode: 'oauth',
                oauthUrl: 'https://api.zenbase.dev/mcp/app-uuid',
                apiKeyUrl: 'https://api.zenbase.dev/mcp',
            });

            const cursorJson = JSON.parse(
                fs.readFileSync(path.join(dir, '.cursor', 'mcp.json'), 'utf8'),
            );
            assert.equal(cursorJson.mcpServers.other.url, 'https://other.tld/mcp');
            assert.equal(
                cursorJson.mcpServers[serverName].url,
                'https://api.zenbase.dev/mcp/app-uuid',
            );
            assert.equal(cursorJson.mcpServers[serverName].headers, undefined);

            const inspected = inspectMcpConfigs({ cwd: dir, scope: 'project', serverName });
            assert.equal(inspected.find((i) => i.agent === 'cursor')?.configured, true);
            assert.equal(inspected.find((i) => i.agent === 'vscode')?.configured, true);
            assert.equal(inspected.find((i) => i.agent === 'codex')?.configured, true);

            const removed = removeMcpConfig({
                cwd: dir,
                scope: 'project',
                agent: 'cursor',
                serverName,
            });
            assert.equal(removed.action, 'removed');
            const afterRemove = JSON.parse(
                fs.readFileSync(path.join(dir, '.cursor', 'mcp.json'), 'utf8'),
            );
            assert.equal(afterRemove.mcpServers.other.url, 'https://other.tld/mcp');
            assert.equal(afterRemove.mcpServers[serverName], undefined);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    it('preserves full PKCE query string when building Windows browser launch command', () => {
        const url =
            'http://localhost:8000/cli/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A55000%2Fcallback&code_challenge=abc_123-XYZ&code_challenge_method=S256&state=st1';
        const winSpec = buildBrowserLaunchSpec(url, 'win32');
        assert.equal(winSpec.command, 'powershell.exe');
        assert.ok(winSpec.args.some((arg) => arg.includes(`Start-Process '${url}'`)));

        const macSpec = buildBrowserLaunchSpec(url, 'darwin');
        assert.equal(macSpec.command, 'open');
        assert.deepEqual(macSpec.args, [url]);
    });

    it('installs bundled Agent Skills cleanly', () => {
        const dir = makeTempDir();
        try {
            const bundled = loadBundledSkills();
            assert.ok(bundled.length >= 4);

            const results = installSkillsForAgents({
                cwd: dir,
                scope: 'project',
                agents: ['antigravity', 'cursor'],
                skills: bundled,
            });

            assert.equal(results.length, bundled.length * 2);
            assert.ok(
                fs.existsSync(
                    path.join(dir, '.agents', 'skills', 'zenbase-sdk-integration', 'SKILL.md'),
                ),
            );
            assert.ok(
                fs.existsSync(
                    path.join(dir, '.cursor', 'skills', 'zenbase-mcp-workflow', 'SKILL.md'),
                ),
            );
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('Zenbase CLI end-to-end against mock API server', () => {
    it('auto-refreshes expired token and runs full one-step `init --yes`', async () => {
        const configDir = makeTempDir('zenbase-cfg-');
        const projectDir = makeTempDir('zenbase-proj-');
        const prevConfigDir = process.env.ZENBASE_CONFIG_DIR;
        process.env.ZENBASE_CONFIG_DIR = configDir;

        let refreshedCount = 0;
        let mcpEnabledOnServer = false;
        const corsOrigins = [];

        const server = http.createServer((req, res) => {
            const url = new URL(req.url ?? '/', 'http://127.0.0.1');
            let body = '';
            req.on('data', (chunk) => {
                body += chunk;
            });
            req.on('end', () => {
                const json = (status, data) => {
                    res.writeHead(status, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify(data));
                };

                if (req.method === 'POST' && url.pathname === '/api/cli/v1/auth/token') {
                    refreshedCount += 1;
                    return json(200, {
                        data: {
                            token_type: 'Bearer',
                            access_token: 'zb_cli_fresh_token',
                            refresh_token: 'zb_clir_fresh_refresh',
                            expires_in: 86400,
                            refresh_expires_in: 2592000,
                            scopes: ['apps:read', 'apps:write', 'apps:secrets', 'mcp:manage'],
                            token_id: 'tok-1',
                            user: { id: 1, name: 'Ada', email: 'ada@zenbase.dev' },
                        },
                        error: null,
                    });
                }

                if (req.headers.authorization !== 'Bearer zb_cli_fresh_token') {
                    return json(401, {
                        data: null,
                        error: 'Expired token',
                        meta: { error_code: 'invalid_token' },
                    });
                }

                const baseUrl = `http://127.0.0.1:${server.address().port}`;
                const appPayload = {
                    id: '0196a3f0-0000-7000-8000-000000000001',
                    name: 'Shop Demo',
                    description: 'E-commerce app',
                    public_key: 'zb_pub_demo_key_123',
                    endpoints: {
                        base: baseUrl,
                        api_v1: `${baseUrl}/api/v1`,
                        mcp_oauth: `${baseUrl}/mcp/0196a3f0-0000-7000-8000-000000000001`,
                        mcp_api_key: `${baseUrl}/mcp`,
                    },
                    mcp: {
                        enabled: mcpEnabledOnServer,
                        read_only: true,
                        allow_functions: false,
                        allow_auth_management: false,
                        allow_storage_write: false,
                        allow_realtime_push: false,
                    },
                    realtime: { enabled: false },
                    push: { enabled: false },
                    cors_origins: corsOrigins,
                    files_count: 0,
                    functions_count: 0,
                    created_at: new Date().toISOString(),
                };

                if (req.method === 'GET' && url.pathname === '/api/cli/v1/apps') {
                    return json(200, {
                        data: {
                            apps: [
                                {
                                    id: appPayload.id,
                                    name: appPayload.name,
                                    description: appPayload.description,
                                    public_key: appPayload.public_key,
                                    mcp_enabled: mcpEnabledOnServer,
                                    mcp_read_only: true,
                                    files_count: 0,
                                    functions_count: 0,
                                    cors_origins_count: corsOrigins.length,
                                    created_at: appPayload.created_at,
                                },
                            ],
                            quota: { used: 1, max: 5, can_create: true },
                        },
                        error: null,
                    });
                }

                if (req.method === 'GET' && url.pathname === `/api/cli/v1/apps/${appPayload.id}`) {
                    return json(200, { data: appPayload, error: null });
                }

                if (req.method === 'PUT' && url.pathname === `/api/cli/v1/apps/${appPayload.id}/mcp`) {
                    mcpEnabledOnServer = true;
                    return json(200, {
                        data: {
                            app_id: appPayload.id,
                            mcp: { ...appPayload.mcp, enabled: true },
                            endpoints: {
                                oauth: appPayload.endpoints.mcp_oauth,
                                api_key: appPayload.endpoints.mcp_api_key,
                            },
                        },
                        error: null,
                    });
                }

                if (req.method === 'POST' && url.pathname === `/api/cli/v1/apps/${appPayload.id}/cors`) {
                    const parsed = JSON.parse(body || '{}');
                    corsOrigins.push(parsed.origin);
                    return json(201, {
                        data: { id: 1, origin: parsed.origin, created: true },
                        error: null,
                    });
                }

                if (req.method === 'GET' && url.pathname === '/api/cli/v1/skills') {
                    return json(200, { data: { skills: loadBundledSkills() }, error: null });
                }

                return json(404, { data: null, error: 'Not found' });
            });
        });

        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        const endpoint = `http://127.0.0.1:${server.address().port}`;

        try {
            saveSession({
                profile: 'default',
                endpoint,
                accessToken: 'zb_cli_expired_token',
                refreshToken: 'zb_clir_valid_refresh',
                accessExpiresAt: new Date(Date.now() - 1000).toISOString(),
                refreshExpiresAt: new Date(Date.now() + 86400_000).toISOString(),
                scopes: ['apps:read', 'apps:write', 'apps:secrets', 'mcp:manage'],
                tokenId: 'tok-1',
                user: { id: 1, name: 'Ada', email: 'ada@zenbase.dev' },
                updatedAt: new Date().toISOString(),
            });

            fs.writeFileSync(
                path.join(projectDir, 'package.json'),
                JSON.stringify({
                    name: 'shop-web',
                    dependencies: { react: '^19.0.0' },
                    devDependencies: { vite: '^6.0.0' },
                }),
            );

            const exitCode = await runCli([
                'init',
                '--cwd',
                projectDir,
                '--agents',
                'antigravity,cursor',
                '--skip-sdk',
                '--yes',
                '--quiet',
            ]);

            assert.equal(exitCode, 0);
            assert.equal(refreshedCount, 1);
            assert.equal(mcpEnabledOnServer, true);
            assert.deepEqual(corsOrigins, ['http://localhost:5173']);

            const refreshedSession = getSession('default');
            assert.equal(refreshedSession?.accessToken, 'zb_cli_fresh_token');

            const projectCfg = readProjectConfig(projectDir);
            assert.equal(projectCfg?.appName, 'Shop Demo');
            assert.equal(projectCfg?.mcp.mode, 'oauth');

            const envContent = fs.readFileSync(path.join(projectDir, '.env.local'), 'utf8');
            assert.match(envContent, /VITE_ZENBASE_PUBLIC_KEY=zb_pub_demo_key_123/);
            assert.doesNotMatch(envContent, /ZENBASE_SECRET_KEY/);

            assert.ok(fs.existsSync(path.join(projectDir, '.cursor', 'mcp.json')));
            assert.ok(fs.existsSync(path.join(projectDir, '.agents', 'mcp_config.json')));
            assert.ok(
                fs.existsSync(
                    path.join(projectDir, '.agents', 'skills', 'zenbase-mcp-workflow', 'SKILL.md'),
                ),
            );

            // Verify client can also be instantiated programmatically
            const client = new ZenbaseCliClient(endpoint, refreshedSession);
            const list = await client.listApps();
            assert.equal(list.apps.length, 1);

            // Verify `bench` command measures HTTP latency cleanly
            const benchCode = await runCli([
                'bench',
                '--endpoint',
                endpoint,
                '--path',
                '/api/cli/v1/apps',
                '--requests',
                '6',
                '--concurrency',
                '2',
                '--quiet',
            ]);
            assert.equal(benchCode, 0);
        } finally {
            server.close();
            if (prevConfigDir === undefined) {
                delete process.env.ZENBASE_CONFIG_DIR;
            } else {
                process.env.ZENBASE_CONFIG_DIR = prevConfigDir;
            }
            fs.rmSync(configDir, { recursive: true, force: true });
            fs.rmSync(projectDir, { recursive: true, force: true });
        }
    });
});
