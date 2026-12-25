// Spatial audio on the plan (#325): while a speaker or a listening position is selected, a thin line from each seat to
// the speakers it hears, dashed where the path is blocked, with the angle off the way the seat faces. ESTIMATES from
// core/audio.ts. View only, drawn in the viewport's 3D overlay, so drawing exports do not have it. With the Layers
// menu's Audio layer on, that drawing shows the same lines and this stays away.
import * as THREE from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { floorAudio, type FloorAudio, type ListeningEstimate } from '../core/audio.ts';
import type { Floor } from '../core/spec.ts';
import type { Editor, Selection } from './editor.ts';
import { t } from './i18n.ts';

const CLEAR = '#1b4f9c', BLOCKED = '#c0261c';

const cache = new WeakMap<Floor, FloorAudio>();
/** The floor's speakers, seats and estimates, computed once per built house. */
export function audioOf(floor: Floor): FloorAudio {
  let a = cache.get(floor);
  if (!a) cache.set(floor, a = floorAudio(floor));
  return a;
}

/** The speaker or listening position that is selected, and the floor it is on. */
export function audioSelection(ed: Editor, s: Selection | null): { floor: Floor; id: string; kind: 'speaker' | 'listening' } | null {
  if (!s?.uid || s.path[0] !== 'floors') return null;
  const floor = ed.house?.floors[Number(s.path[1])];
  if (!floor) return null;
  const audio = audioOf(floor);
  if (audio.speakers.some(x => x.id === s.uid)) return { floor, id: s.uid, kind: 'speaker' };
  if (audio.listening.some(x => x.id === s.uid)) return { floor, id: s.uid, kind: 'listening' };
  return null;
}

/** The seats whose lines a selection shows: the seat itself, or those that hear the speaker. */
export const seatsFor = (audio: FloorAudio, id: string): ListeningEstimate[] =>
  audio.listening.filter(l => l.id === id || l.speakers.some(e => e.speaker === id));

export class AudioView {
  private shown = '';
  /** `layerOn`: the plan drawing already has the audio layer. */
  constructor(private ed: Editor, private layerOn: () => boolean) {
    ed.on(what => { if (what !== 'status') this.update(); });
    const prev = ed.vp.onRender;
    // the view and the floor have no events of their own: compare on each frame (cheap)
    ed.vp.onRender = () => { prev?.(); if (this.key() !== this.shown) this.update(); };
  }

  private current(): ReturnType<typeof audioSelection> {
    const { vp, selection } = this.ed;
    if (vp.mode !== 'plan' || vp.site || vp.roof || (vp.drafting && this.layerOn())) return null;
    const at = audioSelection(this.ed, selection);
    return at && at.floor === this.ed.house?.floors[vp.floor] ? at : null;
  }

  private key(): string {
    const at = this.current();
    return at ? `${this.ed.lastBuild?.revision}/${this.ed.vp.floor}/${at.id}` : '';
  }

  update(): void {
    const key = this.key();
    if (!key && !this.shown) return;
    this.shown = key;
    this.ed.overlay.clearLabels('audio:');
    const at = this.current();
    if (!at) { this.ed.overlay.set('audio', null); return; }
    const audio = audioOf(at.floor), z = this.ed.vp.floorZ() + 0.04, group = new THREE.Group();
    const speakers = new Map(audio.speakers.map(s => [s.id, s]));
    for (const seat of seatsFor(audio, at.id)) for (const e of seat.speakers) {
      const to = speakers.get(e.speaker)!.at;
      for (const [color, width, order] of [['#ffffff', 4.5, 7], [e.blocked ? BLOCKED : CLEAR, 2, 7.5]] as const) {
        const line = new Line2(new LineGeometry().setPositions([seat.at[0], seat.at[1], z, to[0], to[1], z]),
          new LineMaterial({ color, linewidth: width, dashed: e.blocked, dashSize: 0.18, gapSize: 0.14, depthTest: false, depthWrite: false, transparent: true, toneMapped: false }));
        line.computeLineDistances();
        line.userData = { order, blocked: e.blocked };
        group.add(line);
      }
      const angle = `${Math.round(Math.abs(e.angle))}°`;
      this.ed.overlay.label(`audio:${seat.id}|${e.speaker}`, e.blocked ? t('{angle}, blocked', { angle }) : angle,
        [seat.at[0] + (to[0] - seat.at[0]) * 0.6, seat.at[1] + (to[1] - seat.at[1]) * 0.6, z], { className: 'audio-angle' });
    }
    this.ed.overlay.set('audio', group);
    group.traverse(o => { o.renderOrder = o.userData.order ?? 7; });      // under the selection and the tools' marks
    this.ed.vp.requestRender();
  }
}
