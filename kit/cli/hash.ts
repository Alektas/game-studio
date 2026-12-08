import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT_DIR = fileURLToPath(new URL('..', import.meta.url));

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir).sort()) {
    if (name === 'node_modules') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else out.push(path);
  }
}

/**
 * Отпечаток кода игры и набора инструментов.
 * Документы в отпечаток не входят: правка STATE.md не должна обнулять пройденный шлюз.
 */
export function codeHash(gameDir: string): string {
  const listed = spawnSync('git', ['ls-files', '-co', '--exclude-standard', '--', '.'], {
    cwd: gameDir,
    encoding: 'utf8',
  });
  if (listed.status !== 0) throw new Error('Папка игры должна лежать в git-репозитории');
  const gameFiles = listed.stdout
    .split('\n')
    .filter((p) => p && !p.endsWith('.md') && !p.startsWith('tasks/') && !p.startsWith('refs/'))
    .sort();
  const kitFiles: string[] = [];
  for (const sub of ['src', 'cli', 'bin']) walk(join(KIT_DIR, sub), kitFiles);

  const hash = createHash('sha256');
  for (const rel of gameFiles) {
    const path = join(gameDir, rel);
    let content: Buffer;
    try {
      content = readFileSync(path);
    } catch {
      continue; // файл удалён, но ещё числится в индексе
    }
    hash.update(`game:${rel}\0`).update(content);
  }
  for (const path of kitFiles) hash.update(`kit:${path.slice(KIT_DIR.length)}\0`).update(readFileSync(path));
  return hash.digest('hex');
}
