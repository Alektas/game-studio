import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import type { GateReport } from './gate.ts';
import { codeHash } from './hash.ts';

function git(gameDir: string, args: string[]): { ok: boolean; out: string } {
  const run = spawnSync('git', args, { cwd: gameDir, encoding: 'utf8' });
  return { ok: run.status === 0, out: `${run.stdout ?? ''}${run.stderr ?? ''}`.trim() };
}

function must(gameDir: string, args: string[]): string {
  const run = git(gameDir, args);
  if (!run.ok) throw new Error(`git ${args.join(' ')}\n${run.out}`);
  return run.out;
}

function dirty(gameDir: string): boolean {
  return must(gameDir, ['status', '--porcelain', '--', '.']).length > 0;
}

/** Коммитит только папку игры: соседние игры и набор инструментов в коммит не попадают. */
function commitGame(gameDir: string, message: string): string {
  must(gameDir, ['add', '-A', '--', '.']);
  must(gameDir, ['commit', '-q', '-m', message, '--', '.']);
  return must(gameDir, ['rev-parse', '--short', 'HEAD']);
}

/**
 * Игра в подпапке общего репозитория получает в заголовке коммита пометку `[папка]`: по ней коммиты игр
 * отличают друг от друга. Проект, который занимает репозиторий целиком, пишет заголовок без пометки.
 */
function title(gameDir: string, text: string): string {
  const inSubfolder = must(gameDir, ['rev-parse', '--show-prefix']) !== '';
  return inSubfolder ? `[${basename(gameDir)}] ${text}` : text;
}

function stamp(): string {
  // Шведская локаль даёт местное время в виде «2026-12-06 14:52:48».
  return new Date().toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-');
}

/** Рабочая точка перед задачей: к ней возвращает rollback. */
export function checkpoint(gameDir: string, message: string): string {
  const slug = basename(gameDir);
  const lines: string[] = [];
  if (dirty(gameDir)) {
    lines.push(`Коммит ${commitGame(gameDir, title(gameDir, `чекпойнт: ${message}`))}.`);
  } else {
    lines.push('Изменений нет, метка ставится на текущий коммит.');
  }
  const tag = `cp/${slug}/${stamp()}`;
  must(gameDir, ['tag', tag]);
  lines.push(`Метка ${tag}.`);
  return lines.join('\n');
}

/** Сдача задачи: коммит проходит только с зелёным шлюзом ровно для этого кода. */
export function done(gameDir: string, message: string): string {
  const reportFile = join(gameDir, 'captures', 'latest', 'report.json');
  if (!existsSync(reportFile)) {
    throw new Error('Шлюз не запускался: сначала `pnpm gate`.');
  }
  const report = JSON.parse(readFileSync(reportFile, 'utf8')) as GateReport;
  if (!report.ok) {
    throw new Error('Последний прогон шлюза не пройден: причины в captures/latest/report.md.');
  }
  if (report.hash !== codeHash(gameDir)) {
    throw new Error('Код игры или набора инструментов менялся после прогона шлюза: нужен новый `pnpm gate`.');
  }
  if (!dirty(gameDir)) return 'Изменений нет, коммитить нечего.';
  // Строка о шлюзе встаёт сразу после первого абзаца: подписи вроде Co-Authored-By остаются последними.
  const [head, ...rest] = message.split(/\n\s*\n/);
  const text = [title(gameDir, head ?? ''), `Шлюз пройден, код ${report.hash.slice(0, 12)}.`, ...rest].join('\n\n');
  const hash = commitGame(gameDir, text);
  return `Коммит ${hash}: шлюз пройден для этого кода.`;
}

function lastCheckpoint(gameDir: string): string {
  const slug = basename(gameDir);
  // Сортировка по имени, а не по дате: у двух меток на одном коммите дата общая, а время в имени разное.
  const tags = must(gameDir, ['tag', '--list', `cp/${slug}/*`, '--sort=-refname']);
  const tag = tags.split('\n')[0];
  if (!tag) throw new Error('У игры нет ни одного чекпойнта: `pnpm checkpoint "<что сохранено>"`.');
  return tag;
}

/** Папка заданий переживает откат: в файле задания записано, какой подход не сработал. */
const SCOPE = ['--', '.', ':(exclude)tasks'];

/** Возвращает папку игры к последнему чекпойнту. История коммитов не переписывается. */
export function rollback(gameDir: string, confirmed: boolean): string {
  const tag = lastCheckpoint(gameDir);
  const changed = must(gameDir, ['diff', '--stat', tag, ...SCOPE]);
  const untracked = must(gameDir, ['ls-files', '--others', '--exclude-standard', ...SCOPE]);
  const lost = [changed || 'Отслеживаемые файлы не менялись.', untracked ? `Новые файлы:\n${untracked}` : '']
    .filter(Boolean)
    .join('\n');
  if (!confirmed) {
    return `Откат к ${tag} отменит:\n${lost}\n\nВыполнить: pnpm rollback --yes`;
  }
  must(gameDir, ['restore', `--source=${tag}`, '--staged', '--worktree', ...SCOPE]);
  must(gameDir, ['clean', '-fdq', ...SCOPE]);
  return `Папка игры возвращена к ${tag}, папка tasks/ не тронута. Отменено:\n${lost}`;
}
