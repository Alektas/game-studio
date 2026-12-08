import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { build, preview } from 'vite';
import {
  checkTargets,
  simulate,
  type BotReport,
  type GateConfig,
  type Step,
  type TargetReport,
} from '../src/index.ts';
import { codeHash } from './hash.ts';
import { colorStats } from './png.ts';

export interface StepResult {
  name: string;
  status: 'ok' | 'fail' | 'warn' | 'skip';
  details: string;
}

export interface GateReport {
  ok: boolean;
  game: string;
  hash: string;
  at: string;
  steps: StepResult[];
  bots: BotReport[];
  targets: TargetReport[];
  shots: string[];
}

type AnyConfig = GateConfig<unknown, unknown>;
type SmokeConfig = AnyConfig['smoke'];

/** Папка, которую собирает и раздаёт Vite: сама папка игры или папка клиента из project.client. */
const clientDir = (gameDir: string, cfg: AnyConfig | null): string => join(gameDir, cfg?.project?.client ?? '.');

interface Viewport {
  name: string;
  width: number;
  height: number;
  touch: boolean;
}

export const VIEWPORTS: Viewport[] = [
  { name: 'desktop', width: 1280, height: 720, touch: false },
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'phone-small', width: 360, height: 560, touch: true },
  { name: 'phone-wide', width: 844, height: 390, touch: true },
];

/** Сборка Chromium привязана к версии Playwright: после обновления набора её ставят заново. */
async function launch(): Promise<Browser> {
  try {
    return await chromium.launch();
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    if (!text.includes("Executable doesn't exist")) throw e;
    throw new Error(
      'Безголовый Chromium для этой версии Playwright не установлен. Из корня студии: pnpm -C kit exec playwright install chromium-headless-shell',
    );
  }
}

export async function loadConfig(gameDir: string): Promise<AnyConfig> {
  const file = join(gameDir, 'gate.config.ts');
  if (!existsSync(file)) {
    throw new Error(`В папке ${gameDir} нет gate.config.ts: команду запускают из папки игры.`);
  }
  const mod = (await import(pathToFileURL(file).href)) as { default: AnyConfig };
  return mod.default;
}

export function runBots(cfg: AnyConfig, runs = cfg.sim.runs): { bots: BotReport[]; targets: TargetReport[] } {
  const bots = cfg.bots.map((bot) => simulate(bot.game ?? cfg.game, bot, { runs, maxSeconds: cfg.sim.maxSeconds }));
  return { bots, targets: checkTargets(bots, cfg.targets ?? []) };
}

const pct = (v: number): string => `${Math.round(v * 100)}%`;
const num = (v: number | null): string => (v === null ? 'нет данных' : String(Math.round(v * 100) / 100));

export function botsTable(bots: BotReport[]): string {
  const rows = bots.map((b) => {
    const want = `${b.expect.outcome === 'won' ? 'победа' : 'поражение'} ≥ ${pct(b.expect.minRate)}`;
    const seeds = b.failSeeds.length ? b.failSeeds.join(', ') : '—';
    const seconds = b.metrics['seconds'] ? num(b.metrics['seconds'].median) : '—';
    return `| ${b.bot} | ${want} | ${pct(b.rate)} | ${b.won} / ${b.lost} / ${b.timeout} | ${seconds} | ${seeds} | ${b.ok ? 'да' : 'НЕТ'} |`;
  });
  return [
    '| Бот | Ожидание | Доля | Победы / поражения / не закончил | Медиана секунд | Seed с другим исходом | Сошлось |',
    '|---|---|---|---|---|---|---|',
    ...rows,
  ].join('\n');
}

