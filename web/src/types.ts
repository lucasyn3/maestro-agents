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
  scope: 'workspace' | 'global';
}

export interface Preset {
  id: string;
  name: string;
  command: string;
  kind: string;
  color: string;
}

export interface TermStatus {
  running: boolean;
  busy: boolean;
  exitCode: number | null;
}

export interface WorkspaceMeta {
  id: string;
  name: string;
  dir: string;
  missing?: boolean;
}

export interface WorkspaceState {
  snapshot: Snapshot;
  statuses: Record<string, TermStatus>;
  roles: Role[];
  presets: Preset[];
}
