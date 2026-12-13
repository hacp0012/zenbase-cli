import type { CliSkillItem, GlobalCliFlags, SkillAgentId } from '../types.js';
import { ZenbaseCliClient } from '../core/api-client.js';
import { getSession } from '../core/config-store.js';
import { detectProject } from '../core/detector.js';
import { readProjectConfig } from '../core/project-config.js';
import {
    inspectSkillsStatus,
    installSkillsForAgents,
    loadBundledSkills,
    SKILL_AGENT_TARGETS,
    uninstallSkillsForAgents,
} from '../core/skills-manager.js';
import {
    ansi,
    logInfo,
    logSuccess,
    logWarn,
    multiSelectPrompt,
} from '../core/ui.js';

export type SkillsSubcommand = 'install' | 'update' | 'status' | 'list' | 'uninstall';

export interface SkillsCommandOptions extends GlobalCliFlags {
    subcommand: SkillsSubcommand;
    agents?: SkillAgentId[];
    skills?: string[];
    scope?: 'project' | 'global';
    all?: boolean;
    offline?: boolean;
}

const ALL_SKILL_AGENTS: SkillAgentId[] = [
    'antigravity',
    'cursor',
    'claude',
    'windsurf',
    'codex',
    'copilot',
];

export function parseSkillAgentsList(raw?: string): SkillAgentId[] | undefined {
    if (!raw || raw.trim() === '') {
        return undefined;
    }

    const parts = raw
        .split(',')
        .map((p) => p.trim().toLowerCase())
        .filter(Boolean);

    if (parts.includes('all')) {
        return [...ALL_SKILL_AGENTS];
    }

    const valid = parts.filter((p): p is SkillAgentId =>
        ALL_SKILL_AGENTS.includes(p as SkillAgentId),
    );
    return valid.length > 0 ? Array.from(new Set(valid)) : undefined;
}

export async function resolveSkillCatalog(options: {
    endpoint?: string;
    profile?: string;
    offline?: boolean;
}): Promise<{ source: 'remote' | 'bundled'; skills: CliSkillItem[] }> {
    if (!options.offline) {
        const session = getSession(options.profile, options.endpoint);
        if (session) {
            try {
                const client = new ZenbaseCliClient(
                    options.endpoint ?? session.endpoint,
                    session,
                );
                const res = await client.listSkills();
                if (res.skills.length > 0) {
                    return { source: 'remote', skills: res.skills };
                }
            } catch {
                // Fall back silently to bundled skills if instance is unreachable.
            }
        }
    }

    return { source: 'bundled', skills: loadBundledSkills() };
}

export async function runSkillsCommand(options: SkillsCommandOptions): Promise<void> {
    const scope = options.scope ?? 'project';
    const project = detectProject(options.cwd);
    const projectConfig = readProjectConfig(project.cwd);

    const { source, skills: catalog } = await resolveSkillCatalog({
        endpoint: options.endpoint ?? projectConfig?.endpoint,
        profile: options.profile,
        offline: options.offline,
    });

    if (options.subcommand === 'list') {
        if (options.json) {
            console.log(
                JSON.stringify(
                    {
                        source,
                        skills: catalog.map(({ content: _c, ...meta }) => meta),
                    },
                    null,
                    2,
                ),
            );
            return;
        }

        logInfo(
            `Zenbase Agent Skills catalog (${source === 'remote' ? 'Zenbase instance' : 'bundled'}):`,
            options.quiet,
        );
        for (const skill of catalog) {
            console.log(`    • ${ansi.bold(skill.slug)} — ${ansi.dim(skill.description)}`);
        }
        return;
    }

    let selectedAgents: SkillAgentId[] = options.agents ?? [];
    if (selectedAgents.length === 0) {
        const detected = project.detectedAgents.filter((a): a is SkillAgentId =>
            ALL_SKILL_AGENTS.includes(a as SkillAgentId),
        );

        if (options.subcommand === 'status') {
            selectedAgents = detected.length > 0 ? detected : ALL_SKILL_AGENTS;
        } else if (options.yes) {
            selectedAgents = detected.length > 0 ? detected : ['antigravity', 'cursor'];
        } else {
            selectedAgents = await multiSelectPrompt<SkillAgentId>({
                message: 'Which AI assistants should receive Zenbase Agent Skills?',
                choices: ALL_SKILL_AGENTS.map((id) => ({
                    value: id,
                    label: SKILL_AGENT_TARGETS[id].label,
                    hint:
                        scope === 'global'
                            ? `~/${SKILL_AGENT_TARGETS[id].globalDir}`
                            : `./${SKILL_AGENT_TARGETS[id].projectDir}`,
                    selected:
                        detected.length > 0
                            ? detected.includes(id)
                            : id === 'antigravity' || id === 'cursor',
                })),
            });
        }
    }

    if (options.subcommand === 'status') {
        const rows = inspectSkillsStatus({
            cwd: project.cwd,
            scope,
            agents: selectedAgents,
            catalog,
        });

        if (options.json) {
            console.log(JSON.stringify({ source, scope, rows }, null, 2));
            return;
        }

        for (const agent of selectedAgents) {
            const agentRows = rows.filter((r) => r.agent === agent);
            console.log(`  ${ansi.bold(SKILL_AGENT_TARGETS[agent].label)}`);
            for (const row of agentRows) {
                const badge =
                    row.state === 'up-to-date'
                        ? ansi.emerald('up to date')
                        : row.state === 'outdated'
                          ? ansi.yellow('update available')
                          : ansi.dim('missing');
                console.log(`    • ${row.slug.padEnd(26)} ${badge}`);
            }
        }
        return;
    }

    let targetSkills = catalog;
    if (options.skills && options.skills.length > 0) {
        const filter = new Set(options.skills.map((s) => s.trim()));
        targetSkills = catalog.filter((s) => filter.has(s.slug));
    } else if (!options.all && !options.yes && options.subcommand !== 'update') {
        const picked = await multiSelectPrompt<string>({
            message: 'Select Zenbase skills',
            choices: catalog.map((s) => ({
                value: s.slug,
                label: s.slug,
                hint: s.description.slice(0, 72),
                selected: true,
            })),
        });
        const set = new Set(picked);
        targetSkills = catalog.filter((s) => set.has(s.slug));
    }

    if (options.subcommand === 'uninstall') {
        const results = uninstallSkillsForAgents({
            cwd: project.cwd,
            scope,
            agents: selectedAgents,
            slugs: targetSkills.map((s) => s.slug),
            dryRun: options.dryRun,
        });

        if (options.json) {
            console.log(JSON.stringify({ dryRun: options.dryRun, results }, null, 2));
            return;
        }

        const removed = results.filter((r) => r.status === 'removed').length;
        logSuccess(`Uninstalled ${removed} Zenbase skill(s).`, options.quiet);
        return;
    }

    const results = installSkillsForAgents({
        cwd: project.cwd,
        scope,
        agents: selectedAgents,
        skills: targetSkills,
        dryRun: options.dryRun,
    });

    if (options.json) {
        console.log(JSON.stringify({ source, dryRun: options.dryRun, results }, null, 2));
        return;
    }

    const installed = results.filter((r) => r.status === 'installed').length;
    const updated = results.filter((r) => r.status === 'updated').length;
    const upToDate = results.filter((r) => r.status === 'up-to-date').length;

    logSuccess(
        `Zenbase skills (${source}): ${installed} installed, ${updated} updated, ${upToDate} already up to date.`,
        options.quiet,
    );

    if (options.dryRun) {
        logWarn('Dry-run mode: no files were modified.', options.quiet);
    }
}
