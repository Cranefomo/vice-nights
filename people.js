(function (VN) {
  'use strict';
  // VICE NIGHTS - the people of the city.
  //
  // Fourteen original characters (assets/people.glb, built by tools/build_people.py) are drawn with one instanced
  // mesh per character and per level of detail: every figure is a single skinned mesh, the bone matrices of the
  // crowd are read from a float texture in the vertex shader, and because every mesh only ever holds the
  // triangles of its own character, a whole crowd of animated figures costs a few dozen draw calls and only the
  // triangles that belong to the people on screen are drawn.
  //
  // The crowd is kept in a ring around the player. They walk the pavements, the beach, the promenade and the
  // plaza, sit at the cafe tables, skate on the boardwalk and jog on the seafront. Nobody ever steps onto the
  // carriageway and nobody is ever hit: every car is looked at a second and a bit ahead, and anybody in its way
  // jumps aside or runs clear.
  const C = VN.CFG, W = VN.world;
  let THREE = null;

  // ------------------------------------------------------------------ setup
  const BONE_NAMES = ['hips', 'torso', 'head', 'arm_L', 'arm_R', 'forearm_L', 'forearm_R',
                      'leg_L', 'leg_R', 'shin_L', 'shin_R'];
  const NB = BONE_NAMES.length;
  const BONE_INDEX = {};
  for (let i = 0; i < NB; i++) BONE_INDEX[BONE_NAMES[i]] = i;
  const HIPS = 0, TORSO = 1, HEAD = 2, ARM_L = 3, ARM_R = 4, FORE_L = 5, FORE_R = 6,
        LEG_L = 7, LEG_R = 8, SHIN_L = 9, SHIN_R = 10;
  const PARENT = [-1, HIPS, TORSO, TORSO, TORSO, ARM_L, ARM_R, HIPS, HIPS, LEG_L, LEG_R];

  const RING = 128;            // the crowd is kept inside this radius of the player
  const DROP = 152;            // ... and thinned out beyond this one
  const TARGET = VN.isPhone ? 21 : 48;
  const LOD_HI = 35;           // the high-detail copy is used inside this radius
  const MAXP = VN.isPhone ? 32 : 64;
  const SIDE_COLS = ['#ff2e97', '#21e6ff', '#ffd23f', '#2ee6a8', '#ff8a3d', '#b14cff', '#f4f4f4',
                     '#ff6b6b', '#00b894', '#ff3df0', '#7fd6cd', '#f6a183'].map(VN.hex);
  const LEG_COLS = ['#1c2233', '#2b3a67', '#d8d2c4', '#3a3a3f', '#5b3a29', '#7a8ba8',
                    '#4a4f6a', '#8a6b4a', '#2f4858', '#c9b037'].map(VN.hex);
  const PAVE = 0.95;           // how far from the edge of the road the pavement line runs
  const PLAZA = { x: 50, z: 50, r: 37 };   // the tower plaza

  const M = VN.people = {
    ready: false, loaded: false, list: [], variants: [], error: null,
    stats: { updateMs: 0, people: 0, hi: 0, lo: 0, tris: 0, calls: 0, drawnTris: 0 }
  };

  // ------------------------------------------------------------------ small math
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function damp(a, b, k, dt) { return a + (b - a) * (1 - Math.exp(-k * dt)); }
  function wrapAngle(a) { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; }

  // The kerb stones: a strip 24 cm wide and 14 cm high along the edge of every road. The walking line runs along
  // them, so anybody on the strip stands on top of it (and their shadow is drawn there too).
  function onKerb(x, z) {
    const n = VN.nearestNode(x, z);
    const dx = Math.abs(x - VN.roadX(n.i)), dz = Math.abs(z - VN.roadZ(n.j));
    const ea = dx - VN.aveHW(n.i), es = dz - C.ROAD_HW;
    if (ea >= 0 && ea <= 0.24 && es > 0.24) return true;
    if (es >= 0 && es <= 0.24 && ea > 0.24) return true;
    return false;
  }
  // The ground under a person: the island is flat, the beach slopes down to the sea.
  function groundY(x, z) {
    if (x < C.BEACH_X || x > 522 || z < -522 || z > 522) return W.sandHeight(x, z);
    return onKerb(x, z) ? 0.14 : 0;
  }
  // The pavement line of a road: the offset from the centre of the road where people walk.
  function walkOffset(axis, idx) {
    return (axis === 0 ? VN.aveHW(idx) : C.ROAD_HW) + PAVE;
  }

  // ------------------------------------------------------------------ the bone texture
  // Every figure owns a row of the texture. A row holds the eleven bone matrices of that figure,
  // three texels each (the three columns of a 4x4 matrix).
  const TEXW = NB * 3, TEXH = MAXP;
  let boneData = null, boneTex = null;

  // ------------------------------------------------------------------ the glTF reader
  // assets/people.glb is a plain glTF 2.0 file: one node tree and one skinned mesh per character.
  const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array,
                 5125: Uint32Array, 5126: Float32Array };
  const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

  function parseGLB(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x46546C67) throw new Error('not a GLB');
    const jsonLen = dv.getUint32(12, true);
    const json = JSON.parse(new TextDecoder('utf-8').decode(new Uint8Array(buf, 20, jsonLen)));
    const binLen = dv.getUint32(20 + jsonLen, true);
    const bin = new Uint8Array(buf, 28 + jsonLen, binLen);
    return { json: json, bin: bin };
  }

  function readAccessor(gl, i) {
    const a = gl.json.accessors[i];
    const bv = gl.json.bufferViews[a.bufferView];
    const n = NCOMP[a.type], cs = a.componentType;
    const Ctor = COMP[cs] || Uint8Array;
    const off = (bv.byteOffset || 0) + (a.byteOffset || 0);
    const arr = new Ctor(gl.bin.buffer, gl.bin.byteOffset + off, a.count * n);
    if (!a.normalized) return arr;
    const out = new Float32Array(a.count * n);
    for (let k = 0; k < out.length; k++) {
      const v = arr[k];
      out[k] = cs === 5121 ? v / 255 : (cs === 5123 ? v / 65535 : Math.max(v / 32767, -1));
    }
    return out;
  }

  // ------------------------------------------------------------------ baking the model
  function bakeVariant(gl, root) {
    const js = gl.json;
    const bones = {};
    let meshNode = null;
    // the bones hang under each other, so the whole tree is walked
    const walk = (idx) => {
      const nd = js.nodes[idx];
      if (!nd) return;
      if (nd.mesh !== undefined) { if (!meshNode) meshNode = nd; }
      else if (BONE_INDEX[nd.name] !== undefined && !bones[nd.name]) bones[nd.name] = nd;
      for (const c of nd.children || []) walk(c);
    };
    for (const c of root.children || []) walk(c);
    for (let i = 0; i < NB; i++) if (!bones[BONE_NAMES[i]]) return null;
    if (!meshNode) return null;
    // the rest pose: the local offset of every bone and the place it stands in the world
    const restT = new Float32Array(NB * 3);
    const restAbs = new Float32Array(NB * 3);
    for (let i = 0; i < NB; i++) {
      const b = bones[BONE_NAMES[i]];
      const t = b.translation || [0, 0, 0];
      restT[i * 3] = t[0]; restT[i * 3 + 1] = t[1]; restT[i * 3 + 2] = t[2];
      const p = PARENT[i];
      if (p < 0) {
        restAbs[i * 3] = t[0]; restAbs[i * 3 + 1] = t[1]; restAbs[i * 3 + 2] = t[2];
      } else {
        restAbs[i * 3] = restAbs[p * 3] + t[0];
        restAbs[i * 3 + 1] = restAbs[p * 3 + 1] + t[1];
        restAbs[i * 3 + 2] = restAbs[p * 3 + 2] + t[2];
      }
    }
    const pr = js.meshes[meshNode.mesh].primitives[0];
    const at = pr.attributes;
    const pos = readAccessor(gl, at.POSITION);
    const nor = readAccessor(gl, at.NORMAL);
    const col = readAccessor(gl, at.COLOR_0);
    const jnt = readAccessor(gl, at.JOINTS_0);
    const wgt = readAccessor(gl, at.WEIGHTS_0);
    const slot = at._SLOT !== undefined ? readAccessor(gl, at._SLOT) : null;
    const idx = readAccessor(gl, pr.indices);
    const count = pos.length / 3;
    const rgb = new Float32Array(count * 3);
    const sl = new Float32Array(count);
    const j4 = new Float32Array(count * 4);
    const w4 = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      rgb[i * 3] = col[i * 4]; rgb[i * 3 + 1] = col[i * 4 + 1]; rgb[i * 3 + 2] = col[i * 4 + 2];
      sl[i] = slot ? slot[i] : 0;
      for (let k = 0; k < 4; k++) {
        j4[i * 4 + k] = jnt[i * 4 + k];
        w4[i * 4 + k] = wgt[i * 4 + k];
      }
    }
    let h = -1e9, lo = 1e9;
    for (let i = 1; i < pos.length; i += 3) { if (pos[i] > h) h = pos[i]; if (pos[i] < lo) lo = pos[i]; }
    return {
      name: root.name, restT: restT, restAbs: restAbs,
      pos: pos, nor: nor, col: rgb, slot: sl, joint: j4, weight: w4, index: idx,
      count: count, tris: idx.length / 3, height: h - lo
    };
  }

  // The geometry of one character: its own triangles, so that an instance of it only ever draws its own body.
  function variantGeometry(v) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(v.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(v.nor), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(v.col), 3));
    g.setAttribute('aSlot', new THREE.BufferAttribute(new Float32Array(v.slot), 1));
    g.setAttribute('aJoint', new THREE.BufferAttribute(new Float32Array(v.joint), 4));
    g.setAttribute('aWeight', new THREE.BufferAttribute(new Float32Array(v.weight), 4));
    g.setIndex(new THREE.BufferAttribute(v.index, 1));
    g.computeBoundingSphere();
    return g;
  }

  // ------------------------------------------------------------------ the shaders
  const VERT = VN.GLSL_VERT + [
    'attribute vec3 aColor;',
    'attribute float aSlot;',
    'attribute vec4 aJoint;',
    'attribute vec4 aWeight;',
    'attribute vec3 aITop;',
    'attribute vec3 aIBottom;',
    'attribute float aIRow;',
    'uniform sampler2D uBones;',
    'uniform vec2 uBoneTex;',
    'varying vec3 vColor;',
    // One bone of the figure: its matrix is read from the texture and the vertex is moved by it.
    'void vnBone(float bi, float w, inout vec3 op, inout vec3 on) {',
    '  if (w <= 0.0) return;',
    '  float u = (bi * 3.0 + 0.5) / uBoneTex.x;',
    '  float du = 1.0 / uBoneTex.x;',
    '  float v = (aIRow + 0.5) / uBoneTex.y;',
    '  vec4 c0 = texture2D(uBones, vec2(u, v));',
    '  vec4 c1 = texture2D(uBones, vec2(u + du, v));',
    '  vec4 c2 = texture2D(uBones, vec2(u + du * 2.0, v));',
    '  mat4 B = mat4(vec4(c0.xyz, 0.0), vec4(c1.xyz, 0.0), vec4(c2.xyz, 0.0), vec4(c0.w, c1.w, c2.w, 1.0));',
    '  op += w * (B * vec4(position, 1.0)).xyz;',
    '  on += w * (mat3(B) * normal);',
    '}',
    'void main() {',
    '  float ws = aWeight.x + aWeight.y + aWeight.z + aWeight.w;',
    '  vec3 sp = position;',
    '  vec3 sn = normal;',
    '  if (ws > 0.002) {',
    '    vec4 q = aWeight / ws;',
    '    sp = vec3(0.0);',
    '    sn = vec3(0.0);',
    '    vnBone(aJoint.x, q.x, sp, sn);',
    '    vnBone(aJoint.y, q.y, sp, sn);',
    '    vnBone(aJoint.z, q.z, sp, sn);',
    '    vnBone(aJoint.w, q.w, sp, sn);',
    '  }',
    '  vec3 nn = normalize(sn);',
    '  vec4 wp = vnWP(sp);',
    '  vWorld = wp.xyz; vNormal = vnWN(nn);',
    '  vec3 base = aColor;',
    '  if (aSlot > 1.5) base = aColor * aIBottom;',
    '  else if (aSlot > 0.5) base = aColor * aITop;',
    '  vColor = base;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');

  const FRAG = VN.GLSL_FRAG + [
    'varying vec3 vColor;',
    'varying vec3 vNormal;',
    'uniform vec2 uFade;',
    'void main() {',
    '  float fd = distance(vWorld, cameraPosition);',
    '  if (fd > uFade.x) {',
    '    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));',
    '    if (fd > uFade.x + uFade.y * ign) discard;',
    '  }',
    '  vec3 n = normalize(vNormal);',
    '  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld) + vnPoliceSoft(vWorld)',
    '             + vnHeli(vWorld) * vnHeliK(vColor, 0.12, 0.45)',
    '             + vec3(0.92, 0.96, 1.0) * vnHead(vWorld) * max(dot(n, -uHeadDir), 0.0);',
    '  gl_FragColor = vec4(vnFog(vColor * light, vWorld), 1.0);',
    '}'
  ].join('\n');

  // The soft patch of darkness under a figure: the same recipe the street props use.
  const SHADOW_VERT = VN.GLSL_VERT + [
    'attribute float aIAlpha;',
    'varying float vAlpha;',
    'varying vec2 vLocal;',
    'void main() {',
    '  vAlpha = aIAlpha; vLocal = position.xz;',
    '  vec4 wp = vnWP(position);',
    '  vWorld = wp.xyz;',
    '  gl_Position = projectionMatrix * viewMatrix * wp;',
    '}'
  ].join('\n');
  const SHADOW_FRAG = VN.GLSL_FRAG + [
    'varying float vAlpha;',
    'varying vec2 vLocal;',
    'void main() {',
    '  float r = length(vLocal) * 2.0;',
    '  float a = (1.0 - smoothstep(0.30, 1.0, r)) * vAlpha;',
    '  if (a < 0.004) discard;',
    '  gl_FragColor = vec4(0.02, 0.04, 0.10, a);',
    '}'
  ].join('\n');

  // ------------------------------------------------------------------ the scene objects
  // One instanced mesh per character and per level of detail, and one mesh for the contact shadows.
  const hiMeshes = [], loMeshes = [];
  let mat = null, shadowMat = null, hiGroup = null, loGroup = null, shadowMesh = null;
  const visHi = [], visLo = [];

  function makeInstanced(geo, material, n) {
    const m = new THREE.InstancedMesh(geo, material, n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.geometry.setAttribute('aITop', new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3));
    m.geometry.setAttribute('aIBottom', new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3));
    m.geometry.setAttribute('aIRow', new THREE.InstancedBufferAttribute(new Float32Array(n), 1));
    m.count = 0;
    m.frustumCulled = false;
    m.layers.set(1);
    return m;
  }

  // ------------------------------------------------------------------ loading
  // The model is a plain glTF file with its own skin weights, so it is read here and not by the
  // loader of the other models: nothing may come between the file and the crowd.
  M.load = function () {
    try {
      THREE = VN.THREE;
      return fetch('assets/people.glb').then(function (res) {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.arrayBuffer();
      }).then(function (buf) {
        try { bakeModel(parseGLB(buf)); }
        catch (e) { M.error = 'bake: ' + (e && e.message ? e.message : e); }
        return M.loaded;
      }, function (e) {
        M.error = 'people.glb: ' + (e && e.message ? e.message : e);
        return false;
      });
    } catch (e) {
      M.error = String(e && e.message ? e.message : e);
      return Promise.resolve(false);
    }
  };

  function bakeModel(gl) {
    THREE = VN.THREE;
    const js = gl.json;
    const hi = [], lo = [], names = [];
    for (let i = 0; i < js.nodes.length; i++) {
      const nd = js.nodes[i];
      if (!nd.name || nd.name.indexOf('p_') !== 0) continue;
      if (nd.mesh !== undefined) continue;              // the mesh node, not a root
      const v = bakeVariant(gl, nd);
      if (!v) continue;
      if (/_lo$/.test(nd.name)) lo.push(v); else { hi.push(v); names.push(nd.name.slice(2)); }
    }
    if (!hi.length) { M.error = 'no characters in the model'; return; }
    const loByName = {};
    for (let i = 0; i < lo.length; i++) loByName[lo[i].name] = lo[i];
    M.variants = [];
    for (let i = 0; i < hi.length; i++) {
      const l = loByName[hi[i].name + '_lo'];
      M.variants.push({
        vi: i, name: names[i], hi: hi[i], lo: l || hi[i],
        restT: hi[i].restT, restAbs: hi[i].restAbs,
        tris: hi[i].tris, trisLo: l ? l.tris : hi[i].tris,
        height: hi[i].height
      });
    }
    M.loaded = true;
    if (M.scene) buildScene();
  }

  // ------------------------------------------------------------------ building the draw calls
  function buildScene() {
    if (!M.variants.length || hiMeshes.length) return;
    mat = VN.mat({
      vert: VERT, frag: FRAG,
      uniforms: { uBones: { value: boneTex }, uBoneTex: { value: new THREE.Vector2(TEXW, TEXH) }, uFade: { value: new THREE.Vector2(96, 34) } }
    });
    hiGroup = new THREE.Group();
    loGroup = new THREE.Group();
    for (let i = 0; i < M.variants.length; i++) {
      const v = M.variants[i];
      const hm = makeInstanced(variantGeometry(v.hi), mat, MAXP);
      const lm = makeInstanced(variantGeometry(v.lo), mat, MAXP);
      hiMeshes.push(hm); loMeshes.push(lm);
      hiGroup.add(hm); loGroup.add(lm);
    }
    M.scene.add(hiGroup);
    M.scene.add(loGroup);
    // the contact shadows: one soft disc under every figure
    shadowMat = VN.mat({ vert: SHADOW_VERT, frag: SHADOW_FRAG, transparent: true, depthWrite: false, polygonOffset: 1 });
    const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const sg = quad.clone();
    sg.setAttribute('aIAlpha', new THREE.InstancedBufferAttribute(new Float32Array(MAXP), 1));
    shadowMesh = new THREE.InstancedMesh(sg, shadowMat, MAXP);
    shadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shadowMesh.count = 0;
    shadowMesh.frustumCulled = false;
    shadowMesh.layers.set(1);
    shadowMesh.renderOrder = 2;
    M.scene.add(shadowMesh);
    M.meshes = { hi: hiGroup, lo: loGroup, shadow: shadowMesh };
    M.ready = true;
    M.stats.tris = M.variants.reduce((a, v) => a + v.tris + v.trisLo, 0);
    M.stats.calls = M.variants.length * 2 + 1;
  }

  // ------------------------------------------------------------------ init
  M.init = function (scene) {
    THREE = VN.THREE;
    M.scene = scene;
    if (!boneTex) {
      boneData = new Float32Array(TEXW * TEXH * 4);
      boneTex = new THREE.DataTexture(boneData, TEXW, TEXH, THREE.RGBAFormat, THREE.FloatType);
      boneTex.minFilter = THREE.NearestFilter;
      boneTex.magFilter = THREE.NearestFilter;
      boneTex.needsUpdate = true;
    }
    if (M.variants.length) buildScene();
    // The old block-shaped strollers that scenery.js puts on the pavements are replaced by these people.
    scene.traverse(function (o) {
      if (o.isInstancedMesh && o.geometry && o.geometry.attributes && o.geometry.attributes.aPart) o.visible = false;
    });
  };

  // ------------------------------------------------------------------ the crowd
  const rng = VN.rng(0xBEEF);
  function rnd(a, b) { return a + (b - a) * rng(); }

  function newPerson(v) {
    const p = {
      v: v, vi: v.vi, x: 0, z: 0, y: 0, px: 0, pz: 0, yaw: 0, s: rnd(0.94, 1.06),
      state: 'walk', ax: 0, az: 0, bx: 0, bz: 0, len: 1, t: 0, dir: 1, nx: 0, nz: 1, lat: 0,
      ox: 0, oz: 1,
      sp: 1.35, ph: rnd(0, 6.283), seed: rnd(0, 100), grp: null,
      dx: 0, dz: 0, dvx: 0, dvz: 0, sx: 0, sz: 0, hop: 0, hopV: 0, dodgeT: 0, dive: 0, tx: 0, tz: 0, wx: 0, wz: 0, spd: 0, pyaw: 0, yawSet: false, runV: 0, runW: 0, hold: 0, holdT: 0,
      lookY: 0, lookP: 0, lookW: 0, lookT: 0,
      top: SIDE_COLS[(rng() * SIDE_COLS.length) | 0], bot: LEG_COLS[(rng() * LEG_COLS.length) | 0],
      rot: new Float32Array(NB * 3), tr: new Float32Array(NB * 3),
      row: -1, chair: null, wait: 0, alive: 0
    };
    if (p.v.name === 'f_dress') p.bot = p.top;       // one colour for the whole dress
    M.list.push(p);
    return p;
  }

  function removePerson(i) {
    const p = M.list[i];
    if (p.chair) p.chair.taken = 0;
    M.list.splice(i, 1);
  }

  // ---- where a figure may stand
  function freeSpot(x, z, skip) {
    if (W.surface(x, z) === 0) return false;
    for (let i = 0; i < M.list.length; i++) {
      const q = M.list[i];
      if (q === skip) continue;
      const dx = q.x - x, dz = q.z - z;
      if (dx * dx + dz * dz < 2.2 * 2.2) return false;
    }
    return true;
  }

  // The nearest road centre to a point, and the pavements beside it.
  function roadsNear(x, z) {
    const n = VN.nearestNode(x, z);
    return { i: n.i, j: n.j, ix: VN.roadX(n.i), iz: VN.roadZ(n.j) };
  }

  // ---- the carriageway
  // The roads are a grid of bands. A straight line that would run over one of them is cut where it enters, so
  // that every path the crowd walks on is clear of the tarmac from end to end.
  function bandSpan(t0, t1) { return t0 > t1 ? [t1, t0] : [t0, t1]; }

  function clearSpans(ax, az, bx, bz) {
    const bad = [];
    const dx = bx - ax, dz = bz - az;
    for (let i = 0; i < C.N; i++) {
      const hw = VN.aveHW(i), c = VN.roadX(i);
      if (Math.abs(dx) > 1e-6) bad.push(bandSpan((c - hw - ax) / dx, (c + hw - ax) / dx));
    }
    for (let j = 0; j < C.N; j++) {
      const hw = C.ROAD_HW, c = VN.roadZ(j);
      if (Math.abs(dz) > 1e-6) bad.push(bandSpan((c - hw - az) / dz, (c + hw - az) / dz));
    }
    bad.sort(function (u, v) { return u[0] - v[0]; });
    const good = [];
    let t = 0;
    for (let i = 0; i < bad.length; i++) {
      const b = bad[i];
      if (b[1] <= t) continue;
      if (b[0] > t) good.push([t, Math.min(b[0], 1)]);
      t = Math.max(t, b[1]);
      if (t >= 1) break;
    }
    if (t < 1) good.push([t, 1]);
    const out = [];
    for (let i = 0; i < good.length; i++) {
      const g = good[i];
      if (g[1] - g[0] > 1e-4 && g[0] < 1 && g[1] > 0) out.push(g);
    }
    return out;
  }

  // The longest stretch of a line that never touches a carriageway.
  function clearPath(ax, az, bx, bz, minLen) {
    const spans = clearSpans(ax, az, bx, bz);
    let best = null, bestLen = -1;
    for (let i = 0; i < spans.length; i++) {
      const s = spans[i];
      const len = Math.hypot((bx - ax) * (s[1] - s[0]), (bz - az) * (s[1] - s[0]));
      if (len > bestLen) { bestLen = len; best = s; }
    }
    if (!best || bestLen < (minLen || 1)) return null;
    return {
      ax: ax + (bx - ax) * best[0], az: az + (bz - az) * best[0],
      bx: ax + (bx - ax) * best[1], bz: az + (bz - az) * best[1],
      len: bestLen
    };
  }

  // A stretch of pavement between two crossroads. The people walk back and forth on it; because it
  // stops short of every carriageway, nobody ever has to step onto the road.
  function pathSeg(px, pz, along) {
    const R = roadsNear(px, pz);
    const cands = [];
    if (along === 0) {
      const j = clamp(R.j, 0, C.N - 1);
      const s = pz >= VN.roadZ(j) ? 1 : -1;
      const z = VN.roadZ(j) + s * walkOffset(1, j);
      for (let i = Math.max(0, R.i - 1); i <= Math.min(C.N - 2, R.i); i++) {
        const a = VN.roadX(i) + VN.aveHW(i) + 1.3;
        const b = VN.roadX(i + 1) - VN.aveHW(i + 1) - 1.3;
        if (b - a > 10) cands.push({ a: a, b: b, mid: (a + b) * 0.5 });
      }
      if (!cands.length) return null;
      cands.sort((u, v) => Math.abs(u.mid - px) - Math.abs(v.mid - px));
      const c = cands[0];
      const cl = clearPath(c.a, z, c.b, z, 10);
      if (!cl) return null;
      return { ax: cl.ax, az: cl.az, bx: cl.bx, bz: cl.bz, nx: 0, nz: 1, ox: 0, oz: s };
    }
    const i = clamp(R.i, 0, C.N - 1);
    const s = px >= VN.roadX(i) ? 1 : -1;
    const x = VN.roadX(i) + s * walkOffset(0, i);
    for (let j = Math.max(0, R.j - 1); j <= Math.min(C.N - 2, R.j); j++) {
      const a = VN.roadZ(j) + C.ROAD_HW + 1.3;
      const b = VN.roadZ(j + 1) - C.ROAD_HW - 1.3;
      if (b - a > 10) cands.push({ a: a, b: b, mid: (a + b) * 0.5 });
    }
    if (!cands.length) return null;
    cands.sort((u, v) => Math.abs(u.mid - pz) - Math.abs(v.mid - pz));
    const c = cands[0];
    const cl = clearPath(x, c.a, x, c.b, 10);
    if (!cl) return null;
    return { ax: cl.ax, az: cl.az, bx: cl.bx, bz: cl.bz, nx: 1, nz: 0, ox: s, oz: 0 };
  }

  function spawnWalk(px, pz, kind) {
    const path = pathSeg(px, pz, rng() < 0.5 ? 0 : 1);
    if (!path) return null;
    const p = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    p.ax = path.ax; p.az = path.az; p.bx = path.bx; p.bz = path.bz;
    p.nx = path.nx; p.nz = path.nz; p.ox = path.ox; p.oz = path.oz;
    p.len = Math.hypot(p.bx - p.ax, p.bz - p.az);
    p.dir = 1;
    // the figure starts at the point of the path nearest to where it was asked for
    const l2 = p.len * p.len || 1;
    p.t = clamp(((px - p.ax) * (p.bx - p.ax) + (pz - p.az) * (p.bz - p.az)) / l2, 0, 1) * p.len;
    if (kind === 'jog') { p.state = 'jog'; p.sp = rnd(2.6, 3.4); p.v = pickVariant(['m_track', 'f_jog']); }
    else if (kind === 'skate') { p.state = 'skate'; p.sp = rnd(2.6, 4.0); p.v = pickVariant(['m_skate', 'f_skate']); }
    else { p.state = 'walk'; p.sp = rnd(1.05, 1.6); }
    p.ph = rnd(0, 6.283);
    place(p);
    if (!freeSpot(p.x, p.z, p)) { removePerson(M.list.length - 1); return null; }
    return p;
  }

  function pickVariant(names) {
    for (let i = 0; i < names.length; i++) {
      for (let k = 0; k < M.variants.length; k++) if (M.variants[k].name === names[i]) return M.variants[k];
    }
    return M.variants[(rng() * M.variants.length) | 0];
  }

  function spawnBeach(px, pz) {
    const x = -rnd(519, 542);
    const z = clamp(pz + rnd(-60, 60), -505, 505);
    if (!freeSpot(x, z)) return null;
    const p = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    const len = rnd(40, 90);
    // the sand: the sea is to the west, the road is far away, so the walk is only cut by the kerb of the beach
    const cl = clearPath(x, z - len * 0.5, x, z + len * 0.5, 12);
    if (!cl) return null;
    p.ax = cl.ax; p.az = cl.az; p.bx = cl.bx; p.bz = cl.bz;
    p.len = cl.len; p.nx = 1; p.nz = 0; p.ox = -1; p.oz = 0;
    p.dir = rng() < 0.5 ? 1 : -1; p.t = rng() * p.len; p.sp = rnd(0.9, 1.5);
    p.state = rng() < 0.25 ? 'jog' : (rng() < 0.3 ? 'idle' : 'walk');
    if (p.state === 'jog') p.sp = rnd(2.4, 3.2);
    p.v = pickVariant(['m_bald', 'm_shorts', 'f_crop']);
    place(p);
    return p;
  }

  function spawnPromenade(px, pz) {
    // the boardwalk around the island: skaters and strollers. The streets run over it, so the walk is cut
    // where the tarmac starts: the skaters turn back at every crossing.
    const side = (rng() < 0.5 ? 1 : -1);
    let x, z;
    if (rng() < 0.5) { x = 517.5; z = clamp(pz + rnd(-60, 60), -505, 505); }
    else { x = clamp(px + rnd(-60, 60), -505, 505); z = side * 517.5; }
    if (!freeSpot(x, z)) return null;
    const p = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    const len = rnd(40, 90);
    let cl;
    if (Math.abs(x - 517.5) < 0.1) cl = clearPath(x, z - len * 0.5, x, z + len * 0.5, 12);
    else cl = clearPath(x - len * 0.5, z, x + len * 0.5, z, 12);
    if (!cl) return null;
    p.ax = cl.ax; p.az = cl.az; p.bx = cl.bx; p.bz = cl.bz;
    p.len = cl.len;
    if (Math.abs(x - 517.5) < 0.1) { p.nx = 1; p.nz = 0; p.ox = 1; p.oz = 0; }
    else { p.nx = 0; p.nz = 1; p.ox = 0; p.oz = side; }
    p.dir = rng() < 0.5 ? 1 : -1; p.t = rng() * p.len;
    // half of the boardwalk is on wheels
    if (rng() < 0.45) {
      p.state = 'skate'; p.sp = rnd(2.6, 4.0);
      p.v = pickVariant(['m_skate', 'f_skate']);
    } else {
      p.state = 'walk'; p.sp = rnd(1.1, 1.8);
      p.v = pickVariant(['f_dress', 'm_tank', 'm_skate', 'f_crop']);
    }
    place(p);
    return p;
  }

  function spawnCouple(px, pz) {
    const a = spawnWalk(px, pz, 'walk');
    if (!a) return null;
    const b = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    b.ax = a.ax; b.az = a.az; b.bx = a.bx; b.bz = a.bz; b.len = a.len;
    b.nx = a.nx; b.nz = a.nz; b.dir = a.dir; b.t = a.t; b.sp = a.sp;
    b.ox = a.ox; b.oz = a.oz;
    b.lat = 0.5; b.state = 'walk';
    b.grp = a;                      // the couple share their progress
    a.grp = a; a.lat = -0.5;
    M.list.push(b);
    place(b);
    return a;
  }

  function spawnPlaza(px, pz) {
    // the plaza around the tower: a short stroll in a ring
    const a = rnd(0, 6.283);
    const r = PLAZA.r + rnd(-4, 4);
    const x = PLAZA.x + Math.cos(a) * r, z = PLAZA.z + Math.sin(a) * r;
    if (!freeSpot(x, z)) return null;
    const p = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    const len = rnd(9, 16);
    const tx = -Math.sin(a), tz = Math.cos(a);
    const cl = clearPath(x - tx * len * 0.5, z - tz * len * 0.5, x + tx * len * 0.5, z + tz * len * 0.5, 4);
    if (!cl) return null;
    p.ax = cl.ax; p.az = cl.az; p.bx = cl.bx; p.bz = cl.bz;
    p.len = cl.len; p.nx = -tz; p.nz = tx;
    p.ox = Math.cos(a); p.oz = Math.sin(a);
    p.dir = 1; p.t = rng() * p.len; p.sp = rnd(0.9, 1.4);
    p.state = 'walk';
    place(p);
    return p;
  }

  function spawnSit(px, pz) {
    const props = VN.props && VN.props.props;
    if (!props || !props.length) return null;
    const near = [];
    for (let i = 0; i < props.length; i++) {
      const q = props[i];
      if (q.type !== 'chair' || q.taken) continue;
      const dx = q.x - px, dz = q.z - pz;
      if (dx * dx + dz * dz > 90 * 90) continue;
      if (W.surface(q.x, q.z) === 0) continue;
      near.push(q);
    }
    if (!near.length) return null;
    const ch = near[(rng() * near.length) | 0];
    ch.taken = 1;
    const p = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    p.state = 'sit';
    p.chair = ch;
    p.x = ch.x; p.z = ch.z; p.px = ch.x; p.pz = ch.z;
    p.y = groundY(ch.x, ch.z) - 0.45;
    p.yaw = ch.ry;
    const R = roadsNear(ch.x, ch.z);
    p.ox = ch.x >= VN.roadX(R.i) ? 1 : -1;
    p.oz = ch.z >= VN.roadZ(R.j) ? 1 : -1;
    return p;
  }

  function spawnIdle(px, pz) {
    const path = pathSeg(px, pz, rng() < 0.5 ? 0 : 1);
    if (!path) return null;
    const p = newPerson(M.variants[(rng() * M.variants.length) | 0]);
    p.ax = path.ax; p.az = path.az; p.bx = path.bx; p.bz = path.bz;
    p.nx = path.nx; p.nz = path.nz; p.ox = path.ox; p.oz = path.oz;
    p.len = Math.hypot(p.bx - p.ax, p.bz - p.az);
    const l2 = p.len * p.len || 1;
    p.t = clamp(((px - p.ax) * (p.bx - p.ax) + (pz - p.az) * (p.bz - p.az)) / l2, 0, 1) * p.len;
    p.state = 'idle';
    place(p);
    p.yaw = rnd(0, 6.283);
    if (!freeSpot(p.x, p.z, p)) { removePerson(M.list.length - 1); return null; }
    return p;
  }

  function spawnOne(px, pz) {
    const r = rng();
    if (r < 0.28) return spawnWalk(px, pz, 'walk');
    if (r < 0.38) return spawnWalk(px, pz, 'jog');
    if (r < 0.48) return spawnCouple(px, pz);
    if (r < 0.58) return spawnSit(px, pz);
    if (r < 0.66) return spawnBeach(px, pz);
    if (r < 0.74) return spawnPromenade(px, pz);
    if (r < 0.82) return spawnIdle(px, pz);
    if (r < 0.90) return spawnWalk(px, pz, 'walk');
    return spawnPlaza(px, pz);
  }

  // Puts a person on their path.
  function place(p) {
    const f = clamp(p.t / p.len, 0, 1);
    p.x = p.ax + (p.bx - p.ax) * f + p.nx * p.lat;
    p.z = p.az + (p.bz - p.az) * f + p.nz * p.lat;
    p.px = p.x; p.pz = p.z;
    p.y = groundY(p.x, p.z);
  }

  // ------------------------------------------------------------------ the cars
  function collectCars(player, policeCars, trafficCars, out) {
    out.length = 0;
    if (player && player.spec) out.push(player);
    if (policeCars) for (let i = 0; i < policeCars.length; i++) if (policeCars[i] && policeCars[i].spec) out.push(policeCars[i]);
    if (trafficCars) for (let i = 0; i < trafficCars.length; i++) if (trafficCars[i] && trafficCars[i].spec && trafficCars[i].mode !== 'wreck') out.push(trafficCars[i]);
    return out;
  }
  const cars = [], nearCars = [];

  // The cars close enough to matter: the rest of the traffic is miles away.
  function nearCarsOf(player) {
    nearCars.length = 0;
    for (let i = 0; i < cars.length; i++) {
      const c = cars[i];
      const dx = c.x - player.x, dz = c.z - player.z;
      if (dx * dx + dz * dz < 160 * 160) nearCars.push(c);
    }
    return nearCars;
  }

  // ------------------------------------------------------------------ the dodge
  // Nobody is ever hit. Every car that is coming is looked at for the second and a half in which it passes: where
  // the car will be, where the person would be if they walked on, and how close the two would come. Anybody the
  // car would pass within arm's reach of stops walking at once. If standing still is clear of the whole pass,
  // that is all they do. If it is not, they run to the nearest place that is clear, that they can reach before
  // the car comes, that is not on the far side of its course, and that is not tarmac. A car that stands still is
  // only an obstacle: they walk round it. Afterwards they walk on from where they stood.
  const T_START = 1.5;        // a car that is further away than this is not noticed yet
  const T_KEEP = 2.6;         // ... but once somebody is out of the way, they watch it until it has gone
  const NEAR = 1.10;          // a car that will pass closer than this is a threat
  const CLEAR = 1.50;         // ... and somebody runs until they are this far from its course
  const RUN = 8.0;            // the fastest anybody runs (m/s)
  const FAR = 4.0;            // ... and the furthest anybody strays from where they stood (m)
  const SPEEDS = [0.8, 1.0, 1.3, 1.6];   // a car may brake a little or speed up a lot while it comes
  const WAYS = [];
  for (let i = 0; i < 16; i++) WAYS.push([Math.cos(i * Math.PI / 8), Math.sin(i * Math.PI / 8)]);
  const Q = [0, 0], hitOut = {};
  const thr = [], wat = [];
  for (let i = 0; i < 4; i++) {
    thr.push({ c: null, vx: 0, vz: 0, tca: 0, half: 0, still: false, k: new Float64Array(16) });
    wat.push({ c: null, vx: 0, vz: 0, tca: 0, half: 0 });
  }

  // Where a person is on their path t seconds from now.
  function pathAt(p, t, out) {
    if (p.spd === 0) { out[0] = p.px; out[1] = p.pz; return; }
    let tt = p.t + p.spd * t;
    if (tt > p.len) tt = p.len - (tt - p.len); else if (tt < 0) tt = -tt;
    tt = clamp(tt, 0, p.len);
    const f = p.len > 0 ? tt / p.len : 0;
    out[0] = p.ax + (p.bx - p.ax) * f + p.nx * p.lat;
    out[1] = p.az + (p.bz - p.az) * f + p.nz * p.lat;
  }

  // The smallest distance between a person and a car that keeps its course, while the car passes them. The person
  // is on their path, on their way from the offset (ox, oz) to the offset (tx, tz): they get there at run metres
  // a second, and at once when run is 0. The search stops early at anything below the floor.
  function passDist(c, vx, vz, p, ox, oz, tx, tz, run, tca, half, floor) {
    const n = Math.max(1, Math.ceil(half / Math.max(0.04, half / 12)));
    const h = half / n;
    const sn = Math.sin(c.heading), cs = Math.cos(c.heading);
    const hl = c.spec.len * 0.5, hw = c.spec.width * 0.5;
    const mx = tx - ox, mz = tz - oz, ml = Math.sqrt(mx * mx + mz * mz);
    let best = 1e9;
    for (let j = 0; j <= 2 * n; j++) {
      const k = j === 0 ? 0 : (j & 1 ? (j + 1) / 2 : -j / 2);
      const t = tca + k * h;
      if (t < 0) continue;
      pathAt(p, t, Q);
      const f = run > 0 && ml > 0 ? Math.min(1, run * t / ml) : 1;
      const rx = Q[0] + ox + mx * f - c.x - vx * t, rz = Q[1] + oz + mz * f - c.z - vz * t;
      const al = Math.abs(rx * sn + rz * cs) - hl, sd = Math.abs(rx * cs - rz * sn) - hw;
      const d = (al > 0 || sd > 0) ? Math.sqrt((al > 0 ? al * al : 0) + (sd > 0 ? sd * sd : 0)) : (al > sd ? al : sd);
      if (d < best) { best = d; if (d < floor) return d; }
    }
    return best;
  }

  // Is the way to (tx, tz) clear of every car that is coming, at the speed the person would run there?
  function wayIsClear(p, ox, oz, tx, tz, run, need, nt, nm) {
    for (let j = 0; j < nt; j++) {
      const r = thr[j];
      if (nm && r.still) continue;
      for (let s = 0; s < 4; s++) {
        const tc = r.k[s * 4 + 2], hf = r.k[s * 4 + 3];
        if (tc - hf > 6 || tc + hf < 0) continue;               // not within the next six seconds
        if (passDist(r.c, r.k[s * 4], r.k[s * 4 + 1], p, ox, oz, tx, tz, run, tc, hf, need) < need) return false;
      }
    }
    return true;
  }

  // Is there a car standing where the offset (tx, tz) would put the person?
  function parked(p, tx, tz) {
    const qx = p.px + tx, qz = p.pz + tz;
    for (let i = 0; i < nearCars.length; i++) {
      const c = nearCars[i];
      if (c.vx * c.vx + c.vz * c.vz >= 1.44) continue;
      const sn = Math.sin(c.heading), cs = Math.cos(c.heading), rx = qx - c.x, rz = qz - c.z;
      if (Math.abs(rx * sn + rz * cs) < c.spec.len * 0.5 + 1.0 && Math.abs(rx * cs - rz * sn) < c.spec.width * 0.5 + 1.0) return true;
    }
    return false;
  }

  // Looks at every car that is coming and decides what the person does, if anything.
  function dodgePlan(p) {
    let nt = 0, nw = 0, nm = 0;
    const dodging = p.dodgeT > 0;
    const led = p.grp && p.grp !== p ? p.grp : null;       // the partner who sets the pace
    for (let i = 0; i < nearCars.length; i++) {
      const c = nearCars[i];
      let vx = c.vx, vz = c.vz;
      if (vx * vx + vz * vz < 1.44) { vx = 0; vz = 0; }      // standing: an obstacle to walk around
      const rx = p.x - c.x, rz = p.z - c.z;
      const ux = vx - p.wx, uz = vz - p.wz, uu = ux * ux + uz * uz;
      if (uu < 0.25) continue;
      const us = Math.sqrt(uu);
      const far = us * 3.2 + 9;
      if (rx * rx + rz * rz > far * far) continue;
      const tca = (rx * ux + rz * uz) / uu;
      const half = Math.min(1.5, 5.5 / us);
      if (tca + half < 0) continue;                              // it has gone by
      if (tca - half > (dodging ? T_KEEP : T_START)) continue;   // not yet
      if (Math.abs(rx * uz - rz * ux) / us > 10) continue;       // it is not coming this way
      const d = passDist(c, vx, vz, p, p.sx, p.sz, p.sx, p.sz, 0, tca, half, NEAR);
      if (d < NEAR) {
        if (nt < 4) {
          const r = thr[nt++]; r.c = c; r.vx = vx; r.vz = vz; r.tca = tca; r.half = half;
          r.still = vx === 0 && vz === 0;
          if (!r.still) nm++;
          for (let s = 0; s < 4; s++) {
            // a car that comes finds the person standing; a car that stands is walked round
            const svx = r.still ? 0 : vx * SPEEDS[s], svz = r.still ? 0 : vz * SPEEDS[s];
            const sux = svx - (r.still ? p.wx : 0), suz = svz - (r.still ? p.wz : 0), suu = sux * sux + suz * suz;
            r.k[s * 4] = svx; r.k[s * 4 + 1] = svz;
            r.k[s * 4 + 2] = suu > 0.01 ? (rx * sux + rz * suz) / suu : 1e9;
            r.k[s * 4 + 3] = suu > 0.01 ? Math.min(1.5, 5.5 / Math.sqrt(suu)) : 0;
          }
        }
      } else if (d < CLEAR + 0.25 && nw < 4) {
        const r = wat[nw++]; r.c = c; r.vx = vx; r.vz = vz; r.tca = tca; r.half = half;
      }
    }
    if (led && (nt || nw)) led.holdT = 0.5;                       // the couple stops together
    if (!nt) {
      // nothing is coming: stay out of the way until the car that was has gone by, then walk on
      p.hold = led && (led.hold || led.holdT > 0) ? 1 : 0;
      if (nw && (p.hold || p.sx !== 0 || p.sz !== 0) && p.dodgeT < 0.3) p.dodgeT = 0.3;
      return;
    }
    // somebody is in the way: a sitter gets up, and everybody stops where they are
    if (p.state === 'sit') {
      p.state = 'idle';
      if (p.chair) p.chair.taken = 0;
      p.chair = null;
      p.y = groundY(p.x, p.z);
    }
    if (nm) { p.hold = 1; p.spd = 0; p.wx = 0; p.wz = 0; }
    let tAvail = 1e9, tca = 1e9, half = 0;
    for (let k = 0; k < nt; k++) {
      const r = thr[k];
      if (nm && r.still) continue;
      const t = r.tca - (r.c.spec.len * 0.5) / Math.max(Math.sqrt(r.vx * r.vx + r.vz * r.vz), 1) - 0.15;
      if (t < tAvail) { tAvail = t; tca = r.tca; half = r.half; }
    }
    tAvail = Math.max(tAvail, 0.12);
    const ox = p.sx, oz = p.sz;
    // standing still is enough when the whole pass is clear of where they stand
    if (nm && wayIsClear(p, ox, oz, ox, oz, 0, CLEAR, nt, nm)) {
      p.tx = ox; p.tz = oz;
      p.dodgeT = 1.2;
      return;
    }
    const tl = Math.hypot(p.tx - ox, p.tz - oz);
    const hasDir = dodging && tl > 0.05;
    const cdx = hasDir ? (p.tx - ox) / tl : 0, cdz = hasDir ? (p.tz - oz) / tl : 0;
    let best = 1e9, btx = ox, btz = oz, bl = 0;
    for (let pass = 0; pass < 2 && best > 1e8; pass++) {
      // first a place that keeps a metre and a half, and if nobody can get there in time one that keeps a metre
      const need = pass ? 1.0 : CLEAR;
      for (let k = 0; k < 16; k++) {
        const dx = WAYS[k][0], dz = WAYS[k][1];
        let tries = 0;
        for (let L = 0.15; L <= 6.01; L += 0.15) {
          const tx = ox + dx * L, tz = oz + dz * L;
          if (tx * tx + tz * tz > FAR * FAR) continue;             // nobody strays further than this
          // the place must be clear of every car that is coming ...
          let ok = true, cross = 0;
          for (let j = 0; j < nt && ok; j++) {
            const r = thr[j];
            if (nm && r.still) continue;
            if (passDist(r.c, r.vx, r.vz, p, ox, oz, tx, tz, 0, r.tca, r.half, need) < need) ok = false;
          }
          if (ok && parked(p, tx, tz)) ok = false;
          // ... off the course they will drive, and on this side of it when this side is enough
          for (let j = 0; j < nt && ok; j++) {
            const r = thr[j];
            if (r.still) continue;
            const vm = Math.sqrt(r.vx * r.vx + r.vz * r.vz);
            const qx = p.px + tx - r.c.x, qz = p.pz + tz - r.c.z;
            const sd = qx * r.vz - qz * r.vx;
            if (qx * r.vx + qz * r.vz > 0 && Math.abs(sd) < (r.c.spec.width * 0.5 + need) * vm) ok = false;
            const s0 = (p.x - r.c.x) * r.vz - (p.z - r.c.z) * r.vx;
            if (s0 * sd < 0 && Math.abs(s0) > 0.2 * vm && Math.abs(sd) > 0.2 * vm) cross = 2.5;
          }
          // ... and neither the place nor the way there may be tarmac or a wall
          pathAt(p, Math.max(tca + half, 0), Q);
          if (ok && (W.surface(Q[0] + tx, Q[1] + tz) === 0 || W.collideCircle(Q[0] + tx, Q[1] + tz, 0.28, hitOut))) ok = false;
          for (let j = 1; j <= 4 && ok; j++) {
            const f = j / 4;
            pathAt(p, tAvail * f, Q);
            const qx = Q[0] + ox + (tx - ox) * f, qz = Q[1] + oz + (tz - oz) * f;
            if (W.surface(qx, qz) === 0 || W.collideCircle(qx, qz, 0.28, hitOut)) ok = false;
          }
          if (!ok) continue;
          // ... and the person must be out of the way before the car comes, whatever it does to its speed
          if (tries++ >= 4) break;
          const run = clamp(L / Math.min(tAvail, 0.45), 2.5, RUN);
          if (!wayIsClear(p, ox, oz, tx, tz, run, need, nt, nm)) continue;
          const turn = hasDir ? 1 - (dx * cdx + dz * cdz) : 0;
          const late = L > RUN * tAvail ? 2 * (L - RUN * tAvail) : 0;
          const score = L + 0.6 * turn + late + cross - 0.25 * (dx * p.ox + dz * p.oz);
          if (score < best) { best = score; btx = tx; btz = tz; bl = L; }
          break;
        }
      }
    }
    if (best > 1e8) {
      // hemmed in on every side: go where the course of the cars leaves the most room, as far as the pavement allows
      let far = -1e9;
      pathAt(p, Math.max(tca, 0), Q);
      for (let k = 0; k < 16; k++) {
        const dx = WAYS[k][0], dz = WAYS[k][1];
        let L = 0.15, ok = true;
        for (; L <= 6.01; L += 0.15) {
          const qx = ox + dx * L, qz = oz + dz * L;
          if (qx * qx + qz * qz > FAR * FAR || W.surface(Q[0] + qx, Q[1] + qz) === 0 || W.collideCircle(Q[0] + qx, Q[1] + qz, 0.28, hitOut) || parked(p, qx, qz)) { ok = false; break; }
        }
        L -= 0.15;
        if (!ok && L < 0.15) continue;
        let d = 1e9;
        for (let j = 0; j < nt; j++) {
          const r = thr[j];
          let dj;
          if (r.still) {
            if (nm) continue;
            dj = passDist(r.c, r.vx, r.vz, p, ox, oz, ox + dx * L, oz + dz * L, 0, r.tca, r.half, 0);
          } else {
            const vm = Math.sqrt(r.vx * r.vx + r.vz * r.vz);
            const qx = Q[0] + ox + dx * L - r.c.x, qz = Q[1] + oz + dz * L - r.c.z;
            const al = qx * r.vx + qz * r.vz, sd = qx * r.vz - qz * r.vx;
            dj = al > 0 ? Math.abs(sd) / vm - r.c.spec.width * 0.5 : Math.sqrt(qx * qx + qz * qz) - r.c.spec.len * 0.5;
            const s0 = (p.x - r.c.x) * r.vz - (p.z - r.c.z) * r.vx;
            if (s0 * sd < 0 && Math.abs(s0) > 0.2 * vm && Math.abs(sd) > 0.2 * vm) dj -= 0.4;      // the far side of the course
          }
          if (dj < d) d = dj;
        }
        if (d > far + 1e-6) { far = d; btx = ox + dx * L; btz = oz + dz * L; bl = L; }
      }
      if (far < -1e8) return;
    }
    const moved = Math.hypot(btx - p.tx, btz - p.tz);
    p.tx = btx; p.tz = btz;
    if (p.dodgeT <= 0 || moved > 0.8) {
      if (p.hop <= 0.001) p.hopV = bl > 1.2 ? 3.2 : 1.8;      // a jump, and only from the ground
      p.dive = bl > 2.2 ? 1 : 0;
    }
    p.dodgeT = 1.2;
    p.runV = clamp(bl / Math.min(tAvail, 0.45), 2.5, RUN);
  }

  // Nobody may stand on the carriageway. The way off is taken in steps, so nobody is ever teleported.
  function keepOnPavement(p) {
    if (W.surface(p.x, p.z) !== 0) return;
    const cands = [[p.ox, p.oz], [-p.ox, -p.oz], [p.nz, -p.nx], [-p.nz, p.nx]];
    for (let k = 0; k < cands.length; k++) {
      for (let s = 1; s <= 4; s++) {
        const step = 0.12 * s;
        const nx = p.x + cands[k][0] * step, nz = p.z + cands[k][1] * step;
        if (W.surface(nx, nz) !== 0) {
          p.sx += cands[k][0] * step; p.sz += cands[k][1] * step;
          p.x = nx; p.z = nz;
          return;
        }
      }
    }
    // nowhere to go: back onto the path, but only as far as half a metre
    const bx = p.px - p.x, bz = p.pz - p.z;
    const bl = Math.hypot(bx, bz);
    if (bl > 0.45) { p.sx += bx * 0.45 / bl; p.sz += bz * 0.45 / bl; }
    p.x = p.px + p.sx; p.z = p.pz + p.sz;
  }

  // The last resort: nobody is ever left inside the body of a car.
  function clearOfCars(p) {
    for (let i = 0; i < nearCars.length; i++) {
      const c = nearCars[i];
      const sn = Math.sin(c.heading), cs = Math.cos(c.heading);
      const rx = p.x - c.x, rz = p.z - c.z;
      const al = rx * sn + rz * cs, sd = rx * cs - rz * sn;
      const hl = c.spec.len * 0.5 + 0.15, hw = c.spec.width * 0.5 + 0.15;
      if (Math.abs(al) >= hl || Math.abs(sd) >= hw) continue;
      const s1 = sd >= 0 ? 1 : -1, s2 = al >= 0 ? 1 : -1;
      const cands = [[cs * s1, -sn * s1, hw - Math.abs(sd)], [-cs * s1, sn * s1, hw + Math.abs(sd)],
                     [sn * s2, cs * s2, hl - Math.abs(al)], [-sn * s2, -cs * s2, hl + Math.abs(al)]];
      for (let k = 0; k < 4; k++) {
        const nx = p.x + cands[k][0] * cands[k][2], nz = p.z + cands[k][1] * cands[k][2];
        if (W.surface(nx, nz) === 0) continue;
        p.x = nx; p.z = nz;
        break;
      }
    }
  }

  // ------------------------------------------------------------------ the animation
  function animate(p, dt, time) {
    const A = p.rot, T = p.tr;
    for (let i = 0; i < NB * 3; i++) { A[i] = 0; T[i] = 0; }
    const ph = p.ph;
    const sw = Math.sin(ph), sw2 = Math.sin(ph * 2);
    if (p.state === 'sit') {
      // the thighs forward, the shins down, the forearms on the table
      A[LEG_L * 3] = -1.45; A[LEG_R * 3] = -1.45;
      A[SHIN_L * 3] = 1.40; A[SHIN_R * 3] = 1.40;
      A[ARM_L * 3] = -0.62; A[ARM_R * 3] = -0.62;
      A[FORE_L * 3] = -0.80; A[FORE_R * 3] = -0.80;
      A[ARM_L * 3 + 2] = -0.14; A[ARM_R * 3 + 2] = 0.14;
      A[TORSO * 3] = -0.09;
      A[TORSO * 3 + 1] = 0.05 * Math.sin(time * 0.42 + p.seed);
      A[HEAD * 3 + 1] = 0.34 * Math.sin(time * 0.47 + p.seed);
      A[HEAD * 3] = 0.05 * Math.sin(time * 0.33 + p.seed);
    } else if ((p.state === 'idle' || p.hold) && p.runW < 0.5) {
      // the weight shifts from one leg to the other, the shoulders follow
      const t2 = time * 0.9 + p.seed;
      const shift = Math.sin(t2 * 0.31);
      A[HIPS * 3 + 2] = 0.020 * shift;
      A[HIPS * 3 + 1] = 0.05 * Math.sin(t2 * 0.19);
      T[HIPS * 3] = 0.007 * shift;
      A[TORSO * 3] = -0.03 + 0.014 * Math.sin(t2 * 0.63);
      A[TORSO * 3 + 1] = 0.08 * shift;
      A[TORSO * 3 + 2] = -0.035 * shift;
      A[ARM_L * 3] = -0.05; A[ARM_R * 3] = -0.05;
      A[ARM_L * 3 + 2] = 0.055 + 0.03 * shift;
      A[ARM_R * 3 + 2] = -0.055 - 0.03 * shift;
      A[FORE_L * 3] = -0.24 - 0.06 * Math.sin(t2 * 0.55);
      A[FORE_R * 3] = -0.24 - 0.06 * Math.sin(t2 * 0.55 + 1.1);
      A[HEAD * 3 + 1] = 0.36 * Math.sin(t2 * 0.17);
      A[HEAD * 3] = 0.04 * Math.sin(t2 * 0.35);
    } else if (p.state === 'skate' && !p.hold && p.runW < 0.5) {
      // a long stride on the wheels, the arms out for balance
      A[HIPS * 3 + 2] = 0.10 * sw;
      A[HIPS * 3 + 1] = 0.06 * sw2;
      A[TORSO * 3 + 1] = -0.13 * sw;
      A[TORSO * 3] = -0.10;
      A[LEG_L * 3] = -0.16 + 0.13 * sw;
      A[LEG_R * 3] = -0.16 - 0.13 * sw;
      A[SHIN_L * 3] = 0.32; A[SHIN_R * 3] = 0.32;
      A[ARM_L * 3 + 2] = 0.74 + 0.12 * sw;
      A[ARM_R * 3 + 2] = -0.74 - 0.12 * sw;
      A[ARM_L * 3] = 0.08; A[ARM_R * 3] = 0.08;
      A[FORE_L * 3] = -0.32; A[FORE_R * 3] = -0.32;
      A[HEAD * 3 + 1] = 0.07 * sw;
    } else {
      // walking and running: the arm swings against the leg, the hips against the shoulders
      const jog = p.state === 'jog' || p.runW >= 0.5;
      const amp = jog ? clamp((p.sp + p.runV * p.runW) / 3.0, 0.85, 1.15) : clamp(p.sp / 1.4, 0.62, 1.12);
      const a = (jog ? 0.52 : 0.42) * amp;
      const k = (jog ? 0.85 : 0.78) * amp;
      const b = (jog ? 0.52 : 0.34) * amp;
      A[LEG_L * 3] = -a * sw;
      A[LEG_R * 3] = a * sw;
      A[SHIN_L * 3] = k * Math.max(0, Math.sin(ph - 0.78));
      A[SHIN_R * 3] = k * Math.max(0, Math.sin(ph - 0.78 + Math.PI));
      A[ARM_L * 3] = b * sw;
      A[ARM_R * 3] = -b * sw;
      A[ARM_L * 3 + 2] = 0.07; A[ARM_R * 3 + 2] = -0.07;
      A[FORE_L * 3] = -(0.16 + 0.32 * Math.max(0, -sw)) * amp - 0.10;
      A[FORE_R * 3] = -(0.16 + 0.32 * Math.max(0, sw)) * amp - 0.10;
      A[HIPS * 3 + 1] = -0.10 * sw * amp;
      A[HIPS * 3 + 2] = 0.035 * sw * amp;
      T[HIPS * 3 + 1] = 0.022 * Math.cos(ph * 2) * amp;
      A[TORSO * 3 + 1] = 0.13 * sw * amp;
      A[TORSO * 3 + 2] = -0.03 * sw * amp;
      A[TORSO * 3] = jog ? -0.16 : -0.06;
      A[HEAD * 3 + 1] = 0.06 * sw * amp;
      A[HEAD * 3] = jog ? -0.07 : -0.01;
      T[HEAD * 3 + 1] = -0.022 * Math.cos(ph * 2) * amp;
    }
    // the dodge: a hop and a dive
    if (p.hop > 0.001 || p.hopV !== 0) {
      A[LEG_L * 3] -= 0.45 * clamp(p.hop * 1.6, 0, 1);
      A[LEG_R * 3] -= 0.30 * clamp(p.hop * 1.6, 0, 1);
      A[SHIN_L * 3] += 0.55 * clamp(p.hop * 1.6, 0, 1);
      A[ARM_L * 3] -= 0.55 * clamp(p.hop * 1.6, 0, 1);
      A[ARM_R * 3] -= 0.55 * clamp(p.hop * 1.6, 0, 1);
    }
    if (p.dive > 0) {
      A[TORSO * 3] = -0.9;
      A[HEAD * 3] = -0.5;
      A[ARM_L * 3] = -1.6; A[ARM_R * 3] = -1.6;
      T[HIPS * 3 + 1] = -0.25;
    }
    // the head turns toward a siren
    if (p.lookW > 0.01) {
      A[HEAD * 3 + 1] += p.lookY * p.lookW;
      A[HEAD * 3] += p.lookP * p.lookW;
      A[TORSO * 3 + 1] += p.lookY * p.lookW * 0.30;
    }
  }

  // ------------------------------------------------------------------ the matrices
  const tmpM = new Float32Array(16);
  const worldM = [];
  for (let i = 0; i < NB; i++) worldM.push(new Float32Array(16));

  // A rotation about Y, then X, then Z, with a translation: written straight into a matrix.
  function eulerMat(out, yaw, pitch, roll, tx, ty, tz) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    out[0] = cy * cr + sy * sp * sr; out[1] = cp * sr; out[2] = -sy * cr + cy * sp * sr; out[3] = 0;
    out[4] = -cy * sr + sy * sp * cr; out[5] = cp * cr; out[6] = sy * sr + cy * sp * cr; out[7] = 0;
    out[8] = sy * cp; out[9] = -sp; out[10] = cy * cp; out[11] = 0;
    out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
  }
  // out = a * b, both column major (the fourth column is the translation).
  function mulMat(out, a, b) {
    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  // Walks the bone chain of one figure and writes the skin matrices into its row of the texture.
  // A skin matrix is the bone now, times the bone in the rest pose: at rest it is the identity.
  function poseToTexture(p, row) {
    const rest = p.v.restT;
    const restAbs = p.v.restAbs;
    const A = p.rot, T = p.tr;
    const base = row * TEXW * 4;
    for (let i = 0; i < NB; i++) {
      const parent = PARENT[i];
      const tx = rest[i * 3] + T[i * 3], ty = rest[i * 3 + 1] + T[i * 3 + 1], tz = rest[i * 3 + 2] + T[i * 3 + 2];
      eulerMat(tmpM, A[i * 3 + 1], A[i * 3], A[i * 3 + 2], tx, ty, tz);
      if (parent < 0) worldM[i].set(tmpM); else mulMat(worldM[i], worldM[parent], tmpM);
      const m = worldM[i];
      const rx = restAbs[i * 3], ry = restAbs[i * 3 + 1], rz = restAbs[i * 3 + 2];
      const ox = m[12] - (m[0] * rx + m[4] * ry + m[8] * rz);
      const oy = m[13] - (m[1] * rx + m[5] * ry + m[9] * rz);
      const oz = m[14] - (m[2] * rx + m[6] * ry + m[10] * rz);
      const o = base + i * 12;
      // the three columns of the matrix, with the translation in the w of each one
      boneData[o] = m[0]; boneData[o + 1] = m[1]; boneData[o + 2] = m[2]; boneData[o + 3] = ox;
      boneData[o + 4] = m[4]; boneData[o + 5] = m[5]; boneData[o + 6] = m[6]; boneData[o + 7] = oy;
      boneData[o + 8] = m[8]; boneData[o + 9] = m[9]; boneData[o + 10] = m[10]; boneData[o + 11] = oz;
    }
  }

  // ------------------------------------------------------------------ the frame
  let spawnT = 0;

  function sirenLook(p, time, dt) {
    // the nearest police unit with its siren on
    let best = null, bd = 70 * 70;
    const pc = VN.police && VN.police.cars;
    if (pc) {
      for (let i = 0; i < pc.length; i++) {
        const c = pc[i];
        if (!c || !c.siren) continue;
        const dx = c.x - p.x, dz = c.z - p.z;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; best = c; }
      }
    }
    if (best) {
      const want = Math.atan2(best.x - p.x, best.z - p.z);
      const rel = wrapAngle(want - p.yaw);
      p.lookY = clamp(rel, -1.25, 1.25);
      p.lookP = -0.12;
      p.lookT = 2.4;
    }
    if (p.lookT > 0) p.lookT -= dt;
    p.lookW = damp(p.lookW, p.lookT > 0 ? 1 : 0, p.lookT > 0 ? 5 : 1.6, dt);
  }

  M.update = function (dt, time, player, policeCars, trafficCars) {
    if (!M.ready) return;
    const t0 = performance.now();
    dt = Math.min(dt, 0.1);
    if (!player) return;
    const px = player.x, pz = player.z;
    collectCars(player, policeCars, trafficCars, cars);
    nearCarsOf(player);

    // ---- who is walking where
    for (let i = M.list.length - 1; i >= 0; i--) {
      const p = M.list[i];
      const x0 = p.x, z0 = p.z;
      p.wx = 0; p.wz = 0; p.spd = 0;
      const dx = p.x - px, dz = p.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 > DROP * DROP) { removePerson(i); continue; }
      // the state
      if (p.state === 'walk' || p.state === 'jog' || p.state === 'skate') {
        if (p.grp && p.grp !== p) {
          // the couple walks side by side: the partner keeps the same place on the path
          p.t = p.grp.t; p.dir = p.grp.dir;
        } else if (p.hold || p.holdT > 0) {
          // standing out of the way: the walk waits
          if (p.holdT > 0) p.holdT -= dt;
        } else {
          p.t += p.dir * p.sp * dt;
          if (p.t > p.len) { p.t = p.len; p.dir = -1; }
          else if (p.t < 0) { p.t = 0; p.dir = 1; }
        }
        const f = clamp(p.t / p.len, 0, 1);
        const dirx = (p.bx - p.ax) / p.len, dirz = (p.bz - p.az) / p.len;
        p.px = p.ax + (p.bx - p.ax) * f + p.nx * p.lat;
        p.pz = p.az + (p.bz - p.az) * f + p.nz * p.lat;
        p.pyaw = Math.atan2(dirx * p.dir, dirz * p.dir);
        p.spd = p.hold ? 0 : p.dir * p.sp;
        p.wx = dirx * p.spd; p.wz = dirz * p.spd;
        if (!p.yawSet) { p.yaw = p.pyaw; p.yawSet = true; }
      } else if (p.state === 'sit') {
        // the chair may have been knocked over: then get up and step away
        const ch = p.chair;
        if (!ch || ch.body || ch.pending) {
          p.state = 'idle';
          if (ch) ch.taken = 0;
          p.chair = null;
          p.y = groundY(p.x, p.z);
        }
      }
      // ---- the dodge: the way out of the way is an offset from the path, towards a place that is clear
      dodgePlan(p);
      let mvx = 0, mvz = 0;
      if (p.dodgeT > 0) {
        const ddx = p.tx - p.sx, ddz = p.tz - p.sz, dl = Math.hypot(ddx, ddz);
        if (dl > 1e-3) {
          const step = Math.min(dl, p.runV * dt);
          let nsx = p.sx + ddx / dl * step, nsz = p.sz + ddz / dl * step;
          // and never further than four metres from the path
          const ol = Math.hypot(nsx, nsz);
          if (ol > 4 && ol > Math.hypot(p.sx, p.sz)) { nsx = p.sx; nsz = p.sz; }
          if (W.surface(p.px + nsx, p.pz + nsz) !== 0) {
            p.sx = nsx; p.sz = nsz;
            mvx = ddx / dl * step / dt; mvz = ddz / dl * step / dt;
          }
        }
        p.dodgeT -= dt;
      } else {
        // the way out is given back slowly, and never across the tarmac
        const nsx = damp(p.sx, 0, 0.45, dt), nsz = damp(p.sz, 0, 0.45, dt);
        if (W.surface(p.px + nsx, p.pz + nsz) !== 0) { p.sx = nsx; p.sz = nsz; }
        p.tx = p.sx; p.tz = p.sz;
      }
      p.dvx = mvx; p.dvz = mvz;
      const dash = Math.hypot(mvx, mvz) > 2;
      p.runW = damp(p.runW, dash ? 1 : 0, dash ? 14 : 6, dt);
      // the legs: the stride follows the speed, the dash included
      if (p.state !== 'sit') {
        p.ph += ((p.hold ? 0 : p.sp) + p.runV * p.runW) * (p.state === 'skate' && p.runW < 0.5 ? 2.6 : 4.6) * dt;
        if (p.ph > 6.283185) p.ph -= 6.283185;
      }
      // the face: towards the way they run, and back along the path afterwards
      if (mvx !== 0 || mvz !== 0) p.yaw += wrapAngle(Math.atan2(mvx, mvz) - p.yaw) * Math.min(1, 14 * dt);
      else if (p.spd !== 0) p.yaw += wrapAngle(p.pyaw - p.yaw) * Math.min(1, 7 * dt);
      p.x = p.px + p.sx; p.z = p.pz + p.sz;
      // the hop
      p.hopV -= 9.81 * dt;
      p.hop += p.hopV * dt;
      if (p.hop < 0) { p.hop = 0; p.hopV = 0; }
      if (p.dive > 0) p.dive = Math.max(0, p.dive - dt * 1.6);
      // nobody may stand on the carriageway and nobody may be inside a car
      keepOnPavement(p);
      clearOfCars(p);
      p.sx = p.x - p.px; p.sz = p.z - p.pz;
    }

    // ---- the crowd
    spawnT -= dt;
    if (M.list.length < TARGET && spawnT <= 0) {
      spawnT = 0.02;
      for (let k = 0; k < 4; k++) {
        const a = rnd(0, 6.283), r = rnd(24, 118);
        const sx = px + Math.cos(a) * r, sz = pz + Math.sin(a) * r;
        if (spawnOne(sx, sz)) break;
      }
    }
    // the siren: everybody nearby looks at the unit
    for (let i = 0; i < M.list.length; i++) sirenLook(M.list[i], time, dt);

    // ---- the pose
    visHi.length = 0; visLo.length = 0;
    let row = 0;
    for (let i = 0; i < M.list.length; i++) {
      const p = M.list[i];
      const dx = p.x - px, dz = p.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 > RING * RING) { p.row = -1; continue; }
      const d = Math.sqrt(d2);
      if (d < LOD_HI) visHi.push(p); else visLo.push(p);
    }
    // the rows of the bone texture: the near ones first
    visHi.sort((a, b) => (a.x - px) * (a.x - px) + (a.z - pz) * (a.z - pz) - ((b.x - px) * (b.x - px) + (b.z - pz) * (b.z - pz)));
    for (let i = 0; i < visLo.length; i++) visLo[i].row = -1;
    const all = visHi.concat(visLo);
    for (let i = 0; i < all.length && row < TEXH; i++) {
      const p = all[i];
      p.row = row;
      animate(p, dt, time);
      poseToTexture(p, row);
      row++;
    }
    boneTex.needsUpdate = true;
    M.stats.people = M.list.length;
    M.stats.hi = visHi.length;
    M.stats.lo = visLo.length;
    let tris = 0;
    for (let i = 0; i < visHi.length; i++) tris += M.variants[visHi[i].vi].tris;
    for (let i = 0; i < visLo.length; i++) tris += M.variants[visLo[i].vi].trisLo;
    M.stats.drawnTris = tris;
    M.stats.updateMs = performance.now() - t0;
  };

  // ------------------------------------------------------------------ drawing
  function writeInstance(arr, slot, x, y, z, yaw, sc) {
    const c = Math.cos(yaw) * sc, s = Math.sin(yaw) * sc;
    const o = slot * 16;
    arr[o] = c; arr[o + 1] = 0; arr[o + 2] = -s; arr[o + 3] = 0;
    arr[o + 4] = 0; arr[o + 5] = sc; arr[o + 6] = 0; arr[o + 7] = 0;
    arr[o + 8] = s; arr[o + 9] = 0; arr[o + 10] = c; arr[o + 11] = 0;
    arr[o + 12] = x; arr[o + 13] = y; arr[o + 14] = z; arr[o + 15] = 1;
  }

  function writeOne(mesh, i, p) {
    const g = mesh.geometry;
    writeInstance(mesh.instanceMatrix.array, i, p.x, p.y + p.hop, p.z, p.yaw, p.s);
    g.attributes.aITop.array[i * 3] = p.top[0]; g.attributes.aITop.array[i * 3 + 1] = p.top[1]; g.attributes.aITop.array[i * 3 + 2] = p.top[2];
    g.attributes.aIBottom.array[i * 3] = p.bot[0]; g.attributes.aIBottom.array[i * 3 + 1] = p.bot[1]; g.attributes.aIBottom.array[i * 3 + 2] = p.bot[2];
    g.attributes.aIRow.array[i] = p.row;
  }

  // The people of one character are drawn by one instanced mesh, so a figure only ever draws its own body.
  function drawGroup(meshes, list) {
    let calls = 0;
    for (let v = 0; v < meshes.length; v++) {
      const mesh = meshes[v];
      let n = 0;
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        if (p.vi !== v || p.row < 0) continue;
        writeOne(mesh, n, p); n++;
      }
      mesh.count = n;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.attributes.aITop.needsUpdate = true;
      mesh.geometry.attributes.aIBottom.needsUpdate = true;
      mesh.geometry.attributes.aIRow.needsUpdate = true;
      if (n > 0) calls++;
    }
    return calls;
  }

  M.draw = function () {
    if (!M.ready) return;
    if (!hiMeshes.length || !shadowMesh) return;
    const calls = drawGroup(hiMeshes, visHi) + drawGroup(loMeshes, visLo);
    // the contact shadows
    const sm = shadowMesh;
    let n = 0;
    const sa = sm.geometry.attributes.aIAlpha.array;
    for (let i = 0; i < visHi.length; i++) { if (visHi[i].row < 0) continue; n = writeShadow(sm, n, visHi[i]); }
    for (let i = 0; i < visLo.length; i++) { if (visLo[i].row < 0) continue; n = writeShadow(sm, n, visLo[i]); }
    sm.count = n;
    sm.instanceMatrix.needsUpdate = true;
    sm.geometry.attributes.aIAlpha.needsUpdate = true;
    M.stats.calls = calls + (n > 0 ? 1 : 0);
  };

  function writeShadow(mesh, n, p) {
    const gy = groundY(p.x, p.z);
    const r = 0.46 * p.s;
    const h = clamp(1 - (p.y + p.hop - gy) / 1.6, 0.25, 1);
    writeInstance(mesh.instanceMatrix.array, n, p.x, gy + 0.03, p.z, p.yaw, r * 2);
    mesh.geometry.attributes.aIAlpha.array[n] = 0.42 * h;
    return n + 1;
  }
})(window.VN = window.VN || {});
