import { installVoice } from '../api';
import { useVoice } from '../store';
import { Icon } from './Icon';

// Switching on the transcription, offered the first time it would be of use.
export function VoiceSetup({ spoken }: { spoken: boolean }) {
  const voice = useVoice();
  if (!voice || voice.ready) return null;
  if (!voice.possible)
    return (
      <p className="voice-setup">
        <Icon name="mic" size={16} />
        <span>A transcrição automática ainda não funciona neste computador. {spoken ? 'Escreva a mensagem.' : 'O agente recebe o arquivo, mas não ouve o que é dito nele.'}</span>
      </p>
    );
  return (
    <div className="voice-setup">
      <Icon name="mic" size={16} />
      <span>
        {voice.progress !== null
          ? `Baixando a transcrição… ${Math.round(voice.progress * 100)}%`
          : (voice.problem ?? `Para os agentes entenderem áudio, ative a transcrição. Baixa ${voice.megabytes} MB uma vez só e roda neste computador: o áudio não vai para a internet.`)}
      </span>
      {voice.progress === null ? (
        <button className="btn small primary" onClick={() => void installVoice()}>
          {voice.problem ? 'Tentar de novo' : 'Ativar'}
        </button>
      ) : (
        <progress value={voice.progress} />
      )}
    </div>
  );
}
