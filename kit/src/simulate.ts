import { STEP, type Bot, type BotExpectation, type GameDef, type Target } from './contract.ts';

export interface Stat {
  mean: number;
  median: number;
  p10: number;
  p90: number;
  min: number;
  max: number;
}

export interface BotReport {
  bot: string;
  expect: BotExpectation;
  runs: number;
  won: number;
  lost: number;
  /** Партии, которые не закончились за отведённое время. */
  timeout: number;
  /** Доля партий с ожидаемым исходом. */
  rate: number;
  ok: boolean;
  metrics: Record<string, Stat>;
  /** Первые seed с неожиданным исходом: с ними партия воспроизводится в браузере через ?seed=. */
  failSeeds: number[];
}

export interface TargetReport {
  target: Target;
  value: number | null;
  ok: boolean;
}

function stat(values: number[]): Stat {
  const s = [...values].sort((a, b) => a - b);
  const at = (q: number): number => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
  const sum = s.reduce((acc, v) => acc + v, 0);
  return {
    mean: s.length ? sum / s.length : 0,
    median: at(0.5),
    p10: at(0.1),
    p90: at(0.9),
    min: s[0] ?? 0,
    max: s[s.length - 1] ?? 0,
  };
}

/** Прогоняет бота по партиям без браузера и сверяет исходы с ожиданием бота. */
export function simulate<S, I>(
  game: GameDef<S, I>,
  bot: Bot<S, I>,
  opts: { runs: number; maxSeconds: number; seed0?: number },
): BotReport {
  const seed0 = opts.seed0 ?? 1;
  const maxSteps = Math.ceil(opts.maxSeconds / (game.stepSeconds ?? STEP));
  const samples: Record<string, number[]> = {};
  const failSeeds: number[] = [];
  let won = 0;
  let lost = 0;
  let timeout = 0;

  for (let i = 0; i < opts.runs; i++) {
    const seed = seed0 + i;
    const state = game.create(seed);
    const decide = bot.play(seed);
    let steps = 0;
    while (game.outcome(state) === 'playing' && steps < maxSteps) {
      game.step(state, decide(state));
      steps++;
    }
    const outcome = game.outcome(state);
    if (outcome === 'won') won++;
    else if (outcome === 'lost') lost++;
    else timeout++;
    if (outcome !== bot.expect.outcome && failSeeds.length < 5) failSeeds.push(seed);
    for (const [key, value] of Object.entries(game.metrics(state))) {
      (samples[key] ??= []).push(value);
    }
  }

  const hits = bot.expect.outcome === 'won' ? won : lost;
  const rate = opts.runs ? hits / opts.runs : 0;
  const metrics: Record<string, Stat> = {};
  for (const [key, values] of Object.entries(samples)) metrics[key] = stat(values);
  return {
    bot: bot.name,
    expect: bot.expect,
    runs: opts.runs,
    won,
    lost,
    timeout,
    rate,
    ok: rate >= bot.expect.minRate,
    metrics,
    failSeeds,
  };
}

export function checkTargets(reports: BotReport[], targets: Target[]): TargetReport[] {
  return targets.map((target) => {
    const report = reports.find((r) => r.bot === target.bot);
    const value = report?.metrics[target.metric]?.[target.stat] ?? null;
    const ok =
      value !== null &&
      (target.min === undefined || value >= target.min) &&
      (target.max === undefined || value <= target.max);
    return { target, value, ok };
  });
}
