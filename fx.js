(function (VN) {
  'use strict';
  const C = VN.CFG, W = VN.world, N = C.N, F = VN.GLSL_FRAG;
  let THREE;
  const SM = 420, SP = 160, SK = 900;
  const FX = VN.fx = {};
  let smoke = null, sparks = null, skids = null;

  // Tyre smoke: small, thin puffs. aData = size, alpha, shade, tint (1 = dust on the beach); aMore = age 0..1 and a
  // random number per puff, so that no two look alike.
  const SMOKE_VERT = F + `
attribute vec3 aPos;
attribute vec4 aData;
attribute vec2 aMore;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vLight;
varying vec2 vMore;
void main() {
  vec4 mv = viewMatrix * vec4(aPos, 1.0);
  mv.xy += position.xy * aData.x;
  gl_Position = projectionMatrix * mv;
  vUv = uv; vMore = aMore;
  // never in front of the lens: a puff fades out before the camera reaches it
  vAlpha = aData.y * smoothstep(2.2, 5.0, length(mv.xyz));
  // Light grey, with a faint tint from whatever is close: street lamps, police lights, the headlights. The result
  // is capped, so a puff can never turn into a glowing cloud.
  vec3 tint = vnLamps(aPos) * 0.16 + vnPolice(aPos) * 0.22 + vec3(0.9, 0.95, 1.0) * vnHead(aPos) * 0.20;
  vLight = min((vec3(0.42, 0.43, 0.45) + uAmbSky * 0.9 + tint) * aData.z * mix(vec3(1.0), vec3(1.0, 0.86, 0.66), aData.w), vec3(0.95));
}
`;
  const SMOKE_FRAG = `
uniform sampler2D uNoise;
uniform sampler2D uSceneDepth;     // depth of the picture: a puff behind something solid is not drawn
uniform vec2 uInvRes;
varying vec2 vUv;
varying float vAlpha;
varying vec3 vLight;
varying vec2 vMore;
void main() {
  if (gl_FragCoord.z > texture2D(uSceneDepth, gl_FragCoord.xy * uInvRes).r + 1e-6) discard;
  float d = length(vUv - 0.5) * 2.0;
  vec2 nuv = vUv * 0.30 + vec2(vMore.y * 7.31, vMore.y * 3.17);
  float n = texture2D(uNoise, nuv).r, n2 = texture2D(uNoise, nuv * 1.3 + 0.37).b;
  // a soft body with a ragged edge, thinning into wisps as the puff ages
  float body = 1.0 - smoothstep(0.15, 1.0, d + (n - 0.5) * 0.7);
  float wisp = smoothstep(0.30, 0.62, n2 * 0.6 + n * 0.4 + (1.0 - vMore.x) * 0.38 - d * 0.15);
  float a = body * wisp * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vLight * a, a);
}
`;
  const SKID_VERT = `
attribute float aAlpha;
varying float vAlpha;
void main() { vAlpha = aAlpha; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }
`;
  const SKID_FRAG = `
varying float vAlpha;
void main() { gl_FragColor = vec4(0.0, 0.0, 0.0, vAlpha); }
`;

  FX.init = function (scene) {
    THREE = VN.THREE;
    const base = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('uv', base.getAttribute('uv'));
    const aPos = new THREE.InstancedBufferAttribute(new Float32Array(SM * 3), 3), aData = new THREE.InstancedBufferAttribute(new Float32Array(SM * 4), 4);
    const aMore = new THREE.InstancedBufferAttribute(new Float32Array(SM * 2), 2);
    aPos.setUsage(THREE.DynamicDrawUsage); aData.setUsage(THREE.DynamicDrawUsage); aMore.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aPos', aPos); g.setAttribute('aData', aData); g.setAttribute('aMore', aMore); g.instanceCount = 0;
    // The smoke has a scene of its own. post.js draws it after it has taken the glow from the picture, so a puff is
    // in the final image but never in the bloom, and it is not in the mirror image under the road either.
    const smat = VN.mat({
      vert: SMOKE_VERT, frag: SMOKE_FRAG, transparent: true, depthWrite: false, depthTest: false,
      uniforms: { uSceneDepth: { value: null }, uInvRes: { value: new THREE.Vector2(1, 1) } }
    });
    smat.premultipliedAlpha = true;
    const mesh = new THREE.Mesh(g, smat);
    mesh.frustumCulled = false; mesh.visible = false;
    FX.scene = new THREE.Scene(); FX.scene.add(mesh);
    FX.smokeMesh = mesh;
    smoke = { pos: aPos.array, data: aData.array, more: aMore.array, aPos, aData, aMore, geo: g, mesh, list: [] };

    sparks = { fl: new VN.Flares(SP, true), list: [] };
    scene.add(sparks.fl.mesh);

    const pos = new Float32Array(SK * 12), al = new Float32Array(SK * 4), idx = new Uint16Array(SK * 6);
    for (let i = 0; i < SK; i++) { const v = i * 4, k = i * 6; idx[k] = v; idx[k + 1] = v + 1; idx[k + 2] = v + 2; idx[k + 3] = v + 1; idx[k + 4] = v + 3; idx[k + 5] = v + 2; }
    const sg = new THREE.BufferGeometry();
    const aP = new THREE.BufferAttribute(pos, 3), aA = new THREE.BufferAttribute(al, 1);
    aP.setUsage(THREE.DynamicDrawUsage); aA.setUsage(THREE.DynamicDrawUsage);
    sg.setAttribute('position', aP); sg.setAttribute('aAlpha', aA); sg.setIndex(new THREE.BufferAttribute(idx, 1));
    const sm = new THREE.Mesh(sg, VN.mat({ vert: SKID_VERT, frag: SKID_FRAG, transparent: true, depthWrite: false, polygonOffset: 2, side: THREE.DoubleSide }));
    sm.frustumCulled = false; sm.renderOrder = 1;
    scene.add(sm);
    skids = { pos, al, aP, aA, next: 0, dirty: false };
    FX.skidMesh = sm;
  };

  // ---- tyre smoke
  FX.smoke = function (x, y, z, vx, vy, vz, size, grow, life, shade, alpha, tint) {
    if (smoke.list.length >= SM) return;
    smoke.list.push({ x, y, z, vx, vy, vz, size, grow, life, shade, alpha, tint: tint || 0, age: 0, seed: Math.random() });
  };

  // ---- sparks (also used for the cash pickup sparkle)
  FX.spark = function (x, y, z, vx, vy, vz, r, g, b, life) {
    if (sparks.list.length >= SP) return;
    sparks.list.push({ x, y, z, vx, vy, vz, r, g, b, life, age: 0 });
  };
  FX.burst = function (x, y, z, n, speed, r, g, b) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = speed * (0.3 + Math.random() * 0.7);
      FX.spark(x, y, z, Math.cos(a) * s, 1.5 + Math.random() * speed * 0.6, Math.sin(a) * s, r, g, b, 0.35 + Math.random() * 0.45);
    }
  };

  // Sparks thrown from a contact point: they carry some of the car's speed and spray out sideways.
  FX.spray = function (x, y, z, vx, vz, n, speed) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = speed * (0.25 + Math.random() * 0.75);
      FX.spark(x, y, z, vx * 0.45 + Math.cos(a) * s, 1.2 + Math.random() * speed * 0.55, vz * 0.45 + Math.sin(a) * s, 1.0, 0.62 + Math.random() * 0.3, 0.22, 0.3 + Math.random() * 0.5);
    }
  };

  // ---- skid marks: st = { on, x, z } per wheel
  FX.skid = function (st, x, z, active, alpha, width) {
    if (!active) { st.on = false; return; }
    if (!st.on) { st.on = true; st.x = x; st.z = z; return; }
    const dx = x - st.x, dz = z - st.z, len = Math.hypot(dx, dz);
    if (len < 0.3) return;
    if (len > 6) { st.x = x; st.z = z; return; }
    const nx = -dz / len * width * 0.5, nz = dx / len * width * 0.5, i = skids.next, p = skids.pos, k = i * 12, a = i * 4;
    p[k] = st.x + nx; p[k + 1] = 0.03; p[k + 2] = st.z + nz;
    p[k + 3] = st.x - nx; p[k + 4] = 0.03; p[k + 5] = st.z - nz;
    p[k + 6] = x + nx; p[k + 7] = 0.03; p[k + 8] = z + nz;
    p[k + 9] = x - nx; p[k + 10] = 0.03; p[k + 11] = z - nz;
    skids.al[a] = skids.al[a + 1] = skids.al[a + 2] = skids.al[a + 3] = alpha;
    skids.next = (i + 1) % SK; skids.dirty = true;
    st.x = x; st.z = z;
  };

  FX.update = function (dt) {
    // smoke
    const sl = smoke.list, P = smoke.pos, D = smoke.data, M = smoke.more;
    let n = 0;
    for (let i = 0; i < sl.length; i++) {
      const p = sl[i];
      p.age += dt;
      if (p.age >= p.life) { sl[i] = sl[sl.length - 1]; sl.pop(); i--; continue; }
      p.vy += 0.5 * dt;                 // no drag: a puff keeps the speed it was given and stays beside the wheel that made it
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      const t = p.age / p.life;
      P[n * 3] = p.x; P[n * 3 + 1] = p.y; P[n * 3 + 2] = p.z;
      D[n * 4] = p.size + p.grow * p.age; D[n * 4 + 1] = p.alpha * Math.min(1, t * 7) * Math.pow(1 - t, 1.4); D[n * 4 + 2] = p.shade; D[n * 4 + 3] = p.tint;
      M[n * 2] = t; M[n * 2 + 1] = p.seed;
      n++;
    }
    smoke.geo.instanceCount = n; smoke.mesh.visible = n > 0;
    smoke.aPos.needsUpdate = true; smoke.aData.needsUpdate = true; smoke.aMore.needsUpdate = true;

    // sparks
    const fl = sparks.fl, pl = sparks.list;
    fl.begin();
    for (let i = 0; i < pl.length; i++) {
      const p = pl[i];
      p.age += dt;
      if (p.age >= p.life) { pl[i] = pl[pl.length - 1]; pl.pop(); i--; continue; }
      p.vy -= 16 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < 0.06) { p.y = 0.06; p.vy = -p.vy * 0.35; p.vx *= 0.6; p.vz *= 0.6; }
      const k = 1 - p.age / p.life;
      fl.add(p.x, p.y, p.z, p.r, p.g, p.b, 2.4 * k, 0.5, 0);
    }
    fl.end();

    if (skids.dirty) { skids.aP.needsUpdate = true; skids.aA.needsUpdate = true; skids.dirty = false; }
  };
})(window.VN = window.VN || {});
