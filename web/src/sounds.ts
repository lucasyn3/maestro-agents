import { useSyncExternalStore } from 'react';
import { recall, remember } from './nav';
import { louder, type Sound, type Wanted } from './ring';

// The sounds of Maestro, made here instead of read from files. The choices belong to the device.
export type Volume = 'low' | 'normal' | 'high';
export interface SoundChoice extends Wanted {
  on: boolean;
  volume: Volume;
}

const KEY = 'maestro.sons';
const LEVEL: Record<Volume, number> = { low: 0.3, normal: 0.65, high: 1 };
const listeners = new Set<() => void>();

function read(): SoundChoice {
  let saved: Partial<SoundChoice> = {};
  try {
    saved = JSON.parse(recall(KEY) ?? '{}') ?? {};
  } catch {
    // Not ours: the defaults will do.
  }
  return {
    on: saved.on !== false,
    volume: saved.volume && saved.volume in LEVEL ? saved.volume : 'normal',
    when: saved.when === 'all' ? 'all' : 'long',
    off: Array.isArray(saved.off) ? saved.off : [],
    muted: Array.isArray(saved.muted) ? saved.muted : [],
  };
}

let choice = read();
export const soundChoice = () => choice;
export function setSounds(patch: Partial<SoundChoice>) {
  choice = { ...choice, ...patch };
  remember(KEY, JSON.stringify(choice));
  listeners.forEach((l) => l());
}
const without = <T,>(list: T[], one: T) => list.filter((x) => x !== one);
export const allowSound = (sound: Sound, on: boolean) => setSounds({ off: on ? without(choice.off, sound) : [...without(choice.off, sound), sound] });
export const allowAgent = (id: string, on: boolean) => setSounds({ muted: on ? without(choice.muted, id) : [...without(choice.muted, id), id] });
export const useSounds = () => useSyncExternalStore((l) => (listeners.add(l), () => void listeners.delete(l)), soundChoice);

// ---- the notes -----------------------------------------------------------------------------------------------

interface Note {
  hz: number;
  at: number;
  lasts: number;
  loud: number;
}

// Finished: two bells going up. Needs the person: three, like a doorbell. Went wrong: two low ones, going down.
const NOTES: Record<Sound, Note[]> = {
  done: [
    { hz: 659.3, at: 0, lasts: 0.55, loud: 0.8 },
    { hz: 987.8, at: 0.14, lasts: 1, loud: 0.8 },
  ],
  attention: [
    { hz: 880, at: 0, lasts: 0.4, loud: 1 },
    { hz: 698.5, at: 0.18, lasts: 0.4, loud: 1 },
    { hz: 880, at: 0.36, lasts: 0.9, loud: 1 },
  ],
  failed: [
    { hz: 329.6, at: 0, lasts: 0.45, loud: 1 },
    { hz: 246.9, at: 0.24, lasts: 0.9, loud: 1 },
  ],
};
// What makes it ring like a bell; the low ones need more of it to be heard on a small speaker.
const PARTIALS = [
  { times: 1, loud: 0.6, lasts: 1 },
  { times: 2, loud: 0.25, lasts: 0.6 },
  { times: 3, loud: 0.12, lasts: 0.35 },
];

export const lengthOf = (sound: Sound) => Math.max(...NOTES[sound].map((n) => n.at + n.lasts));

export function compose(ctx: BaseAudioContext, sound: Sound, volume: Volume, start = ctx.currentTime) {
  const master = ctx.createGain();
  master.gain.value = LEVEL[volume] * 0.6;
  master.connect(ctx.destination);
  for (const note of NOTES[sound]) {
    for (const p of PARTIALS) {
      const from = start + note.at;
      const until = from + note.lasts * p.lasts;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = note.hz * p.times;
      gain.gain.setValueAtTime(0.0001, from);
      gain.gain.exponentialRampToValueAtTime(note.loud * p.loud, from + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, until);
      osc.connect(gain).connect(master);
      osc.start(from);
      osc.stop(until);
    }
  }
}

// ---- playing -------------------------------------------------------------------------------------------------

let ctx: AudioContext | null = null;
let resting = 0;

async function play(sound: Sound) {
  try {
    ctx ??= new AudioContext();
    window.clearTimeout(resting);
    // Before the first click on the page this waits for it; a sound that comes late says the wrong thing.
    const asked = Date.now();
    if (ctx.state !== 'running') await ctx.resume();
    if (Date.now() - asked > 3000) return;
    compose(ctx, sound, choice.volume, ctx.currentTime + 0.03);
    // An audio device left open keeps the computer from resting.
    window.clearTimeout(resting);
    resting = window.setTimeout(() => void ctx?.suspend().catch(() => {}), lengthOf(sound) * 1000 + 1500);
  } catch {
    // No way to play sound here.
  }
}

// To hear it in the settings.
export const sample = (sound: Sound) => void play(sound);

// Phones only allow sound from a page that made some during a touch.
export function wakeSound() {
  const wake = () => {
    if (!choice.on) return;
    try {
      ctx ??= new AudioContext();
      void ctx.resume().catch(() => {});
      window.clearTimeout(resting);
      resting = window.setTimeout(() => void ctx?.suspend().catch(() => {}), 1500);
    } catch {
      // No way to play sound here.
    }
  };
  window.addEventListener('click', wake, { once: true, capture: true });
  return () => window.removeEventListener('click', wake, { capture: true });
}

// A team that finishes together rings once, and one thing after the other does not pile up.
const TOGETHER_MS = 400;
const APART_MS = 2500;
let next: Sound | null = null;
let timer = 0;
let lastAt = 0;

export function ring(sound: Sound) {
  if (!choice.on) return;
  next = louder(next, sound);
  if (timer) return;
  timer = window.setTimeout(
    () => {
      const now = next;
      timer = 0;
      next = null;
      lastAt = Date.now();
      if (now && choice.on) void play(now);
    },
    Math.max(TOGETHER_MS, lastAt + APART_MS - Date.now()),
  );
}
