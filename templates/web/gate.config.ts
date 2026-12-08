import type { GateConfig } from '@studio/kit';
import { human, idle, naive, smart } from './bots/bots';
import { balance } from './src/config/balance';
import { game, type Input, type State } from './src/sim/game';

// Определение готовности, которое проверяет машина. Критерии для человека записаны в GAME.md.
export default {
  game,
  bots: [idle, naive, smart, human],
  sim: { runs: 200, maxSeconds: 240 },
  tuning: balance,
  targets: [
    // Партия умелого игрока не короче 30 секунд и не длиннее двух минут.
    { bot: 'умный', metric: 'seconds', stat: 'median', min: 30, max: 120 },
    // Бездельник проигрывает быстро: угроза приходит в первые секунды.
    { bot: 'бездельник', metric: 'seconds', stat: 'p90', max: 30 },
  ],
  smoke: {
    startKey: 'Enter',
    hold: [{ key: 'KeyD', ms: 400 }],
    reacts: 'distance',
    minFps: 30,
    // Кнопка «Играть» и клавиша старта щёлкают.
    sounds: ['click'],
    // Палец ведёт игрока вниз от центра арены; второй палец управление не отбирает.
    touch: { drag: [0, 60], ms: 300 },
    // Полигоны из src/sim/gym.ts: каждый открывается сразу и отвечает на ввод.
    scenes: [{ scene: 'gym-move', hold: [{ key: 'KeyD', ms: 300 }], reacts: 'distance' }],
  },
} satisfies GateConfig<State, Input>;
