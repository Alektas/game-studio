import type { Scene } from '@studio/kit';
import { exposeGame, readParams, runLoop } from '@studio/kit/browser';
import { createInput } from './input/input';
import { forceOutcome, game } from './sim/game';
import { gyms } from './sim/gym';
import { createUi, type Intent } from './ui/ui';
import { playSound, soundLog, unlockAudio } from './view/audio';
import { createRenderer } from './view/render';

// Сборка частей: правила (sim), числа (config), вид (view), управление (input), интерфейс (ui).
// Здесь только переходы между сценами и главный цикл.

const params = readParams();
const canvas = document.getElementById('canvas') as HTMLCanvasElement;
const renderer = createRenderer(canvas);

// Полигон механики: адрес ?scene=gym-<имя> открывает его сразу, без меню.
const gym = params.scene ? gyms[params.scene] : undefined;

let scene: Scene = gym ? 'play' : 'menu';
let runs = 0;
let state = gym ? gym(params.seed) : game.create(params.seed);

const setScene = (next: Scene): void => {
  scene = next;
  ui.show(scene, state);
};

const start = (): void => {
  // С ?seed= первая партия идёт ровно с этим seed: баг из отчёта воспроизводится по адресу.
  // Полигон каждый раз начинается с одного seed: попытки сравниваются в одинаковых условиях.
  state = gym ? gym(params.seed) : game.create(params.seed + runs++);
  setScene('play');
};

const onIntent = (intent: Intent): void => {
  unlockAudio();
  playSound('click');
  if (intent === 'start') start();
  if (intent === 'pause' && scene === 'play') setScene('pause');
  if (intent === 'resume' && scene === 'pause') setScene('play');
  if (intent === 'menu') setScene('menu');
};

const ui = createUi(onIntent);
// Палец ведёт персонажа с любого места под шапкой, а не только с квадрата арены.
const input = createInput(document.getElementById('stage')!, (action) => {
  if (action === 'start' && scene !== 'play') onIntent(scene === 'pause' ? 'resume' : 'start');
  if (action === 'pause') onIntent(scene === 'pause' ? 'resume' : 'pause');
  if (action === 'restart' && gym) onIntent('start');
});

// На полигоне нет кнопки «Играть», поэтому звук включается первым нажатием клавиши или касанием.
if (gym) {
  addEventListener('keydown', unlockAudio, { once: true });
  addEventListener('pointerdown', unlockAudio, { once: true });
}

// Размер арены следит за местом под шапкой: шапка появляется при старте партии и сжимает сцену.
new ResizeObserver(() => renderer.resize()).observe(document.getElementById('stage')!);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && scene === 'play') setScene('pause');
});

if (params.state === 'won' || params.state === 'lost') {
  forceOutcome(state, params.state);
  scene = 'result';
}

renderer.resize();
ui.show(scene, state);
ui.update(state);

const loop = runLoop(
  () => {
    if (scene !== 'play') return;
    game.step(state, input.read());
    renderer.onEvents(state.events);
    for (const e of state.events) playSound(e.type);
    ui.update(state);
    if (game.outcome(state) !== 'playing') setScene('result');
  },
  () => renderer.draw(state),
);

exposeGame({
  ready: true,
  scene: () => scene,
  outcome: () => game.outcome(state),
  metrics: () => game.metrics(state),
  frames: () => loop.frames(),
  sounds: soundLog,
});

// На полигоне ползунки и отладочная строка нужны всегда: ради них он и открывается.
if (params.debug || gym) {
  void import('./debug/debug').then((m) =>
    m.installDebug(() => ({
      fps: loop.fps(),
      'худший кадр, мс': loop.worstFrameMs(),
      seed: gym ? params.seed : params.seed + Math.max(0, runs - 1),
      сцена: scene,
      ...game.metrics(state),
      звуки: Object.entries(soundLog())
        .map(([name, count]) => `${name} ${count}`)
        .join(', '),
    })),
  );
}
