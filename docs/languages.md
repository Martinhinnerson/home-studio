# Editor languages

The editor is in English or Swedish: **Settings → Language** (#405). The choice is kept in this browser
(`localStorage` `home-studio:language`) and never written to the house file. The house's own `language` key is
something else: it changes generated ids ([format.md](format.md)).

## Writing text

- Wrap what the user reads: `t('Add room')`, `t('{n} m from the wall', { n })`, `tn(n, '{n} room', '{n} rooms')`
  from `src/app/i18n.ts`. The English text is the key, so English needs no dictionary.
- One English word with two meanings gets a context that is never shown: `t('Paint|colour')`.
- A value that code compares, sends or writes stays English. Mark it `msg('…')` and call `t(value)` only where
  it is shown. `src/app/words.ts` lists such values that come from tables elsewhere.
- Never translate the user's own names, ids, YAML, entity ids or file names.
- `index.html` needs no calls: its text, `title`, `aria-label` and `placeholder` are looked up once at start.
  Words set by CSS `content` need an `html[lang=sv]` rule.

`bun test test/app-i18n.test.ts` names every text that lacks Swedish, placeholders that differ and entries no
longer used.

## Names a template writes

A template writes its floor, room, door, thing, roof and material names in the editor's language (#710): in the New
house dialog, **Add building** on the plot and a new design of a building. `src/core` takes a `say` function
(`planHouse(id, params, { say })`, `applyCommands(doc, ops, false, { say })` for `building.import`). The names and
the editor's translator are in `src/app/template-say.ts`; `test/template-words.test.ts` fails on a name missing
there. No language is stored in a command or the house file: the command line and agent or chat proposals write
English. A design from a template in another language therefore keeps the house it made (`text`), not the
operations. Ids written to the file, keys and comments stay English; ids worked out from a name (doors, garden
things) follow the name.

## Adding a language

1. Copy `src/app/lang/sv.ts` to `lang/<code>.ts` and translate the values. Keys and `{placeholders}` stay.
2. In `src/app/i18n.ts` add the code to `Lang` and `stored()`, and import its pack. In `src/app/index.html` add an
   `<option>` to `#language-choice`.
3. Add it to `test/app-i18n.test.ts`, and add the CSS `content` rules.
4. Check the layout at 1280 px and 375 px (`bun run test:swedish` shows how).

`tn()` knows one and several only. A language with more plural forms, or written right to left, needs more work
first. Packs are imported, never awaited: a top-level `await` in i18n.ts stopped the editor from starting under `bun run dev` (test/browser/dev-start.ts).

## Still English

Messages from `src/core` and the edit commands, the plan drawing and SVG export, the Tasks panel, the chat,
review and annotation panels, the designer page, the Home Assistant and palette dialogs, library, material and
pattern names, the change list's lines, default names written to the file by edits (templates excepted), the docs and the CLI. Numbers keep a
decimal point; number fields accept a comma.
