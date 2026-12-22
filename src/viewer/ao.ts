import * as THREE from 'three';

export async function createAO(scene: THREE.Scene, camera: THREE.Camera, debug = false) {
  const [{ GTAOPass }, { OutputPass }] = await Promise.all([import('three/examples/jsm/postprocessing/GTAOPass.js'), import('three/examples/jsm/postprocessing/OutputPass.js')]);
  const opt = { type: THREE.HalfFloatType, samples: 4 };
  const rt = new THREE.WebGLRenderTarget(1, 1, { ...opt, depthTexture: new THREE.DepthTexture(1, 1) });
  const rt2 = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const gtao = new GTAOPass(scene, camera, 1, 1);
  gtao.setGBuffer(rt.depthTexture!);                 // normals are rebuilt from the depth
  // a short reach and a thin depth: a longer one (0.6 m, 0.8) gave grainy dark halos round furniture and in doorways
  gtao.updateGtaoMaterial({ radius: 0.35, distanceExponent: 1, thickness: 0.3, scale: 1.3, samples: 24, distanceFallOff: 1 });
  gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 1, radius: 4, rings: 2, samples: 24 });   // radius in its pixels, at half resolution (_resize)
  gtao.blendIntensity = 1;
  // The normals come from the depth, so they are guesswork on faces seen nearly edge on and on things a
  // pixel or two wide (railings, reveals), which turned grainy: no occlusion there.
  const gm = gtao.gtaoMaterial, powed = 'ao = pow(ao, scale);';
  if (gm.fragmentShader.includes(powed)) {
    gm.fragmentShader = gm.fragmentShader.replace('void main() {', `float aoTrust(vec3 n, vec3 pos, float c) {
  ivec2 p = ivec2(vUv * vec2(textureSize(tDepth, 0)));
  float l = abs(2.0 * fetchDepth(p - ivec2(1, 0)) - fetchDepth(p - ivec2(2, 0)) - c), r = abs(2.0 * fetchDepth(p + ivec2(1, 0)) - fetchDepth(p + ivec2(2, 0)) - c);
  float b = abs(2.0 * fetchDepth(p - ivec2(0, 1)) - fetchDepth(p - ivec2(0, 2)) - c), t = abs(2.0 * fetchDepth(p + ivec2(0, 1)) - fetchDepth(p + ivec2(0, 2)) - c);
  float off = abs(getViewZ(min(c + max(min(l, r), min(b, t)), 0.99999)) - getViewZ(c));     // m out of plane
  return smoothstep(0.12, 0.35, dot(n, normalize(-pos))) * (1.0 - smoothstep(0.01, 0.04, off));
}
void main() {`).replace(powed, 'ao = mix(1.0, max(pow(ao, scale), 0.3), aoTrust(viewNormal, viewPos, depth));');
    gm.needsUpdate = true;
  }
  // three.js r170 turns the denoiser's sample disk with a matrix that is no rotation: for many pixels the
  // samples fell on a line and the noise stayed
  const pm = gtao.pdMaterial, skew = 'mat2(noiseVec.x, -noiseVec.y, noiseVec.x, noiseVec.y)';
  if (pm.fragmentShader.includes(skew)) {
    pm.fragmentShader = pm.fragmentShader.replace(skew, 'mat2(noiseVec.x, -noiseVec.y, noiseVec.y, noiseVec.x)');
    pm.needsUpdate = true;
  }
  if (debug) gtao.output = GTAOPass.OUTPUT.Denoise;   // the occlusion alone
  const out = new OutputPass();
  out.renderToScreen = true;
  // half see-through pixels (clouds, the land fading out) hold their colour times their alpha: tone-map
  // the colour itself, or they glow white against the sky behind the canvas
  const f = out.material.fragmentShader, read = 'gl_FragColor = texture2D( tDiffuse, vUv );', end = f.lastIndexOf('}');
  if (f.includes(read)) {
    out.material.fragmentShader = f.slice(0, end).replace(read, read + '\nfloat outA = clamp(gl_FragColor.a, 0.0, 1.0);\nif (outA > 0.0) gl_FragColor.rgb /= outA;')
      + '\ngl_FragColor = vec4(gl_FragColor.rgb * outA, outA);\n}';
  }
  return { rt, rt2, gtao, out };
}