export function targetsTable(targets: TargetReport[]): string {
  if (!targets.length) return 'Целей баланса в gate.config.ts нет.';
  const rows = targets.map((t) => {
    const range = `${t.target.min ?? '−∞'} … ${t.target.max ?? '+∞'}`;
    return `| ${t.target.bot} | ${t.target.metric} (${t.target.stat}) | ${range} | ${num(t.value)} | ${t.ok ? 'да' : 'НЕТ'} |`;
  });
  return ['| Бот | Метрика | Цель | Факт | Сошлось |', '|---|---|---|---|---|', ...rows].join('\n');
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Один браузер на машину: толпа безголовых Chrome от нескольких агентов тормозит всё остальное. */
async function withBrowserLock<T>(fn: () => Promise<T>): Promise<T> {
  const lock = join(tmpdir(), 'game-studio-browser.lock');
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    try {
      writeFileSync(lock, String(process.pid), { flag: 'wx' });
      break;
    } catch {
      let owner = NaN;
      try {
        owner = Number(readFileSync(lock, 'utf8'));
      } catch {
        continue;
      }
      if (!alive(owner)) {
        rmSync(lock, { force: true });
        continue;
      }
      if (Date.now() > deadline) throw new Error('Другой прогон держит браузер дольше 10 минут.');
      await sleep(2000);
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

async function withPreview<T>(gameDir: string, fn: (url: string) => Promise<T>): Promise<T> {
  const server = await preview({ root: gameDir, logLevel: 'error', preview: { port: 0, host: '127.0.0.1' } });
  const url = server.resolvedUrls?.local[0];
  try {
    if (!url) throw new Error('Сервер превью не сообщил адрес.');
    return await fn(url);
  } finally {
    await server.close();
  }
}

async function openPage(
  browser: Browser,
  vp: Viewport,
  errors: string[],
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.touch ? 2 : 1,
    hasTouch: vp.touch,
    isMobile: vp.touch,
  });
  // Запускалка tsx помечает вложенные функции вызовом __name; в странице его нет, и функция,
  // переданная в page.evaluate, без этой строки падает с «__name is not defined».
  await context.addInitScript('globalThis.__name = (fn) => fn;');
  const page = await context.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${vp.name}: консоль — ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${vp.name}: ошибка страницы — ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`${vp.name}: не загрузилось — ${r.url()}`));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${vp.name}: ответ ${r.status()} — ${r.url()}`);
  });
  return { context, page };
}

async function gotoReady(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForFunction(() => window.__game?.ready === true, undefined, { timeout: 15_000 });
  await page.waitForTimeout(300);
}

type Point = { x: number; y: number };

/** Точка холста по долям его ширины и высоты: сценарий не зависит от размера экрана. */
async function canvasPoint(page: Page, canvas: string, fx: number, fy: number): Promise<Point> {
  return page.evaluate(
    ([selector, x, y]) => {
      const node = document.querySelector(selector);
      if (!node) throw new Error(`На странице нет холста «${selector}»`);
      const r = node.getBoundingClientRect();
      return { x: r.left + r.width * x, y: r.top + r.height * y };
    },
    [canvas, fx, fy] as const,
  );
}

async function pointerDrag(page: Page, touch: boolean, from: Point, to: Point, ms: number): Promise<void> {
  const parts = 6;
  const at = (i: number): Point => ({ x: from.x + ((to.x - from.x) * i) / parts, y: from.y + ((to.y - from.y) * i) / parts });
  if (!touch) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= parts; i++) await page.mouse.move(at(i).x, at(i).y);
    await page.waitForTimeout(ms);
    await page.mouse.up();
    return;
  }
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', points: Point[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p) => ({ ...p, id: 0 })) });
  try {
    await send('touchStart', [from]);
    for (let i = 1; i <= parts; i++) await send('touchMove', [at(i)]);
    await page.waitForTimeout(ms);
  } finally {
    await send('touchEnd', []).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
}

/** Выполняет шаги сценария по очереди. Клавиша, общая для соседних шагов, между ними не отпускается. */
async function runSteps(page: Page, touch: boolean, steps: Step[], canvas = 'canvas'): Promise<void> {
  let down: string[] = [];
  const keep = async (keys: string[]): Promise<void> => {
    for (const key of down.filter((k) => !keys.includes(k))) await page.keyboard.up(key);
    down = down.filter((k) => keys.includes(k));
  };
  for (const step of steps) {
    if ('key' in step) {
      const keys = step.key.split('+').filter(Boolean);
      await keep(keys);
      for (const key of keys.filter((k) => !down.includes(k))) await page.keyboard.down(key);
      down = keys;
      await page.waitForTimeout(step.ms);
      continue;
    }
    await keep([]);
    if ('click' in step) {
      if (typeof step.click === 'string') {
        const target = page.locator(step.click).first();
        await (touch ? target.tap({ timeout: 3000 }) : target.click({ timeout: 3000 }));
      } else {
        const p = await canvasPoint(page, canvas, step.click[0], step.click[1]);
        await (touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y));
      }
      await page.waitForTimeout(step.ms ?? 100);
    } else {
      const [x1, y1, x2, y2] = step.drag;
      const from = await canvasPoint(page, canvas, x1, y1);
      await pointerDrag(page, touch, from, await canvasPoint(page, canvas, x2, y2), step.ms ?? 300);
    }
  }
  await keep([]);
}

/** Запускает партию из меню или с экрана итога: шагами из конфигурации, а без них — клавишей старта. */
async function startGame(page: Page, touch: boolean, cfg: SmokeConfig, steps = cfg.start): Promise<void> {
  if (steps) await runSteps(page, touch, steps, cfg.canvas);
  else if (cfg.startKey) await page.keyboard.press(cfg.startKey);
  else throw new Error('В gate.config.ts нет ни smoke.startKey, ни smoke.start: шлюзу нечем запустить партию');
  await page.waitForFunction(() => window.__game!.scene() === 'play', undefined, { timeout: 5000 });
}

/** Разбирает шаги из командной строки: "KeyD:300,KeyD+Space:80,click:#btn-start,click:0.5:0.4,drag:0.2:0.5:0.8:0.5:400". */
export function parseSteps(text: string): Step[] {
  return text
    .split(',')
    .filter(Boolean)
    .map((part): Step => {
      if (part.startsWith('click:')) {
        const rest = part.slice('click:'.length);
        const n = rest.split(':').map(Number);
        return n.length === 2 && n.every(Number.isFinite) ? { click: [n[0]!, n[1]!] } : { click: rest };
      }
      if (part.startsWith('drag:')) {
        const n = part.slice('drag:'.length).split(':').map(Number);
        if (n.length < 4 || !n.every(Number.isFinite)) {
          throw new Error(`Шаг «${part}» не разобран: нужен вид drag:x1:y1:x2:y2[:мс] в долях холста.`);
        }
        return { drag: [n[0]!, n[1]!, n[2]!, n[3]!], ...(n[4] === undefined ? {} : { ms: n[4] }) };
      }
      const [key, ms] = part.split(':');
      return { key: key!, ms: Number(ms ?? 100) };
    });
}

const soundsLine = (played: Record<string, number>): string =>
  Object.entries(played)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ') || 'звуков не было';

const silent = (played: Record<string, number>, wanted: string[] = []): string[] =>
  wanted.filter((name) => !((played[name] ?? 0) > 0)).map((name) => `звук «${name}» не прозвучал`);

/**
 * Палец ставится в центр холста и уводится в сторону: метрика обязана меняться.
 * Затем экрана касается второй палец: первый обязан вести дальше.
 */
async function touchDrive(
  page: Page,
  touch: { drag: [number, number]; ms: number },
  metric: string,
  canvas: string,
): Promise<string[]> {
  const problems: string[] = [];
  const read = (): Promise<number | undefined> => page.evaluate((m) => window.__game!.metrics()[m], metric);
  const center = await canvasPoint(page, canvas, 0.5, 0.5);
  const first = { x: center.x + touch.drag[0], y: center.y + touch.drag[1], id: 0 };
  const second = { x: center.x - touch.drag[0], y: center.y - touch.drag[1], id: 1 };
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', touchPoints: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    const m0 = await read();
    await send('touchStart', [{ ...center, id: 0 }]);
    await send('touchMove', [first]);
    await page.waitForTimeout(touch.ms);
    const m1 = await read();
    if (m1 === m0) problems.push(`палец не управляет: метрика «${metric}» не изменилась (${num(m1 ?? null)})`);
    await send('touchStart', [first, second]);
    await page.waitForTimeout(100);
    const m2 = await read();
    await page.waitForTimeout(touch.ms);
    const m3 = await read();
    if (m1 !== m0 && m3 === m2) {
      problems.push(`после касания вторым пальцем первый перестал управлять: метрика «${metric}» замерла на ${num(m3 ?? null)}`);
    }
  } finally {
    await send('touchEnd', []).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
  return problems;
}

/**
 * Выполняется в странице: холст не вылезает за экран, а кнопки и элементы с data-hud
 * видны целиком, ничем не закрыты, не налезают друг на друга и вмещают свой текст.
 * На экране поверх игры (меню, итог) элементы под ним закрыты намеренно: с overlay = true они пропускаются.
 */
function findLayoutProblems(overlay = false): string[] {
  const problems: string[] = [];
  // Страница с вертикальной прокруткой вправе держать элементы выше и ниже экрана: до них доходят прокруткой.
  // По горизонтали страница не прокручивается никогда: это отдельная проверка шлюза.
  const page = document.documentElement;
  const hidden = (node: Element): boolean => /hidden|clip/.test(getComputedStyle(node).overflowY);
  const pageScrolls = page.scrollHeight > innerHeight + 1 && !hidden(page) && !hidden(document.body);
  const topEdge = pageScrolls ? -scrollY : 0;
  const bottomEdge = pageScrolls ? page.scrollHeight - scrollY : innerHeight;
  for (const canvas of document.querySelectorAll('canvas')) {
    const r = canvas.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    if (r.left < -1 || r.top < topEdge - 1 || r.right > innerWidth + 1 || r.bottom > bottomEdge + 1) {
      problems.push(`холст ${Math.round(r.width)}×${Math.round(r.height)} выходит за экран ${innerWidth}×${innerHeight}`);
    }
  }
  const label = (node: HTMLElement): string => node.id || node.textContent?.trim().slice(0, 20) || node.tagName;
  // Элемент прокручиваемого списка вправе стоять за краем: до него доходят прокруткой.
  const scrolls = (node: HTMLElement): boolean => {
    for (let up = node.parentElement; up; up = up.parentElement) {
      const o = getComputedStyle(up);
      if (/(auto|scroll)/.test(`${o.overflowX} ${o.overflowY}`)) return true;
    }
    return false;
  };
  const shown: { node: HTMLElement; r: DOMRect }[] = [];
  for (const node of document.querySelectorAll<HTMLElement>('button, [data-hud]')) {
    const r = node.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || scrolls(node)) continue;
    const inside = r.left >= -1 && r.top >= topEdge - 1 && r.right <= innerWidth + 1 && r.bottom <= bottomEdge + 1;
    // Что лежит поверх элемента, браузер отвечает только для точки на экране.
    const onScreen = inside && r.top >= -1 && r.bottom <= innerHeight + 1;
    const top = onScreen ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
    const covered = top !== null && !node.contains(top) && !top.contains(node);
    if (covered && overlay) continue;
    shown.push({ node, r });
    if (!inside) {
      problems.push(`элемент «${label(node)}» выходит за край экрана ${innerWidth}×${innerHeight}`);
      continue;
    }
    if (covered) {
      problems.push(`элемент «${label(node)}» закрыт элементом ${top.tagName.toLowerCase()}${top.id ? `#${top.id}` : ''}`);
    }
    if (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1) {
      problems.push(`текст элемента «${label(node)}» не помещается: нужно ${node.scrollWidth} пикселей, есть ${node.clientWidth}`);
    }
  }
  for (let i = 0; i < shown.length; i++) {
    for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i]!;
      const b = shown[j]!;
      if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
      const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      if (w > 2 && h > 2) problems.push(`элементы «${label(a.node)}» и «${label(b.node)}» налезают друг на друга`);
    }
  }
  return problems;
}

async function smoke(base: string, cfg: SmokeConfig, outDir: string): Promise<{ steps: StepResult[]; shots: string[] }> {
  const viewports = VIEWPORTS.filter((v) => !cfg.viewports || cfg.viewports.some((name) => name === v.name));
  const main = viewports[0];
  if (!main) throw new Error('В smoke.viewports нет ни одного известного размера экрана');
  const canvas = cfg.canvas ?? 'canvas';
  const shots: string[] = [];
  const errors: string[] = [];
  const blank: string[] = [];
  const scroll: string[] = [];
  const layout: string[] = [];
  const reaction: string[] = [];
  const result: string[] = [];
  const scenario: string[] = [];
  const sound: string[] = [];
  const heard: string[] = [];
  const touch: string[] = [];
  const gyms: string[] = [];
  const fps: string[] = [];
  let slow = false;

  const snap = async (page: Page, name: string): Promise<void> => {
    const path = join(outDir, `${name}.png`);
    const png = await page.screenshot({ path });
    shots.push(path);
    const { distinct, dominantShare } = colorStats(png);
    if (distinct < 3 || dominantShare > 0.995) {
      blank.push(`${name}: один цвет занимает ${pct(dominantShare)} кадра, разных цветов ${distinct}`);
    }
  };

  const browser = await launch();
  try {
    for (const vp of viewports) {
      const { context, page } = await openPage(browser, vp, errors);
      try {
        await gotoReady(page, `${base}?seed=1`);
        await snap(page, `${vp.name}-menu`);
        if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) {
          scroll.push(`${vp.name}: страница шире экрана`);
        }
        layout.push(...(await page.evaluate(findLayoutProblems, true)).map((problem) => `${vp.name}, меню: ${problem}`));
        await startGame(page, vp.touch, cfg);
        const before = await page.evaluate(() => window.__game!.metrics());
        await runSteps(page, vp.touch, cfg.hold, canvas);
        const after = await page.evaluate(() => window.__game!.metrics());
        if (before[cfg.reacts] === after[cfg.reacts]) {
          reaction.push(`${vp.name}: метрика «${cfg.reacts}» не изменилась после ввода (${num(after[cfg.reacts] ?? null)})`);
        }
        const played = await page.evaluate(() => window.__game!.sounds());
        heard.push(`${vp.name}: ${soundsLine(played)}`);
        sound.push(...silent(played, cfg.sounds).map((problem) => `${vp.name}: ${problem}`));
        layout.push(...(await page.evaluate(findLayoutProblems, false)).map((problem) => `${vp.name}: ${problem}`));
        const f0 = await page.evaluate(() => window.__game!.frames());
        await page.waitForTimeout(1000);
        const f1 = await page.evaluate(() => window.__game!.frames());
        fps.push(`${vp.name}: ${f1 - f0}`);
        if (f1 - f0 < cfg.minFps) slow = true;
        await snap(page, `${vp.name}-play`);
        if (vp.touch && cfg.touch) {
          touch.push(...(await touchDrive(page, cfg.touch, cfg.reacts, canvas)).map((problem) => `${vp.name}: ${problem}`));
        }
      } catch (e) {
        scenario.push(`${vp.name}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
      }
      for (const check of cfg.scenes ?? []) {
        const where = `${vp.name}, ${check.scene}`;
        try {
          await gotoReady(page, `${base}?scene=${check.scene}&seed=1`);
          const opened = await page.evaluate(() => window.__game!.scene());
          if (opened !== 'play') gyms.push(`${where}: открылась сцена «${opened}», а полигон обязан запускаться сразу`);
          const before = await page.evaluate(() => window.__game!.metrics());
          await runSteps(page, vp.touch, check.hold ?? [], canvas);
          const after = await page.evaluate(() => window.__game!.metrics());
          if (check.reacts && before[check.reacts] === after[check.reacts]) {
            gyms.push(`${where}: метрика «${check.reacts}» не изменилась после ввода (${num(after[check.reacts] ?? null)})`);
          }
          const played = await page.evaluate(() => window.__game!.sounds());
          gyms.push(...silent(played, check.sounds).map((problem) => `${where}: ${problem}`));
          layout.push(...(await page.evaluate(findLayoutProblems, false)).map((problem) => `${where}: ${problem}`));
          await snap(page, `${vp.name}-${check.scene}`);
        } catch (e) {
          gyms.push(`${where}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`);
        }
      }
      await context.close();
    }

    const { context, page } = await openPage(browser, main, errors);
    try {
      for (const outcome of ['won', 'lost'] as const) {
        await gotoReady(page, `${base}?seed=1&state=${outcome}`);
        const seen = await page.evaluate(() => ({ scene: window.__game!.scene(), outcome: window.__game!.outcome() }));
        if (seen.scene !== 'result' || seen.outcome !== outcome) {
          result.push(`?state=${outcome} показал сцену «${seen.scene}» с исходом «${seen.outcome}»`);
        }
        await snap(page, `${main.name}-${outcome}`);
        layout.push(...(await page.evaluate(findLayoutProblems, true)).map((problem) => `${main.name}, итог «${outcome}»: ${problem}`));
      }
      await startGame(page, main.touch, cfg, cfg.restart ?? cfg.start);
      const again = await page.evaluate(() => window.__game!.outcome());
      if (again !== 'playing') result.push(`после рестарта исход остался «${again}»`);
    } catch (e) {
      result.push(e instanceof Error ? e.message.split('\n')[0]! : String(e));
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
  }

  // Проверка, до которой упавший сценарий не дошёл, не вправе отчитаться успехом.
  const reached = scenario.length === 0;
  const step = (name: string, problems: string[], okText: string): StepResult =>
    problems.length
      ? { name, status: 'fail', details: problems.join('; ') }
      : reached
        ? { name, status: 'ok', details: okText }
        : { name, status: 'skip', details: 'сценарий в браузере упал раньше этой проверки' };
  return {
    shots,
    steps: [
      step('Запуск и сценарий в браузере', scenario, `пройден на ${viewports.map((v) => v.name).join(', ')}`),
      step('Ошибки консоли и загрузки', errors, 'ошибок нет'),
      step('Экран не пустой', blank, `снимков: ${shots.length}`),
      step('Нет горизонтальной прокрутки', scroll, 'страница помещается в экран'),
      step(
        'Раскладка экранов',
        layout,
        'в меню, в игре, на полигонах и на экране итога холст в экране, кнопки и счётчики видны целиком и не налезают друг на друга',
      ),
      step('Ввод → реакция', reaction, `метрика «${cfg.reacts}» меняется после ввода`),
      step(
        'Звук на действия',
        sound,
        `${cfg.sounds?.length ? `прозвучали: ${cfg.sounds.join(', ')}` : 'обязательные звуки в gate.config.ts не названы'}. Журнал: ${heard.join('; ')}`,
      ),
      step(
        'Палец на телефоне',
        touch,
        cfg.touch ? 'палец управляет, второй палец управление не отбирает' : 'проверка пальца в gate.config.ts не задана',
      ),
      step(
        'Полигоны механик',
        gyms,
        cfg.scenes?.length ? `открыты: ${cfg.scenes.map((c) => c.scene).join(', ')}` : 'полигонов в gate.config.ts нет',
      ),
      step('Экраны итога и рестарт', result, 'победа, поражение и новая попытка открываются'),
      {
        name: 'FPS в безголовом браузере',
        status: !reached ? 'skip' : slow ? 'warn' : 'ok',
        details: `${fps.join(', ')}; порог ${cfg.minFps}. Плавность на своём экране проверяет человек`,
      },
    ],
  };
}

