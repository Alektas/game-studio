import type { Input } from '../sim/game';

// Управление: клавиатура и палец превращаются в намерения игрока. Правил игры здесь нет.
// Клавиши читаются по физическому коду, поэтому русская раскладка управление не ломает.

export type Action = 'start' | 'pause' | 'restart';

const MOVE: Record<string, [number, number]> = {
  KeyW: [0, -1],
  ArrowUp: [0, -1],
  KeyS: [0, 1],
  ArrowDown: [0, 1],
  KeyA: [-1, 0],
  ArrowLeft: [-1, 0],
  KeyD: [1, 0],
  ArrowRight: [1, 0],
};

// Каждая клавиша делает ровно одно действие.
const ACTIONS: Record<string, Action> = { Enter: 'start', Escape: 'pause', KeyR: 'restart' };

/** Смещение пальца в пикселях, при котором персонаж идёт в полную скорость. */
const STICK_RADIUS = 48;

export function createInput(surface: HTMLElement, onAction: (action: Action) => void): { read(): Input } {
  const held = new Set<string>();
  let stick: { id: number; x0: number; y0: number; dx: number; dy: number } | null = null;

  addEventListener('keydown', (e) => {
    // Сочетания с Cmd, Ctrl и Alt принадлежат браузеру: Cmd+R обязан перезагружать страницу.
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.repeat) return;
    const action = ACTIONS[e.code];
    if (action) {
      e.preventDefault();
      onAction(action);
    } else if (MOVE[e.code]) {
      e.preventDefault();
      held.add(e.code);
    }
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => held.clear());

  surface.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    // Пока первый палец ведёт игрока, второй управление не отбирает.
    if (stick) return;
    stick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, dy: 0 };
    surface.setPointerCapture(e.pointerId);
  });
  surface.addEventListener('pointermove', (e) => {
    if (!stick || e.pointerId !== stick.id) return;
    stick.dx = (e.clientX - stick.x0) / STICK_RADIUS;
    stick.dy = (e.clientY - stick.y0) / STICK_RADIUS;
  });
  const release = (e: PointerEvent): void => {
    if (stick && e.pointerId === stick.id) stick = null;
  };
  surface.addEventListener('pointerup', release);
  surface.addEventListener('pointercancel', release);

  return {
    read() {
      if (stick) return { dx: stick.dx, dy: stick.dy };
      let dx = 0;
      let dy = 0;
      for (const code of held) {
        dx += MOVE[code]![0];
        dy += MOVE[code]![1];
      }
      return { dx, dy };
    },
  };
}
