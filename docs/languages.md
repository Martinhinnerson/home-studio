# Editor languages

The editor is in English or Swedish: **Settings → Language** (#405). With nothing chosen it is Swedish when the
browser's first language is Swedish, else English; that is read at each start and nothing is stored. A choice made
there wins from then on. It is kept in this browser (`localStorage` `home-studio:language`) and never written to the
house file. Inside Home Assistant it is the same rule: the browser's language, not Home Assistant's own setting.
Browser tests start Chrome with `locale: 'en-US'` (test/browser/guard.ts) and the CLI's editor pictures do the same,
so neither follows the computer's language. The house's own `language` key is
something else: it changes generated ids ([format.md](format.md)).

## Writing text

- Wrap what the user reads: `t('Add room')`, `t('{n} m from the wall', { n })`, `tn(n, '{n} room', '{n} rooms')`
  from `src/app/i18n.ts`. The English text is the key, so English needs no dictionary. The Swedish one is a file of its
  own (#910): `start.ts` fetches it before the editor's modules are read, so `t()` may be called while a module loads.
- To look a Swedish word up in the English editor too (a search, a name), import `words` from `#swedish`: the whole
  dictionary on the command line and in tests, empty in a page until `lang/pack.ts` has fetched it. Call
  `swedishComing(this, again)` before a search, or `await wordsFor(language)` (`swedish-file.ts`) before a file is
  made, and never build a table from it while the module loads. Never import `lang/sv.ts` from the editor.
- A script of its own beside the editor's (`pwa.ts`, `src/ha/panel-host.ts`) waits for `lang/ready.ts` and then imports
  what reads texts.
- One English word with two meanings gets a context that is never shown: `t('Paint|colour')`.
- A value that code compares, sends or writes stays English. Mark it `msg('…')` and call `t(value)` only where
  it is shown. `src/app/words.ts` lists such values that come from tables elsewhere.
- The type words of items and site features (`sofa`, `bed`, `water`) are shown through `itemWord()` and
  `featureWord()` of `src/app/words.ts`; the file and the ids keep the word. A new type gets a row there
  (test/plain-words.test.ts fails for one without).
- Never translate the user's own names, ids, YAML, entity ids or file names.
- `index.html` needs no calls: its text, `title`, `aria-label` and `placeholder` are looked up once at start.
  Words set by CSS `content` need an `html[lang=sv]` rule.

`bun test test/app-i18n.test.ts` names every text that lacks Swedish, placeholders that differ and entries no
longer used.

## Files that cannot be opened

A file that cannot be opened, and a house that cannot be built, are said in a dialog that stays until it is closed
(`src/app/file-problem.ts`): what is wrong, in the editor's language, and what to do next. A parser's or reader's own
words are never the sentence: they are the small print under it, in English. A reader that knows why it refuses
throws `FileRefused(file, reason, next, detail)`.
## Names a template writes

A template writes its floor, room, door, thing, roof and material names in the editor's language (#710): in the New
house dialog, **Add building** on the plot and a new design of a building. `src/core` takes a `say` function
(`planHouse(id, params, { say })`, `applyCommands(doc, ops, false, { say })` for `building.import`). The names and
the editor's translator are in `src/app/template-say.ts`; `test/template-words.test.ts` fails on a name missing
there. No language is stored in a command or the house file: the command line and agent or chat proposals write
English. A design from a template in another language therefore keeps the house it made (`text`), not the
operations. Ids written to the file, keys and comments stay English; ids worked out from a name (doors, garden
things) follow the name.

## Words on drawing sheets

A sheet is in one language (#718): the one chosen for it (`--lang`, or Language on the drawing in a dialog), else the
house's `language`, else the editor's (`sheetLanguage` in `src/app/sheet-names.ts`). The exporters' own words are in
`src/export/sheet-words.ts`, which does not read the editor's dictionary; materials, furniture and door styles get
their Swedish through the `names` function the caller passes. `test/sheet-words.test.ts` fails on a word without
Swedish.

## Names of built-in materials

`src/app/material-names.ts` (#717) names the builder's materials and patterns and lists other words they are found
by. Search takes both languages, the kind (wood, trä) and the colour (green, grön). The house file keeps the ids, and
a material the house itself names keeps its own name. `test/app-materials-library.test.ts` fails on a missing name.

## Adding a language

1. Copy `src/app/lang/sv.ts` to `lang/<code>.ts` and translate the values. Keys and `{placeholders}` stay.
2. In `src/app/lang/choose.ts` add the code to `Lang` and `pickLanguage()`, in `lang/pack.ts` and `lang/ready.ts` fetch
   its pack, and in `src/app/index.html` say it in the first script. `first-scripts.ts` asks for it ahead. In index.html also add an
   `<option>` to `#language-choice`.
3. Add it to `src/export/sheet-words.ts` and `test/app-i18n.test.ts`, and add the CSS `content` rules.
4. Check the layout at 1280 px and 375 px (`bun run test:swedish` shows how).

`tn()` knows one and several only. A language with more plural forms, or written right to left, needs more work
first. Packs are fetched before the editor is imported, not by a top-level `await`: one in i18n.ts stopped the editor from starting under `bun run dev` (test/browser/dev-start.ts).

## Still English

Messages from `src/core` and the edit commands, the plan drawing and SVG export, the Tasks panel, the chat,
review and annotation panels, the designer page, the Home Assistant and palette dialogs, open-library model
names, the change list's lines, default names written to the file by edits (templates excepted), the docs and the CLI. Numbers keep a
decimal point; number fields accept a comma.