function command(name: string, gameDir: string, args: string[]): StepResult {
  const run = spawnSync('pnpm', ['exec', ...args], { cwd: gameDir, encoding: 'utf8' });
  const output = `${run.stdout ?? ''}${run.stderr ?? ''}`.trim();
  if (run.status === 0) return { name, status: 'ok', details: output.split('\n').slice(-2).join(' ').trim() };
  return { name, status: 'fail', details: output.split('\n').slice(-25).join('\n') };
}

function renderReport(report: GateReport, gameDir: string): string {
  const mark = { ok: 'да', fail: 'НЕТ', warn: 'предупреждение', skip: 'пропущен' } as const;
  const oneLine = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n+/g, ' ⏎ ');
  const long = report.steps.filter((s) => s.status === 'fail' && s.details.includes('\n'));
  return [
    `# Шлюз «${report.game}»: ${report.ok ? 'ПРОЙДЕН' : 'НЕ ПРОЙДЕН'}`,
    '',
    `Код ${report.hash.slice(0, 12)}, прогон ${report.at}.`,
    '',
    '| Проверка | Итог | Детали |',
    '|---|---|---|',
    ...report.steps.map((s) => `| ${s.name} | ${mark[s.status]} | ${oneLine(s.details).slice(0, 400)} |`),
    '',
    '## Боты',
    '',
    report.bots.length ? botsTable(report.bots) : 'Боты не запускались.',
    '',
    '## Цели баланса',
    '',
    targetsTable(report.targets),
    ...long.flatMap((s) => ['', `## Вывод проверки «${s.name}»`, '', '```', s.details, '```']),
    '',
    '## Снимки',
    '',
    'Шлюз проверяет запуск, ошибки, исходы ботов и реакцию на ввод. Весело ли играть, читается ли кадр',
    'и совпадает ли картинка с замыслом, он не видит: каждый снимок нужно открыть и посмотреть.',
    '',
    ...report.shots.map((s) => `- ${s.slice(gameDir.length + 1)}`),
    '',
  ].join('\n');
}

