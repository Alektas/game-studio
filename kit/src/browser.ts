import { STEP, type GameHandle } from './contract.ts';

export interface PageParams {
  seed: number;
  /** Готовое состояние без кликов, например ?state=won: шлюз так снимает экраны итога. */
  state: string | null;
  /** Отдельная сцена, например ?scene=gym-dash: полигон одной механики. */
  scene: string | null;
  debug: boolean;
}

export function readParams(): PageParams {
  const q = new URLSearchParams(location.search);
  const seed = Number(q.get('seed'));
  return {
    seed: Number.isFinite(seed) && q.has('seed') ? seed : (Date.now() % 1_000_000) + 1,
    state: q.get('state'),
    scene: q.get('scene'),
    debug: q.has('debug') || import.meta.env.DEV,
  };
}

export interface Loop {
  frames(): number;
  /** Самый долгий кадр за последнюю секунду, мс. */
  worstFrameMs(): number;
  fps(): number;
}

/** Симуляция идёт фиксированным шагом, отрисовка — каждый кадр. */
export function runLoop(update: () => void, render: () => void): Loop {
  let acc = 0;
  let last = performance.now();
  let frames = 0;
  let windowStart = last;
  let windowFrames = 0;
  let windowWorst = 0;
  let fps = 0;
  let worst = 0;
  const frame = (now: number): void => {
    const dt = now - last;
    last = now;
    // Вкладка была в фоне: без ограничения игра «проматывает» секунды одним рывком.
    acc += Math.min(dt / 1000, 0.25);
    while (acc >= STEP) {
      update();
      acc -= STEP;
    }
    render();
    frames++;
    windowFrames++;
    windowWorst = Math.max(windowWorst, dt);
    if (now - windowStart >= 1000) {
      fps = (windowFrames * 1000) / (now - windowStart);
      worst = windowWorst;
      windowStart = now;
      windowFrames = 0;
      windowWorst = 0;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  return { frames: () => frames, worstFrameMs: () => worst, fps: () => fps };
}

declare global {
  interface Window {
    __game?: GameHandle;
  }
}

export function exposeGame(handle: GameHandle): void {
  window.__game = handle;
}

export type Ranges<T> = { [K in keyof T]?: [min: number, max: number, step: number] };

/**
 * Панель ползунков для подбора ощущения руками: открывается клавишей Tab.
 * Ползунок правит тот же объект, который симуляция читает каждый шаг.
 * Кнопка копирует значения — их переносят в файл баланса.
 */
export function createTuningPanel<T extends Record<string, number>>(target: T, ranges: Ranges<T>): void {
  const panel = document.createElement('div');
  panel.className = 'kit-tuning';
  panel.hidden = true;
  const style = document.createElement('style');
  style.textContent = `
    .kit-tuning{position:fixed;top:8px;right:8px;z-index:1000;width:280px;max-height:calc(100vh - 16px);overflow:auto;
      padding:12px;border-radius:8px;background:rgba(10,12,20,.92);color:#e8ecf4;font:12px/1.4 ui-monospace,Menlo,monospace}
    .kit-tuning label{display:block;margin-top:8px}
    .kit-tuning input{width:100%;margin:4px 0 0}
    .kit-tuning button{margin-top:12px;width:100%;height:32px;border:0;border-radius:6px;background:#3b82f6;color:#fff;font:inherit;cursor:pointer}
  `;
  document.head.append(style);

  for (const key of Object.keys(ranges) as (keyof T & string)[]) {
    const range = ranges[key];
    if (!range) continue;
    const label = document.createElement('label');
    const caption = document.createElement('span');
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(range[0]);
    input.max = String(range[1]);
    input.step = String(range[2]);
    input.value = String(target[key]);
    const show = (): void => {
      caption.textContent = `${key} = ${target[key]}`;
    };
    input.addEventListener('input', () => {
      (target as Record<string, number>)[key] = Number(input.value);
      show();
    });
    show();
    label.append(caption, input);
    panel.append(label);
  }

  const copy = document.createElement('button');
  copy.textContent = 'Скопировать значения';
  copy.addEventListener('click', () => {
    const picked: Record<string, number> = {};
    for (const key of Object.keys(ranges)) picked[key] = target[key] as number;
    const json = JSON.stringify(picked, null, 2);
    console.info('TUNING', json);
    void navigator.clipboard?.writeText(json).catch(() => undefined);
    copy.textContent = 'Скопировано';
    setTimeout(() => (copy.textContent = 'Скопировать значения'), 1200);
  });
  panel.append(copy);
  document.body.append(panel);

  addEventListener('keydown', (e) => {
    if (e.code !== 'Tab') return;
    e.preventDefault();
    panel.hidden = !panel.hidden;
  });
}

/** Отладочная строка поверх игры: клавиша O. Показывает FPS, худший кадр, seed и метрики. */
export function createOverlay(read: () => Record<string, string | number>): void {
  const el = document.createElement('pre');
  el.hidden = true;
  el.style.cssText =
    'position:fixed;left:8px;bottom:8px;z-index:1000;margin:0;padding:8px;border-radius:6px;' +
    'background:rgba(10,12,20,.8);color:#9fe8b0;font:11px/1.4 ui-monospace,Menlo,monospace;pointer-events:none';
  document.body.append(el);
  addEventListener('keydown', (e) => {
    if (e.code === 'KeyO') el.hidden = !el.hidden;
  });
  setInterval(() => {
    if (el.hidden) return;
    el.textContent = Object.entries(read())
      .map(([k, v]) => `${k}: ${typeof v === 'number' ? Math.round(v * 100) / 100 : v}`)
      .join('\n');
  }, 250);
}
