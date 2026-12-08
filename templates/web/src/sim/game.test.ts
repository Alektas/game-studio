import { expect, test } from 'vitest';
import { STEP } from '@studio/kit';
import { game } from './game';
import { gyms } from './gym';

// Тесты только там, где поломка молчит: на детерминизме держатся боты, шлюз и воспроизведение багов.

function playFor(seed: number, seconds: number): Record<string, number> {
  const state = game.create(seed);
  for (let i = 0; i < seconds / STEP; i++) {
    game.step(state, { dx: Math.sin(i / 40), dy: Math.cos(i / 55) });
  }
  return game.metrics(state);
}

test('одинаковый seed даёт одинаковую партию', () => {
  expect(playFor(7, 20)).toEqual(playFor(7, 20));
});

test('разные seed дают разные партии', () => {
  expect(playFor(7, 20)).not.toEqual(playFor(8, 20));
});

test('партия на полигоне не кончается', () => {
  const state = gyms['gym-move']!(7);
  for (let i = 0; i < 120 / STEP; i++) game.step(state, game.idleInput());
  expect(game.outcome(state)).toBe('playing');
  expect(state.hits).toBeGreaterThan(0);
});
