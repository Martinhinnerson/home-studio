// No test may use what is saved on this computer: the Home Assistant connection, colour palettes and own library in
// ~/.config/home-studio, or HA_URL and HA_TOKEN from the shell. Every test process gets an empty config folder of its
// own (commands it starts inherit it). A test's own choice stays: a temporary folder, a fake Home Assistant on localhost. Loaded by
// bunfig.toml for `bun test` and by test/browser/guard.ts for browser tests.
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
const temporary = (p: string) => [tmpdir(), real(tmpdir())].some((t) => p.startsWith(t.endsWith(sep) ? t : t + sep));
const local = (url: string) => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname); } catch { return false; } };

const { HOME_STUDIO_CONFIG: config, HA_URL: url } = process.env;
if (!config || !temporary(config)) {
  const dir = mkdtempSync(join(tmpdir(), 'hs-no-home-'));
  process.env.HOME_STUDIO_CONFIG = dir;
  process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
}
if (!url || !local(url)) { delete process.env.HA_URL; delete process.env.HA_TOKEN; }
