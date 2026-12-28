// A piece as "Create with AI" gives one: turned legs, a panel, rounded cushions, a repeat, a mirror and a lamp. No AI is asked.
import type { ModelSpec } from '../../../src/core/model-spec.ts';

export const FAKE_SPEC: ModelSpec = {
  name: 'Hall bench', category: 'Living', size: [1.2, 0.4, 0.9], note: 'A bench with a slatted back. The height of the seat is assumed.',
  materials: { oak: { color: '#b08d62', role: 'frame', rough: 0.6 }, wool: { color: '#7d8fa3', role: 'fabric', rough: 0.95 }, brass: { color: '#b8913f', role: 'metal', rough: 0.35, metal: 0.8 } },
  parts: [
    { shape: 'box', material: 'oak', at: [0, 0, 0.4], size: [1.2, 0.4, 0.04], round: 0.008 },
    { shape: 'turned', material: 'oak', at: [0.52, 0.14, 0], profile: [[0.012, 0], [0.018, 0.1], [0.024, 0.4]], mirror: 'xy' },
    { shape: 'box', material: 'wool', at: [0.3, 0.01, 0.44], size: [0.58, 0.36, 0.06], round: 0.025, mirror: 'x' },
    { shape: 'box', material: 'oak', at: [-0.5, -0.18, 0.44], size: [0.05, 0.02, 0.4], repeat: { count: 11, step: [0.1, 0, 0] } },
    { shape: 'panel', material: 'oak', plane: 'xz', at: [0, -0.18, 0.84], points: [[-0.6, 0], [0.6, 0], [0.55, 0.06], [-0.55, 0.06]], thick: 0.03 },
    { shape: 'cylinder', material: 'brass', at: [0, 0.19, 0.415], size: [0.02, 0.02, 0.03], rot: [90, 0, 0] },
  ],
};
