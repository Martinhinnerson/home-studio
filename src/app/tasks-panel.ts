import { PRIORITIES, taskPriority } from '../tasks/priority.ts';
import { mountMarks } from './task-marks.ts';
import { mountAnnotations } from './annotations-panel.ts';
import { describeAnchor, type Anchor } from '../tasks/sketch.ts';
// The editor's task drawer (development server only): quick-add form, the task list and a task's log.
// Mounted from index.html on its own, so it needs nothing from main.ts except what window.studio already
// exposes (ed, vp). Tasks live in tasks/*.md, written by the dev server (tasks-api.ts) and the `task` CLI.
// TODO(main.ts hook, optional): none needed; selection and camera come from window.studio.

interface TaskView {
  id: number; title: string; status: string; labels: string[]; created: string; by: string; taken_by?: string;
  body: string; log: { time: string; author: string; text: string }[]; attachments: string[];
  anchor?: Anchor; sketch?: string;
  context?: Record<string, unknown>;
}

const LABELS = ['bug', 'idea', 'question', 'agent-ready', 'needs-owner'];
const STATUSES = ['open', 'taken', 'done', 'dropped'];
const MAX_SHOT_WIDTH = 1600;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props as any;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  e.append(...kids);
  return e;
};

function prioritySelect(id: string, value?: string) {
  const select = el('select', { id }, el('option', { value: '', textContent: 'No priority' }),
    ...PRIORITIES.map(priority => el('option', { value: priority, textContent: priority })));
  select.value = value ?? '';
  return select;
}

async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const r = await fetch('/api/tasks' + path, {
    method: init?.method ?? 'GET',
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as any).error ?? `HTTP ${r.status}`);
  return data as T;
}

/** The URL parameters, plus the selection and camera when the editor exposes them. */
export function captureContext(): Record<string, unknown> {
  const q = new URLSearchParams(location.search), studio = (window as any).studio;
  const ctx: Record<string, unknown> = {};
  const source = studio?.ed?.source?.label;
  const house = source?.startsWith('example: ') ? source.slice(9) : studio?.ed?.raw?.house ?? q.get('example') ?? q.get('house');
  if (house) ctx.house = house;
  const view = studio?.vp?.mode ?? q.get('view');
  if (view) ctx.view = view;
  let floor: unknown = q.get('floor');
  try { floor = studio?.ed?.floorId ?? floor; } catch { /* no house loaded */ }
  if (floor) ctx.floor = floor;
  const sel = studio?.ed?.selection;
  if (sel) ctx.selection = sel.uid ?? (Array.isArray(sel.path) ? sel.path.join('.') : undefined);
  const cam = studio?.vp?.camera, target = studio?.vp?.controls?.target;
  if (cam?.position && target) ctx.camera = { position: cam.position.toArray(), target: target.toArray() };
  return ctx;
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));

