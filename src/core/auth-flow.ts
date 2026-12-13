import crypto from 'node:crypto';
import http from 'node:http';
import os from 'node:os';
import { spawn } from 'node:child_process';
import type { CliTokenResponse, StoredSession } from '../types.js';
import { CliApiError, ZenbaseCliClient } from './api-client.js';
import { DEFAULT_PROFILE, normalizeEndpoint, saveSession } from './config-store.js';
import { ansi, logInfo, logWarn } from './ui.js';

function base64Url(buffer: Buffer): string {
    return buffer
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

export function generatePkcePair(): { verifier: string; challenge: string } {
    const verifier = base64Url(crypto.randomBytes(48));
    const challenge = base64Url(crypto.createHash('sha256').update(verifier).digest());
    return { verifier, challenge };
}

export function getDefaultDeviceName(): string {
    const host = os.hostname() || 'Workstation';
    const platform =
        process.platform === 'win32'
            ? 'Windows'
            : process.platform === 'darwin'
              ? 'macOS'
              : 'Linux';
    return `Zenbase CLI (${host} · ${platform})`;
}

export function buildBrowserLaunchSpec(
    url: string,
    platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
    if (platform === 'win32') {
        const escapedUrl = url.replace(/'/g, "''");
        return {
            command: 'powershell.exe',
            args: [
                '-NoProfile',
                '-NonInteractive',
                '-WindowStyle',
                'Hidden',
                '-Command',
                `Start-Process '${escapedUrl}'`,
            ],
        };
    }

    if (platform === 'darwin') {
        return { command: 'open', args: [url] };
    }

    return { command: 'xdg-open', args: [url] };
}

export function openInBrowser(url: string): boolean {
    try {
        const { command, args } = buildBrowserLaunchSpec(url);
        const child = spawn(command, args, {
            detached: true,
            stdio: 'ignore',
            windowsHide: true,
        });
        child.unref();
        return true;
    } catch {
        return false;
    }
}

function tokenResponseToSession(
    endpoint: string,
    profile: string,
    token: CliTokenResponse,
): StoredSession {
    return {
        profile,
        endpoint: normalizeEndpoint(endpoint),
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        accessExpiresAt: new Date(Date.now() + token.expires_in * 1000).toISOString(),
        refreshExpiresAt: new Date(Date.now() + token.refresh_expires_in * 1000).toISOString(),
        scopes: token.scopes,
        tokenId: token.token_id,
        user: token.user,
        updatedAt: new Date().toISOString(),
    };
}

function callbackHtmlPage(success: boolean, message: string): string {
    const color = success ? '#059669' : '#dc2626';
    const title = success ? 'Zenbase CLI Sign-In Successful' : 'Zenbase CLI Sign-In Interrupted';
    return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
  <div style="max-width:460px;background:#1e293b;border:1px solid #334155;border-radius:16px;padding:32px;text-align:center;">
    <div style="display:inline-block;padding:6px 12px;border-radius:999px;background:${color}22;color:${color};font-weight:700;font-size:12px;margin-bottom:16px;">ZENBASE CLI</div>
    <h1 style="font-size:20px;margin:0 0 12px 0;">${title}</h1>
    <p style="color:#94a3b8;font-size:14px;line-height:1.5;margin:0;">${message}</p>
  </div>
</body>
</html>`;
}

export async function loginWithPkceLoopback(options: {
    endpoint: string;
    profile?: string;
    deviceName?: string;
    quiet?: boolean;
    timeoutMs?: number;
}): Promise<StoredSession> {
    const endpoint = normalizeEndpoint(options.endpoint);
    const profile = options.profile ?? DEFAULT_PROFILE;
    const deviceName = options.deviceName ?? getDefaultDeviceName();
    const { verifier, challenge } = generatePkcePair();
    const state = base64Url(crypto.randomBytes(24));
    const timeoutMs = options.timeoutMs ?? 180_000;

    let resolveCallback!: (value: { code: string }) => void;
    let rejectCallback!: (err: Error) => void;

    const callbackPromise = new Promise<{ code: string }>((resolve, reject) => {
        resolveCallback = resolve;
        rejectCallback = reject;
    });

    const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (reqUrl.pathname !== '/callback') {
            res.writeHead(404);
            res.end('Not Found');
            return;
        }

        const error = reqUrl.searchParams.get('error');
        const returnedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');

        if (error) {
            const desc = reqUrl.searchParams.get('error_description') || 'Authorization denied.';
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(callbackHtmlPage(false, desc));
            rejectCallback(new Error(desc));
            return;
        }

        if (!code || returnedState !== state) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(callbackHtmlPage(false, 'Invalid callback state or authorization code.'));
            rejectCallback(new Error('Invalid callback state or authorization code.'));
            return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
            callbackHtmlPage(
                true,
                'Your terminal is now signed in to Zenbase. You can close this browser tab.',
            ),
        );
        resolveCallback({ code });
    });

    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = server.address();
    if (!address || typeof address === 'string') {
        server.close();
        throw new Error('Failed to start local loopback callback server.');
    }

    const redirectUri = `http://127.0.0.1:${address.port}/callback`;
    const authUrl = new URL(`${endpoint}/cli/authorize`);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('code_challenge', challenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('device_name', deviceName);

    const opened = openInBrowser(authUrl.toString());
    if (!options.quiet) {
        if (opened) {
            logInfo('Opened your browser to authorize Zenbase CLI...');
        } else {
            logWarn('Unable to open your browser automatically.');
        }
        console.log(`    ${ansi.dim('URL:')} ${ansi.cyan(authUrl.toString())}`);
        logInfo('Waiting for browser authorization...');
    }

    const timer = setTimeout(() => {
        rejectCallback(new Error('Authorization timed out (3 min). Please run `zenbase login` again.'));
    }, timeoutMs);

    try {
        const { code } = await callbackPromise;
        const client = new ZenbaseCliClient(endpoint);
        const token = await client.exchangePkceCode({
            code,
            codeVerifier: verifier,
            redirectUri,
        });
        const session = tokenResponseToSession(endpoint, profile, token);
        saveSession(session);
        return session;
    } finally {
        clearTimeout(timer);
        server.close();
    }
}

export async function loginWithDeviceFlow(options: {
    endpoint: string;
    profile?: string;
    deviceName?: string;
    quiet?: boolean;
}): Promise<StoredSession> {
    const endpoint = normalizeEndpoint(options.endpoint);
    const profile = options.profile ?? DEFAULT_PROFILE;
    const deviceName = options.deviceName ?? getDefaultDeviceName();
    const client = new ZenbaseCliClient(endpoint);

    const started = await client.startDeviceFlow({ deviceName });

    if (!options.quiet) {
        console.log('');
        console.log(`  ${ansi.bold('Open this URL in your browser:')}`);
        console.log(`    ${ansi.cyan(started.verification_uri_complete)}`);
        console.log(`  ${ansi.bold('And confirm the code:')} ${ansi.bgEmerald(` ${started.user_code} `)}`);
        console.log('');
    }

    openInBrowser(started.verification_uri_complete);

    const deadline = Date.now() + started.expires_in * 1000;
    const intervalMs = Math.max(2, started.interval) * 1000;

    while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
        try {
            const token = await client.pollDeviceToken(started.device_code);
            const session = tokenResponseToSession(endpoint, profile, token);
            saveSession(session);
            return session;
        } catch (err) {
            if (err instanceof CliApiError && err.errorCode === 'authorization_pending') {
                continue;
            }
            throw err;
        }
    }

    throw new Error('Device code expired. Please run `zenbase login --device` again.');
}
