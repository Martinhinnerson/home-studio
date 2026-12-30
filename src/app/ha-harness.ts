// The dev server's /dev/ha page (development only): opens a house (?example=<name>) and shows each of its
// Home Assistant fields with the entity picker mounted, plus the settings dialog. Nothing is saved.

import YAML from 'yaml';
import { haFieldFor, type Path } from '../ha/match.ts';
import { haStatus } from './ha-data.ts';
import { mountHaField } from './ha-picker.ts';
import { openHaSettings } from './ha-settings.ts';

const HA_KEYS = new Set(['entity', 'sensor', 'area', 'temperature', 'humidity', 'co2', 'pm25', 'voc', 'presence', 'lock', 'remaining', 'status', 'charger_mode', 'soc', 'power', 'progress']);

/** The paths of the house's HA fields that are set, plus an empty `area` for rooms without one. */
export function haPaths(raw: any): Path[] {
  const out: Path[] = [];
  const walk = (v: any, p: Path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...p, i]));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (HA_KEYS.has(k) && typeof x === 'string' && haFieldFor(raw, [...p, k])) out.push([...p, k]);
        else walk(x, [...p, k]);
      }
      if (p.at(-2) === 'rooms' && !('area' in v)) out.push([...p, 'area']);
    }
  };
  walk(raw, []);
  return out;
}

async function main() {
  const name = new URLSearchParams(location.search).get('example') ?? '';
  const status = document.getElementById('status')!;
  const fields = document.getElementById('fields')!;
  const show = async () => {
    const s = await haStatus();
    status.textContent = !s ? 'No Home Assistant API on this server.' : s.error ? `Home Assistant: ${s.error}` :
      s.configured ? `Home Assistant: ${s.url} (${s.source === 'env' ? 'environment' : 'saved settings'})${s.connected ? `, ${s.count} entities` : ''}` : 'Home Assistant: not configured. The fields check the id format only.';
  };
  document.getElementById('ha-open-settings')!.onclick = async () => { await openHaSettings(); await show(); };
  await show();
  if (!name) { fields.textContent = 'Add ?example=<house> to the address.'; return; }
  const r = await fetch(`/examples/${encodeURIComponent(name)}/house.yaml`);
  if (!r.ok) { fields.textContent = `no house '${name}'`; return; }
  const raw = YAML.parse(await r.text());
  for (const path of haPaths(raw)) {
    const f = haFieldFor(raw, path)!;
    const row = document.createElement('div');
    row.className = 'field';
    const label = document.createElement('label');
    const id = 'f-' + path.join('-');
    label.htmlFor = id;
    label.textContent = path.join('.');
    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = ` ${f.kind}${f.area ? ` · ${f.area}` : ''}`;
    label.append(kind);
    const input = document.createElement('input');
    input.id = id;
    let v: any = raw; for (const k of path) v = v?.[k];
    input.value = typeof v === 'string' ? v : '';
    input.onchange = () => {
      let o: any = raw; for (const k of path.slice(0, -1)) o = o[k];
      o[path.at(-1)!] = input.value;
      input.dataset.saved = input.value;
    };
    row.append(label, input);
    fields.append(row);
    mountHaField(input, () => raw, path);
  }
  (window as any).haHarness = { ready: true, raw };
}

void main();
