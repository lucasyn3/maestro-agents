import type { Need } from './agents';
import type { AgentStatus } from './types';

// When Maestro makes a sound. Only the rules are here (test/sons.test.mjs); the sounds are in sounds.ts.
export type Sound = 'done' | 'attention' | 'failed';
export type When = 'long' | 'all';

// What the person wants to hear.
export interface Wanted {
  when: When; // which answers count as finished
  off: Sound[]; // the sounds that are off
  muted: string[]; // the agents that make none
}

export const LONG_MS = 60_000;
// What an agent said may reach the interface a moment after its screen says it is done.
const ANSWER_MS = 15_000;
const LOUDEST: Sound[] = ['attention', 'failed', 'done'];

export const louder = (a: Sound | null, b: Sound | null) => LOUDEST.find((s) => s === a || s === b) ?? null;

export interface Heard {
  id: string;
  project: string;
  kind: string;
  need: Need;
  own?: boolean; // what it asks is about something the person has just done
  status: AgentStatus;
}

interface Job {
  from: number;
  at: number | null; // when it got back to work; null while it waits for the person
  worked: number;
  helping: boolean;
  over: number | null;
}

export class Ring {
  private was = new Map<string, Need>();
  private jobs = new Map<string, Job>();

  // Takes in how everyone stands and says what is worth hearing. Several things at once make a single sound.
  look(all: Heard[], { when, off, muted }: Wanted, now = Date.now()): Sound | null {
    let out: Sound | null = null;
    // What is off must not take the place of what is on, when both happen together.
    const add = (id: string, sound: Sound | null) => {
      if (sound && !off.includes(sound) && !muted.includes(id)) out = louder(out, sound);
    };
    for (const a of all) {
      const old = this.was.get(a.id);
      const calls = a.need === 'attention' && !a.own;
      this.was.set(a.id, a.own ? 'ready' : a.need);
      // A plain terminal is no agent: whatever it prints looks like work.
      if (a.kind === 'shell') continue;
      if (calls && old && old !== 'attention') add(a.id, 'attention');
      add(a.id, this.follow(a, all, when, now));
    }
    const here = new Set(all.map((a) => a.id));
    for (const id of this.was.keys()) if (!here.has(id)) (this.was.delete(id), this.jobs.delete(id));
    return out;
  }

  private follow({ id, project, need, status }: Heard, all: Heard[], when: When, now: number): Sound | null {
    let job = this.jobs.get(id);
    if (need === 'working') {
      if (!job || job.over) this.jobs.set(id, (job = { from: job?.from ?? status.since, at: null, worked: job?.worked ?? 0, helping: false, over: null }));
      job.at ??= status.since;
      job.helping = status.helping;
      return null;
    }
    if (!job) return null;
    if (job.at !== null) {
      job.worked += Math.max(0, status.since - job.at);
      job.at = null;
    }
    if (need === 'attention') return null;

    job.over ??= now;
    const { talk } = status;
    const answered = !talk || talk.lastAnswerAt >= job.from;
    if (!status.problem && !answered) {
      // Without an answer, it was the person who stopped it.
      if (need === 'off' || now - job.over > ANSWER_MS) this.jobs.delete(id);
      return null;
    }
    this.jobs.delete(id);
    if (status.problem || talk?.failed) return 'failed';
    if (need === 'off' || (when === 'long' && job.worked < LONG_MS)) return null;
    // It was working for another agent, which is still at it: that one's answer is what the person waits for.
    if (job.helping && all.some((o) => o.id !== id && o.project === project && o.kind !== 'shell' && (o.need === 'working' || o.need === 'attention'))) return null;
    return 'done';
  }
}
