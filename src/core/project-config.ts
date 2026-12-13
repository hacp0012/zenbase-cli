import fs from 'node:fs';
import path from 'node:path';
import type { ProjectConfigFile } from '../types.js';

export const PROJECT_CONFIG_FILENAME = 'zenbase.json';

export function getProjectConfigPath(cwd: string): string {
    return path.join(path.resolve(cwd), PROJECT_CONFIG_FILENAME);
}

export function readProjectConfig(cwd: string): ProjectConfigFile | null {
    const filePath = getProjectConfigPath(cwd);
    if (!fs.existsSync(filePath)) {
        return null;
    }

    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<ProjectConfigFile>;
        if (!parsed.appId || !parsed.endpoint) {
            return null;
        }

        return {
            version: 1,
            endpoint: parsed.endpoint,
            appId: parsed.appId,
            appName: parsed.appName ?? parsed.appId,
            stack: parsed.stack ?? 'unknown',
            envFile: parsed.envFile ?? '.env',
            agents: Array.isArray(parsed.agents) ? parsed.agents : [],
            mcp: {
                mode: parsed.mcp?.mode === 'api-key' ? 'api-key' : 'oauth',
                endpoint: parsed.mcp?.endpoint ?? `${parsed.endpoint}/mcp/${parsed.appId}`,
                agents: Array.isArray(parsed.mcp?.agents) ? parsed.mcp.agents : [],
            },
            updatedAt: parsed.updatedAt ?? new Date().toISOString(),
        };
    } catch {
        return null;
    }
}

export function writeProjectConfig(cwd: string, config: ProjectConfigFile): string {
    const filePath = getProjectConfigPath(cwd);
    const payload: ProjectConfigFile = {
        ...config,
        version: 1,
        updatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return filePath;
}

export function removeProjectConfig(cwd: string): boolean {
    const filePath = getProjectConfigPath(cwd);
    if (!fs.existsSync(filePath)) {
        return false;
    }

    fs.unlinkSync(filePath);
    return true;
}
