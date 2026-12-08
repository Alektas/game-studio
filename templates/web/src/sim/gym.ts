import { createWith, type State } from './game';

// Полигоны механик: адрес ?scene=<имя> открывает полигон сразу, без меню, и партия на нём не кончается.
// Шаг симуляции тот же, что в игре: отличаются только правила партии и место старта.
// Новая механика получает здесь строку, а в gate.config.ts — проверку в smoke.scenes.

export const gyms: Record<string, (seed: number) => State> = {
  /** Полигон движения: скорость игрока, остановка у стен, сбор искры, один охотник. */
  'gym-move': (seed) => createWith(seed, { endless: true }),
};
