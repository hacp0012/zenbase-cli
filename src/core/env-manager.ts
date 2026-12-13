import fs from 'node:fs';
import path from 'node:path';

export interface EnvUpdateEntry {
    key: string;
    value: string;
}

export interface EnvWriteResult {
    filePath: string;
    created: boolean;
    updatedKeys: string[];
    addedKeys: string[];
    gitignoreSafe: boolean;
}

function formatEnvValue(value: string): string {
    if (value === '' || /[\s#"'\\]/.test(value)) {
        return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }

    return value;
}

export function isEnvIgnoredByGit(cwd: string, envFileName: string): boolean {
    const gitignorePath = path.join(cwd, '.gitignore');
    if (!fs.existsSync(gitignorePath)) {
        return false;
    }

    const lines = fs
        .readFileSync(gitignorePath, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line !== '' && !line.startsWith('#'));

    const normalizedTarget = envFileName.replace(/^\.?\//, '');
    return lines.some((pattern) => {
        const clean = pattern.replace(/^\//, '');
        if (clean === normalizedTarget || clean === '.env*' || clean === '.env.*') {
            return true;
        }
        if (normalizedTarget === '.env.local' && (clean === '*.local' || clean === '.env*.local')) {
            return true;
        }
        return false;
    });
}

export function ensureGitignoreEntry(cwd: string, entry: string, dryRun = false): boolean {
    if (isEnvIgnoredByGit(cwd, entry)) {
        return false;
    }

    if (dryRun) {
        return true;
    }

    const gitignorePath = path.join(cwd, '.gitignore');
    const existing = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
    const prefix = existing.length > 0 && !existing.endsWith('\n') ? '\n' : '';
    const block = `${prefix}\n# Zenbase local environment\n${entry}\n`;
    fs.writeFileSync(gitignorePath, existing + block, 'utf8');
    return true;
}

export function upsertEnvFile(options: {
    cwd: string;
    envFile: string;
    entries: EnvUpdateEntry[];
    dryRun?: boolean;
}): EnvWriteResult {
    const filePath = path.join(path.resolve(options.cwd), options.envFile);
    const existed = fs.existsSync(filePath);
    const existingContent = existed ? fs.readFileSync(filePath, 'utf8') : '';
    const lines = existed ? existingContent.split(/\r?\n/) : [];

    const entryMap = new Map<string, string>();
    for (const item of options.entries) {
        entryMap.set(item.key, item.value);
    }

    const updatedKeys: string[] = [];
    const seen = new Set<string>();

    const nextLines = lines.map((line) => {
        const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
        if (!match) {
            return line;
        }

        const key = match[1]!;
        if (!entryMap.has(key)) {
            return line;
        }

        seen.add(key);
        updatedKeys.push(key);
        return `${key}=${formatEnvValue(entryMap.get(key)!)}`;
    });

    const addedKeys: string[] = [];
    const missingEntries = options.entries.filter((e) => !seen.has(e.key));

    if (missingEntries.length > 0) {
        if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== '') {
            nextLines.push('');
        }
        if (!existingContent.includes('# Zenbase')) {
            nextLines.push('# Zenbase');
        }
        for (const item of missingEntries) {
            nextLines.push(`${item.key}=${formatEnvValue(item.value)}`);
            addedKeys.push(item.key);
        }
    }

    const finalContent = `${nextLines.join('\n').replace(/\n+$/, '')}\n`;

    if (!options.dryRun) {
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, finalContent, 'utf8');
    }

    return {
        filePath,
        created: !existed,
        updatedKeys,
        addedKeys,
        gitignoreSafe: isEnvIgnoredByGit(options.cwd, options.envFile),
    };
}
