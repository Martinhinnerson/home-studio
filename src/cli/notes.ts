// home-studio notes list|done|ask (#396; the legacy `home-studio-ha notes`): the wishes people left in the viewer,
// for a person or an agent to work through. Local wishes live in the house register; with --todo, notes are items of
// a Home Assistant to-do list. Home Assistant is reached over REST for exactly two services, todo.get_items and
// todo.update_item; the token is never printed.
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openProject } from '../io/project.ts';
import { registerArg, updateRegister } from '../io/register-file.ts';
import { loadConfig, type HaConfig, type HaConfigOptions } from '../ha/config.ts';
import { getTodoItems, TodoError, updateTodoItem } from '../ha/todo.ts';
import { answerWish, NotesError, openWishes, placeText, todoAnswer, todoNotes, type Wish } from '../core/notes.ts';

const HELP = `usage: home-studio notes list [--register register.json] [--todo todo.list] [--json]
                              [--shots DIR [--house house.yaml] [--states FILE]]
       home-studio notes done <N> "what was changed" [--register f] [--todo todo.list]
       home-studio notes ask  <N> "a question"       [--register f] [--todo todo.list]
Wishes in the register (items.<element>.requests, as the viewer saves them without Home Assistant) are numbered
r1, r2 …; notes in the Home Assistant to-do list named by --todo are numbered 1, 2 … as the card's pins.
done adds "Agent: <text>" and closes it; ask adds the question and leaves it open for the owner to answer.
--register also takes a house file or project folder: its private/register.json, register.json or out/register.json
(the file the editor's Wishes list uses).
--shots DIR: a picture of each open register wish's place as the card shows it (r1.png …; needs Chrome), on made-up
states (--states as for preview), never Home Assistant's. For your eyes only (0600), never over a file that is there.
The house is --register's when that is a house or folder, else --house.
Home Assistant: HA_URL and HA_TOKEN, else the editor's saved settings. Exit 1 I/O or HA, 2 invalid, 4 not found.`;

export interface WishPicture { picture: string; shows: 'spot' | 'thing' | 'house' }
type Draw = (wishes: Wish[], o: { house: string; dir: string; states?: string }) => Promise<WishPicture[]>;
/** A picture per wish, <dir>/r1.png …, from one browser start (card-shots.ts). */
const drawWishes: Draw = async (wishes, { house, dir, states }) => {
  if (!wishes.length) return [];
  const { buildCard, cardWorld, drawCard, freshFiles, wishShots, writeNew } = await import('./card-shots.ts');
  const files = wishes.map((w) => join(dir, `${w.n}.png`)), width = 1280, height = 960;
  try {
    await freshFiles(files);
    const card = await buildCard(house), world = await cardWorld(card, states), jobs = wishShots(wishes, card, width / height);
    if (world.unknown.length) console.error(`notes: not in this house, so not shown: ${world.unknown.join(', ')}`);
    const drawn = await drawCard(card, world, jobs, { width, height, profile: 'studio' });
    await writeNew(drawn.map((d, i) => ({ path: files[i]!, data: d.png })), true);
    return jobs.map((j, i) => ({ picture: files[i]!, shows: j.place }));
  } catch (e) { throw new Fail(e instanceof Error && e.name === 'CardStatesError' ? 2 : 1, (e as Error).message); }
};

export interface NotesDeps { draw?: Draw; fetch?: typeof fetch; config?: HaConfigOptions; ha?: HaConfig | null; print?: (s: string) => void }

class Fail extends Error { constructor(readonly status: number, message: string) { super(message); } }

async function readRegister(path: string): Promise<unknown> {
  if (!existsSync(path)) throw new Fail(1, `no register at ${path}`);
  try { return JSON.parse(await readFile(path, 'utf8')); } catch { throw new Fail(1, `${path} is not JSON`); }
}

