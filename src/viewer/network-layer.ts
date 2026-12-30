// The network layer (#968): how the house's radio devices really talk, drawn as lines from each device to the one it
// talks through. The host gives the map (HouseViewer.setNetwork); nothing of it is in twin.json or house.glb, which are
// published. A poor link is told by three things, not by its colour alone: thin, dashed and red; a good one is thick,
// whole and green. Lines show through walls, and follow the floors when they are lifted apart. Everything made here is
// gone when the layer is off. Names come from the devices, so every text is escaped.

import * as THREE from 'three';
import type { NetworkLink, NetworkMap, NetworkNode } from './contract.ts';
import { esc } from './html.ts';
import { b2t } from './maths.ts';

/** Radius of the line and dash and gap (0: whole), metres. */
export const LINES: Record<NetworkLink['quality'], { radius: number; dash: number; gap: number; color: number }> = {
  good: { radius: 0.04, dash: 0, gap: 0, color: 0x1f8f4a },
  fair: { radius: 0.026, dash: 0.5, gap: 0.12, color: 0xc77700 },
  poor: { radius: 0.014, dash: 0.16, gap: 0.14, color: 0xd4231c },
};
const EDGE = 0.012;                                 // the light rim that keeps a line readable on a dark floor
const MAX_PIECES = 60;                              // of one line: a long one gets longer dashes

/** A line cut into its dashes: from and to, as parts of its length. It begins and ends with a dash. */
export function dashes(length: number, dash: number, gap: number): [number, number][] {
  if (!(dash > 0) || length <= dash * 2 + gap) return [[0, 1]];
  const n = Math.min(MAX_PIECES, Math.max(2, Math.round((length + gap) / (dash + gap)))), on = dash / (dash + gap), step = 1 / (n - 1 + on);
  return Array.from({ length: n }, (_, i): [number, number] => [i * step, Math.min(1, (i + on) * step)]);
}

const CSS = `
/* the name over its dot, the dot on the device: a label stands with its foot on its point */
.label.hv-net { margin-top: 5px; padding: 0; background: none; backdrop-filter: none; display: flex; flex-direction: column; align-items: center; gap: 1px; font: 600 11px/1.2 sans-serif; color: #111; }
.hv-net i { flex: none; width: 9px; height: 9px; border-radius: 50%; background: #fff; border: 2px solid #1b4f9c; box-sizing: border-box; }
.hv-net[data-role=router] i { background: #1b4f9c; border-color: #fff; width: 12px; height: 12px; }
.hv-net[data-role=coordinator] i { background: #1b4f9c; border-color: #fff; width: 15px; height: 15px; border-radius: 3px; }
.hv-net span { background: #fffffff0; border-radius: 4px; padding: 1px 5px; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hv-net[data-weak] span { background: #d4231c; color: #fff; }`;

export class NetworkLayer {
  /** The layer is switched on (it shows once the host has given a map). */
  on = false;
  private map: NetworkMap | null = null;
  private stale = true;
  private at = '';
  private style: HTMLStyleElement | null = null;
  private tags: any[] = [];
  private lines: { link: NetworkLink; a: NetworkNode; b: NetworkNode }[] = [];
  private mesh: THREE.InstancedMesh | null = null;
  private rim: THREE.InstancedMesh | null = null;

  constructor(private core: any) {}

  /** There is something to show. */
  get any(): boolean { return !!this.map?.nodes.length; }
  get given(): NetworkMap | null { return this.map; }

  set(map: NetworkMap | null): void { this.map = map; this.stale = true; this.core._invalidate(); }
  show(on: boolean): void { this.on = on; this.stale = true; this.core._invalidate(); }

  /** Before each picture: make what is missing, and follow the floors. */
  frame(): void {
    if (!this.on || !this.map) { if (this.style) this.clear(); return; }
    if (this.stale) { this.clear(); this.make(this.map); this.stale = false; }
    this.place();
  }