export async function runGate(gameDir: string): Promise<GateReport> {
  const outDir = join(gameDir, 'captures', 'latest');
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const steps: StepResult[] = [];
  let bots: BotReport[] = [];
  let targets: TargetReport[] = [];
  let shots: string[] = [];

  // Конфигурация читается первой: в ней записаны команда проверки типов и папка клиента.
  let cfg: AnyConfig | null = null;
  let cfgError: unknown;
  try {
    cfg = await loadConfig(gameDir);
  } catch (e) {
    cfgError = e;
  }

  steps.push(command('Типы', gameDir, cfg?.project?.typecheck ?? ['tsc', '--noEmit', '-p', '.']));
  steps.push(command('Тесты логики', gameDir, ['vitest', 'run', '--passWithNoTests']));

  try {
    if (!cfg) throw cfgError;
    ({ bots, targets } = runBots(cfg));
    const badBots = bots.filter((b) => !b.ok).map((b) => `${b.bot}: ${pct(b.rate)} при ожидании ≥ ${pct(b.expect.minRate)}`);
    steps.push(
      badBots.length
        ? { name: 'Боты с заданным исходом', status: 'fail', details: badBots.join('; ') }
        : { name: 'Боты с заданным исходом', status: 'ok', details: `ботов ${bots.length}, партий на бота ${cfg.sim.runs}` },
    );
    const badTargets = targets.filter((t) => !t.ok).map((t) => `${t.target.bot}.${t.target.metric} = ${num(t.value)}`);
    steps.push(
      badTargets.length
        ? { name: 'Цели баланса', status: 'fail', details: badTargets.join('; ') }
        : { name: 'Цели баланса', status: 'ok', details: `целей ${targets.length}` },
    );
  } catch (e) {
    steps.push({ name: 'Боты с заданным исходом', status: 'fail', details: e instanceof Error ? (e.stack ?? e.message) : String(e) });
  }

  const root = clientDir(gameDir, cfg);
  let built = false;
  try {
    await build({ root, logLevel: 'error' });
    built = true;
    steps.push({ name: 'Сборка', status: 'ok', details: 'vite build' });
  } catch (e) {
    steps.push({ name: 'Сборка', status: 'fail', details: e instanceof Error ? e.message : String(e) });
  }

  if (built && cfg) {
    const smokeCfg = cfg.smoke;
    try {
      const run = await withBrowserLock(() => withPreview(root, (url) => smoke(url, smokeCfg, outDir)));
      steps.push(...run.steps);
      shots = run.shots;
    } catch (e) {
      steps.push({ name: 'Запуск и сценарий в браузере', status: 'fail', details: e instanceof Error ? e.message : String(e) });
    }
  } else {
    steps.push({ name: 'Запуск и сценарий в браузере', status: 'skip', details: 'нет сборки или конфигурации шлюза' });
  }

  const report: GateReport = {
    ok: steps.every((s) => s.status === 'ok' || s.status === 'warn'),
    game: basename(gameDir),
    hash: codeHash(gameDir),
    at: new Date().toLocaleString('sv-SE').slice(0, 16),
    steps,
    bots,
    targets,
    shots,
  };
  writeFileSync(join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(outDir, 'report.md'), renderReport(report, gameDir));
  return report;
}