export async function runNotes(argv: string[], deps: NotesDeps = {}): Promise<number> {
  const print = deps.print ?? ((s: string) => console.log(s));
  const pos: string[] = []; let register = '', todo = '', json = false, shots: string | undefined, house = '', states: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--help' || a === '-h') { print(HELP); return 0; }
    if (a === '--register') register = argv[++i] ?? '';
    else if (a === '--todo') todo = argv[++i] ?? '';
    else if (a === '--shots') shots = argv[++i] ?? '';
    else if (a === '--house') house = argv[++i] ?? '';
    else if (a === '--states') states = argv[++i] ?? '';
    else if (a === '--json') json = true;
    else if (a.startsWith('--')) { console.error(`notes: unknown option ${a}\n${HELP}`); return 2; }
    else pos.push(a);
  }
  const [cmd, n, ...words] = pos;
  const text = words.join(' ');
  if (!cmd || !['list', 'done', 'ask'].includes(cmd) || (cmd === 'list' ? pos.length !== 1 : !n || !text)) { console.error(HELP); return 2; }
  if (!register && !todo) { console.error('notes: name the register (--register register.json) or a to-do list (--todo todo.x)'); return 2; }
  if (shots === undefined ? house || states !== undefined : cmd !== 'list' || !register || !shots) { console.error(`notes: ${shots === undefined ? '--house and --states go with --shots DIR' : '--shots DIR goes with list and --register'}`); return 2; }
  if (register) { const file = registerArg(register); if (file !== register) house ||= openProject(register).housePath; register = file; }
  if (shots && !house) { console.error('notes: --shots needs the house: --register house.yaml, or --house house.yaml'); return 2; }
  if (todo && !/^todo\.[a-z0-9_]+$/.test(todo)) { console.error(`notes: --todo must be a to-do entity, e.g. todo.house_model`); return 2; }
  const f = deps.fetch ?? fetch;
  const haConf = (): HaConfig => {
    const ha = deps.ha !== undefined ? deps.ha : loadConfig(deps.config);
    if (!ha) throw new Fail(1, 'Home Assistant is not configured: set HA_URL and HA_TOKEN, or save them in the editor\'s settings');
    return ha;
  };
  try {
    if (cmd === 'list') {
      const out: Record<string, unknown> = {};
      const lines: string[] = [];
      if (todo) {
        const notes = todoNotes(await getTodoItems(haConf(), todo, { fetch: f }));
        out.notes = notes;
        lines.push(`${notes.length} open note${notes.length === 1 ? '' : 's'} in ${todo}`);
        for (const x of notes) {
          lines.push(`${x.n}. ${x.summary}`, `   ${placeText(x.meta) || '(no place: added in the to-do list)'}`);
          for (const l of x.replies) lines.push(`   | ${l}`);
        }
      }
      if (register) {
        const wishes = openWishes(await readRegister(register));
        const pictures = shots ? await (deps.draw ?? drawWishes)(wishes, { house, dir: shots, states }) : [];
        out.wishes = shots ? wishes.map((w, i) => ({ ...w, ...pictures[i] })) : wishes;
        if (lines.length) lines.push('');
        lines.push(`${wishes.length} open wish${wishes.length === 1 ? '' : 'es'} in ${register}`);
        for (const [i, w] of wishes.entries()) {
          lines.push(`${w.n}. ${w.text}`, `   el=${w.el}${w.at ? ` at=${w.at.join(',')}` : ''}`);
          if (pictures[i]) lines.push(`   picture: ${pictures[i].picture}${pictures[i].shows === 'house' ? ' (the whole house: the wish has no place in it)' : ''}`);
          for (const l of w.replies) lines.push(`   | ${l}`);
        }
      }
      print(json ? JSON.stringify({ version: 1, ...out }) : lines.join('\n'));
      return 0;
    }
    const done = cmd === 'done';
    if (/^r\d+$/.test(n)) {
      if (!register) throw new Fail(2, `${n} is a register wish: name the register with --register`);
      await readRegister(register);   // says so when there is none or it is not JSON
      let wish!: Wish;
      updateRegister(register, (now) => { const a = answerWish(now, n, text, done); wish = a.wish; return a.register; });
      print(json ? JSON.stringify({ version: 1, [cmd]: wish.n, el: wish.el, text: wish.text }) : `${done ? 'done' : 'asked on'}: ${wish.text}`);
      return 0;
    }
    if (!/^\d+$/.test(n)) throw new Fail(2, `"${n}" is neither a note number (1, 2 …) nor a wish (r1, r2 …)`);
    if (!todo) throw new Fail(2, `note ${n} is in a Home Assistant to-do list: name it with --todo`);
    const ha = haConf();
    const { data, note } = todoAnswer(await getTodoItems(ha, todo, { fetch: f }), todo, Number(n), text, done);
    await updateTodoItem(ha, data, { fetch: f });
    print(json ? JSON.stringify({ version: 1, [cmd]: note.n, uid: note.uid, summary: note.summary }) : `${done ? 'done' : 'asked on'}: ${note.summary}`);
    return 0;
  } catch (e) {
    if (e instanceof TodoError) { console.error(`notes: ${e.message}`); return 1; }
    if (e instanceof Fail) { console.error(`notes: ${e.message}`); return e.status; }
    if (e instanceof NotesError) { console.error(`notes: ${e.message}`); return e.code === 'not-found' ? 4 : 2; }
    throw e;
  }
}
