export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type Priority = (typeof PRIORITIES)[number];

export function taskPriority(labels: readonly string[]): Priority | undefined {
  return PRIORITIES.find(priority => labels.includes(priority.toLowerCase()));
}
