import { balance } from '../config/balance';
import type { GameEvent, State } from '../sim/game';

// Вид: читает состояние и рисует. Ничего не решает и состояние не меняет.
// Частицы и тряска живут только здесь, поэтому правка эффектов не трогает правила.

const COLOR = {
  arena: '#121a2f',
  grid: '#1b2540',
  player: '#5eead4',
  spark: '#ffd166',
  hunter: '#ff5d73',
  white: '#ffffff',
};

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  color: string;
}

export function createRenderer(canvas: HTMLCanvasElement): {
  resize(): void;
  onEvents(events: GameEvent[]): void;
  draw(state: State): void;
} {
  const g = canvas.getContext('2d')!;
  const particles: Particle[] = [];
  let shake = 0;
  let size = 0;
  let last = performance.now();

  const burst = (x: number, y: number, color: string, count: number, speed: number): void => {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const v = speed * (0.4 + Math.random() * 0.6);
      particles.push({ x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v, life: 1, color });
    }
  };

  const circle = (x: number, y: number, r: number, color: string, glow: number): void => {
    g.shadowColor = color;
    g.shadowBlur = glow;
    g.fillStyle = color;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  };

  return {
    resize() {
      const stage = canvas.parentElement!;
      size = Math.floor(Math.min(stage.clientWidth, stage.clientHeight));
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.style.width = `${size}px`;
      canvas.style.height = `${size}px`;
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
    },

    onEvents(events) {
      for (const e of events) {
        if (e.type === 'collect') burst(e.x, e.y, COLOR.spark, 14, 220);
        if (e.type === 'hit') {
          burst(e.x, e.y, COLOR.hunter, 18, 280);
          shake = 10;
        }
        if (e.type === 'won') burst(e.x, e.y, COLOR.player, 40, 360);
        if (e.type === 'lost') burst(e.x, e.y, COLOR.white, 40, 300);
      }
    },

    draw(state) {
      const now = performance.now();
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const b = balance;
      const k = canvas.width / b.arena;

      g.setTransform(1, 0, 0, 1, 0, 0);
      g.shadowBlur = 0;
      g.fillStyle = COLOR.arena;
      g.fillRect(0, 0, canvas.width, canvas.height);

      shake = Math.max(0, shake - dt * 40);
      g.setTransform(k, 0, 0, k, (Math.random() - 0.5) * shake * k, (Math.random() - 0.5) * shake * k);

      g.strokeStyle = COLOR.grid;
      g.lineWidth = 1;
      g.beginPath();
      for (let v = 0; v <= b.arena; v += 60) {
        g.moveTo(v, 0);
        g.lineTo(v, b.arena);
        g.moveTo(0, v);
        g.lineTo(b.arena, v);
      }
      g.stroke();

      const pulse = 1 + Math.sin(now / 160) * 0.15;
      circle(state.spark.x, state.spark.y, b.sparkRadius * pulse, COLOR.spark, 24);
      for (const h of state.hunters) circle(h.x, h.y, b.hunterRadius, COLOR.hunter, 14);

      // Мигание показывает неуязвимость после удара.
      const blink = state.player.invuln > 0 && Math.floor(now / 80) % 2 === 0;
      if (!blink) circle(state.player.x, state.player.y, b.playerRadius, COLOR.player, 18);

      g.shadowBlur = 0;
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i]!;
        p.life -= dt * 1.8;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        g.globalAlpha = p.life;
        g.fillStyle = p.color;
        g.fillRect(p.x - 2, p.y - 2, 4, 4);
      }
      g.globalAlpha = 1;
    },
  };
}
