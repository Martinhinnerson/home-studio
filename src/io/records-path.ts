// Where a house's records (src/core/records.ts) are kept.
import { openProject } from './project.ts';

/** `<house>.records.yaml` beside a loose house; private/records.yaml in a project folder (#398). */
export const sidecarPath = (house: string): string => openProject(house).paths.records;
