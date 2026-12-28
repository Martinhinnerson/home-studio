// The made-up entities of Live's simulation (#836): a lamp, TV or speaker with no entity in the house file gets one
// in the built preview only, never in the file. The prefix tells them apart everywhere (no Home Assistant has them).

export const SIM_PREFIX = 'home_studio_sim_';
export const isSimId = (id: string): boolean => id.slice(id.indexOf('.') + 1).startsWith(SIM_PREFIX);
