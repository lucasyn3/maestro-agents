import { useEffect } from 'react';
import type { Bootstrap } from '../api';
import { closeDialog, useNav } from '../nav';
import { Help } from '../help/Help';
import { useProject, useWorkspace } from '../store';
import { AgentSettings } from './AgentSettings';
import { Apps } from './Apps';
import { Handoff } from './Handoff';
import { NewAgent } from './NewAgent';
import { News } from './News';
import { Note } from './Note';
import { PastTalks } from './PastTalks';
import { PhoneAccess } from './PhoneAccess';
import { NewProject, ProjectSettings } from './Projects';
import { Remote, RemoteAll } from './Remote';
import { Roles } from './Roles';
import { Routines } from './Routines';
import { FoundMessage, Search } from './Search';
import { Settings } from './Settings';
import { Update } from './Update';

// What it was about is not there anymore.
function Gone() {
  useEffect(closeDialog, []);
  return null;
}

// The window that is open, if any. Which one is part of where the person is (see nav.ts), so the back button
// closes it. The ones about the open project wait for it to arrive.
export function Dialogs({ boot }: { boot: Bootstrap }) {
  const { dialog, project: open } = useNav();
  const project = useProject(dialog?.kind === 'project' ? (dialog.id ?? open) : open);
  const workspace = useWorkspace(open);
  if (!dialog) return null;
  const { kind, id } = dialog;
  const node = id ? workspace?.snapshot.nodes.find((n) => n.id === id) : undefined;

  switch (kind) {
    case 'new-project':
      return <NewProject boot={boot} onClose={closeDialog} />;
    case 'help':
      return <Help id={id} />;
    case 'search':
      return <Search />;
    case 'found':
      return open && id && dialog.agent ? <FoundMessage wsId={open} id={id} agent={dialog.agent} /> : <Gone />;
    case 'settings':
      return <Settings boot={boot} onClose={closeDialog} />;
    case 'apps':
      return boot.phone ? <Gone /> : <Apps onClose={closeDialog} />;
    case 'news':
      return <News onClose={closeDialog} />;
    case 'update':
      return <Update onClose={closeDialog} />;
    case 'phone':
      return <PhoneAccess onClose={closeDialog} />;
    case 'project':
      return project && <ProjectSettings key={project.id} project={project} onClose={closeDialog} />;
    case 'remote':
      return id && open ? <Remote wsId={open} id={id} onClose={closeDialog} /> : <RemoteAll wsId={open} onClose={closeDialog} />;
  }
  if (!workspace || !open) return null;
  switch (kind) {
    case 'new-agent':
      return <NewAgent workspace={workspace} startRole={id} onClose={closeDialog} />;
    case 'roles':
      return <Roles workspace={workspace} onClose={closeDialog} />;
    case 'routines':
      return <Routines workspace={workspace} onClose={closeDialog} />;
    case 'past':
      return node ? <PastTalks key={id} wsId={open} id={id!} onClose={closeDialog} /> : <Gone />;
    case 'handoff':
      return node ? <Handoff key={id} wsId={open} id={id!} onClose={closeDialog} /> : <Gone />;
    case 'agent':
      return node?.type === 'terminal' ? <AgentSettings key={id} workspace={workspace} node={node} onClose={closeDialog} /> : <Gone />;
    case 'note':
      return node?.type === 'note' ? <Note key={id} workspace={workspace} note={node} onClose={closeDialog} /> : <Gone />;
  }
  return null;
}
