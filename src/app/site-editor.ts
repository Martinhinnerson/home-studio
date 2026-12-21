import type { Editor } from './editor.ts';
import { siteBounds, sitePlanSvg } from './plan-site.ts';
import { FEATURE_TYPES } from '../core/site-features.ts';
import { project, snapGrid, type P } from './snap.ts';

export function siteEditor(ed: Editor) {
  if (!ed.ready || !ed.house) return ed.toast('Open a valid house first.');
  const house = ed.house;
  const dialog = document.createElement('dialog');
  dialog.className = 'sheet-dialog site-editor';
  dialog.innerHTML = `<header><strong>Site plan</strong>
    <select aria-label="Site feature"><option value="">New feature</option></select>
    <select aria-label="Type"></select>
    <label>Width (m) <input type="number" step=".01" min=".01"></label>
    <label hidden>Steps<select><option value="">None</option><option value="n">North</option><option value="e">East</option><option value="s">South</option><option value="w">West</option></select></label>
    <label hidden><input type="checkbox"> Add 1 m gate</label>
    <button>Undo point</button><button class="on">Apply</button><button>Close</button></header>
    <svg aria-label="Site drawing"><g></g><g></g></svg>
    <div role="status">Click to add points. Drag to move. Alt-click to insert on a segment or remove a point. Shift bypasses snapping.</div>`;
  const [feature, type, steps] = dialog.querySelectorAll('select');
  const width = dialog.querySelector('input')!;
  const gate = dialog.querySelector<HTMLInputElement>('[type=checkbox]')!;
  let gates: {at:number; width:number; p:P}[] = [];
  const [back, apply, close] = dialog.querySelectorAll('button');
  const svg = dialog.querySelector('svg')!;
  const [base, draft] = svg.querySelectorAll('g');
  const status = dialog.querySelector('[role=status]')!;
  const [x,y,u,v] = siteBounds(house);
  svg.setAttribute('viewBox', [x-1,-v-1,u-x+2,v-y+2].join(' '));
  base.innerHTML = sitePlanSvg(house);
  for (const [i,f] of (house.site.features ?? []).entries()) feature.add(new Option(f.name || f.uid, String(i)));
  for (const t of Object.keys(FEATURE_TYPES)) type.add(new Option(t,t));
  let pts: P[] = [], drag = -1;
  const def = () => FEATURE_TYPES[type.value as keyof typeof FEATURE_TYPES];
  function draw() {
    const area = def().shape === 'area';
    const radius = Math.max(.02,(u-x+2)/120);
    draft.innerHTML = `<polyline points="${pts.map(([a,b]) => a+','+(-b)).join(' ')}" fill="${area?'#15634c33':'none'}" stroke="#14664c" stroke-opacity=".65" stroke-width="${area?radius/4:width.valueAsNumber || .1}" stroke-linejoin="round"/>` +
      pts.map(([a,b],i) => `<circle data-point="${i}" cx="${a}" cy="${-b}" r="${radius}" fill="white" stroke="#115b45" stroke-width="${radius/3}"/>`).join('');
    for (const {p:[a,b]} of gates) draft.insertAdjacentHTML('beforeend', `<circle cx="${a}" cy="${-b}" r=".5" fill="#eaba48"/>`);
    steps.parentElement!.hidden = !['terrace','deck'].includes(type.value);
    gate.parentElement!.hidden = !['fence','hedge','wall'].includes(type.value);
    apply.disabled = pts.length < (area ? 3 : 2);
    back.disabled = !pts.length && !gates.length;
    back.textContent = gates.length ? 'Undo gate' : 'Undo point';
  }
  function load() {
    const index = feature.selectedIndex - 1;
    const f = house.site.features?.[index];
    gates = [];
    gate.checked = false;
    steps.value = f?.steps?.side ?? '';
    type.disabled = !!f;
    if (f) type.value = f.type;
    width.parentElement!.hidden = def().shape === 'area';
    width.value = String(f?.width ?? def().width ?? '');
    pts = f ? ed.raw.site.features[index].points.map(([a,b]:P):P => [a,b]) : [];
    draw();
  }
  feature.onchange = load;
  type.onchange = () => { gates = []; gate.checked = false; steps.value = ""; width.parentElement!.hidden = def().shape === 'area'; width.value = String(def().width ?? ''); draw(); };
  width.oninput = draw;
  const point = (e: PointerEvent): P => {
    const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    return snapGrid([p.x,-p.y], e.shiftKey ? 0 : ed.gridStep);
  };
  svg.onpointerdown = e => {
    if (e.button !== 0 || !e.isPrimary) return;
    const i = (e.target as SVGElement).dataset.point;
    if (e.altKey && i !== undefined) { pts.splice(Number(i),1); draw(); return; }
    if (e.altKey || gate.checked) {
      const cursor = point(e);
      let offset = 0, nearest = Infinity, at = 0, index = -1;
      const count = def().shape === 'area' ? pts.length : pts.length - 1;
      for (let k=0;k<count;k++) {
        const {t,d,len} = project(cursor,{from:pts[k],to:pts[(k+1)%pts.length]});
        if (t >= 0 && t <= len && Math.abs(d) < nearest) {
          nearest = Math.abs(d); at = offset + t; index = k+1;
        }
        offset += len;
      }
      if (index < 0 || nearest > Math.max(.5,(u-x)/40)) { status.textContent = 'Click closer to a segment.'; return; }
      if (gate.checked) {
        gates.push({at,width:1,p:cursor});
        gate.checked = false;
        status.textContent = 'Gate marked. Apply to save.';
      } else pts.splice(index,0,cursor);
      draw();
      return;
    }
    if (i === undefined) pts.push(point(e));
    drag = i === undefined ? pts.length-1 : Number(i);
    svg.setPointerCapture(e.pointerId);
    draw();
  };
  svg.onpointermove = e => { if (drag >= 0 && e.isPrimary) { pts[drag] = point(e); draw(); } };
  svg.onlostpointercapture = () => { drag = -1; };
  back.onclick = () => { if (gates.length) gates.pop(); else pts.pop(); draw(); };
  close.onclick = () => dialog.close();
  apply.onclick = () => {
    if (def().shape === 'line' && !(width.valueAsNumber > 0)) { status.textContent = 'Enter a positive width.'; return; }
    const index = feature.selectedIndex - 1;
    const original = ed.raw.site?.features?.[index];
    const values: Record<string,unknown> = {points: pts};
    const previous = house.site.features?.[index];
    if (def().shape === 'line' && width.valueAsNumber !== previous?.width) values[original?.thickness != null ? 'thickness' : 'width'] = width.valueAsNumber;
    if (!steps.parentElement!.hidden && steps.value !== (previous?.steps?.side ?? '')) {
      values.steps = !steps.value ? false : typeof original?.steps === 'object' ? {...original.steps,side:steps.value} : steps.value;
    }
    if (gates.length) values.gates = [...(original?.gates ?? []), ...gates.map(({at,width}) => ({at,width}))];
    let message = '';
    if (ed.edit(doc => {
      try {
        const path = ['site','features'];
        if (index >= 0) {
          for (const [key,value] of Object.entries(values)) {
            if (JSON.stringify(value) !== JSON.stringify(original[key])) doc.set([...path,index,key],value);
          }
        } else {
          const entry = {type: type.value, ...values};
          if (!ed.raw.site) doc.set(['site'], {features:[entry]});
          else if (!ed.raw.site.features) doc.set(path,[entry]);
          else doc.insert(path,ed.raw.site.features.length,entry);
        }
        doc.house();
      } catch (e) { message = (e as Error).message; throw e; }
    })) dialog.close();
    else status.textContent = message;
  };
  dialog.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); apply.click(); }
  };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  load();
  dialog.showModal();
}
