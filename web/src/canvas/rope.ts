import type { Position } from '@xyflow/react';

// Where a rope leaves a block and arrives at another: the same on the canvas and on the little map of the team.
export type Box = { x: number; y: number; w: number; h: number };

export const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const EDGE = 28; // a rope never leaves from a corner

export type End = { x: number; y: number; side: Position; nx: number; ny: number };

// Where the rope leaves box `a` towards `b`: from the side that faces it, leaning a little to where the other one is.
export function endOf(a: Box, b: Box, edge = EDGE): End {
  const dx = b.x + b.w / 2 - (a.x + a.w / 2);
  const dy = b.y + b.h / 2 - (a.y + a.h / 2);
  const gapX = Math.abs(dx) - (a.w + b.w) / 2;
  const gapY = Math.abs(dy) - (a.h + b.h) / 2;
  if (gapX > gapY) {
    const right = dx > 0;
    const lean = Math.max(0, a.h / 2 - edge);
    return { x: right ? a.x + a.w : a.x, y: a.y + a.h / 2 + clamp(dy * 0.3, -lean, lean), side: (right ? 'right' : 'left') as Position, nx: right ? 1 : -1, ny: 0 };
  }
  const down = dy > 0;
  const lean = Math.max(0, a.w / 2 - edge);
  return { x: a.x + a.w / 2 + clamp(dx * 0.3, -lean, lean), y: down ? a.y + a.h : a.y, side: (down ? 'bottom' : 'top') as Position, nx: 0, ny: down ? 1 : -1 };
}
