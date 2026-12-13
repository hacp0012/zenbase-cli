import readline from 'node:readline';

const supportsColor =
    Boolean(process.stdout.isTTY) &&
    process.env.NO_COLOR === undefined &&
    process.env.TERM !== 'dumb';

function wrap(code: string, text: string): string {
    if (!supportsColor) {
        return text;
    }

    return `\x1b[${code}m${text}\x1b[0m`;
}

export const ansi = {
    supportsColor,
    bold: (text: string): string => wrap('1', text),
    dim: (text: string): string => wrap('2', text),
    emerald: (text: string): string => wrap('38;5;42', text),
    green: (text: string): string => wrap('32', text),
    yellow: (text: string): string => wrap('33', text),
    red: (text: string): string => wrap('31', text),
    cyan: (text: string): string => wrap('36', text),
    gray: (text: string): string => wrap('90', text),
    bgEmerald: (text: string): string => wrap('48;5;29;97', text),
    hideCursor: '\x1b[?25l',
    showCursor: '\x1b[?25h',
};

export class PromptCancelledError extends Error {
    constructor() {
        super('Operation cancelled by user.');
        this.name = 'PromptCancelledError';
    }
}

export interface ChoiceOption<T extends string = string> {
    value: T;
    label: string;
    hint?: string;
    badge?: string;
    selected?: boolean;
}

function canUseRawMode(): boolean {
    return (
        Boolean(process.stdin.isTTY) &&
        Boolean(process.stdout.isTTY) &&
        typeof process.stdin.setRawMode === 'function'
    );
}

function clearLines(count: number): void {
    if (count <= 0) {
        return;
    }

    process.stdout.write(`\x1b[${count}A\x1b[J`);
}

export function printBanner(version: string, quiet = false): void {
    if (quiet) {
        return;
    }

    console.log('');
    console.log(
        `  ${ansi.bgEmerald(' ZB ')}  ${ansi.bold(ansi.emerald('Zenbase CLI'))} ${ansi.dim(`v${version}`)}`,
    );
    console.log(
        `  ${ansi.dim('One-step setup: Account · Keys · SDK · AI Skills · MCP Server')}`,
    );
    console.log(`  ${ansi.dim('────────────────────────────────────────────────────────────')}`);
    console.log('');
}

export function logInfo(message: string, quiet = false): void {
    if (!quiet) {
        console.log(`  ${ansi.cyan('ℹ')} ${message}`);
    }
}

export function logSuccess(message: string, quiet = false): void {
    if (!quiet) {
        console.log(`  ${ansi.emerald('✔')} ${message}`);
    }
}

export function logWarn(message: string, quiet = false): void {
    if (!quiet) {
        console.log(`  ${ansi.yellow('⚠')} ${ansi.yellow(message)}`);
    }
}

export function logError(message: string): void {
    console.error(`  ${ansi.red('✖')} ${ansi.red(message)}`);
}

export function logStep(step: string, title: string, quiet = false): void {
    if (!quiet) {
        console.log('');
        console.log(`  ${ansi.bold(ansi.emerald(`[${step}]`))} ${ansi.bold(title)}`);
    }
}

async function askLine(question: string): Promise<string> {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });

    return await new Promise<string>((resolve, reject) => {
        const onSigInt = (): void => {
            rl.close();
            reject(new PromptCancelledError());
        };

        rl.once('SIGINT', onSigInt);
        rl.question(question, (answer) => {
            rl.removeListener('SIGINT', onSigInt);
            rl.close();
            resolve(answer);
        });
    });
}

export async function inputPrompt(options: {
    message: string;
    defaultValue?: string;
    validate?: (value: string) => string | null;
}): Promise<string> {
    const suffix = options.defaultValue ? ansi.dim(` (${options.defaultValue})`) : '';

    while (true) {
        const raw = (
            await askLine(`  ${ansi.bold(ansi.emerald('?'))} ${options.message}${suffix}: `)
        ).trim();
        const resolved = raw === '' ? (options.defaultValue ?? '') : raw;

        if (options.validate) {
            const err = options.validate(resolved);
            if (err) {
                logWarn(err);
                continue;
            }
        }

        return resolved;
    }
}

