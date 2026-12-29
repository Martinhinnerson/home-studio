import { collapsible } from './panel-layout.ts';
import { displayUnits, showLength } from '../core/display-units.ts';
import { Box3, Vector3 } from 'three';
import type { Editor, Selection } from './editor.ts';
import type { Path } from './document.ts';
import { t } from './i18n.ts';

export function webLink(value: string) {
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* show invalid links as editable text */ }
  return null;
}

function dimensions(...values: number[]) {
  return displayUnits() === 'm' ? values.map(n => Number(n.toFixed(3))).join(' × ') + ' m' : values.map((n) => showLength(n)).join(' × ');
}

export function modelSize(ed: Editor, s: Selection | null): string {
  if (!ed.ready || !ed.house) return '';
  const floor = ed.stateHouse!.floors[ed.floorIndex];
  if (!floor) return '';
  if (!s) return displayUnits() === 'm' ? t('Level ') + floor.z + t(' m · Ceiling ') + floor.height + ' m' : `${t('Level ')}${showLength(floor.z)} · ${t('Ceiling height')} ${showLength(floor.height)}`;
  if (s.kind === 'opening') {
    const v = ed.doc!.get(s.path) as any;
    const defaults = {...ed.raw.defaults, ...ed.raw.floors[ed.floorIndex]};
    const door = v.type === 'door';
    const width = v.width ?? (door ? defaults.door_width ?? .9 : defaults.window_width ?? 1.2);
    const height = door ? v.door?.height ?? floor.door_height :
      v.type === 'open' ? floor.height : (v.head ?? floor.head) - (v.sill ?? floor.sill);
    if (![width,height].every(Number.isFinite)) return '';
    return t('Width × height · ') + dimensions(width,height);
  }
  if (s.kind !== 'item' || !s.uid) return '';
  ed.vp.root.updateMatrixWorld(true);
  const box = new Box3();
  for (const o of ed.vp.objectsWhere(x => x.uid === s.uid || String(x.uid ?? '').startsWith(s.uid + '/'))) box.expandByObject(o, true);
  if (box.isEmpty()) return '';
  const size = box.getSize(new Vector3());
  return t('Model extents X × Y × Z · ') + dimensions(size.x,size.z,size.y);
}

// User annotations live on the selected YAML mapping and never enter HA bindings.
export function infoSection(ed: Editor, path: Path, raw: any, s: Selection | null) {
  const section = document.createElement('section');
  section.className = 'element-info';
  const size = document.createElement('div');
  size.className = 'model-size';
  size.textContent = modelSize(ed,s);
  section.append(size);
  const info = raw.info ?? {};
  if (typeof info !== 'object' || Array.isArray(info)) return section;
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = t('Properties, links & notes');
  collapsible(details, 'info', !!raw.info);
  details.append(summary);
  section.append(details);
  const root = [...path,'info'];
  const notes = document.createElement('textarea');
  notes.setAttribute('aria-label',t('Element notes'));
  notes.placeholder = t('Notes');
  notes.value = info.notes ?? '';
  notes.onchange = () => ed.edit(d => {
    if (notes.value.trim()) d.set([...root,'notes'],notes.value);
    else if (info.notes !== undefined) d.remove([...root,'notes']);
  });
  details.append(notes);
  // left out of the house handbook (File > House handbook) unless private details are asked for
  const secret = document.createElement('label');
  secret.className = 'note-private';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = info.private === true;
  box.onchange = () => ed.edit(d => {
    if (box.checked) d.set([...root,'private'],true);
    else if (info.private !== undefined) d.remove([...root,'private']);
  });
  secret.append(box, document.createTextNode(t('Private: left out of the house handbook')));
  details.append(secret);
  for (const kind of ['properties','links']) {
    const links = kind === 'links';
    const entries = info[kind] ?? {};
    if (typeof entries !== 'object' || Array.isArray(entries)) continue;
    const input = (label: string) => {
      const field = document.createElement('input');
      field.type = 'text';
      field.placeholder = label;
      field.setAttribute('aria-label',label);
      return field;
    };
    for (const [label,value] of Object.entries(entries)) {
      const row = document.createElement('div');
      const url = links && webLink(String(value));
      const title = document.createElement('span');
      title.textContent = label;
      if (url) {
        const a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = label + ' ↗';
        title.replaceChildren(a);
      }
      const field = input(label);
      field.value = String(value);
      field.onchange = () => {
        if (links && !webLink(field.value)) {
          ed.toast(t('Enter an http or https URL'));
          field.value = String(value);
          return;
        }
        ed.edit(d => d.set([...root,kind,label],field.value));
      };
      const remove = document.createElement('button');
      remove.textContent = '×';
      remove.title = t('Remove ') + label;
      remove.onclick = () => ed.edit(d => d.remove([...root,kind,label]));
      row.append(title,field,remove);
      details.append(row);
    }
    const form = document.createElement('form');
    const key = input(links ? t('Link name') : t('Property'));
    const value = input(links ? 'https://…' : t('Value'));
    const add = document.createElement('button');
    add.textContent = '+';
    add.title = links ? t('Add link') : t('Add property');
    form.append(key,value,add);
    form.onsubmit = e => {
      e.preventDefault();
      const label = key.value.trim(), text = value.value.trim();
      if (!label || !text || label in entries) return ed.toast(t('Enter a unique name and a value'));
      if (links && !webLink(text)) return ed.toast(t('Enter an http or https URL'));
      ed.edit(d => d.set([...root,kind,label],text));
    };
    details.append(form);
  }
  return section;
}
