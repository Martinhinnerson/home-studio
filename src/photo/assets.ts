// What photos (#823) are made with, fetched once by `home-studio photo setup`: the Bloodshot renderer's source (MIT) and
// plants, ground and sky from Poly Haven (CC0). Every file is pinned to its checksum, each tree's
// pictures too: a changed one is refused. (The renderer's compiler is checked by Bloodshot's own pinned checksums.)

export const BLOODSHOT = {
  version: '0.1.1',
  url: 'https://github.com/anomalyco/bloodshot/releases/download/v0.1.1/bloodshot-source-0.1.1.tar.gz',
  sha256: '07a71dce12b05cf6eaecdfd7b53761c0291294b045ffbea80108f553305e95ff',
  bytes: 32_696_660,
};

/** Intel Open Image Denoise (Apache 2.0): takes the grain out of a picture. */
export const DENOISER = {
  version: '2.5.1',
  url: 'https://github.com/RenderKit/oidn/releases/download/v2.5.1/oidn-2.5.1.arm64.macos.tar.gz',
  sha256: '98e0aca8e7ab69e9f4f0191582a500fd8b0d9085d68662f18ab6469e934a6efd',
  bytes: 51_382_095,
};

const PH = 'https://dl.polyhaven.org/file/ph-assets/';

/** Ground pictures, 1024 px or `px`. `metres`: how much ground one covers. */
export const GROUNDS = {
  grass: { at: 'leafy_grass', metres: 2.3, sha256: ['cfa40bc9d9417d1852db8753a8d5917f110c40101179f63543c382e39bc05e4a', '832328216adc0a7e1f70a31d5ee48c9ab7f2152d83816122736cf42ac4b2ebd6'] },
  earth: { at: 'forest_ground_04', metres: 3.1, sha256: ['50a4dda30875020c64385261aa7e00e2155b592302fa6794165f58fae73cbd2c', '9c3a0200e02ce40edffbbf9f5f623ef08ea9b1b7812b556182ec978f88887151'] },
  rock: { at: 'rock_face_03', metres: 4.7, sha256: ['ea48e0e47ad42c8bd312476178b1248ec66f0eb19156a26a1c222f2a40caaf2d', 'c6423169583f31715cf0636954bad524e806848a5f2861fcea6794275f726ff0'] },
  gravel: { at: 'gravel_floor_02', metres: 2, sha256: ['ac9874264762a9e8d337e684259d51dac41a012933f0d8013033fee7076383f3', '7db09804733f912bd120a1a3179bb867a01819ab9539a1c80eadfaff7e22509e'] },
  /** grass left to itself, with straws and twigs (#829) */
  wild: { at: 'forrest_ground_01', px: '2k', metres: 2, sha256: ['e4d557ff61a0b42712a58e8a2e91c6010738977d4e172b7af47abd7d406ae735', 'aa23fa930c6303490f842f7c016c19d838263e8e4538d42508a9332e3fd76b69'] },
  /** bare granite that comes through where the ground is steep */
  bedrock: { at: 'rock_04', px: '2k', metres: 2.6, sha256: ['c5956655dbc6dd7f72569ed318fdacd88b8efe1a7a9958d13e54a23397defef2', 'c2f299ad32c36f66a5ef1075d71f7143b5e2662fda1fb86a4dd964e5c1e252b2'] },
} as const;
export type GroundName = keyof typeof GROUNDS;
export const groundUrls = (at: string, px = '1k'): [string, string] => [`${PH}Textures/jpg/${px}/${at}/${at}_diff_${px}.jpg`, `${PH}Textures/jpg/${px}/${at}/${at}_nor_gl_${px}.jpg`];

export const SKY = { url: `${PH}HDRIs/hdr/2k/kloofendal_48d_partly_cloudy_puresky_2k.hdr`, sha256: '5244534e9cf5b606f2ff513aa00ddb161b0a4826ffd88a0d3bd03ac29247d198', bytes: 5_451_493 };

