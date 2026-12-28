import { itemFileUrl } from '../api';
import type { Area } from '../areas';
import { setNav } from '../nav';
import { askLead, useProject, useWorkspace } from '../store';
import type { AreaItem } from '../types';
import { Composer } from '../ui/Composer';
import { Icon } from '../ui/Icon';
import { Conversation } from './Conversation';

const IMAGE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

// What the next message is about, over the box where it is written.
function About({ wsId, item }: { wsId: string; item: AreaItem }) {
  const picture = item.files.findIndex((f) => IMAGE.test(f));
  return (
    <div className="topic-item">
      {picture >= 0 && <img src={itemFileUrl(wsId, item.id, picture)} alt="" />}
      <span>
        <small>Falando de</small>
        <b title={item.title}>{item.title}</b>
      </span>
      <button className="icon-btn" title="Falar da categoria toda" onClick={() => setNav({ topic: {} })}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}

// The conversation about one category: the same Maestro, but only what was said about what is there.
export function TopicTalk({ wsId, area, item }: { wsId: string; area: Area; item: AreaItem | null }) {
  const lead = useProject(wsId)?.agents.find((a) => a.maestro);
  const snapshot = useWorkspace(wsId)?.snapshot;
  const about = { area: area.id, item: item?.id };
  const box = `${wsId}/${area.id}`;
  const over = item && <About wsId={wsId} item={item} />;
  const send = (text: string, files: string[]) => void askLead(wsId, text, files, about);
  const hello = (
    <div className="topic-hello">
      <p>Aqui você fala só sobre o que está em {area.name}. Pergunte, compare ou peça mudanças sem misturar com a conversa principal.</p>
      <p className="muted">{area.kind === 'review' ? 'Para falar de um item, clique em Conversar nele.' : 'Para falar de um item, clique no balão ao lado do nome dele.'}</p>
    </div>
  );
  if (lead) return <Conversation wsId={wsId} id={lead.id} topic={{ area: area.id, box, over, hello, send }} onTerminal={() => setNav({ agent: lead.id, view: 'talk', side: 'live' })} />;
  return (
    <div className="conversation">
      <div className="feed">
        <div className="feed-scroll">{hello}</div>
      </div>
      <div className="dock">
        {over}
        <Composer id={box} wsId={wsId} snapshot={snapshot} variant="inline" placeholder={`Mensagem sobre ${area.name}…`} onSend={send} />
      </div>
    </div>
  );
}
