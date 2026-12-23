// Records a film from the editor's canvas (#404): MediaRecorder on a canvas stream, in real time, with a modal
// progress box and Cancel. The canvas is drawn at the video's size while it records.
import { clock } from './film-plan.ts';
import type { Viewport } from './viewport.ts';
import { t } from './i18n.ts';

export interface Recording { vp: Viewport; type: string; size: [number, number]; seconds: number; frame(t: number): void }

export interface Recorder { cancel(why?: string): void; done: Promise<Blob | null> }

const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** `done` gives the video, or null when cancelled; it rejects when the browser fails to record. */
export function record({ vp, type, size, seconds, frame }: Recording): Recorder {
  let cancelled = false, why = '';
  const dialog = document.createElement('dialog');
  dialog.className = 'film-rec';
  dialog.setAttribute('aria-label', t('Recording video'));
  dialog.innerHTML = `<strong><span class="film-dot" aria-hidden="true"></span>${t('Recording video')}</strong>`
    + `<progress max="1" value="0" aria-label="${t('Recording progress')}"></progress>`
    + `<p><span class="film-time"></span><span class="muted"></span></p><button type="button">${t('Cancel')}</button>`;
  const bar = dialog.querySelector('progress')!, time = dialog.querySelector('.film-time')!;
  dialog.querySelector('.muted')!.textContent = t('{height}p {format} · keep this tab in front', { height: size[1]!, format: type.startsWith('video/mp4') ? 'MP4' : 'WebM' });
  time.textContent = `${clock(0)} / ${clock(seconds)}`;
  const cancel = (reason = '') => { cancelled = true; why ||= reason; };
  dialog.querySelector('button')!.onclick = () => cancel();
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); cancel(); });          // Escape
  dialog.addEventListener('close', () => cancel());
  dialog.addEventListener('keydown', (e) => e.stopPropagation());                       // no editor keys
  const hidden = () => { if (document.hidden) cancel(t('the tab was hidden')); };

  async function run(): Promise<Blob | null> {
    let recorder: MediaRecorder | null = null, stream: MediaStream | null = null;
    try {
      document.body.append(dialog);
      dialog.showModal();
      document.addEventListener('visibilitychange', hidden);
      vp.setFilming({ size });
      frame(0);
      await nextFrame(); await nextFrame();                        // the first frame is drawn at full size
      if (cancelled) return null;
      const chunks: Blob[] = [];
      let failed: Error | null = null;
      stream = vp.renderer.domElement.captureStream(30);
      recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: size[1] >= 1080 ? 12_000_000 : 7_000_000 });
      recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = (e) => { failed = (e as Event & { error?: Error }).error ?? new Error(t('the recorder stopped')); };
      const stopped = new Promise<void>((r) => { recorder!.onstop = () => r(); });
      recorder.start(500);
      const start = performance.now();
      for (;;) {
        const t = Math.min(seconds, (performance.now() - start) / 1000);
        frame(t);
        vp.requestRender();
        bar.value = seconds ? t / seconds : 1;
        time.textContent = `${clock(t)} / ${clock(seconds)}`;
        await nextFrame();
        if (cancelled || failed || t >= seconds) break;
      }
      await nextFrame();
      if (recorder.state !== 'inactive') recorder.stop();
      await stopped;
      if (failed) throw failed;
      if (cancelled) return null;
      const blob = new Blob(chunks, { type: type.split(';')[0] });
      if (!blob.size) throw new Error(t('nothing was recorded'));
      return blob;
    } finally {
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stream?.getTracks().forEach((t) => t.stop());
      document.removeEventListener('visibilitychange', hidden);
      if (dialog.open) dialog.close();
      dialog.remove();
    }
  }

  return { cancel, done: run().then((blob) => { if (!blob && why) throw new Error(why); return blob; }) };
}

export function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
