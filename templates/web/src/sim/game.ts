import { STEP, createRng, type GameDef, type Outcome, type Rng } from '@studio/kit';
import { balance } from '../config/balance';

// Правила игры. Здесь нет ни отрисовки, ни браузера, ни Math.random:
// этот же код гоняют боты и шлюз без окна.

export interface Vec {
  x: number;
  y: number;
}

export type GameEvent = { type: 'collect' | 'hit' | 'spawn' | 'won' | 'lost'; x: number; y: number };

/** Правила партии. Основная игра и полигон отличаются только ими, шаг симуляции у них общий. */
export interface Rules {
  /** Партия не кончается: удар не снимает жизнь, искры не дают победу, охотников не больше gymHunters. */
  endless: boolean;
}

const MAIN_RULES: Rules = { endless: false };

export interface State {
  rng: Rng;
  rules: Rules;
  time: number;
  player: Vec & { hp: number; invuln: number };
  spark: Vec;
  hunters: Vec[];
  collected: number;
  hits: number;
  distance: number;
  spawnIn: number;
  outcome: Outcome;
  /** События последнего шага: по ним вид рисует частицы и запускает звук. */
  events: GameEvent[];
}

/** Намерение игрока: куда идти. Длина вектора больше 1 обрезается до 1. */
export interface Input {
  dx: number;
  dy: number;
}

const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

function placeSpark(s: State): void {
  const b = balance;
  for (let attempt = 0; attempt < 30; attempt++) {
    s.spark.x = s.rng.range(40, b.arena - 40);
    s.spark.y = s.rng.range(40, b.arena - 40);
    if (dist(s.spark, s.player) >= b.sparkMinDistance) return;
  }
}

function spawnHunter(s: State): void {
  const b = balance;
  const along = s.rng.range(0, b.arena);
  const edge = s.rng.int(4);
  const hunter: Vec =
    edge === 0 ? { x: along, y: 0 } : edge === 1 ? { x: b.arena, y: along } : edge === 2 ? { x: along, y: b.arena } : { x: 0, y: along };
  s.hunters.push(hunter);
  s.events.push({ type: 'spawn', ...hunter });
}

/** Партия с заданными правилами. Игрок стоит в центре арены, если место старта не названо. */
export function createWith(seed: number, rules: Rules, start?: Vec): State {
  const b = balance;
  const s: State = {
    rng: createRng(seed),
    rules: { ...rules },
    time: 0,
    player: { x: start?.x ?? b.arena / 2, y: start?.y ?? b.arena / 2, hp: b.playerHp, invuln: 0 },
    spark: { x: 0, y: 0 },
    hunters: [],
    collected: 0,
    hits: 0,
    distance: 0,
    spawnIn: b.hunterFirstSpawn,
    outcome: 'playing',
    events: [],
  };
  placeSpark(s);
  return s;
}

function step(s: State, input: Input): void {
  s.events.length = 0;
  if (s.outcome !== 'playing') return;
  const b = balance;
  const p = s.player;
  s.time += STEP;
  p.invuln = Math.max(0, p.invuln - STEP);

  const len = Math.hypot(input.dx, input.dy);
  if (len > 0) {
    const scale = (b.playerSpeed * STEP) / Math.max(1, len);
    const nx = clamp(p.x + input.dx * scale, b.playerRadius, b.arena - b.playerRadius);
    const ny = clamp(p.y + input.dy * scale, b.playerRadius, b.arena - b.playerRadius);
    s.distance += Math.hypot(nx - p.x, ny - p.y);
    p.x = nx;
    p.y = ny;
  }

  if (dist(p, s.spark) < b.playerRadius + b.sparkRadius) {
    s.collected++;
    s.events.push({ type: 'collect', x: s.spark.x, y: s.spark.y });
    if (!s.rules.endless && s.collected >= b.sparksToWin) {
      s.outcome = 'won';
      s.events.push({ type: 'won', x: p.x, y: p.y });
      return;
    }
    placeSpark(s);
  }

  s.spawnIn -= STEP;
  if (s.spawnIn <= 0 && s.hunters.length < (s.rules.endless ? b.gymHunters : b.hunterMax)) {
    spawnHunter(s);
    s.spawnIn = b.hunterSpawnEvery;
  }

  const speed = (b.hunterSpeed + b.hunterSpeedPerSpark * s.collected) * STEP;
  for (const h of s.hunters) {
    const d = dist(h, p) || 1;
    h.x += ((p.x - h.x) / d) * speed;
    h.y += ((p.y - h.y) / d) * speed;
  }
  // Охотники расталкивают друг друга, иначе стая слипается в одну точку.
  for (let i = 0; i < s.hunters.length; i++) {
    for (let j = i + 1; j < s.hunters.length; j++) {
      const a = s.hunters[i]!;
      const c = s.hunters[j]!;
      const d = dist(a, c) || 1;
      const overlap = b.hunterRadius * 2 - d;
      if (overlap <= 0) continue;
      const px = ((a.x - c.x) / d) * overlap * 0.5;
      const py = ((a.y - c.y) / d) * overlap * 0.5;
      a.x += px;
      a.y += py;
      c.x -= px;
      c.y -= py;
    }
  }

  if (p.invuln > 0) return;
  for (const h of s.hunters) {
    const d = dist(h, p) || 1;
    if (d >= b.playerRadius + b.hunterRadius) continue;
    if (!s.rules.endless) p.hp--;
    s.hits++;
    p.invuln = b.invulnSeconds;
    p.x = clamp(p.x + ((p.x - h.x) / d) * b.knockback, b.playerRadius, b.arena - b.playerRadius);
    p.y = clamp(p.y + ((p.y - h.y) / d) * b.knockback, b.playerRadius, b.arena - b.playerRadius);
    s.events.push({ type: 'hit', x: p.x, y: p.y });
    if (p.hp <= 0) {
      s.outcome = 'lost';
      s.events.push({ type: 'lost', x: p.x, y: p.y });
    }
    return;
  }
}

export const game: GameDef<State, Input> = {
  create: (seed) => createWith(seed, MAIN_RULES),
  step,
  outcome: (s) => s.outcome,
  metrics: (s) => ({
    seconds: Math.round(s.time * 10) / 10,
    collected: s.collected,
    hits: s.hits,
    hp: s.player.hp,
    distance: Math.round(s.distance),
  }),
  idleInput: () => ({ dx: 0, dy: 0 }),
};

/** Готовый исход без игры: адрес ?state=won или ?state=lost открывает экран итога для снимков. */
export function forceOutcome(s: State, outcome: 'won' | 'lost'): void {
  s.outcome = outcome;
}
