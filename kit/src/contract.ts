/** Шаг симуляции в секундах. Игра считается одинаково на 30 и на 144 кадрах в секунду. */
export const STEP = 1 / 60;

export type Outcome = 'playing' | 'won' | 'lost';

/**
 * Правила игры без отрисовки и без браузера.
 * По этому контракту одну и ту же логику гоняют браузер, боты и шлюз.
 */
export interface GameDef<S, I> {
  /** Новая партия. Вся случайность берётся из seed, иначе баг не воспроизвести. */
  create(seed: number): S;
  /** Один шаг длиной STEP, а у игры со своим шагом — длиной stepSeconds. Ввод — намерения игрока на этот шаг. */
  step(state: S, input: I): void;
  outcome(state: S): Outcome;
  /** Числа для отчёта шлюза и для баланса: секунды, счёт, полученный урон. */
  metrics(state: S): Record<string, number>;
  /** Ввод игрока, который ничего не нажимает. */
  idleInput(): I;
  /** Длина шага в секундах, если она не равна STEP: по ней симулятор переводит sim.maxSeconds в число шагов. */
  stepSeconds?: number;
}

export interface BotExpectation {
  outcome: 'won' | 'lost';
  /** Минимальная доля партий с этим исходом, от 0 до 1. */
  minRate: number;
}

export interface Bot<S, I> {
  name: string;
  /** Заранее заданный исход: по нему шлюз решает, прошла ли сборка. */
  expect: BotExpectation;
  /** Возвращает функцию решения на одну партию. */
  play(seed: number): (state: Readonly<S>) => I;
  /** Своя постановка партии для этого бота, например другая сторона или другой соперник; без неё бот играет в game из конфигурации. */
  game?: GameDef<S, I>;
}

/** Требование к числу из симуляции, например «медиана длины партии умного бота от 40 до 120 секунд». */
export interface Target {
  bot: string;
  metric: string;
  stat: 'mean' | 'median' | 'p10' | 'p90' | 'min' | 'max';
  min?: number;
  max?: number;
}

export interface GateConfig<S, I> {
  game: GameDef<S, I>;
  bots: Bot<S, I>[];
  sim: { runs: number; maxSeconds: number };
  targets?: Target[];
  /** Объект чисел баланса. Нужен, чтобы `pnpm sim --set ключ=значение` пробовал числа без правки файла. */
  tuning?: object;
  /**
   * Раскладка проекта, который собран не из шаблона студии. Без этого поля папка игры — корень Vite,
   * а типы проверяет `tsc --noEmit -p .`.
   */
  project?: ProjectLayout;
  smoke: {
    /** Клавиша, которая запускает партию из меню и из экрана итога. Обязательна она или шаги start. */
    startKey?: string;
    /** Шаги, которые запускают партию из меню, если клавиши старта у игры нет. */
    start?: Step[];
    /** Шаги, которые запускают новую партию с экрана итога; без них повторяются шаги start или клавиша startKey. */
    restart?: Step[];
    /** CSS-селектор холста игры: от него считаются точки шагов click и drag. По умолчанию — первый canvas страницы. */
    canvas?: string;
    /** Размеры экрана, на которых идёт сценарий; по умолчанию все четыре. Экраны итога снимаются на первом из них. */
    viewports?: ViewportName[];
    /** Шаги после старта — клавиши, нажатия и перетаскивания мышью или пальцем: проверка «ввод → реакция». */
    hold: Step[];
    /** Метрика, которая обязана измениться после шагов. */
    reacts: string;
    /** Ниже этого FPS шлюз пишет предупреждение, но сборку не заваливает. */
    minFps: number;
    /** Звуки, которые обязаны прозвучать за старт партии и удержания. */
    sounds?: string[];
    /**
     * Проверка пальца на экранах телефона: палец ставится в центр холста и уводится на drag пикселей,
     * метрика reacts обязана меняться и после того, как экрана коснулся и ушёл второй палец.
     */
    touch?: { drag: [number, number]; ms: number };
    /** Полигоны механик: шлюз открывает каждый по адресу ?scene=<scene> на всех размерах экрана. */
    scenes?: SceneCheck[];
  };
}

export interface ProjectLayout {
  /** Папка клиента с index.html и vite.config.ts относительно папки игры, например packages/client. */
  client?: string;
  /** Команда проверки типов: аргументы для `pnpm exec`, например ['tsc', '-b']. */
  typecheck?: string[];
}

export type ViewportName = 'desktop' | 'phone' | 'phone-small' | 'phone-wide';

/**
 * Шаг сценария. На экранах телефона нажатие и перетаскивание делает палец, на компьютере — мышь.
 * - key: клавиши через «+» держатся вместе ms миллисекунд, общая клавиша соседних шагов не отпускается;
 * - click: CSS-селектор элемента страницы или точка холста в долях его ширины и высоты (от 0 до 1);
 * - drag: перетаскивание по холсту из точки в точку в долях холста, ms — сколько указатель держится в конце.
 */
export type Step =
  | { key: string; ms: number }
  | { click: string | [number, number]; ms?: number }
  | { drag: [number, number, number, number]; ms?: number };

export interface SceneCheck {
  /** Значение параметра адреса scene, например gym-dash. Сцена обязана открыться сразу, без меню. */
  scene: string;
  hold?: Step[];
  /** Метрика, которая обязана измениться после шагов. */
  reacts?: string;
  /** Звуки, которые обязаны прозвучать за удержания. */
  sounds?: string[];
}

export type Scene = 'menu' | 'play' | 'pause' | 'result';

/** Что страница игры выставляет в window.__game, чтобы шлюз видел состояние, а не только картинку. */
export interface GameHandle {
  ready: boolean;
  scene(): Scene;
  outcome(): Outcome;
  metrics(): Record<string, number>;
  /** Сколько кадров отрисовано с загрузки страницы. */
  frames(): number;
  /** Сколько раз реально запущен каждый звук. */
  sounds(): Record<string, number>;
}
