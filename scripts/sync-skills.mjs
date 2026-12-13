import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pkgRoot = path.resolve(__dirname, '..');
const targetSkillsDir = path.join(pkgRoot, 'skills');
const repoSkillsDir = path.resolve(pkgRoot, '..', '..', 'resources', 'skills');

if (!fs.existsSync(repoSkillsDir)) {
    if (fs.existsSync(targetSkillsDir)) {
        console.log('[zenbase-cli] Using existing skills/ directory.');
        process.exit(0);
    }

    console.warn(`[zenbase-cli] Source directory not found (${repoSkillsDir}), creating an empty skills/ directory.`);
    fs.mkdirSync(targetSkillsDir, { recursive: true });
    process.exit(0);
}

fs.rmSync(targetSkillsDir, { recursive: true, force: true });
fs.mkdirSync(targetSkillsDir, { recursive: true });

let count = 0;
for (const entry of fs.readdirSync(repoSkillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
        continue;
    }

    const sourceSkill = path.join(repoSkillsDir, entry.name);
    if (!fs.existsSync(path.join(sourceSkill, 'SKILL.md'))) {
        continue;
    }

    fs.cpSync(sourceSkill, path.join(targetSkillsDir, entry.name), { recursive: true });
    count += 1;
}

console.log(`[zenbase-cli] Synced ${count} Agent Skill(s) from resources/skills/.`);
