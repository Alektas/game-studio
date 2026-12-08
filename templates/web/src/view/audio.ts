// Единственная точка запуска звука. Журнал считает только реально сыгранные звуки:
// по нему шлюз и человек видят, что действие не осталось немым.

type Sound = 'collect' | 'hit' | 'spawn' | 'won' | 'lost' | 'click';

const TONES: Record<Sound, { from: number; to: number; ms: number; type: OscillatorType; gain: number }> = {
  collect: { from: 660, to: 990, ms: 120, type: 'triangle', gain: 0.18 },
  hit: { from: 220, to: 70, ms: 220, type: 'sawtooth', gain: 0.22 },
  spawn: { from: 140, to: 180, ms: 90, type: 'sine', gain: 0.08 },
  won: { from: 520, to: 1040, ms: 500, type: 'triangle', gain: 0.2 },
  lost: { from: 300, to: 60, ms: 600, type: 'sawtooth', gain: 0.2 },
  click: { from: 440, to: 440, ms: 50, type: 'sine', gain: 0.1 },
};

let ctx: AudioContext | null = null;
const log: Record<string, number> = {};

/** Браузер разрешает звук только после первого действия игрока. */
export function unlockAudio(): void {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
}

export function playSound(name: Sound): void {
  if (!ctx || ctx.state !== 'running') return;
  const tone = TONES[name];
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = tone.type;
  osc.frequency.setValueAtTime(tone.from, now);
  osc.frequency.exponentialRampToValueAtTime(tone.to, now + tone.ms / 1000);
  gain.gain.setValueAtTime(tone.gain, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + tone.ms / 1000);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + tone.ms / 1000);
  log[name] = (log[name] ?? 0) + 1;
}

export const soundLog = (): Record<string, number> => ({ ...log });
