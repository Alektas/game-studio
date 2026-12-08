#!/usr/bin/env node
// Создаёт игру из шаблона: node tools/new-game.mjs <slug> "<Название>"
// После копирования ставит зависимости и прогоняет шлюз: новая игра стартует с зелёной точки.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const [slug, name] = process.argv.slice(2);

if (!slug || !/^[a-z][a-z0-9-]*$/.test(slug) || !name) {
  console.error('Нужны slug латиницей и название: node tools/new-game.mjs night-drift "Ночной дрифт"');
  process.exit(1);
}
const target = join(root, 'games', slug);
if (existsSync(target)) {
  console.error(`Папка games/${slug} уже есть.`);
  process.exit(1);
}

// verbatimSymlinks: ссылка CLAUDE.md → AGENTS.md копируется относительной, а не указывает в шаблон.
cpSync(join(root, 'templates', 'web'), target, { recursive: true, verbatimSymlinks: true });

const fill = (dir) => {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      fill(path);
      continue;
    }
    const text = readFileSync(path, 'utf8');
    if (!text.includes('{{')) continue;
    writeFileSync(path, text.replaceAll('{{SLUG}}', slug).replaceAll('{{NAME}}', name));
  }
};
fill(target);

const run = (cmd, args, cwd) => spawnSync(cmd, args, { cwd, stdio: 'inherit' }).status === 0;

if (!run('pnpm', ['install'], root)) process.exit(1);
const green = run('pnpm', ['gate'], target);
console.log(
  green
    ? `\nИгра создана: games/${slug}. Шлюз зелёный. Следующий шаг — чекпойнт: cd games/${slug} && pnpm checkpoint "игра создана из шаблона"`
    : `\nИгра создана в games/${slug}, но шлюз не пройден: причины в games/${slug}/captures/latest/report.md`,
);
process.exit(green ? 0 : 1);
