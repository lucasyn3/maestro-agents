import { useCallback, useEffect, useRef, useState } from 'react';

// Whoever asked their system for less motion gets a canvas that stands still.
const asked = window.matchMedia('(prefers-reduced-motion: reduce)');
export const still = () => asked.matches;

export interface Spring {
  pull: number;
  drag: number; // low: swings before it rests; high: glides there and stops
  reach: number; // how far a point may stray from its target
}

// Points (x, y, x, y...) that follow others as if hanging from springs. When `plucked` turns on, they get a small tug.
export function useSpring(target: number[], { pull, drag, reach }: Spring, plucked = false): number[] {
  const [at, setAt] = useState(target);
  const s = useRef({ at: [...target], speed: target.map(() => 0), target, frame: 0, last: 0 });

  const run = useCallback(() => {
    const p = s.current;
    if (p.frame) return;
    p.last = performance.now();
    const step = (now: number) => {
      // Small fixed steps: a slow frame must not make the spring blow up.
      let left = Math.min(0.05, Math.max(0, now - p.last) / 1000);
      p.last = now;
      while (left > 0) {
        const dt = Math.min(left, 0.008);
        left -= dt;
        for (let i = 0; i < p.at.length; i++) {
          p.speed[i] += ((p.target[i] - p.at[i]) * pull - p.speed[i] * drag) * dt;
          p.at[i] += p.speed[i] * dt;
        }
      }
      let resting = true;
      for (let i = 0; i < p.at.length; i += 2) {
        const dx = p.at[i] - p.target[i];
        const dy = p.at[i + 1] - p.target[i + 1];
        const far = Math.hypot(dx, dy);
        if (far > reach) {
          p.at[i] = p.target[i] + (dx / far) * reach;
          p.at[i + 1] = p.target[i + 1] + (dy / far) * reach;
        }
        if (far > 0.3 || Math.hypot(p.speed[i], p.speed[i + 1]) > 3) resting = false;
      }
      if (resting) {
        p.at = [...p.target];
        p.speed.fill(0);
      }
      p.frame = resting ? 0 : requestAnimationFrame(step);
      setAt([...p.at]);
    };
    p.frame = requestAnimationFrame(step);
  }, [pull, drag, reach]);

  const key = target.join();
  useEffect(() => {
    const p = s.current;
    p.target = key.split(',').map(Number);
    if (p.at.join() !== key) run();
  }, [key, run]);

  useEffect(() => {
    if (!plucked) return;
    const p = s.current;
    for (let i = 1; i < p.speed.length; i += 2) p.speed[i] -= 110;
    run();
  }, [plucked, run]);

  useEffect(() => {
    const p = s.current;
    return () => {
      cancelAnimationFrame(p.frame);
      p.frame = 0;
    };
  }, []);

  return still() ? target : at;
}

// True for a moment after `fire`.
export function useFlash(ms: number): [boolean, () => void] {
  const [on, setOn] = useState(false);
  const timer = useRef(0);
  const fire = useCallback(() => {
    window.clearTimeout(timer.current);
    setOn(true);
    timer.current = window.setTimeout(() => setOn(false), ms);
  }, [ms]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return [on, fire];
}