export async function confirmPrompt(options: {
    message: string;
    defaultValue?: boolean;
}): Promise<boolean> {
    const def = options.defaultValue ?? true;

    if (!canUseRawMode()) {
        const hint = def ? ansi.dim('(Y/n)') : ansi.dim('(y/N)');
        const raw = (
            await askLine(`  ${ansi.bold(ansi.emerald('?'))} ${options.message} ${hint}: `)
        )
            .trim()
            .toLowerCase();

        if (raw === '') {
            return def;
        }

        return raw === 'y' || raw === 'yes';
    }

    return await new Promise<boolean>((resolve, reject) => {
        let value = def;
        let renderedLines = 0;

        const render = (finalized = false): void => {
            clearLines(renderedLines);

            if (finalized) {
                const label = value ? ansi.emerald('Yes') : ansi.dim('No');
                process.stdout.write(
                    `  ${ansi.emerald('✔')} ${ansi.bold(options.message)} ${label}\n`,
                );
                renderedLines = 0;
                return;
            }

            const yesBtn = value ? ansi.bgEmerald(' Yes ') : ansi.dim(' Yes ');
            const noBtn = !value ? ansi.bgEmerald(' No ') : ansi.dim(' No ');
            const line = `  ${ansi.emerald('?')} ${ansi.bold(options.message)}  ${yesBtn} ${ansi.dim('/')} ${noBtn}  ${ansi.dim('(←/→ toggle, Enter confirm)')}`;
            process.stdout.write(`${line}\n`);
            renderedLines = 1;
        };

        readline.emitKeypressEvents(process.stdin);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdout.write(ansi.hideCursor);

        const cleanup = (): void => {
            process.stdin.removeListener('keypress', onKeypress);
            try {
                process.stdin.setRawMode(false);
            } catch {
                // Ignore if already restored
            }
            process.stdin.pause();
            process.stdout.write(ansi.showCursor);
        };

        const onKeypress = (_str: string, key: readline.Key): void => {
            if (!key) {
                return;
            }

            if ((key.ctrl && key.name === 'c') || key.name === 'escape') {
                clearLines(renderedLines);
                cleanup();
                reject(new PromptCancelledError());
                return;
            }

            if (
                key.name === 'left' ||
                key.name === 'right' ||
                key.name === 'tab' ||
                key.name === 'space'
            ) {
                value = !value;
                render(false);
                return;
            }

            if (key.name === 'y') {
                value = true;
                render(true);
                cleanup();
                resolve(true);
                return;
            }

            if (key.name === 'n') {
                value = false;
                render(true);
                cleanup();
                resolve(false);
                return;
            }

            if (key.name === 'return' || key.name === 'enter') {
                render(true);
                cleanup();
                resolve(value);
            }
        };

        process.stdin.on('keypress', onKeypress);
        render(false);
    });
}

