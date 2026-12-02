/*
 * Holiday UI fireworks - adapted from animate-ui's FireworksBackground
 * (https://animate-ui.com/docs/components/backgrounds/fireworks,
 * registry/components/backgrounds/fireworks/index.tsx), which credits Matt
 * Cannon's CodePen for the inspiration.
 *
 * Changes for OrbitsWorks: no React component and no timers of its own (it
 * runs inside our one effects engine as a short SPECIAL, scoped to the banner
 * canvas); motion scaled by frame time so it looks the same at any refresh
 * rate; our colors; smaller, fewer particles; random numbers from the engine;
 * no click-to-launch.
 *
 * Original license (full text in fireworks.LICENSE.md next to this file):
 * MIT + Commons Clause License Condition
 * Copyright (c) 2025 Elliot Sutton
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, and distribute the Software as part of
 * an application, website, or product, subject to the following conditions:
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 * Commons Clause Restriction: You may use this Software, including for any
 * commercial purpose, so long as you do not sell or redistribute the
 * components themselves in their original form - whether alone or in a
 * bundle.
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */
import type { FxEnv, FxSpecial } from "@/lib/seasonal/effects/types";

type Rnd = () => number;
type Span = { min: number; max: number } | number;

const rand = (r: Rnd, min: number, max: number) => r() * (max - min) + min;
const randInt = (r: Rnd, min: number, max: number) => Math.floor(r() * (max - min) + min);
const getValueByRange = (r: Rnd, range: Span) => (typeof range === "number" ? range : rand(r, range.min, range.max));

type ParticleType = {
  x: number;
  y: number;
  color: string;
  vx: number;
  vy: number;
  gravity: number;
  friction: number;
  alpha: number;
  decay: number;
  size: number;
  update: (k: number) => void;
  draw: (ctx: CanvasRenderingContext2D) => void;
  isAlive: () => boolean;
};

function createParticle(
  r: Rnd,
  x: number,
  y: number,
  color: string,
  speed: number,
  direction: number,
  gravity: number,
  friction: number,
  size: number
): ParticleType {
  return {
    x,
    y,
    color,
    vx: Math.cos(direction) * speed,
    vy: Math.sin(direction) * speed,
    gravity,
    friction,
    alpha: 1,
    decay: rand(r, 0.008, 0.02),
    size,
    // k = frames elapsed at 60 fps (the original moved a fixed step per frame).
    update(k) {
      const f = Math.pow(this.friction, k);
      this.vx *= f;
      this.vy *= f;
      this.vy += this.gravity * k;
      this.x += this.vx * k;
      this.y += this.vy * k;
      this.alpha -= this.decay * k;
    },
    draw(ctx) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, this.alpha);
      ctx.beginPath();
      ctx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
      ctx.fillStyle = this.color;
      ctx.fill();
      ctx.restore();
    },
    isAlive() {
      return this.alpha > 0;
    },
  };
}

type FireworkType = {
  x: number;
  y: number;
  targetY: number;
  color: string;
  size: number;
  vx: number;
  vy: number;
  trail: { x: number; y: number }[];
  trailLength: number;
  update: (k: number) => boolean;
  explode: () => void;
  draw: (ctx: CanvasRenderingContext2D) => void;
};

function createFirework(
  r: Rnd,
  x: number,
  y: number,
  targetY: number,
  color: string,
  speed: number,
  size: number,
  particleSpeed: Span,
  particleSize: Span,
  particleCount: { min: number; max: number },
  onExplode: (particles: ParticleType[]) => void
): FireworkType {
  const angle = -Math.PI / 2 + rand(r, -0.2, 0.2);
  return {
    x,
    y,
    targetY,
    color,
    size,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    trail: [],
    trailLength: randInt(r, 8, 16),
    update(k) {
      this.trail.push({ x: this.x, y: this.y });
      if (this.trail.length > this.trailLength) this.trail.shift();
      this.x += this.vx * k;
      this.y += this.vy * k;
      this.vy += 0.02 * k;
      if (this.vy >= 0 || this.y <= this.targetY) {
        this.explode();
        return false;
      }
      return true;
    },
    explode() {
      const n = randInt(r, particleCount.min, particleCount.max);
      const particles: ParticleType[] = [];
      for (let i = 0; i < n; i++) {
        particles.push(
          createParticle(
            r,
            this.x,
            this.y,
            this.color,
            getValueByRange(r, particleSpeed),
            rand(r, 0, Math.PI * 2),
            0.03,
            0.97,
            getValueByRange(r, particleSize)
          )
        );
      }
      onExplode(particles);
    },
    draw(ctx) {
      ctx.save();
      ctx.beginPath();
      if (this.trail.length > 1) {
        ctx.moveTo(this.trail[0]?.x ?? this.x, this.trail[0]?.y ?? this.y);
        for (const point of this.trail) ctx.lineTo(point.x, point.y);
      } else {
        ctx.moveTo(this.x, this.y);
        ctx.lineTo(this.x, this.y);
      }
      ctx.strokeStyle = this.color;
      ctx.lineWidth = this.size;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();
    },
  };
}

// SPECIAL: 1-N small rockets rise from the lower banner area and burst in the
// strip. Done when everything has faded (2-5 s).
export function fireworks(o: { colors: string[]; rockets: number }): (env: FxEnv) => FxSpecial {
  return (env) => {
    const r = env.random;
    const rockets: FireworkType[] = [];
    const sparks: ParticleType[] = [];
    const launchAt = Array.from({ length: o.rockets }, (_, i) => i * rand(r, 0.35, 0.7));
    let launched = 0;
    let t = 0;
    const special: FxSpecial = {
      done: false,
      update(dt) {
        t += dt;
        const k = dt * 60;
        while (launched < o.rockets && t >= launchAt[launched]) {
          rockets.push(
            createFirework(
              r,
              rand(r, env.width * 0.12, env.width * 0.88),
              env.height * 0.85,
              rand(r, 6, env.bannerH - 6),
              o.colors[randInt(r, 0, o.colors.length)] ?? o.colors[0],
              rand(r, 3.2, 4.2),
              rand(r, 1.2, 1.8),
              { min: 0.5, max: 1.8 },
              { min: 0.6, max: 1.4 },
              { min: 26, max: 46 },
              (ps) => sparks.push(...ps)
            )
          );
          launched++;
        }
        for (let i = rockets.length - 1; i >= 0; i--) if (!rockets[i].update(k)) rockets.splice(i, 1);
        for (let i = sparks.length - 1; i >= 0; i--) {
          sparks[i].update(k);
          if (!sparks[i].isAlive()) sparks.splice(i, 1);
        }
        const empty = launched === o.rockets && rockets.length === 0 && sparks.length === 0;
        if ((empty && t >= 2) || t >= 5) special.done = true;
      },
      draw(g) {
        for (const f of rockets) f.draw(g);
        for (const p of sparks) p.draw(g);
      },
    };
    return special;
  };
}
