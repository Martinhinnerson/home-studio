# Testing

How the checks run, how long they take, and what keeps them from hanging.

## Commands

| Command | What it does |
| --- | --- |
| `bun run typecheck` | tsc, 4 to 10 s on a loaded machine (below) |
| `bun test` | the unit tests, `--parallel=4`, about 3.5 min on a loaded machine (below) |
| `bun run test:browser` | the smoke suites plus editor and bugs, side by side |
| `bun run test:browser:all` | every browser suite (`bun tools/browser.ts name ...` for some; `--keep-going` to see every failure) |
| `bun run test:<suite>` | one suite alone: `bun test/browser/<suite>.ts` |
| `bun run test:browser --changed [--base main] [--list]` | the suites a landing would pick for what this branch changed against main, committed or not: run it in a worker before the branch is joined (`--list` only names them) |
| `bun run checkpoint -m "..." [--browser[=all]] <paths>` | tests exactly those paths in an isolated copy, commits if they pass |
| `bun run checkpoint --dry --browser[=all] [--as a,b] <paths>` | the same without committing; `--as` picks the suites as if only those paths had changed |
| `bun run land <branch...> -m "..." [--browser[=all]]` | squash-merges branches in a temporary worktree, runs the same checks, fast-forwards local main (docs/handoffs/README.md) |
| `bun run check:land [--all] [--base main] [suite ...]` | runs in this worktree what a landing of its branch would run, on a copy of what is committed; every pass is remembered by the files, so the landing repeats none of it (Landings and tags, below) |
| `bun run tag [--patch] [--at <commit>] [--dry]` | every check on one fixed commit of main, in a worktree of its own; makes the local tag `v0.2.0`, `v0.3.0` ... only when all pass; never pushes |
| `bun run fuzz:edits [--house name] [--seed N] [--steps M] [--strict] [--styles] [--build N]` | random series of everyday edits with what must always hold checked after each (below); a failure prints the flags that give it again |

Browser suites need installed Chrome or `CHROME_PATH`.

Measured 2026-12-25 on the shared 8-core machine while other agents were testing; no idle figure was taken. Load is the one-minute average from `uptime`.

| Check | Time | Load |
| --- | --- | --- |
| `bun run typecheck` | 4 to 5 s; 6 to 8 s; 10 s inside `checkpoint` | 25; 40; about 70 |
| `bun test` (about 3770 tests, 383 files) | 198 to 215 s | 20 to 100 |
| `bun test` | 301 s, one test over its 30 s limit (it passed alone) | 100 to 200 |

The unit tests' limit in `checkpoint` is 600 s; it was 240 s, which a run on 2026-12-25 exceeded (240.5 s, then 190 s on its second try). A `checkpoint` also waits for a check slot: 16 minutes in all was seen.

## On GitHub

`.github/workflows/ci.yml` runs the typecheck and `bun run test` in two parallel jobs (Ubuntu) on every push and pull request. Pushes to main run it through `pages.yml`, and the online demo is published only when both pass. No browser suite runs there.

The runner has no ha-home-studio checkout, and the test job sets `CHROME_PATH=/nonexistent`. Tests that need either one are reported as **skipped**: the card cores (`liveplan`, `presets`, `rounds`), the example houses (`app-model`, `cli-query`, `export-ifc`, `floor-units`, `site-examples`) and the Chrome renders (`cli-preview-plan`, `examples-site`, `thumbs`). A new test that needs something the runner lacks says so with `test.skipIf`; it must not return early or loop over nothing, which looks like a pass.

## Checkpoint