export async function selectPrompt<T extends string>(options: {
    message: string;
    choices: ChoiceOption<T>[];
    defaultIndex?: number;
}): Promise<T> {
    if (options.choices.length === 0) {
        throw new Error('No choices available.');
    }

    const defaultIdx = Math.min(
        Math.max(options.defaultIndex ?? 0, 0),
        options.choices.length - 1,
    );

    if (!canUseRawMode()) {
        console.log(`\n  ${ansi.bold(ansi.emerald('?'))} ${ansi.bold(options.message)}`);
        options.choices.forEach((choice, idx) => {
            const marker = idx === defaultIdx ? ansi.emerald(' (default)') : '';
            const hint = choice.hint ? ansi.dim(` — ${choice.hint}`) : '';
            console.log(`    ${ansi.cyan(`${idx + 1}.`)} ${choice.label}${marker}${hint}`);
        });

        while (true) {
            const raw = (
                await askLine(
                    ansi.dim(
                        `    Choice [1-${options.choices.length}] (default ${defaultIdx + 1}): `,
                    ),
                )
            ).trim();

            if (raw === '') {
                return options.choices[defaultIdx]!.value;
            }

            const num = Number.parseInt(raw, 10);
            if (!Number.isNaN(num) && num >= 1 && num <= options.choices.length) {
                return options.choices[num - 1]!.value;
            }

            const byValue = options.choices.find(
                (c) => c.value.toLowerCase() === raw.toLowerCase(),
            );
            if (byValue) {
                return byValue.value;
            }

            logWarn(
                `Invalid choice: please enter a number between 1 and ${options.choices.length}.`,
            );
        }
    }

    return await new Promise<T>((resolve, reject) => {
        let cursor = defaultIdx;
        let renderedLines = 0;

        const render = (finalized = false): void => {
            clearLines(renderedLines);

            if (finalized) {
                const chosen = options.choices[cursor]!;
                process.stdout.write(
                    `  ${ansi.emerald('✔')} ${ansi.bold(options.message)} ${ansi.cyan(chosen.label)}\n`,
                );
                renderedLines = 0;
                return;
            }

            const lines: string[] = [];
            lines.push(
                `  ${ansi.emerald('?')} ${ansi.bold(options.message)} ${ansi.dim('(↑/↓ navigate, Enter confirm)')}`,
            );

            options.choices.forEach((choice, idx) => {
                const isActive = idx === cursor;
                const pointer = isActive ? ansi.emerald('❯') : ' ';
                const label = isActive ? ansi.bold(ansi.cyan(choice.label)) : choice.label;
                const badge = choice.badge ? ` ${choice.badge}` : '';
                lines.push(`    ${pointer} ${label}${badge}`);
                if (choice.hint) {
                    lines.push(`        ${ansi.dim(choice.hint)}`);
                }
            });

            process.stdout.write(`${lines.join('\n')}\n`);
            renderedLines = lines.length;
        };

        readline.emitKeypressEvents(process.stdin);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdout.write(ansi.hideCursor);

        const cleanup = (): void => {
            process.stdin.removeListener('keypress', onKeypress);
            try {
                process.stdin.setRawMode(false);
            } catch {
                // Ignore if already restored
            }
            process.stdin.pause();
            process.stdout.write(ansi.showCursor);
        };

        const onKeypress = (_str: string, key: readline.Key): void => {
            if (!key) {
                return;
            }

            if ((key.ctrl && key.name === 'c') || key.name === 'escape') {
                clearLines(renderedLines);
                cleanup();
                reject(new PromptCancelledError());
                return;
            }

            if (key.name === 'up' || key.name === 'k') {
                cursor = (cursor - 1 + options.choices.length) % options.choices.length;
                render(false);
                return;
            }

            if (key.name === 'down' || key.name === 'j') {
                cursor = (cursor + 1) % options.choices.length;
                render(false);
                return;
            }

            if (key.name === 'return' || key.name === 'enter') {
                render(true);
                cleanup();
                resolve(options.choices[cursor]!.value);
            }
        };

        process.stdin.on('keypress', onKeypress);
        render(false);
    });
}

