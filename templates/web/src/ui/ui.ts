import type { Scene } from '@studio/kit';
import { balance } from '../config/balance';
import type { State } from '../sim/game';
import './style.css';

// Интерфейс читает состояние и отправляет намерения («играть», «пауза»). Состояние игры он не меняет.

export type Intent = 'start' | 'pause' | 'resume' | 'menu';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

export function createUi(onIntent: (intent: Intent) => void): {
  show(scene: Scene, state: State): void;
  update(state: State): void;
} {
  const hud = el('hud');
  const hp = el('hud-hp');
  const score = el('hud-score');
  const gymHint = el('gym-hint');
  const screens: Record<Exclude<Scene, 'play'>, HTMLElement> = {
    menu: el('screen-menu'),
    pause: el('screen-pause'),
    result: el('screen-result'),
  };

  el('title').textContent = document.title;
  el('goal').textContent = `Собери ${balance.sparksToWin} искр и не попадись охотникам.`;
  el('controls').textContent = matchMedia('(pointer: coarse)').matches
    ? 'Веди пальцем по экрану, чтобы двигаться.'
    : 'Движение — WASD или стрелки, пауза — Esc, старт — Enter.';

  gymHint.textContent = matchMedia('(pointer: coarse)').matches
    ? 'Полигон: веди пальцем по экрану, чтобы двигаться.'
    : 'Полигон: WASD или стрелки двигают игрока, R начинает заново, Tab открывает ползунки, O — отладочную строку.';

  const bind = (id: string, intent: Intent): void => el(id).addEventListener('click', () => onIntent(intent));
  bind('btn-start', 'start');
  bind('btn-again', 'start');
  bind('btn-pause', 'pause');
  bind('btn-resume', 'resume');
  bind('btn-pause-menu', 'menu');
  bind('btn-result-menu', 'menu');

  let shownHp = -1;
  let shownScore = '';

  return {
    show(scene, state) {
      hud.hidden = scene === 'menu';
      gymHint.hidden = !state.rules.endless || scene === 'menu';
      for (const [name, node] of Object.entries(screens)) node.hidden = name !== scene;
      if (scene !== 'result') return;
      const won = state.outcome === 'won';
      const title = el('result-title');
      title.textContent = won ? 'Победа' : 'Поражение';
      title.className = won ? 'result-won' : 'result-lost';
      el('result-stats').textContent = won
        ? `Все искры собраны за ${Math.round(state.time)} с, пропущено ударов: ${state.hits}.`
        : `Собрано искр: ${state.collected} из ${balance.sparksToWin}.`;
    },

    update(state) {
      if (state.player.hp !== shownHp) {
        shownHp = state.player.hp;
        hp.replaceChildren(
          ...Array.from({ length: balance.playerHp }, (_, i) => {
            const dot = document.createElement('span');
            dot.className = i < shownHp ? 'hp' : 'hp lost';
            return dot;
          }),
        );
      }
      // На полигоне партия не кончается, поэтому цели в счётчике нет.
      const scoreText = state.rules.endless ? `Искры: ${state.collected}` : `${state.collected} / ${balance.sparksToWin}`;
      if (scoreText !== shownScore) {
        shownScore = scoreText;
        score.textContent = scoreText;
      }
    },
  };
}
