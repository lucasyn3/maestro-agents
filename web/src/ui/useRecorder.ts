import { useEffect, useRef, useState } from 'react';

// Browsers only hand over the microphone on the computer itself or over https; on a phone in the local network
// the button opens the phone's own recorder instead.
export const canRecord = () => window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';

export function useRecorder(onDone: (file: File) => void) {
  const [seconds, setSeconds] = useState<number | null>(null); // null: not recording
  const active = useRef<{ recorder: MediaRecorder; keep: boolean } | null>(null);
  const gone = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;

  const start = async () => {
    if (active.current) return;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (gone.current) return stream.getTracks().forEach((t) => t.stop());
    const recorder = new MediaRecorder(stream);
    const mine = { recorder, keep: false };
    active.current = mine;
    const chunks: Blob[] = [];
    const since = Date.now();
    const timer = window.setInterval(() => setSeconds((Date.now() - since) / 1000), 250);
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      window.clearInterval(timer);
      stream.getTracks().forEach((t) => t.stop());
      active.current = null;
      setSeconds(null);
      const type = recorder.mimeType.split(';')[0] || 'audio/webm';
      if (mine.keep) done.current(new File(chunks, `audio-gravado.${type.includes('mp4') ? 'm4a' : 'weba'}`, { type }));
    };
    recorder.start();
    setSeconds(0);
  };
  const stop = (keep: boolean) => {
    if (!active.current) return;
    active.current.keep = keep;
    active.current.recorder.stop();
  };
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      stop(false);
    };
  }, []);
  return { seconds, start, stop };
}