export async function multiSelectPrompt<T extends string>(options: {
    message: string;
    choices: ChoiceOption<T>[];
    minSelected?: number;
}): Promise<T[]> {
    if (options.choices.length === 0) {
        return [];
    }

    const minSelected = options.minSelected ?? 0;
    const selectedSet = new Set<number>();
    options.choices.forEach((choice, idx) => {
        if (choice.selected) {
            selectedSet.add(idx);
        }
    });

    if (!canUseRawMode()) {
        const defaultSelected = [...selectedSet].sort((a, b) => a - b).map((i) => i + 1);
        console.log(`\n  ${ansi.bold(ansi.emerald('?'))} ${ansi.bold(options.message)}`);
        options.choices.forEach((choice, idx) => {
            const box = selectedSet.has(idx) ? ansi.emerald('[x]') : ansi.dim('[ ]');
            const hint = choice.hint ? ansi.dim(` — ${choice.hint}`) : '';
            console.log(`    ${ansi.cyan(`${idx + 1}.`)} ${box} ${choice.label}${hint}`);
        });

        const defDisplay = defaultSelected.length > 0 ? defaultSelected.join(',') : 'none';
        const raw = (
            await askLine(
                ansi.dim(
                    `    Comma-separated numbers, "all" or "none" (default: ${defDisplay}): `,
                ),
            )
        )
            .trim()
            .toLowerCase();

        if (raw === '') {
            return [...selectedSet]
                .sort((a, b) => a - b)
                .map((idx) => options.choices[idx]!.value);
        }

        if (raw === 'none' || raw === '0') {
            return [];
        }

        if (raw === 'all' || raw === '*') {
            return options.choices.map((c) => c.value);
        }

        const picked = new Set<T>();
        for (const part of raw.split(/[,\s]+/)) {
            if (!part) {
                continue;
            }

            const num = Number.parseInt(part, 10);
            if (!Number.isNaN(num) && num >= 1 && num <= options.choices.length) {
                picked.add(options.choices[num - 1]!.value);
                continue;
            }

            const byValue = options.choices.find((c) => c.value.toLowerCase() === part);
            if (byValue) {
                picked.add(byValue.value);
            }
        }

        return Array.from(picked);
    }

    return await new Promise<T[]>((resolve, reject) => {
        let cursor = 0;
        let renderedLines = 0;
        let warningMsg = '';

        const render = (finalized = false): void => {
            clearLines(renderedLines);

            if (finalized) {
                const chosenLabels = [...selectedSet]
                    .sort((a, b) => a - b)
                    .map((idx) => options.choices[idx]!.label);
                const summary =
                    chosenLabels.length > 0
                        ? ansi.cyan(chosenLabels.join(', '))
                        : ansi.dim('none');
                process.stdout.write(
                    `  ${ansi.emerald('✔')} ${ansi.bold(options.message)} ${summary}\n`,
                );
                renderedLines = 0;
                return;
            }

            const lines: string[] = [];
            lines.push(
                `  ${ansi.emerald('?')} ${ansi.bold(options.message)} ${ansi.dim('(↑/↓ navigate, Space toggle, a all, Enter confirm)')}`,
            );

            options.choices.forEach((choice, idx) => {
                const isActive = idx === cursor;
                const isSelected = selectedSet.has(idx);
                const pointer = isActive ? ansi.emerald('❯') : ' ';
                const box = isSelected ? ansi.emerald('◉') : ansi.dim('◯');
                const label = isActive ? ansi.bold(ansi.cyan(choice.label)) : choice.label;
                const badge = choice.badge ? ` ${choice.badge}` : '';
                lines.push(`    ${pointer} ${box} ${label}${badge}`);
                if (choice.hint) {
                    lines.push(`        ${ansi.dim(choice.hint)}`);
                }
            });

            if (warningMsg) {
                lines.push(`    ${ansi.yellow(`⚠ ${warningMsg}`)}`);
            }

            process.stdout.write(`${lines.join('\n')}\n`);
            renderedLines = lines.length;
        };

        readline.emitKeypressEvents(process.stdin);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdout.write(ansi.hideCursor);

        const cleanup = (): void => {
            process.stdin.removeListener('keypress', onKeypress);
            try {
                process.stdin.setRawMode(false);
            } catch {
                // Ignore if already restored
            }
            process.stdin.pause();
            process.stdout.write(ansi.showCursor);
        };

        const onKeypress = (_str: string, key: readline.Key): void => {
            if (!key) {
                return;
            }

            if ((key.ctrl && key.name === 'c') || key.name === 'escape') {
                clearLines(renderedLines);
                cleanup();
                reject(new PromptCancelledError());
                return;
            }

            if (key.name === 'up' || key.name === 'k') {
                cursor = (cursor - 1 + options.choices.length) % options.choices.length;
                warningMsg = '';
                render(false);
                return;
            }

            if (key.name === 'down' || key.name === 'j') {
                cursor = (cursor + 1) % options.choices.length;
                warningMsg = '';
                render(false);
                return;
            }

            if (key.name === 'space') {
                if (selectedSet.has(cursor)) {
                    selectedSet.delete(cursor);
                } else {
                    selectedSet.add(cursor);
                }
                warningMsg = '';
                render(false);
                return;
            }

            if (key.name === 'a') {
                if (selectedSet.size === options.choices.length) {
                    selectedSet.clear();
                } else {
                    options.choices.forEach((_c, idx) => selectedSet.add(idx));
                }
                warningMsg = '';
                render(false);
                return;
            }

            if (key.name === 'return' || key.name === 'enter') {
                if (selectedSet.size < minSelected) {
                    warningMsg = `Please select at least ${minSelected} item(s) with Space.`;
                    render(false);
                    return;
                }

                render(true);
                cleanup();
                const values = [...selectedSet]
                    .sort((a, b) => a - b)
                    .map((idx) => options.choices[idx]!.value);
                resolve(values);
            }
        };

        process.stdin.on('keypress', onKeypress);
        render(false);
    });
}
