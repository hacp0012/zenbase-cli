import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliSkillItem, SkillAgentId } from '../types.js';

export interface SkillAgentTarget {
    id: SkillAgentId;
    label: string;
    projectDir: string;
    globalDir: string;
}

export const SKILL_AGENT_TARGETS: Record<SkillAgentId, SkillAgentTarget> = {
    antigravity: {
        id: 'antigravity',
        label: 'Antigravity',
        projectDir: '.agents/skills',
        globalDir: '.gemini/antigravity/skills',
    },
    cursor: {
        id: 'cursor',
        label: 'Cursor',
        projectDir: '.cursor/skills',
        globalDir: '.cursor/skills',
    },
    claude: {
        id: 'claude',
        label: 'Claude Code',
        projectDir: '.claude/skills',
        globalDir: '.claude/skills',
    },
    windsurf: {
        id: 'windsurf',
        label: 'Windsurf',
        projectDir: '.windsurf/skills',
        globalDir: '.codeium/windsurf/skills',
    },
    codex: {
        id: 'codex',
        label: 'OpenAI Codex',
        projectDir: '.codex/skills',
        globalDir: '.codex/skills',
    },
    copilot: {
        id: 'copilot',
        label: 'GitHub Copilot',
        projectDir: '.github/skills',
        globalDir: '.copilot/skills',
    },
};

export interface SkillActionResult {
    agent: SkillAgentId;
    slug: string;
    targetPath: string;
    status: 'installed' | 'updated' | 'up-to-date' | 'removed' | 'not-found';
}

export function getBundledSkillsDir(): string {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const bundled = path.resolve(__dirname, '..', '..', 'skills');
    if (fs.existsSync(bundled)) {
        return bundled;
    }

    return path.resolve(__dirname, '..', '..', '..', '..', 'resources', 'skills');
}

export function loadBundledSkills(): CliSkillItem[] {
    const dir = getBundledSkillsDir();
    if (!fs.existsSync(dir)) {
        return [];
    }

    const items: CliSkillItem[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
            continue;
        }

        const skillFile = path.join(dir, entry.name, 'SKILL.md');
        if (!fs.existsSync(skillFile)) {
            continue;
        }

        const content = fs.readFileSync(skillFile, 'utf8');
        const descMatch = content.match(/^description:\s*["']?(.+?)["']?$/m);

        items.push({
            slug: entry.name,
            title: entry.name,
            description: descMatch?.[1]?.trim() ?? 'Zenbase Agent Skill',
            target_path: `.agents/skills/${entry.name}/SKILL.md`,
            sha256: crypto.createHash('sha256').update(content).digest('hex'),
            content,
        });
    }

    return items.sort((a, b) => a.slug.localeCompare(b.slug));
}

export function resolveSkillAgentDir(
    agent: SkillAgentId,
    cwd: string,
    scope: 'project' | 'global',
): string {
    const target = SKILL_AGENT_TARGETS[agent];
    return scope === 'global'
        ? path.join(os.homedir(), target.globalDir)
        : path.join(path.resolve(cwd), target.projectDir);
}

export function installSkillsForAgents(options: {
    cwd: string;
    scope: 'project' | 'global';
    agents: SkillAgentId[];
    skills: CliSkillItem[];
    dryRun?: boolean;
}): SkillActionResult[] {
    const results: SkillActionResult[] = [];

    for (const agent of options.agents) {
        const baseDir = resolveSkillAgentDir(agent, options.cwd, options.scope);

        for (const skill of options.skills) {
            const skillDir = path.join(baseDir, skill.slug);
            const targetFile = path.join(skillDir, 'SKILL.md');

            if (fs.existsSync(targetFile)) {
                const current = fs.readFileSync(targetFile, 'utf8');
                const currentHash = crypto.createHash('sha256').update(current).digest('hex');
                if (currentHash === skill.sha256) {
                    results.push({
                        agent,
                        slug: skill.slug,
                        targetPath: targetFile,
                        status: 'up-to-date',
                    });
                    continue;
                }

                if (!options.dryRun) {
                    fs.writeFileSync(targetFile, skill.content, 'utf8');
                }
                results.push({
                    agent,
                    slug: skill.slug,
                    targetPath: targetFile,
                    status: 'updated',
                });
                continue;
            }

            if (!options.dryRun) {
                fs.mkdirSync(skillDir, { recursive: true });
                fs.writeFileSync(targetFile, skill.content, 'utf8');
            }
            results.push({
                agent,
                slug: skill.slug,
                targetPath: targetFile,
                status: 'installed',
            });
        }
    }

    return results;
}

export function inspectSkillsStatus(options: {
    cwd: string;
    scope: 'project' | 'global';
    agents: SkillAgentId[];
    catalog: CliSkillItem[];
}): Array<{
    agent: SkillAgentId;
    slug: string;
    targetPath: string;
    state: 'up-to-date' | 'outdated' | 'missing';
}> {
    const rows: Array<{
        agent: SkillAgentId;
        slug: string;
        targetPath: string;
        state: 'up-to-date' | 'outdated' | 'missing';
    }> = [];

    for (const agent of options.agents) {
        const baseDir = resolveSkillAgentDir(agent, options.cwd, options.scope);
        for (const skill of options.catalog) {
            const targetPath = path.join(baseDir, skill.slug, 'SKILL.md');
            if (!fs.existsSync(targetPath)) {
                rows.push({ agent, slug: skill.slug, targetPath, state: 'missing' });
                continue;
            }

            const existingHash = crypto
                .createHash('sha256')
                .update(fs.readFileSync(targetPath, 'utf8'))
                .digest('hex');
            rows.push({
                agent,
                slug: skill.slug,
                targetPath,
                state: existingHash === skill.sha256 ? 'up-to-date' : 'outdated',
            });
        }
    }

    return rows;
}

export function uninstallSkillsForAgents(options: {
    cwd: string;
    scope: 'project' | 'global';
    agents: SkillAgentId[];
    slugs: string[];
    dryRun?: boolean;
}): SkillActionResult[] {
    const results: SkillActionResult[] = [];

    for (const agent of options.agents) {
        const baseDir = resolveSkillAgentDir(agent, options.cwd, options.scope);
        for (const slug of options.slugs) {
            const skillDir = path.join(baseDir, slug);
            if (!fs.existsSync(skillDir)) {
                results.push({
                    agent,
                    slug,
                    targetPath: skillDir,
                    status: 'not-found',
                });
                continue;
            }

            if (!options.dryRun) {
                fs.rmSync(skillDir, { recursive: true, force: true });
            }
            results.push({
                agent,
                slug,
                targetPath: skillDir,
                status: 'removed',
            });
        }
    }

    return results;
}
