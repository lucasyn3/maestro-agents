// What agents need from sound and video, prepared here in the browser, which already knows how to open every
// format: the sound as WAV for the transcription, and a few frames of the video as pictures.
const RATE = 16_000;
const MAX_SECONDS = 40 * 60;
const FRAMES = 6;
const FRAME_SIZE = 1280;

export async function toWav(file: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  let sound: AudioBuffer;
  try {
    sound = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error('Não consegui ler o som deste arquivo.');
  } finally {
    void ctx.close();
  }
  if (sound.duration > MAX_SECONDS) throw new Error('Longo demais para transcrever (até 40 minutos).');
  const out = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * RATE)), RATE);
  const source = out.createBufferSource();
  source.buffer = sound;
  source.connect(out.destination);
  source.start();
  const samples = (await out.startRendering()).getChannelData(0);

  const view = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const word = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  word(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  word(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Blob([view], { type: 'audio/wav' });
}

const once = (el: HTMLVideoElement, event: string) =>
  new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('O vídeo demorou demais para abrir.')), 15_000);
    el.addEventListener(event, () => (window.clearTimeout(timer), resolve()), { once: true });
    el.addEventListener('error', () => (window.clearTimeout(timer), reject(new Error('Não consegui abrir este vídeo.'))), { once: true });
  });

export async function framesOf(file: Blob): Promise<Blob[]> {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  try {
    video.muted = true;
    video.preload = 'auto';
    const opened = once(video, 'loadeddata');
    video.src = url;
    await opened;
    const length = Number.isFinite(video.duration) ? video.duration : 0;
    const count = length ? Math.max(1, Math.min(FRAMES, Math.ceil(length / 2))) : 1;
    const scale = Math.min(1, FRAME_SIZE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    if (!canvas.width) return [];
    const out: Blob[] = [];
    for (let i = 0; i < count; i++) {
      if (length) {
        const moved = once(video, 'seeked');
        video.currentTime = ((i + 0.5) * length) / count;
        await moved;
      }
      canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
      const frame = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
      if (frame) out.push(frame);
    }
    return out;
  } finally {
    video.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
