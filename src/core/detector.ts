import fs from 'node:fs';
import path from 'node:path';
import type {
    BuiltinAgentId,
    DetectedProject,
    PackageManager,
    ProjectStack,
} from '../types.js';

interface PackageJsonShape {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
    scripts?: Record<string, string>;
}

function readPackageJson(cwd: string): PackageJsonShape | null {
    const filePath = path.join(cwd, 'package.json');
    if (!fs.existsSync(filePath)) {
        return null;
    }

    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8')) as PackageJsonShape;
    } catch {
        return null;
    }
}

function detectPackageManager(cwd: string, stack: ProjectStack, isNode: boolean): PackageManager {
    if (stack === 'flutter') {
        return 'flutter';
    }

    if (stack === 'php' && !isNode) {
        return 'composer';
    }

    if (!isNode) {
        return 'none';
    }

    if (fs.existsSync(path.join(cwd, 'pnpm-lock.yaml'))) {
        return 'pnpm';
    }
    if (fs.existsSync(path.join(cwd, 'yarn.lock'))) {
        return 'yarn';
    }
    if (fs.existsSync(path.join(cwd, 'bun.lockb')) || fs.existsSync(path.join(cwd, 'bun.lock'))) {
        return 'bun';
    }

    return 'npm';
}

export function detectExistingAgents(cwd: string): BuiltinAgentId[] {
    const found: BuiltinAgentId[] = [];
    const checks: Array<[BuiltinAgentId, string[]]> = [
        ['antigravity', ['.agents', '.agents/skills', '.agents/mcp_config.json']],
        ['cursor', ['.cursor', '.cursor/skills', '.cursor/mcp.json']],
        ['claude', ['.claude', '.claude/skills', '.mcp.json', 'CLAUDE.md']],
        ['vscode', ['.vscode', '.vscode/mcp.json']],
        ['windsurf', ['.windsurf', '.windsurf/skills']],
        ['codex', ['.codex', '.codex/skills']],
        ['copilot', ['.github/skills', '.github/copilot-instructions.md']],
    ];

    for (const [id, candidates] of checks) {
        if (candidates.some((rel) => fs.existsSync(path.join(cwd, rel)))) {
            found.push(id);
        }
    }

    return found;
}

export function detectProject(cwd: string): DetectedProject {
    const resolvedCwd = path.resolve(cwd);
    const pkg = readPackageJson(resolvedCwd);
    const allDeps = {
        ...(pkg?.dependencies ?? {}),
        ...(pkg?.devDependencies ?? {}),
    };
    const isNodeProject = pkg !== null;

    let stack: ProjectStack = 'unknown';
    let stackLabel = 'Generic project';
    let isFrontendOnly = false;
    let envFile = '.env';
    let envPrefix = 'ZENBASE_';
    let devOrigin: string | null = null;
    let hasZenbaseSdk = Boolean(allDeps['@hacp0012/zenbase-sdk']);

    const pubspecPath = path.join(resolvedCwd, 'pubspec.yaml');
    const composerPath = path.join(resolvedCwd, 'composer.json');

    if (fs.existsSync(pubspecPath)) {
        stack = 'flutter';
        stackLabel = 'Flutter / Dart';
        isFrontendOnly = true;
        envFile = '.env';
        envPrefix = 'ZENBASE_';
        devOrigin = null;
        try {
            const pubspec = fs.readFileSync(pubspecPath, 'utf8');
            hasZenbaseSdk = /^\s*zenbase_sdk\s*:/m.test(pubspec);
        } catch {
            hasZenbaseSdk = false;
        }
    } else if (allDeps.next) {
        stack = 'nextjs';
        stackLabel = 'Next.js';
        isFrontendOnly = false;
        envFile = '.env.local';
        envPrefix = 'NEXT_PUBLIC_ZENBASE_';
        devOrigin = 'http://localhost:3000';
    } else if (allDeps.nuxt) {
        stack = 'nuxt';
        stackLabel = 'Nuxt';
        isFrontendOnly = false;
        envFile = '.env';
        envPrefix = 'NUXT_PUBLIC_ZENBASE_';
        devOrigin = 'http://localhost:3000';
    } else if (allDeps.astro) {
        stack = 'astro';
        stackLabel = 'Astro';
        isFrontendOnly = false;
        envFile = '.env';
        envPrefix = 'PUBLIC_ZENBASE_';
        devOrigin = 'http://localhost:4321';
    } else if (
        allDeps.vite ||
        fs.existsSync(path.join(resolvedCwd, 'vite.config.ts')) ||
        fs.existsSync(path.join(resolvedCwd, 'vite.config.js'))
    ) {
        stack = 'vite';
        stackLabel = allDeps.react
            ? 'Vite + React'
            : allDeps.vue
              ? 'Vite + Vue'
              : allDeps.svelte
                ? 'Vite + Svelte'
                : 'Vite';
        isFrontendOnly = !fs.existsSync(composerPath);
        envFile = '.env.local';
        envPrefix = 'VITE_ZENBASE_';
        devOrigin = 'http://localhost:5173';
    } else if (fs.existsSync(composerPath)) {
        stack = 'php';
        stackLabel = 'PHP / Laravel';
        isFrontendOnly = false;
        envFile = '.env';
        envPrefix = 'ZENBASE_';
        devOrigin = 'http://localhost:8000';
    } else if (isNodeProject) {
        stack = 'node';
        stackLabel = 'Node.js / TypeScript';
        isFrontendOnly = false;
        envFile = '.env';
        envPrefix = 'ZENBASE_';
        devOrigin = 'http://localhost:3000';
    }

    const packageManager = detectPackageManager(resolvedCwd, stack, isNodeProject);
    const detectedAgents = detectExistingAgents(resolvedCwd);
    const hasGitignore = fs.existsSync(path.join(resolvedCwd, '.gitignore'));

    return {
        cwd: resolvedCwd,
        stack,
        stackLabel,
        isFrontendOnly,
        packageManager,
        envFile,
        envPrefix,
        devOrigin,
        hasGitignore,
        detectedAgents,
        hasZenbaseSdk,
        isNodeProject,
    };
}
