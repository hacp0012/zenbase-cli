import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { DetectedProject } from '../types.js';

export interface SdkInstallResult {
    installed: boolean;
    command: string | null;
    helperFile: string | null;
    error?: string;
}

export function installProjectSdk(
    project: DetectedProject,
    options: { dryRun?: boolean } = {},
): SdkInstallResult {
    if (project.stack === 'flutter') {
        const pubspecPath = path.join(project.cwd, 'pubspec.yaml');
        if (!fs.existsSync(pubspecPath)) {
            return {
                installed: false,
                command: null,
                helperFile: null,
                error: 'pubspec.yaml not found.',
            };
        }

        const command = 'flutter pub add zenbase_sdk';
        if (options.dryRun) {
            return { installed: true, command, helperFile: null };
        }

        const res = spawnSync('flutter', ['pub', 'add', 'zenbase_sdk'], {
            cwd: project.cwd,
            stdio: 'pipe',
            shell: process.platform === 'win32',
        });

        if (res.status !== 0) {
            return {
                installed: false,
                command,
                helperFile: null,
                error: (res.stderr?.toString() || res.stdout?.toString() || 'flutter pub add failed').trim(),
            };
        }

        return { installed: true, command, helperFile: null };
    }

    if (!project.isNodeProject) {
        return { installed: false, command: null, helperFile: null };
    }

    const pm = project.packageManager === 'none' ? 'npm' : project.packageManager;
    const args =
        pm === 'npm'
            ? ['install', '@hacp0012/zenbase-sdk']
            : ['add', '@hacp0012/zenbase-sdk'];
    const command = `${pm} ${args.join(' ')}`;

    if (options.dryRun) {
        return { installed: true, command, helperFile: null };
    }

    const res = spawnSync(pm, args, {
        cwd: project.cwd,
        stdio: 'pipe',
        shell: process.platform === 'win32',
    });

    if (res.status !== 0) {
        return {
            installed: false,
            command,
            helperFile: null,
            error: (res.stderr?.toString() || res.stdout?.toString() || `${command} failed`).trim(),
        };
    }

    return { installed: true, command, helperFile: null };
}

export function writeStarterClientFile(
    project: DetectedProject,
    options: { dryRun?: boolean } = {},
): string | null {
    if (project.stack === 'flutter') {
        const target = path.join(project.cwd, 'lib', 'services', 'zenbase.dart');
        if (fs.existsSync(target)) {
            return null;
        }

        const content = `import 'package:zenbase_sdk/zenbase_sdk.dart';

final zb = Zenbase(
  ZenbaseConfig(
    endpoint: const String.fromEnvironment('ZENBASE_ENDPOINT'),
    apiKey: const String.fromEnvironment('ZENBASE_PUBLIC_KEY'),
  ),
);
`;

        if (!options.dryRun) {
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, content, 'utf8');
        }
        return target;
    }

    if (!project.isNodeProject) {
        return null;
    }

    const usesTs =
        fs.existsSync(path.join(project.cwd, 'tsconfig.json')) ||
        fs.existsSync(path.join(project.cwd, 'src', 'main.tsx')) ||
        fs.existsSync(path.join(project.cwd, 'src', 'app.tsx'));
    const ext = usesTs ? 'ts' : 'js';
    const baseDir = fs.existsSync(path.join(project.cwd, 'src'))
        ? path.join(project.cwd, 'src', 'lib')
        : path.join(project.cwd, 'lib');
    const target = path.join(baseDir, `zenbase.${ext}`);

    if (fs.existsSync(target)) {
        return null;
    }

    const endpointExpr =
        project.stack === 'vite'
            ? `import.meta.env.${project.envPrefix}ENDPOINT`
            : `process.env.${project.envPrefix}ENDPOINT`;
    const keyExpr =
        project.stack === 'vite'
            ? `import.meta.env.${project.envPrefix}PUBLIC_KEY`
            : `process.env.${project.envPrefix}PUBLIC_KEY`;

    const content = `import { Zenbase } from '@hacp0012/zenbase-sdk';

export const zb = new Zenbase({
    endpoint: ${endpointExpr}${usesTs ? ' as string' : ''},
    apiKey: ${keyExpr}${usesTs ? ' as string' : ''},
});
`;

    if (!options.dryRun) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
    }

    return target;
}
