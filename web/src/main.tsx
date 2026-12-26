import { createRoot } from 'react-dom/client';
import '@fontsource-variable/geist';
import '@xyflow/react/dist/style.css';
import '@xterm/xterm/css/xterm.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/talk.css';
import './styles/dialogs.css';
import './styles/canvas.css';
import './styles/phone.css';
import './styles/help.css';
import App from './App';
import { applyTheme } from './theme';

applyTheme();

createRoot(document.getElementById('root')!).render(<App />);
