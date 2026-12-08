import { STEP, type Bot, type BotExpectation } from './contract.ts';
import { createRng } from './rng.ts';

/**
 * Делает из бота игрока с человеческими слабостями: он реагирует с задержкой и иногда «залипает».
 * Бот-оптимизатор проходит то, что человеку не по силам, поэтому сложность сверяют с таким ботом.
 */
export function humanize<S, I>(
  bot: Bot<S, I>,
  opts: { reactionMs: number; lapsesPerMinute: number; lapseMs: number; expect: BotExpectation },
): Bot<S, I> {
  const delay = Math.max(1, Math.round(opts.reactionMs / 1000 / STEP));
  const lapseSteps = Math.max(1, Math.round(opts.lapseMs / 1000 / STEP));
  const lapseChance = (opts.lapsesPerMinute / 60) * STEP;
  return {
    name: `${bot.name}-человек`,
    expect: opts.expect,
    play(seed) {
      const decide = bot.play(seed);
      const rng = createRng(seed ^ 0x9e3779b9);
      const queue: I[] = [];
      let held: I | null = null;
      let lapseLeft = 0;
      return (state) => {
        queue.push(decide(state));
        const delayed = queue.length > delay ? queue.shift()! : queue[0]!;
        if (lapseLeft > 0) {
          lapseLeft--;
          return held ?? delayed;
        }
        if (rng.next() < lapseChance) lapseLeft = lapseSteps;
        held = delayed;
        return delayed;
      };
    },
  };
}
