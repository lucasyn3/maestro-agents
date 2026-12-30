export type NodeType = 'terminal' | 'note' | 'portal' | 'drawing';

interface BaseNode {
  id: string;
  type: NodeType;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  color?: string;
}

export interface TerminalModel extends BaseNode {
  type: 'terminal';
  presetId?: string | null;
  command: string;
  kind: string;
  roleId?: string | null;
  maestro?: boolean;
  cwd?: string | null;
  recruitedBy?: string | null;
}

export interface NoteModel extends BaseNode {
  type: 'note';
  content: string;
  pinnedName?: boolean;
  locked?: boolean;
}

export interface PortalModel extends BaseNode {
  type: 'portal';
  url: string;
}

export interface DrawingModel extends BaseNode {
  type: 'drawing';
  points: [number, number][];
  stroke: string;
  strokeWidth: number;
}

export type CanvasNode = TerminalModel | NoteModel | PortalModel | DrawingModel;

export interface CanvasEdge {
  id: string;
  a: string;
  b: string;
  style?: 'rope' | 'circuit';
}

export type Schedule =
  | { type: 'every'; ms: number }
  | { type: 'daily'; time: string }
  | { type: 'weekly'; days: number[]; time: string }
  | { type: 'once'; at: string };

export interface Routine {
  id: string;
  name: string;
  command: string;
  schedule: Schedule;
  target: { type: 'terminal'; terminalId: string } | { type: 'reminder' };
  count: number | null;
  enabled: boolean;
  fired: number;
  nextAt: number | null;
  lastResult: string | null;
}

export interface Snapshot {
  id: string;
  name: string;
  dir: string;
  rev: number;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  routines: Routine[];
  viewport: { x: number; y: number; zoom: number } | null;
}

export interface Role {
  id: string;
  name: string;
  color: string;
  prompt: string;
  scope: 'workspace' | 'global' | 'ready'; // ready: comes with Maestro
  what?: string; // of a ready-made one, in one line
}

export interface Preset {
  id: string;
  name: string;
  command: string;
  kind: string;
  color: string;
}

// ---- agents ------------------------------------------------------------------------------------------------

export interface QuestionOption {
  label: string;
  hint: string;
  checked?: boolean; // in a question that takes several answers
  input?: boolean; // takes free text
  submit?: boolean; // the button that sends the ones checked
}

// A question the agent is stopped at (server/screen.mjs, server/agents/asked.mjs).
export interface Question {
  id: string;
  title: string;
  question: string;
  words: string[]; // what it is for, in the words of the agent
  code: string; // the thing itself: a command, an address, a file
  change: boolean; // `code` is a change in a file: each line starts with "-", "+", " " (stays) or "@" (a gap)
  plan?: string; // a plan to approve, in Markdown
  notes: string[]; // what the agent's program warns about
  helper: string; // the agent inside the agent that is asking
  cut: boolean; // the beginning did not fit on the agent's screen, and is not here
  options: QuestionOption[];
  multi: boolean;
  step: { at: number; of: number } | null;
}

// Where the conversation of an agent stands (server/conversations.mjs).
export interface Talk {
  key: string;
  title: string | null;
  lastPrompt: string | null;
  lastPromptAt: number;
  lastAnswer: string | null;
  lastAnswerAt: number;
  failed: boolean; // the last answer was an error of the agent's program or service
  interrupted: { at: number; prompt: string | null } | null;
  suggestion: { id: string; title: string | null; lastPrompt: string | null; at: number } | null;
  unread: boolean;
  context: { tokens: number; window: number | null } | null; // how much the model is holding
  handoff: { state: 'writing' | 'ready' | 'failed'; text: string; goal: string } | null; // the summary for a clean conversation
  past: number;
}

export type Level = 'low' | 'medium' | 'high' | 'xhigh' | 'max'; // how much an agent thinks before it answers

