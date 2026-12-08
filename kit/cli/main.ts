import { botsTable, loadConfig, parseSteps, runBots, runGate, runShot, targetsTable } from './gate.ts';
import { checkpoint, done, rollback } from './git.ts';

const HELP = `Команды запускают из папки игры:
  pnpm gate                      приёмочный шлюз: типы, тесты, боты, сборка, запуск в браузере, снимки
  pnpm sim [--runs N] [--set "ключ=значение,ключ=значение"]
                                 только боты и цели баланса, без браузера; --set пробует числа без правки файла
  pnpm shot "<запрос>" [--name имя] [--viewport desktop|phone|phone-small|phone-wide] [--steps "<шаги>"]
                                 снимок одного адреса, например "?scene=gym-dash&seed=3", в captures/shots/;
                                 шаги идут по очереди через запятую:
                                   KeyD:400            клавиша на 400 мс; KeyD+Space:80 — две клавиши вместе
                                   click:#btn-start    нажатие на элемент страницы по CSS-селектору
                                   click:0.5:0.4       нажатие в точку холста, доли ширины и высоты
                                   drag:0.2:0.5:0.8:0.5:400   перетаскивание по холсту, в конце указатель держится 400 мс
                                 на экранах телефона нажатие и перетаскивание делает палец, на desktop — мышь
  pnpm checkpoint "<что сохранено>"   рабочая точка перед задачей
  pnpm done "<что сделано>"           коммит задачи, проходит только с зелёным шлюзом для этого кода
  pnpm rollback [--yes]               возврат папки игры к последнему чекпойнту; папка tasks/ не откатывается`;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(): Promise<number> {
  const [cmd, ...args] = process.argv.slice(2);
  const gameDir = process.cwd();

  if (cmd === 'gate') {
    const report = await runGate(gameDir);
    for (const s of report.steps) {
      const mark = { ok: '✓', fail: '✗', warn: '!', skip: '–' }[s.status];
      console.log(`${mark} ${s.name}: ${s.details.split('\n')[0]}`);
    }
    console.log(`\n${report.ok ? 'ШЛЮЗ ПРОЙДЕН' : 'ШЛЮЗ НЕ ПРОЙДЕН'}. Отчёт: captures/latest/report.md`);
    console.log('Снимки из captures/latest/ нужно открыть и посмотреть: шлюз не судит о картинке.');
    return report.ok ? 0 : 1;
  }

  if (cmd === 'sim') {
    const cfg = await loadConfig(gameDir);
    const runs = Number(flag(args, '--runs') ?? cfg.sim.runs);
    const overrides = flag(args, '--set');
    if (overrides) {
      const tuning = cfg.tuning as Record<string, unknown> | undefined;
      if (!tuning) throw new Error('В gate.config.ts нет поля tuning с объектом баланса.');
      for (const pair of overrides.split(',')) {
        const [key, raw] = pair.split('=');
        const value = Number(raw);
        if (!key || typeof tuning[key] !== 'number' || !Number.isFinite(value)) {
          throw new Error(`Нельзя задать «${pair}»: в балансе нет такого числа или значение не число.`);
        }
        tuning[key] = value;
      }
      console.log(`Пробные числа, файл баланса не менялся: ${overrides}\n`);
    }
    const { bots, targets } = runBots(cfg, runs);
    console.log(botsTable(bots));
    console.log('');
    console.log(targetsTable(targets));
    console.log('\nВсе метрики (среднее / p10 / медиана / p90):');
    for (const b of bots) {
      const line = Object.entries(b.metrics)
        .map(([k, s]) => `${k} ${[s.mean, s.p10, s.median, s.p90].map((v) => Math.round(v * 10) / 10).join(' / ')}`)
        .join(' · ');
      console.log(`  ${b.bot}: ${line}`);
    }
    return bots.every((b) => b.ok) && targets.every((t) => t.ok) ? 0 : 1;
  }

  if (cmd === 'shot') {
    const query = args[0];
    if (!query || query.startsWith('--')) throw new Error('Нужен запрос адреса, например "?scene=gym-dash".');
    const steps = parseSteps(flag(args, '--steps') ?? flag(args, '--keys') ?? '');
    // Без --name снимок называется по адресу: снимки разных адресов друг друга не затирают.
    const fromQuery = query.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const shot = await runShot(gameDir, {
      query,
      name: flag(args, '--name') ?? (fromQuery || 'shot'),
      viewport: flag(args, '--viewport') ?? 'desktop',
      steps,
    });
    console.log(shot.text);
    return shot.ok ? 0 : 1;
  }

  if (cmd === 'checkpoint' || cmd === 'done') {
    const message = args[0];
    if (!message) throw new Error(`Нужно описание: pnpm ${cmd} "<текст>".`);
    console.log(cmd === 'checkpoint' ? checkpoint(gameDir, message) : done(gameDir, message));
    return 0;
  }

  if (cmd === 'rollback') {
    console.log(rollback(gameDir, args.includes('--yes')));
    return 0;
  }

  console.log(HELP);
  return cmd ? 1 : 0;
}

main().then(
  (code) => process.exit(code),
  (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
