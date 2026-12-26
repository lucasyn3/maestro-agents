// The desktop program (desktop/MaestroAgents.cs) around the page, when there is one.
import { ask } from './ui/Confirm';
import { plural } from './agents';

interface Host {
  postMessage: (msg: string) => void;
}
const host = (window as { chrome?: { webview?: Host } }).chrome?.webview;

export const tellShell = (msg: string) => host?.postMessage(msg);

// The person is closing the program with agents running: it is asked here, in a window like all the others.
if (host) {
  Object.assign(window, {
    maestroClose: (running: number) => {
      void ask({
        title: 'Fechar o Maestro?',
        text: `${plural(running, 'agente está aberto e vai ser encerrado', 'agentes estão abertos e vão ser encerrados')}. As conversas ficam guardadas para continuar depois.`,
        yes: 'Fechar',
        no: 'Continuar aqui',
        danger: true,
      }).then((yes) => tellShell(yes ? 'close:yes' : 'close:no'));
      return true;
    },
  });
}