/** Снимок одного адреса игры: для полигонов механик и состояний, до которых шлюз не доходит. */
export async function runShot(
  gameDir: string,
  opts: { query: string; name: string; viewport: string; steps: Step[] },
): Promise<{ text: string; ok: boolean }> {
  const vp = VIEWPORTS.find((v) => v.name === opts.viewport);
  if (!vp) throw new Error(`Нет размера «${opts.viewport}». Есть: ${VIEWPORTS.map((v) => v.name).join(', ')}.`);
  const outDir = join(gameDir, 'captures', 'shots');
  mkdirSync(outDir, { recursive: true });
  const cfg = await loadConfig(gameDir);
  const root = clientDir(gameDir, cfg);
  await build({ root, logLevel: 'error' });
  return withBrowserLock(() =>
    withPreview(root, async (base) => {
      const errors: string[] = [];
      const browser = await launch();
      try {
        const { page } = await openPage(browser, vp, errors);
        await gotoReady(page, `${base}${opts.query.startsWith('?') ? opts.query : `?${opts.query}`}`);
        await runSteps(page, vp.touch, opts.steps, cfg.smoke.canvas);
        const path = join(outDir, `${opts.name}-${vp.name}.png`);
        await page.screenshot({ path });
        const state = await page.evaluate(() => ({
          scene: window.__game!.scene(),
          metrics: window.__game!.metrics(),
          sounds: window.__game!.sounds(),
        }));
        const text = [
          path,
          `сцена: ${state.scene}`,
          `метрики: ${JSON.stringify(state.metrics)}`,
          `звуки: ${soundsLine(state.sounds)}`,
          ...(await page.evaluate(findLayoutProblems, state.scene !== 'play')).map((problem) => `РАСКЛАДКА ${problem}`),
          ...errors.map((e) => `ОШИБКА ${e}`),
        ].join('\n');
        return { text, ok: errors.length === 0 };
      } finally {
        await browser.close();
      }
    }),
  );
}
