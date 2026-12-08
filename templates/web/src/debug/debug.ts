import { createOverlay, createTuningPanel } from '@studio/kit/browser';
import { balance } from '../config/balance';

// Отладка: Tab открывает ползунки ощущения, O — строку с FPS и метриками.
// В обычной сборке модуль не подключается: main.ts грузит его с ?debug, на полигоне и в режиме разработки.

export function installDebug(read: () => Record<string, string | number>): void {
  createTuningPanel(balance, {
    playerSpeed: [120, 400, 5],
    invulnSeconds: [0.2, 3, 0.1],
    knockback: [0, 200, 5],
    hunterSpeed: [60, 260, 5],
    hunterSpeedPerSpark: [0, 20, 1],
    hunterSpawnEvery: [0.5, 8, 0.1],
    hunterMax: [1, 20, 1],
    sparksToWin: [3, 30, 1],
    gymHunters: [0, 6, 1],
  });
  createOverlay(read);
}