export interface AgentStatus {
  running: boolean;
  exitCode: number | null;
  busy: boolean;
  state: 'off' | 'starting' | 'working' | 'attention' | 'ready';
  since: number;
  menu: Question | null;
  doing: string | null;
  problem: string | null;
  helping: boolean; // at work on what another agent asked for
  managed: boolean;
  remote: { on: boolean; wanted: boolean; url: string | null } | null; // null: this kind of agent has none
  thinking: { level: Level | null; model: string | null; pending: boolean } | null; // null: Maestro cannot tell nor change it
  talk: Talk | null;
}

// An agent as listed outside its project (server/situation.mjs).
export interface AgentInfo {
  id: string;
  name: string;
  kind: string;
  color?: string;
  maestro: boolean;
  role: string | null;
  does: string | null; // what its role is for, in one line
  apps: { off: string[]; late: boolean; loose: boolean } | null; // the apps it may not use, whether that waits for it to open again, whether it cannot be made to ask; null: not for its program
  status: AgentStatus;
}

export interface Project {
  id: string;
  name: string;
  dir: string;
  aliases: { id: string; name: string }[];
  missing: boolean;
  active: boolean; // opened since Maestro started
  agents: AgentInfo[];
  areas: AreaCount[]; // the categories that are on
  notes: number;
  problem?: string;
}

export interface WorkspaceState {
  snapshot: Snapshot;
  statuses: Record<string, AgentStatus>;
  roles: Role[];
  presets: Preset[];
  calls: Call[];
  areas: { on: string[]; subjects: Subject[]; items: AreaItem[] };
}

export interface AreaCount {
  id: string;
  total: number;
  pending: number; // waiting for the person
  fresh: number; // not seen yet
}

// What several items are about, such as "Armaduras". `was`: the ones that became part of it.
export interface Subject {
  id: string;
  name: string;
  was?: string[];
}

// Something an agent (or the person) left in a category (server/areas.mjs).
export interface AreaItem {
  id: string;
  area: string;
  title: string;
  text: string;
  files: string[];
  due: string | null;
  subject?: string | null; // the subject it was put in
  state: 'pending' | 'approved' | 'change' | 'refused' | 'done';
  note: string; // what the person said about it
  told: boolean; // the agents know about the decision
  fresh: boolean;
  from: string | null;
  fromName: string | null;
  at: number;
  updatedAt: number;
}

export interface VoiceStatus {
  ready: boolean;
  possible: boolean;
  progress: number | null;
  problem: string | null;
  megabytes: number;
}

export interface SentFile {
  file: string;
  name: string;
  kind: 'image' | 'audio' | 'video' | 'file';
  size: number;
  words?: string;
}

// An agent waiting for the answer of another, right now.
export interface Call {
  id: string;
  edge: string | null;
  from: string;
  to: string;
  text: string;
  since: number;
}

// One entry of a project's conversation log (server/activity.mjs).
// Whether there is a newer Maestro (server/update.mjs).
export interface UpdateStatus {
  state: 'none' | 'available' | 'working' | 'ready' | 'failed';
  current: { id: string; version: string; date: string | null } | null;
  next: { id: string; version: string; changes: string[] } | null;
  problem: string | null;
  progress: number | null;
  checkedAt: number;
}

// What a message was about, when it was written beside a category. `shared`: its answer is also about something else.
export interface Topic {
  area: string;
  subject?: string;
  name?: string; // of the subject
  item?: string;
  title?: string;
  and?: Topic[]; // an answer to two questions: what the other was about
  shared?: boolean;
}
export interface ChatEntry {
  id: string;
  at: number;
  kind: 'prompt' | 'ask' | 'reply' | 'output' | 'step' | 'file' | 'keys' | 'routine' | 'system';
  from: string | null;
  fromName: string | null;
  to: string | null;
  toName: string | null;
  talks?: Record<string, string>; // which conversation of each agent it belongs to
  text: string;
  meta: { routine?: string; partial?: boolean; images?: string[]; files?: SentFile[]; md?: boolean; error?: boolean; via?: string; handoff?: 'ask' | 'brief'; about?: Topic; also?: Topic[] } | null;
}