  private make(map: NetworkMap): void {
    const core = this.core, by = new Map(map.nodes.map((n) => [n.id, n]));
    const ground = Object.keys(core._floors).filter((k) => !core._floors[k].building).sort((a, b) => Math.abs(core._floors[a].z) - Math.abs(core._floors[b].z))[0] ?? '';
    this.style = document.createElement('style');
    this.style.textContent = CSS;
    core._wrap.appendChild(this.style);
    for (const link of map.links) { const a = by.get(link.from), b = by.get(link.to); if (a && b && a !== b) this.lines.push({ link, a, b }); }
    for (const n of map.nodes) {
      // a tag needs a floor: one in the garden goes with the lowest floor of the house
      const own = core._floors[n.floor], key = own ? n.floor : ground, f = core._floors[key], pos = b2t(n.at);
      if (!f) continue;
      f.node.updateWorldMatrix(true, true);
      f.node.worldToLocal(own ? (f.kids ?? f.node).localToWorld(pos) : pos);   // (a building at an angle, #603)
      const tag = core._addTag('hv-net', key, pos);
      tag.view = true;                                  // shown with its floor, also in the whole-house view
      tag.el.dataset.role = n.role;
      if (n.weak) tag.el.dataset.weak = '';
      core._setTag(tag, `${n.weak || n.role !== 'end_device' ? `<span>${n.weak ? '⚠ ' : ''}${esc(n.name)}</span>` : ''}<i></i>`, true);
      this.tags.push(tag);
    }
    if (!this.lines.length) return;
    const pieces = this.lines.length * MAX_PIECES, geometry = new THREE.CylinderGeometry(1, 1, 1, 8, 1);
    const made = (color: number, opacity: number, order: number) => {
      const m = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false, fog: false }), pieces);
      m.renderOrder = order;
      m.frustumCulled = false;
      m.raycast = () => {};                             // never tapped: what is behind it is
      core._scene.add(m);
      return m;
    };
    this.rim = made(0xffffff, 0.75, 48);
    this.mesh = made(0xffffff, 1, 49);
  }

  private world(n: NetworkNode): THREE.Vector3 {
    const f = this.core._floors[n.floor], p = b2t(n.at);
    return f ? (f.kids ?? f.node).localToWorld(p) : p;
  }

  private place(): void {
    if (!this.mesh || !this.rim) return;
    const core = this.core, floors = new Set(this.lines.flatMap(({ a, b }) => [a.floor, b.floor]));
    const at = [...floors].map((k) => `${k}:${core._shows(k)}:${(core._floors[k]?.node.position.y ?? 0).toFixed(3)}`).join();
    if (at === this.at) return;
    this.at = at;
    for (const k of floors) core._floors[k]?.node.updateWorldMatrix(true, true);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), color = new THREE.Color();
    let n = 0;
    for (const { link, a, b } of this.lines) {
      if (!core._shows(a.floor) && !core._shows(b.floor)) continue;
      const from = this.world(a), to = this.world(b), way = to.clone().sub(from), length = way.length();
      if (length < 0.01) continue;
      const look = LINES[link.quality];
      q.setFromUnitVectors(up, way.clone().normalize());
      color.set(look.color);
      for (const [s, e] of dashes(length, look.dash, look.gap)) {
        const mid = from.clone().addScaledVector(way, (s + e) / 2), l = (e - s) * length;
        this.mesh.setMatrixAt(n, m.compose(mid, q, new THREE.Vector3(look.radius, l, look.radius)));
        this.mesh.setColorAt(n, color);
        this.rim.setMatrixAt(n, m.compose(mid, q, new THREE.Vector3(look.radius + EDGE, l + EDGE, look.radius + EDGE)));
        n++;
      }
    }
    this.mesh.count = this.rim.count = n;
    this.mesh.instanceMatrix.needsUpdate = this.rim.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  /** Remove everything the layer made. */
  clear(): void {
    for (const tag of this.tags) { tag.el.remove(); const i = this.core._tags.indexOf(tag); if (i >= 0) this.core._tags.splice(i, 1); }
    for (const m of [this.mesh, this.rim]) if (m) { m.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }
    this.style?.remove();
    this.tags = [];
    this.lines = [];
    this.mesh = this.rim = this.style = null;
    this.at = '';
    this.stale = true;
  }
}
