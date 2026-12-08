import { humanize, type Bot } from '@studio/kit';
import { balance } from '../src/config/balance';
import type { Input, State } from '../src/sim/game';

// Боты с заранее заданным исходом. Сборка, в которой бездельник выживает
// или прямолинейная стратегия проходит игру, шлюз не проходит.

/** Ничего не нажимает: обязан проиграть. Если он выживает, в игре нет угрозы. */
export const idle: Bot<State, Input> = {
  name: 'бездельник',
  expect: { outcome: 'lost', minRate: 1 },
  play: () => () => ({ dx: 0, dy: 0 }),
};

/** Одна дешёвая стратегия — бежать к искре напролом. Если она побеждает, уклоняться незачем. */
export const naive: Bot<State, Input> = {
  name: 'напролом',
  expect: { outcome: 'lost', minRate: 0.6 },
  play: () => (s) => ({ dx: s.spark.x - s.player.x, dy: s.spark.y - s.player.y }),
};

/** Идёт к искре и обходит охотников: обязан побеждать, иначе игру нельзя пройти. */
export const smart: Bot<State, Input> = {
  name: 'умный',
  // Замер на 200 партиях — 90% побед. Порог стоит ниже замера, чтобы шлюз не краснел от мелкой правки.
  expect: { outcome: 'won', minRate: 0.85 },
  play: () => (s) => {
    // Перебирает 16 направлений и берёт то, что ближе всего подводит к искре,
    // не подпуская охотников через треть секунды и через секунду.
    const b = balance;
    const p = s.player;
    const hunterSpeed = b.hunterSpeed + b.hunterSpeedPerSpark * s.collected;
    const safe = b.playerRadius + b.hunterRadius + 14;
    const at = (dx: number, dy: number, t: number): [number, number] => [
      Math.max(b.playerRadius, Math.min(b.arena - b.playerRadius, p.x + dx * b.playerSpeed * t)),
      Math.max(b.playerRadius, Math.min(b.arena - b.playerRadius, p.y + dy * b.playerSpeed * t)),
    ];
    // До близкой искры смотреть на секунду вперёд нельзя: все направления её проскакивают, и бот кружит.
    const reach = Math.min(1, Math.hypot(s.spark.x - p.x, s.spark.y - p.y) / b.playerSpeed);
    let best = { dx: 0, dy: 0 };
    let bestScore = -Infinity;
    for (let i = 0; i < DIRECTIONS; i++) {
      const dx = Math.cos((i / DIRECTIONS) * Math.PI * 2);
      const dy = Math.sin((i / DIRECTIONS) * Math.PI * 2);
      const [gx, gy] = at(dx, dy, reach);
      let score = -Math.hypot(s.spark.x - gx, s.spark.y - gy);
      for (const t of [0.3, 1]) {
        const [x, y] = at(dx, dy, t);
        let nearest = Infinity;
        for (const h of s.hunters) {
          nearest = Math.min(nearest, Math.hypot(h.x - x, h.y - y) - hunterSpeed * t);
        }
        if (nearest < safe) score -= (safe - nearest) * (t < 1 ? 40 : 8);
      }
      if (score > bestScore) {
        bestScore = score;
        best = { dx, dy };
      }
    }
    return best;
  },
};

const DIRECTIONS = 16;

/** Тот же умный бот с человеческой реакцией: по нему сверяют, что игра по силам человеку. */
export const human = humanize(smart, {
  reactionMs: 250,
  lapsesPerMinute: 6,
  lapseMs: 400,
  expect: { outcome: 'won', minRate: 0.6 },
});
