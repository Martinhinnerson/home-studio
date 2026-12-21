// Where the dev server finds Home Assistant: HA_URL and HA_TOKEN in the environment, else the local file
// ~/.config/home-studio/ha.json ({url, token}, mode 0600, written by the editor's settings dialog).
// The token stays on the server: nothing here returns it to a caller that answers the browser.

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface HaConfig { url: string; token: string; source: 'env' | 'file' }
export interface HaConfigOptions { dir?: string; env?: Record<string, string | undefined> }

export const configDir = (o: HaConfigOptions = {}) =>
  o.dir ?? (o.env ?? process.env).HOME_STUDIO_CONFIG ?? join(homedir(), '.config', 'home-studio');
export const configFile = (o: HaConfigOptions = {}) => join(configDir(o), 'ha.json');

export class HaConfigError extends Error {}

/** An http(s) URL of a Home Assistant instance, without a trailing slash or path. */
export function normalizeUrl(url: unknown): string {
  if (typeof url !== 'string' || !url.trim()) throw new HaConfigError('enter the Home Assistant URL, e.g. http://homeassistant.local:8123');
  let u: URL;
  try { u = new URL(url.trim()); } catch { throw new HaConfigError('the URL is not valid'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new HaConfigError('the URL must start with http:// or https://');
  if (u.username || u.password) throw new HaConfigError('put the token in the token field, not in the URL');
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

/** The configuration in use, or null. The environment wins over the file. */
export function loadConfig(o: HaConfigOptions = {}): HaConfig | null {
  const env = o.env ?? process.env;
  if (env.HA_URL && env.HA_TOKEN) return { url: normalizeUrl(env.HA_URL), token: env.HA_TOKEN, source: 'env' };
  const f = configFile(o);
  if (!existsSync(f)) return null;
  try {
    const v = JSON.parse(readFileSync(f, 'utf8'));
    if (typeof v?.url === 'string' && typeof v?.token === 'string' && v.token) return { url: normalizeUrl(v.url), token: v.token, source: 'file' };
  } catch { /* unreadable: treated as not configured */ }
  return null;
}

/** Saves the URL and token to the local file (0600; the folder 0700). An empty token keeps the saved one. */
export function saveConfig(input: { url: unknown; token?: unknown }, o: HaConfigOptions = {}): HaConfig {
  const url = normalizeUrl(input.url);
  let token = typeof input.token === 'string' ? input.token.trim() : '';
  if (!token) {
    const f = configFile(o);
    try { token = existsSync(f) ? String(JSON.parse(readFileSync(f, 'utf8')).token ?? '') : ''; } catch { token = ''; }
  }
  if (!token) throw new HaConfigError('enter a long-lived access token (your HA profile, Security tab)');
  if (/\s/.test(token) || token.length > 4096) throw new HaConfigError('the token is not valid');
  const dir = configDir(o);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = configFile(o), tmp = f + '.tmp';
  writeFileSync(tmp, JSON.stringify({ url, token }, null, 2) + '\n', { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, f);
  return { url, token, source: 'file' };
}