export interface TreeSource {
  at: string; node: string; gltf: string; geometry: string; bytes: number;
  /** the part made of loose needles or leaves (in its material's name), and how it is thinned */
  loose: string; /** the picture that says where a needle or leaf is and where there is nothing */ shapes: string; /** its pictures, colours, bumps and shapes, by file name */ pictures: Record<string, string>; every: number; wider: number; upTo: number; needles: boolean;
  /** how much lighter the leaves and the bark are drawn than photographed */
  leaf: number; bark: number;
}
/** One model for each kind of tree; the house's own trees give their place, height and width. */
export const TREES = {
  pine: { at: 'pine_tree_01', node: 'pine_tree_01_b_LOD0', gltf: 'c81e8eebbda722313f07bed37b8b9156ce520f7fa95488d83a694d02fffdb469', geometry: '55223b9a3d55f4434e66918cffa9fb99d77ca926e4b80cdb8c895a73091089e5', bytes: 183_218_628, loose: 'twig', shapes: 'pine_tree_01_twig_alpha_1k.png', pictures: {
    'pine_tree_01_bark_diff_1k.jpg': '5c76836b01c3536fa0e24207b67bf4f3315b53ebe2b4ecc6f08dfcf3f8d74929',
    'pine_tree_01_bark_nor_gl_1k.jpg': '05c46455531781b6cf18cae0648cf627f60ee942adaa8bcbfd1592fc2506a9e0',
    'pine_tree_01_trunk_b_diff_1k.jpg': '9d39263a9243a4b6cd669de5e3a504eae32d52f5ab48e471cad5f7e52e052508',
    'pine_tree_01_trunk_b_nor_gl_1k.jpg': '5e498ee6fee29437196085620c978346ba6731edad8bfc2a2642868f8bf64efe',
    'pine_tree_01_twig_diff_1k.jpg': 'e649f0f9bc74d1af5f1a45eaf2fe7a29adaaddfab251f746b983da301e4b80e1',
    'pine_tree_01_twig_nor_gl_1k.jpg': '2a02a482a18d20255c800845902d5e0061d2a2d14107d7c4ed0b789414153141',
    'pine_tree_01_twig_alpha_1k.png': '6f91aa99f2c27108d6f817f874954aa7df8bfbb4dea2673e9322555a6ae79d99',
  }, every: 4, wider: 2.2, upTo: 40, needles: true, leaf: 2, bark: 1.5 },
  spruce: { at: 'fir_sapling_medium', node: 'fir_sapling_medium_b_LOD0', gltf: '2e80cd49d716c99bdead5a42aa6441e89443044d9a0edc31b56b5dbf87fc41de', geometry: '34343c12c9105ccf876ceeac723a81056e0e3cd2b36f3453e90fad621db69109', bytes: 20_371_048, loose: 'twigs', shapes: 'fir_sapling_medium_twigs_alpha_1k.png', pictures: {
    'fir_sapling_medium_branches_diff_1k.jpg': 'a5d25150ba1bee10008c039f98aa3c73b4477a404d6715c511ca9b5b0f4a9077',
    'fir_sapling_medium_branches_nor_gl_1k.jpg': '6a570ab53ab2249ecdfa93e7d3b9a8a2cb1a8ad391400e5a64c708914779b2c3',
    'fir_sapling_medium_twigs_diff_1k.jpg': 'db1113d37d68d960b84eb14ce67a4022d02bf10d6f0c078d689063f6296eaa1d',
    'fir_sapling_medium_twigs_nor_gl_1k.jpg': 'd470dc39b1d02bbeba06feb0ad818680ef3c24623b4db597270301a5fb8c9369',
    'fir_sapling_medium_twigs_alpha_1k.png': '3f399629337e7ac3af27a01b08ffb9c0d60224a9dd374a1427761a5c2eea9d6e',
  }, every: 1, wider: 1, upTo: 0, needles: true, leaf: 1.6, bark: 1.5 },
  leafy: { at: 'tree_small_02', node: 'tree_small_02_LOD0', gltf: '3062a709614c05b80fdc1e56583998bc3cb1027b0d52f956c8ecfb882ff8ca6d', geometry: 'd7a54706b9d803a203f501d53322641e46a6fd4a66c697d0d0f677a560852555', bytes: 80_884_098, loose: 'leaves', shapes: 'tree_small_02_leaves_alpha_1k.png', pictures: {
    'tree_small_02_branch_diff_1k.jpg': 'a71b768e330c0c6cca097e30314f6b4e842ef724a1370f6aab14b4434eec64cb',
    'tree_small_02_branch_nor_gl_1k.jpg': 'a2efae9e7fede259601188cd5cb7e561fc502bd87e04d862a9532b2d8e647a62',
    'tree_small_02_leaves_diff_1k.jpg': '261e7d7a5ac7d2e16ea8823ff8510be8f3f615999724232994039ad2885e5c36',
    'tree_small_02_leaves_nor_gl_1k.jpg': '8c72e04fb23e16ae1df79c01385a638473d1dd4dede3d51e83d70153c129f09b',
    'tree_small_02_diff_1k.jpg': '4e0093f407b3a1120a36de49a48ebe5a465a9a9b77e361c7a3e66866e115e404',
    'tree_small_02_nor_gl_1k.jpg': '9c83be074c950ea1b94c732c0c0291b53b9ba357f932d378bafe3ca3b4418871',
    'tree_small_02_leaves_alpha_1k.png': '4f143e2dda8a6a572f427ac378b92255d21761e4611de0d26e21816c01aa533b',
  }, every: 3, wider: 1.6, upTo: 400, needles: false, leaf: 1.2, bark: 1.5 },
} satisfies Record<string, TreeSource>;
export type TreeName = keyof typeof TREES;
export const treeUrl = (at: string, file: string): string => `${PH}Models/gltf/1k/${at}/${file}`;
export const treeTexture = (at: string, file: string): string => `${PH}Models/jpg/1k/${at}/${file}`;
export const shapesUrl = (at: string, file: string): string => `${PH}Models/png/1k/${at}/${file}`;