* Typecheck, unit tests and the browser suites run **at the same time** in the isolated copy (`CHECKPOINT_JOBS`, default 5 at once, in this order: the unit tests, then whatever failed last time on this machine and has not passed since (so a failure that is still there shows after minutes, not at the end), then slowest first by what each check took when it last passed here, kept with the check slots, else the table's `secs`). Every check still runs. The first failure stops the rest; `CHECKPOINT_KEEP_GOING=1` runs them all, which shows every failure of a long landing in one go and remembers every suite that passed.
* `--browser` runs the **smoke suites** (keyboard-overlays, room-perimeter, inspector-edits, static; about 2 s each) plus the suites whose paths match a changed file. The table is `tools/browser-suites.ts`: one row per suite with its path globs. Add a row when you add a `test/browser/<name>.ts`. A browser test changes the house through `HouseDocument` (`d.set(...)`), never its parsed file (`d.doc.setIn`): that change would be thrown away. The table is read from the **isolated copy** (`tools/suite-table.ts`), not the working tree, so another worker's unfinished row does not block your commit; a row whose `test/browser/<script>.ts` is not in the copy is skipped with a printed note (`checkpoint: skipping browser suite ...`). A change to `bun.lock`, `tsconfig.json` or `package.json` selects everything, but registering a suite does not: of `package.json` the `scripts` do not count, and of `tools/browser-suites.ts` only the new or changed rows run (`chooseFor` in `tools/suite-table.ts` compares with the version before). A change to `test/browser/guard.ts`, `build.ts`, `src/core/document*.ts` (every edit goes through it), a table that cannot be compared (`--as`), or a path that no row covers selects the **broad core** as well (`CORE` in the table, 34 suites) and leaves the rest for the tag; a helper under `test/` selects the suites that import it. What is not run is printed: `left for the tag: N of M browser suites ...`. `--browser=all` runs every suite.
* The check **last digit** runs the unit tests that hold a generated file to what its generator makes now (`OTHER_MACHINE` in `tools/check-tree.ts`) once more with `test/other-machine.ts` loaded first: sin, cos, pow and the like give a last digit that differs, as they do on the Linux GitHub tests on. About 5 s. A file that only matches on the computer that made it fails here and not after the push. By hand: `bun test --preload ./test/other-machine.ts test/<file>.test.ts`. A test that compares with what another process made cannot run this way. By hand it can leave generated files changed in the working tree where a test builds them in place (the library models): put those back with `git checkout -- library/models`.
* Each check has a **time limit** (150 s, typecheck 180 s, a part of the unit tests 900 s, viewer 300 s; `CHECKPOINT_LIMIT_S` overrides). The unit tests run with 120 s a test (`--timeout 120000`); a test gives no shorter limit of its own, since on a loaded machine that measures the machine (#943). What tells that something became slow is a note after the unit tests: the ten slowest, and every test that took three times as long as when it last passed here (and a second more), after what the whole machine was slower (`tools/test-times.ts`). A check over its limit gets SIGTERM, then SIGKILL after 25 s, and is reported as `TIMEOUT <name>`. The browser tests close Chrome on SIGTERM.
* A check that **ran out of time** (its limit, the guard's `BROWSER TEST TIMEOUT`, or unit tests that all failed by their time limit) runs once more with every slot to itself. If it passes, the run goes on and names it at the end (`ran out of time once, passed alone: ...`): file a task when the same suite keeps showing up. A browser suite that failed only by a step of Playwright's own running out of time (`TimeoutError: click: Timeout 8000ms exceeded`) while the machine was busy (load at three quarters of the cores or more) gets the same one run alone (#1032); a pass that way is kept as one that came after a time limit, which a tag runs again and lists. A failed assertion is never repeated.
* A check that **passed on the same files** in the last two weeks is skipped (`tools/passes.ts`), wherever it ran: another worktree, branch or session. So a run restarted after a failure or a stop continues where it was, and `land` after `check:land` or `checkpoint` repeats nothing when main has not moved. This holds for the typecheck, the last digit, every unit test file and every browser suite. Any staged change except in `docs/handoffs/` and `tasks/` makes everything run again; for a browser suite other tests' own files do not count. What goes into the key, and what never gives a pass, is under Landings and tags. `CHECKPOINT_FRESH=1` runs everything.
* The **unit tests** run in parts of one slot each (`tools/unit-parts.ts`: up to 8, by what each file took last time), each `bun test --parallel=2 <files>`: two workers, and globals of its own for every file (a plain `bun test` of many files in one process keeps one test file's made-up `document` for the next; measured, 2026-12-30). A part that runs out of time is tried again alone; the others are not.
* The app and the viewer are built **once** into the isolated copy (`HS_APP_DIR`, `HS_VIEWER_JS`) for the suites that serve them. Run alone, a test builds into its own temporary folder (`test/browser/build.ts`); nothing writes to the shared `out/app` or `out/viewer` any more.
* Independence of the suites: every server listens on port 0, every temporary folder comes from `mkdtemp`, the fake Home Assistant has its own port and config folder. The screenshots some suites keep go to `out/*-shots` or the temp folder (fixed names, so two runs of the *same* suite at once overwrite each other's screenshots, nothing else).

## Landings and tags (#1032)

A **landing** runs what its change calls for. A **tag** is a commit of main on which every check has passed; it is what is pushed after a round.

| | Landing (`land --browser`) | Tag (`bun run tag`) |
| --- | --- | --- |
| Typecheck, last digit | yes | yes |
| Unit tests | every file (no selection, see below) | every file |
| Browser suites | the smoke suites, the rows that match a changed path, and the broad core when something every suite may depend on changed; the rest is printed as `left for the tag` | every suite |
| A pass on the same files counts | yes, also one that came after a failure there | yes, but one that came after a failure or a time limit there is run again and listed |
| Where | a temporary worktree; main is fast-forwarded when all pass | a worktree of its own on one fixed commit, low priority, two checks at a time; landings go on meanwhile |
| Result | main moves, locally | the annotated tag `vX.Y.Z`, locally, with the landings since the tag before as its message; nothing is pushed |

* **Before a landing**: `bun run check:land` in the branch's worktree (when main is merged in) runs exactly what the landing will, on a copy of what is committed. It can be stopped and started again; each pass is kept. `--for 400` starts no new check after 400 s and ends when those running have (exit code 4: run it again), for a session that may hold the machine for a limited time. A run stopped from outside (Ctrl-C, a caller's time limit) stops its checks with it. The landing then repeats nothing. `bun run check:land show around` runs only those suites. `bun test` and `bun run test:<suite>` by hand keep nothing, since they run in a working folder that can change under them.
* **Landing what was checked**: from the branch's own worktree, `bun run land <branch> -m "..." --browser=all --if-main <the main that was merged in>`. The tree after the squash is the branch's tree, so every pass counts and the landing takes seconds. `--if-main` refuses, running nothing, when main is somewhere else; without it a main that has moved means another tree, and every check runs again on it (never an old pass).
* **Names**: `v<major>.<minor>.<patch>`. A round is the next minor (`v0.2.0`, `v0.3.0`); `bun run tag --patch` is a fix on top (`v0.2.1`). `--dry` runs everything and makes no tag; `--for 400` as for `check:land` (then run it again with `--at <the same commit>`). `package.json`'s version is not changed by a tag.
* **When a tag's check fails** there is no tag. The command names the landings since the last tag that changed files the check covers, then tries that one check on landings in between (at most six tries, three checks; `--no-search` skips it) and says which landing most likely brought the fault. Fix it in a new landing and tag again; main is never moved back.
* **What a pass is kept by** (`tools/passes.ts`): every staged file with its mode (so the lock file, fixtures and the library too; not `docs/handoffs/` and `tasks/`), the check's command, the settings that change a test (`CHROME_PATH`, `HOUSE`, `HA_*`, `HOME_STUDIO_*`, `HS_*`, `VIEWER_*`, `TEST_*`, `STEP_*`; not a config folder or a Home Assistant address that `test/no-home.ts` replaces anyway, and with a temporary config folder of the caller's own nothing is kept), bun's version, the platform, and what is read outside the tree: the Chrome that would start (its path, size, time and version file) and the state of an `ha-home-studio` checkout beside this one (its commit and every uncommitted or new file). Not the branch, the worktree or the session.
* **Files read by path**: a test can read any file of the tree by a path that no import shows, so every check is keyed on the whole tree. Of 2943 s of unit test time 1 s is in test files with no file read or process start anywhere in their imports, and the middle test file imports 316 others: a key by imports would be neither safe nor smaller. The one exception is old: a browser suite's key leaves out the unit tests and the other suites' own files unless a file in `test/browser` names them.
* **After a fix in one test file every unit test runs again**, on purpose. A suite's key can leave out other tests' own files because a browser suite runs the server and the page, which read no test file. A unit test can: 77 of the 754 test files list folders in their own code or helpers, more start a command that does (the command line, `git`, a tool), and some hold the test files themselves to a rule (the suite table against `test/browser`, words that may not appear anywhere). Which test reads which other test's file cannot be told without watching every file a test and the processes it starts open, and nothing here can do that. A key that left them out would sooner or later call a test passed on files it never saw. What is kept instead: a stopped run goes on, and a landing after `check:land` repeats nothing.
* **What never gives a pass**: a check that did not end by itself with exit code 0; a check that ended while its copy of the tree was not what was staged (a test wrote into it: each file is named once, and nothing is kept while it stays so); a store that is missing, cannot be written or is not a database (the check runs); anything run with `CHECKPOINT_FRESH=1`. The unit tests and `last digit` run in copies of their own: a unit test builds every library model again in place, and no browser suite may read a file half written; in the unit tests' copy the models may differ from what is staged (they are compared by shape), any other difference stops the remembering. Writes are single transactions in one SQLite file, so sessions that finish at once each keep a whole row.
* **A pass after a failure**: when a check fails and later passes on the same files, or passes alone after running out of time, the pass is kept with that note. A landing counts it and prints it (`passed on these files only after a failure or a time limit`). A tag runs the check again and lists it in its message: file a task for it.

Why the unit tests are not selected: replayed on thirteen landings, 86 to 100 % of unit test time is in files that import a changed file, in every landing but one of four files. Why the suites are: of the 18 suite failures in the logs of rounds 21 to 45, 17 are in a suite that a row picks for that landing's changes without the suite's own file; the 18th passed on the same files in the next run. With the broad core in place of "everything", those landings would have left 13 to 48 % of suite time for the tag and missed none of the 17.

## One limit for the whole machine

Every check that `checkpoint`, `land`, `test:browser` or `test:browser:all` starts, in any worktree, first takes one of the machine's check slots (`tools/slots.ts`), first come first served. So several agents share the machine instead of starting five checks each. A heavy check takes several slots: viewer 4, layers and parity 2 (`weight` in the table). One run starts one heavy check at a time; the parts of the unit tests, one slot each, start first. `bun test` and `bun run test:<suite>` run directly are not counted.

* `HOME_STUDIO_CHECK_SLOTS` sets the number (default: cores minus 3, between 2 and 5). A check that waits says which checks, processes and folders hold the slots, once a minute. After `CHECKPOINT_WAIT_S` (1800 s) the run gives up and nothing is committed.
* The queue is one SQLite file in `/tmp/home-studio-checks-<user>` (`HOME_STUDIO_SLOTS_DIR`). A slot whose process is gone, or that is a minute over its check's limit, is freed by the next one waiting. If the folder cannot be written, the checks run without the limit and say so.

## Browser tests cannot hang (`test/browser/guard.ts`)

No test uses what is saved on this computer: `test/no-home.ts` (preloaded by `bunfig.toml`, and first in the guard) gives every test process an empty config folder and drops `HA_URL` and `HA_TOKEN`, so none can reach the owner's Home Assistant. A test's own temporary folder and a fake Home Assistant on localhost stay.

Every browser test imports `chromium`, `serveEditor` and `track` from `./guard.ts` instead of playwright-core and the server. It adds:

* an **overall deadline**, 120 s (`TEST_DEADLINE_MS`; `deadline(ms)` in a file that needs more);
* a **step limit** on every page call (goto, evaluate, click, waitForFunction, screenshot, ...), 30 s (`STEP_TIMEOUT_MS`; `stepTimeout(ms)` for a slow file), and the same default timeout for locators;
* a wait that names a longer limit of its own (`{ timeout: 60_000 }`) keeps it: the step limit used to end such a wait at 30 s;
* `BROWSER_STEPS=500 bun test/browser/<suite>.ts` prints every page call that took 500 ms or more, with when it started: where a slow suite's time goes;
* on a timeout: `BROWSER TEST TIMEOUT: <file>: step hung: page.evaluate(...)` with the last eight page calls and their times, then Chrome and every `track()`ed server are closed and the exit code is 1. SIGINT, SIGTERM and SIGHUP close them too;
* hot reload is off in the test servers: a late file event from the checkout reloaded the page in the middle of `bugs.ts` when suites started right after the copy.

## The viewer.ts hang

`test/browser/viewer.ts` did not hang on a deadlock. At `quality: 'high'` the viewer's first frame in Chrome's software WebGL (SwiftShader) takes 30 to 60 s, even for a 640x420 canvas (it is not pixel-bound: shadow maps, many lights, shader compiles), and the page is unresponsive meanwhile, so every `evaluate` that waited for a frame or a timer sat there. The 20-mount leak loop was one `evaluate` of 20 high-quality mounts, 45 s each: about 15 minutes with no output, and when other Chromes were busy it ended in "Target page, context or browser has been closed". Now:

* the loop is one `evaluate` per mount (a slow one is named by the guard) and runs **5** mounts at **low** quality by default;
* houses are checked at low quality by default;
* `VIEWER_QUALITY=high` runs everything at high quality; `VIEWER_REPS=20` the long leak run (a few minutes: run it by hand);
* the suite has its own limits: 60 s per step, 240 s overall, 300 s in checkpoint.

Moved out of the default run (so not deleted): the high-quality first frame of both houses and the high-quality mount/dispose leak loop. Run `VIEWER_QUALITY=high bun test/browser/viewer.ts` when touching the viewer's quality paths. Worth a look by whoever owns `src/viewer/core.ts`: a 30 to 60 s first frame in software GL is slow, shader compile is the first suspect.

## What else moved or changed

* `bun test` runs with `--parallel=4 --timeout 30000` (the default 5 s timeout failed CLI tests when browsers shared the CPU). 17 s became 6 s (2026-12-21, 1479 tests on an idle machine; see the table above for now). No file dominates (the slowest, `ha-live.test.ts`, takes 3.6 s).
* `test:browser` no longer runs five suites one after another; `tools`, `site`, `ha`, `repeat-row`, `tasks`, `dimension`, `cutaway`, `materials`, `render`, `live`, `static`, `viewer` are in the suite table (`dimension`, `repeat-row` and `tasks` were in no script before).
* Fixed sleeps replaced by waits on the condition: materials (two 500 ms), site (300 ms). Remaining `waitForTimeout`s are short settling pauses inside mouse gestures (`tools`, `tools-open`, `bugs`) and animation settles (`cutaway` 900 ms, `live`); they total under 6 s per run.
* `render.ts` and `static.ts` built the app with `bun run build:app` into the shared `out/app`; two at once corrupted each other. They use `build.ts` now.

## Timings

From 2026-12-21, when the checks were made to run side by side; there are far more tests and suites now.

Measured one at a time on an idle 8-core machine (before), then in one parallel run (after). "Before" is each script alone; the old `checkpoint --browser` summed typecheck, unit, `test:browser` (editor, inspector-edits, keyboard-overlays, room-perimeter, bugs), tools, site and ha: about 70 s idle, and several minutes when other agents' Chromes were running. The viewer never finished.

| Check | Before, alone | After, in the parallel run |
| --- | --- | --- |
| typecheck | 0.4 s | 2.0 s |
| `bun test` (1479 tests, 87 files) | 17.9 s | 22 s (in the busy run), 6 s alone |
| editor (includes devices) | 15.7 s | 19.2 s |
| inspector-edits | 1.4 s | 2.5 s |
| keyboard-overlays | 1.1 s | 2.2 s |
| room-perimeter | 1.0 s | 2.1 s |
| bugs | 8.4 s | 14.1 s |
| tools (includes tools-open, 7.1 s alone) | 17.7 s | 19.4 s |
| site | 3.5 s | 5.7 s |
| ha | 1.3 s | 2.3 s |
| cutaway | 9.0 s | 10.9 s |
| materials | 3.3 s | 5.0 s |
| render | 20.7 s | 38.3 s |
| live | 19.0 s | 20.9 s |
| viewer | killed after 400 s | 103 s (low quality, 5 mounts) |
| static | 1.0 s | 1.9 s |
| tasks | 3.5 s | 5.6 s |
| repeat-row | 1.8 s | 3.3 s |
| dimension | not in any script | 2.7 s |
| **everything, wall clock** | about 220 s + the viewer hang | **104 s** (`--browser=all`, the viewer is the long pole) |
| **`checkpoint --browser src/app/tool-move.ts`** | about 70 s idle | **20 s** (smoke, editor, bugs, tools, repeat-row, typecheck, unit tests) |

Per-suite times in the parallel run are longer than alone because five Chromes share the CPU; the wall clock is what counts.
Slowest unit-test files: ha-live 3.6 s, ha-control 2.3 s, cli-query 1.5 s, cli-preview-plan 1.5 s, thumbs 1.3 s.

## Where a landing's time goes (#943, 2026-12-29)

Read from the logs of the landings of three days, on the shared 8-core machine with other agents working (load 10 to 25), three checks at a time.

| What | Time | Note |
| --- | --- | --- |
| A whole landing, `--browser=all`, 251 to 259 checks | 1700 to 3340 s (2059 s and 2280 s in the last two) | the checks' own times add up to 5000 to 7500 s |
| Unit tests (685 files) | median 279 s, 404 to 541 s in a landing under load | 3 of the slots; they ran out of the old 600 s three times |
| The fifteen slowest suites together | about 1500 s | align-map 227, around 143, problems 115, viewer 96, map-panel 93, card-reload 88, render 88, realistic 83, tab-reload 78, profiles 77, house-search 76, layers 76, walk 75, offline 71; show and auto-save in other logs |
| The 166 suites under 15 s together | about 1420 s | of this about 1.5 s a suite is start-up (imports 1.1 s, the page and worker read 0.4 s), Chrome's start not counted |
| The same landing again after a fix in test files only | 421 s | 254 of 257 suites remembered; the unit tests are all of it |
| The same landing again after a fix in `src/` | all of it again | a remembered pass is for exactly the same files |

A landing that fails and runs again costs more than any slow suite: rounds 37, 39 and 40 took four, three and two landings each, and most of the failures had little to do with the change being landed.

| Cause, from the logs | Seen | What was done |
| --- | --- | --- |
| A unit test held an algorithm to a clock time (a keystroke under 16 ms and the like) | 4 or more | those measure processor time now (`test/cpu-time.ts`) |
| A unit test's own limit of 10 to 45 s, on a machine at load 20 | 5 or more | none shorter than the run's 120 s |
| The unit tests over 600 s | 3 | 900 s |
| A browser wait that asked for 60 s was cut at the guard's 30 s (coverings: the blinds ease by frames, and frames were slow) | 1 seen, more likely | a wait's own longer limit is kept |
| A test outdated by a branch whose worker had not run it | 4 in one landing | `bun run test:browser --changed` for the worker; what failed last time starts first |
| A long suite started late and ran on alone at the end | every landing | started slowest first by what each took last time |

Looked at and left: a remembered pass that looks only at the files a suite can reach. By what a suite's files import or name, 13 of 1443 files lie outside the average suite's reach, so nothing is won; by imports alone 173 do, but the server starts the command line as a process, which no import shows, so that cannot be shown to be safe. One page and worker bundle for all suites would save about 100 s of the sum (40 s of the landing) and make every suite depend on one build step. One Chrome for several suites would save its start 250 times and take away the suites' independence. `CHECKPOINT_KEEP_GOING=1` for a landing shows every failure in one run; whether it should be the default is the lead's choice.
