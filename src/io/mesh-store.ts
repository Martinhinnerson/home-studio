// Where a house's radio map (#968, core/mesh.ts) is kept: private/mesh.json in a project folder, <house>.mesh.json beside
// a loose house (a private sidecar name, PRIVATE_FILE). It holds device addresses and names: never in the house file,
// never exported, packed for someone else, published or served as a file.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { keptMesh, MESH_LIMITS, type MeshMap } from '../core/mesh.ts';
import { openProject } from './project.ts';

/** The map's file of the project `house` belongs to (a house file or a project folder). */
export const meshPath = (house: string): string => openProject(house).paths.mesh;

/** The kept map; null when there is none, or what is there is not one. */
export function readMesh(house: string): MeshMap | null {
  const file = meshPath(house);
  if (!existsSync(file) || statSync(file).size > MESH_LIMITS.bytes) return null;
  try { return keptMesh(JSON.parse(readFileSync(file, 'utf8'))); } catch { return null; }
}

/** Write it, readable by this user only; null takes it away. */
export function writeMesh(house: string, map: MeshMap | null): void {
  const file = meshPath(house);
  if (!map) { rmSync(file, { force: true }); return; }
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  try { writeFileSync(tmp, JSON.stringify(map) + '\n', { mode: 0o600 }); renameSync(tmp, file); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}