/** A PNG data URL of the viewport: the 3D canvas (kept after each render), under the plan drawing in plan view. */
export async function captureViewport(): Promise<string | null> {
  const studio = (window as any).studio, canvas: HTMLCanvasElement | undefined = studio?.vp?.renderer?.domElement;
  if (!canvas || !canvas.width || !canvas.height) return null;
  await frame();                                   // let the viewport render its latest state
  const scale = Math.min(1, MAX_SHOT_WIDTH / canvas.width);
  const out = document.createElement('canvas');
  out.width = Math.round(canvas.width * scale); out.height = Math.round(canvas.height * scale);
  const g = out.getContext('2d')!;
  g.fillStyle = '#edf0ec'; g.fillRect(0, 0, out.width, out.height);
  const paper = document.getElementById('plan-paper') as unknown as SVGSVGElement | null;
  if (paper && getComputedStyle(paper).display !== 'none' && studio.vp.mode === 'plan') {
    try {
      const svg = paper.cloneNode(true) as SVGSVGElement;
      svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svg.setAttribute('width', String(out.width)); svg.setAttribute('height', String(out.height));
      const img = new Image();
      const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' }));
      await new Promise<void>((ok, bad) => { img.onload = () => ok(); img.onerror = () => bad(new Error('svg')); img.src = url; });
      g.drawImage(img, 0, 0, out.width, out.height); URL.revokeObjectURL(url);
    } catch { /* the canvas alone */ }
  }
  g.drawImage(canvas, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

async function mount(): Promise<void> {
  try { const probe = await fetch('api/features'); if (!probe.ok || (await probe.json()).tasks !== true) return; } catch { return; }
  const button = document.getElementById('tasks-button') as HTMLButtonElement | null;
  if (!button) return;
  button.hidden = false;
  const count = el('span', { class: 'task-count', hidden: true });
  button.append(count);
  async function updateCount() {
    try {
      const tasks = await api<TaskView[]>('?status=open');
      count.textContent = String(tasks.length);
      count.hidden = !tasks.length;
      count.setAttribute('aria-label', tasks.length + ' open');
    } catch { count.hidden = true; }
  }
  void updateCount();

  const title = el('input', { type: 'text', placeholder: 'Task, issue or idea…', id: 'task-title', maxLength: 200 });
  const body = el('textarea', { placeholder: 'Details (optional)', id: 'task-body', rows: 3 });
  const chips = LABELS.map((l) => el('button', { type: 'button', class: 'chip', textContent: l, ariaPressed: 'false' }));
  for (const c of chips) c.onclick = () => { const on = c.getAttribute('aria-pressed') !== 'true'; c.setAttribute('aria-pressed', String(on)); c.classList.toggle('on', on); };
  const priority = prioritySelect('task-priority');
  const shot = el('input', { type: 'checkbox', checked: true, id: 'task-shot' });
  const ctxBox = el('input', { type: 'checkbox', checked: true, id: 'task-ctx' });
  const add = el('button', { type: 'submit', textContent: 'Add task', class: 'on' });
  const message = el('div', { class: 'task-message' });
  const form = el('form', { class: 'task-form' }, title, body, el('div', { class: 'chips' }, ...chips),
    el('label', {}, 'Priority ', priority), el('label', {}, shot, ' attach screenshot of the view'), el('label', {}, ctxBox, ' attach context'), add, message);

  const filter = el('select', { id: 'task-filter' }, el('option', { value: '', textContent: 'all' }),
    ...STATUSES.map((s) => el('option', { value: s, textContent: s })));
  filter.value = 'open';
  const list = el('div', { class: 'task-list' });
  const detail = el('div', { class: 'task-detail hidden' });
  const close = el('button', { type: 'button', textContent: '✕', title: 'Close (Esc)', class: 'task-close' });
  const drawer = el('aside', { id: 'tasks-drawer', class: 'hidden' },
    el('div', { class: 'task-head' }, el('strong', { textContent: 'Tasks' }), close),
    form, el('div', { class: 'task-filter' }, 'Show ', filter), list, detail);
  document.body.append(drawer);
  const marks = mountMarks((window as any).studio.ed, drawer, id => {
    drawer.classList.remove('hidden');
    button.classList.add('on');
    void open(id);
  }, () => String(captureContext().house ?? ''),
    name => api('/marks?house=' + encodeURIComponent(name)), () => saveDraft());
  body.after(marks.controls);
  // Instructions for agents (#314): their own section under the form, saved beside the house.
  const annotations = mountAnnotations((window as any).studio.ed, drawer, () => String(captureContext().house ?? ''));
  form.after(annotations.section);
  (window as any).studio.annotations = annotations;

  const say = (t: string, bad = false) => { message.textContent = t; message.classList.toggle('bad', bad); };
  const fmt = (iso: string) => iso.replace('T', ' ').slice(0, 16);

  async function refresh() {
    void marks.refresh();
    void annotations.refresh();
    void updateCount();
    try {
      const tasks = await api<TaskView[]>(filter.value ? `?status=${filter.value}` : '');
      const ordered = tasks.sort((a, b) =>
        (taskPriority(a.labels) ?? 'P4').localeCompare(taskPriority(b.labels) ?? 'P4') || b.id - a.id);
      list.replaceChildren(...(ordered.length ? ordered.map((t) => {
        const priority = taskPriority(t.labels);
        const b = el('button', { type: 'button', class: 'task-row' },
          el('span', { class: 'task-id', textContent: '#' + t.id }), el('span', { class: 'task-title', textContent: t.title }),
          el('small', { textContent: [...(priority ? [priority] : []), t.status + (t.taken_by ? ' ' + t.taken_by : ''), ...t.labels.filter(label => !taskPriority([label]))].join(' · ') }));
        b.onclick = () => open(t.id);
        return b;
      }) : [el('p', { class: 'muted', textContent: 'No tasks.' })]));
    } catch (e) { list.textContent = String((e as Error).message); }
  }

  async function open(id: number) {
    const t = await api<TaskView>('/' + id);
    const status = el('select', {}, ...STATUSES.map((s) => el('option', { value: s, textContent: s, selected: s === t.status })));
    status.onchange = async () => { await api('/' + id, { method: 'PATCH', body: { status: status.value } }); await open(id); await refresh(); };
    const currentPriority = taskPriority(t.labels);
    const editPriority = prioritySelect('task-detail-priority', currentPriority);
    const priorityError = el('div', { class: 'task-message bad', role: 'alert' });
    editPriority.onchange = async () => {
      editPriority.disabled = true;
      priorityError.textContent = '';
      try {
        await api('/' + id, { method: 'PATCH', body: { priority: editPriority.value || null } });
        if (detail.contains(editPriority) && !detail.classList.contains('hidden')) {
          await open(id);
          if (drawer.contains(document.activeElement) || document.activeElement === document.body) {
            document.getElementById('task-detail-priority')?.focus();
          }
        }
        await refresh();
      } catch (e) {
        editPriority.value = currentPriority ?? '';
        priorityError.textContent = (e as Error).message;
      } finally { editPriority.disabled = false; }
    };
    const note = el('input', { type: 'text', placeholder: 'Add a note, Enter to save' });
    note.onkeydown = async (ev) => {
      if (ev.key !== 'Enter' || !note.value.trim()) return;
      ev.preventDefault(); ev.stopPropagation();
      await api('/' + id, { method: 'PATCH', body: { note: note.value } }); await open(id);
    };
    const mine = new Set(t.labels);
    const labelChips = [...new Set([...LABELS, ...t.labels.filter(label => !taskPriority([label]))])].map((l) => el('button', { type: 'button', class: 'chip' + (mine.has(l) ? ' on' : ''), textContent: l, ariaPressed: String(mine.has(l)) }));
    for (const c of labelChips) c.onclick = async () => {
      const l = c.textContent ?? '';
      if (mine.has(l)) mine.delete(l); else mine.add(l);
      await api('/' + id, { method: 'PATCH', body: { labels: [...mine] } }); await open(id); await refresh();
    };
    const back = el('button', { type: 'button', textContent: '← List' });
    back.onclick = () => { detail.classList.add('hidden'); list.classList.remove('hidden'); form.classList.remove('hidden'); };
    detail.replaceChildren(back, el('h3', { textContent: `#${t.id} ${t.title}` }),
      el('div', { class: 'task-meta', textContent: `${fmt(t.created)} by ${t.by}` }),
      el('div', { class: 'chips task-labels' }, ...labelChips),
      el('label', {}, 'Status ', status),
      el('label', {}, 'Priority ', editPriority), priorityError,
      ...(t.anchor ? [el('div', { class: 'task-meta', textContent: describeAnchor(t.anchor) })] : []),
      ...(t.sketch ? [el('div', { class: 'task-meta', textContent: t.sketch })] : []),
      ...(t.body ? [el('p', { class: 'task-text', textContent: t.body })] : []),
      ...(t.context ? [el('pre', { class: 'task-context', textContent: JSON.stringify(t.context) })] : []),
      ...t.attachments.map((a) => el('a', { href: '/api/tasks/' + a, target: '_blank' }, el('img', { src: '/api/tasks/' + a, alt: 'screenshot', class: 'task-shot' }))),
      el('h4', { textContent: 'Log' }),
      ...t.log.map((e) => el('div', { class: 'task-log' }, el('small', { textContent: `${fmt(e.time)} ${e.author}` }), el('div', { textContent: e.text }))),
      note);
    detail.classList.remove('hidden'); list.classList.add('hidden'); form.classList.add('hidden');
  }

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (!title.value.trim()) { say('A title is needed.', true); return; }
    add.disabled = true; say('Saving…');
    try {
      const annotations = marks.payload();
      const context = captureContext();
      const screenshot = shot.checked ? await captureViewport().catch(() => null) : null;
      const created = await api<TaskView>('', { method: 'POST', body: {
        title: title.value, body: body.value, priority: priority.value || null, labels: chips.filter((c) => c.classList.contains('on')).map((c) => c.textContent),
        ...annotations, ...(ctxBox.checked ? { context } : annotations.anchor ? { context: { house: context.house } } : {}), ...(screenshot ? { screenshot } : {}),
      } });
      title.value = ''; body.value = ''; priority.value = ''; marks.restore(); clearDraft(); say(`Added #${created.id}.`);
      await refresh();
    } catch (e) { say((e as Error).message, true); }
    finally { add.disabled = false; title.focus(); }
  };

  const setOpen = (on: boolean) => {
    drawer.classList.toggle('hidden', !on);
    button.classList.toggle('on', on);
    marks.draw();
    annotations.draw();
    if (on) { detail.classList.add('hidden'); list.classList.remove('hidden'); form.classList.remove('hidden'); say(''); refresh(); title.focus(); }
  };
  button.onclick = () => setOpen(drawer.classList.contains('hidden'));
  close.onclick = () => setOpen(false);

  // The draft survives a page reload (the dev server reloads when source files change): title, details,
  // labels, priority and whether the drawer was open are kept in localStorage until the task is added.
  const DRAFT = 'home-studio:task-draft';
  const saveDraft = () => {
    const d = { marks: marks.snapshot(), title: title.value, body: body.value, priority: priority.value || null, labels: chips.filter((c) => c.classList.contains('on')).map((c) => c.textContent),
                open: !drawer.classList.contains('hidden') };
    try {
      if (d.title || d.body || d.priority || d.labels.length || d.open || d.marks.draftHouse) localStorage.setItem(DRAFT, JSON.stringify(d));
      else localStorage.removeItem(DRAFT);
    } catch { /* storage unavailable: nothing kept */ }
  };
  const clearDraft = () => { try { localStorage.removeItem(DRAFT); } catch { /* ignore */ } saveDraft(); };
  title.addEventListener('input', saveDraft);
  body.addEventListener('input', saveDraft);
  priority.addEventListener('change', saveDraft);
  for (const c of chips) c.addEventListener('click', saveDraft);
  button.addEventListener('click', saveDraft);
  close.addEventListener('click', saveDraft);
  window.addEventListener('pagehide', saveDraft);
  try {
    const d = JSON.parse(localStorage.getItem(DRAFT) ?? 'null') as { marks?: ReturnType<typeof marks.snapshot>; title?: string; body?: string; priority?: string | null; labels?: string[]; open?: boolean } | null;
    if (d) {
      marks.restore(d.marks);
      priority.value = d.priority ?? '';
      title.value = d.title ?? ''; body.value = d.body ?? '';
      for (const c of chips) if (d.labels?.includes(c.textContent ?? '')) { c.classList.add('on'); c.setAttribute('aria-pressed', 'true'); }
      if (d.open || d.title || d.body || d.priority) {
        setOpen(true);
        title.value = d.title ?? ''; body.value = d.body ?? '';
        if (d.title || d.body || d.priority) say('Draft restored after a reload.');
      }
    }
  } catch { /* a broken draft is ignored */ }
  filter.onchange = refresh;
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !drawer.classList.contains('hidden')) { ev.stopPropagation(); setOpen(false); saveDraft(); button.focus(); } }, true);
  // Typing in the drawer must not trigger the editor's single-key shortcuts.
  drawer.addEventListener('keydown', (ev) => { if (ev.key !== 'Escape') ev.stopPropagation(); });
}

if (typeof document !== 'undefined') void mount();
