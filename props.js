(function (VN) {
  "use strict";
  const C = VN.CFG, W = VN.world;
  let THREE = null;

  // ------------------------------------------------------------------ prop types
  // shape: box (half extents), cyl (radius, height), cone (radius, height). The body of a prop sits half a height up.
  const TYPES = {
    bin: { shape: "cyl", r: 0.30, h: 0.90, mass: 18, mat: "metal", spill: "trash", col: [0.10, 0.17, 0.14] },
    hydrant: { shape: "cyl", r: 0.16, h: 0.75, mass: 40, mat: "metal", burst: 1, col: [0.72, 0.07, 0.05] },
    cone: { shape: "cone", r: 0.18, h: 0.70, mass: 2.5, mat: "plastic", col: [1.0, 0.42, 0.06] },
    newsbox: { shape: "box", he: [0.245, 0.545, 0.22], mass: 32, mat: "metal", spill: "news", tint: 1 },
    meter: { shape: "box", he: [0.08, 0.70, 0.08], mass: 14, mat: "metal", col: [0.34, 0.35, 0.37] },
    bench: { shape: "box", he: [0.90, 0.46, 0.32], mass: 55, mat: "wood", col: [0.42, 0.26, 0.13] },
    mailbox: { shape: "box", he: [0.25, 0.575, 0.24], mass: 45, mat: "metal", col: [0.14, 0.28, 0.40] },
    table: { shape: "cyl", r: 0.38, h: 0.74, mass: 12, mat: "metal", col: [0.70, 0.70, 0.72] },
    chair: { shape: "box", he: [0.22, 0.43, 0.24], mass: 4, mat: "plastic", tint: 1 },
    beachchair: { shape: "box", he: [0.30, 0.30, 0.62], mass: 6, mat: "plastic", solid: 1, tint: 1 },
    umbrella: { shape: "cyl", r: 0.60, h: 2.20, mass: 20, mat: "cloth", solid: 1, tint: 1 }
  };
  const ORDER = ["bin", "hydrant", "cone", "newsbox", "meter", "bench", "mailbox", "table", "chair", "beachchair", "umbrella"];
  const CAFE = { DINER: 1, CAFE: 1, PIZZA: 1, TACOS: 1, BAR: 1, COCKTAILS: 1 };
  const NEWS_COL = ["#1f4fb5", "#c0392b", "#e6b422", "#16a085"].map(VN.hex);
  const CHAIR_COL = ["#ff5fa2", "#21e6ff", "#ffd23f", "#8f6bff", "#2ee6a8", "#ff8a3d"].map(VN.hex);

  function shapeOf(t) {
    const s = TYPES[t];
    if (s.shape === "box") return { halfH: s.he[1], r: Math.hypot(s.he[0], s.he[2]) };
    return { halfH: s.h / 2, r: s.r };
  }
  // The moment of inertia of the shape about its centre (a scalar: the mean of the principal moments).
  function inertiaOf(t, m) {
    const s = TYPES[t];
    if (s.shape === "box") { const a = s.he[0], b = s.he[1], c = s.he[2]; return m / 3 * (a * a + b * b + c * c); }
    if (s.shape === "cone") return m * (3 * s.r * s.r + s.h * s.h) / 18;
    return m * (3 * s.r * s.r + s.h * s.h) / 12;
  }
  // The ground under a prop: the island is flat, the beach slopes down to the sea.
  function groundY(x, z) {
    if (x < C.BEACH_X || Math.abs(z) > 522) return W.sandHeight(x, z);
    return 0;
  }

  // ------------------------------------------------------------------ state
  const P = VN.props = {
    scene: null, pools: {}, props: [], bodies: [], grid: new Map(), occ: new Map(), pendingProps: [],
    jets: [], debris: [], water: [], ready: false, count: 0
  };
  let camX = 0, camZ = 0, lastX = 1e9, lastZ = 1e9, needGather = true, time = 0, acc = 0;
  const H = 1 / 120, CELL = 16;
  const CAP = VN.isPhone ? 22 : 48;
  const FADE = VN.isPhone ? [95, 16] : [150, 20];
  const CULL = FADE[0] + FADE[1] + 4;
  function key(x, z) { return (Math.floor(x / CELL) + 256) * 512 + (Math.floor(z / CELL) + 256); }
  // ------------------------------------------------------------------ placement
  // Every prop is checked against the static world and against the props already placed, so nothing overlaps.
  const hit = { hit: false, x: 0, z: 0, nx: 0, nz: 0, depth: 0 };
  function freeAt(x, z, r) {
    if (W.collideCircle(x, z, r, hit)) return false;
    const k = key(x, z), list = P.occ.get(k);
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const q = list[i], dx = q.x - x, dz = q.z - z;
        if (dx * dx + dz * dz < (q.r + r) * (q.r + r)) return false;
      }
    }
    return true;
  }
  function occupy(x, z, r) {
    const k = key(x, z);
    let list = P.occ.get(k);
    if (!list) { list = []; P.occ.set(k, list); }
    list.push({ x: x, z: z, r: r });
  }
  function gridAdd(p) {
    const k = key(p.x, p.z);
    let list = P.grid.get(k);
    if (!list) { list = []; P.grid.set(k, list); }
    list.push(p);
  }
  function gridDel(p) {
    const k = key(p.x, p.z), list = P.grid.get(k);
    if (!list) return;
    const i = list.indexOf(p);
    if (i >= 0) list.splice(i, 1);
  }
  // Adds a prop to the city. `test` is false for the spots the scenery already worked out.
  function addProp(type, x, z, ry, col, test) {
    const s = shapeOf(type);
    if (test && !freeAt(x, z, s.r * 0.8)) return null;
    const p = {
      type: type, x: x, y: groundY(x, z), z: z, ry: ry, c: col || null,
      r: s.r, halfH: s.halfH, body: null, pending: false, slot: -1, home: true
    };
    P.props.push(p);
    gridAdd(p);
    occupy(x, z, s.r * 0.8);
    return p;
  }
  // Clear of the opening shot.
  function nearStart(x, z) { return Math.hypot(x - C.START.x, z - C.START.z) < 13; }
  // True when a spot lies where one road crosses another: nothing may stand there.
  // axis 0: the spot is on a north-south road, so the cross streets run across it.
  function inCrossing(x, z, axis) {
    if (axis === 0) {
      for (let j = 0; j < C.N; j++) if (Math.abs(z - VN.roadZ(j)) < C.ROAD_HW + 2) return true;
    } else {
      for (let i = 0; i < C.N; i++) if (Math.abs(x - VN.roadX(i)) < VN.aveHW(i) + 2) return true;
    }
    return false;
  }

  function buildPlacement() {
    const rng = VN.rng(90210);
    const spots = VN.scenery.spots;
    // ---- the spots the scenery used to fill: benches, hydrants, bins and newspaper boxes
    const benches = [];
    for (let i = 0; i < spots.length; i++) {
      const s = spots[i];
      if (nearStart(s.x, s.z)) continue;
      if (W.surface(s.x, s.z) === 0) continue;         // never on the carriageway
      const p = addProp(s.type, s.x, s.z, s.ry, s.c || null, true);
      if (p && s.type === "bench") benches.push(p);
    }
    // ---- a bin beside every bench
    for (let i = 0; i < benches.length; i++) {
      const s = benches[i];
      const ax = Math.cos(s.ry), az = -Math.sin(s.ry);
      for (const sgn of [1, -1]) {
        const x = s.x + ax * 1.35 * sgn, z = s.z + az * 1.35 * sgn;
        if (nearStart(x, z)) continue;
        if (addProp("bin", x, z, s.ry, null, true)) break;
      }
    }
    // ---- the kerb row: parking meters every 9 m, hydrants every 24 m (the coastal highway has none)
    for (let i = 1; i < C.N; i++) {
      const x = VN.roadX(i);
      for (const sgn of [-1, 1]) {
        const kx = x + sgn * (C.ROAD_HW + 0.65);
        for (let u = -495; u < 495; u += 9) {
          const z = u + (rng() - 0.5) * 1.2;
          if (nearStart(kx, z)) continue;
          const isH = (Math.round((u + 495) / 9) % 3) === 0;
          const px = isH ? kx + sgn * 0.5 : kx;
          if (W.surface(px, z) === 0) continue;            // never on the carriageway
          if (isH) addProp("hydrant", px, z, sgn > 0 ? 0 : Math.PI, null, true);
          else addProp("meter", px, z, sgn > 0 ? Math.PI / 2 : -Math.PI / 2, null, true);
        }
      }
    }
    for (let j = 0; j < C.N; j++) {
      const z = VN.roadZ(j);
      for (const sgn of [-1, 1]) {
        const kz = z + sgn * (C.ROAD_HW + 0.65);
        for (let u = -495; u < 495; u += 9) {
          const x = u + (rng() - 0.5) * 1.2;
          if (nearStart(x, kz)) continue;
          const isH = (Math.round((u + 495) / 9) % 3) === 0;
          const pz = isH ? kz + sgn * 0.5 : kz;
          if (W.surface(x, pz) === 0) continue;            // never on the carriageway
          if (isH) addProp("hydrant", x, pz, sgn > 0 ? Math.PI : 0, null, true);
          else addProp("meter", x, pz, sgn > 0 ? 0 : Math.PI, null, true);
        }
      }
    }
    // ---- clusters of newspaper boxes along the shop fronts
    for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) {
      const R = W.blockRect(i, j);
      const sides = [
        { ax: 0, f: R.x0 - 1.1, a: R.z0 - 2, b: R.z1 + 2, nx: -1, nz: 0 },
        { ax: 0, f: R.x1 + 1.1, a: R.z0 - 2, b: R.z1 + 2, nx: 1, nz: 0 },
        { ax: 1, f: R.z0 - 1.1, a: R.x0 - 2, b: R.x1 + 2, nx: 0, nz: -1 },
        { ax: 1, f: R.z1 + 1.1, a: R.x0 - 2, b: R.x1 + 2, nx: 0, nz: 1 }
      ];
      for (const s of sides) {
        const ry = Math.atan2(s.nx, s.nz);
        for (let u = s.a + 4; u < s.b - 4; u += 14) {
          if (rng() > 0.22) continue;
          const n = 2 + (rng() < 0.45 ? 1 : 0);
          for (let k = 0; k < n; k++) {
            const t = u + k * 0.78;
            const x = s.ax === 0 ? s.f : t, z = s.ax === 0 ? t : s.f;
            if (nearStart(x, z)) continue;
            addProp("newsbox", x, z, ry, NEWS_COL[Math.floor(rng() * NEWS_COL.length)], true);
          }
        }
      }
    }
    // ---- cones in the parking lane, in clusters, away from the parked cars
    const slots = VN.scenery.parkedSlots;
    const slotFree = (x, z) => {
      for (let i = 0; i < slots.length; i++) {
        const s = slots[i], dx = s.x - x, dz = s.z - z;
        if (dx * dx + dz * dz < 2.6 * 2.6) return false;
      }
      return true;
    };
    for (let i = 1; i < C.N; i++) {
      const x = VN.roadX(i);
      for (const sgn of [-1, 1]) {
        const lx = x + sgn * C.PARK_OFF;
        for (let u = -480; u < 480; u += 6.4) {
          if (rng() > 0.10) continue;
          const n = 3 + Math.floor(rng() * 3);
          for (let k = 0; k < n; k++) {
            const z = u + k * 1.15;
            if (nearStart(lx, z) || !slotFree(lx, z) || inCrossing(lx, z, 0)) break;
            addProp("cone", lx + (rng() - 0.5) * 0.3, z, rng() * 3.14, null, true);
          }
        }
      }
    }
    for (let j = 0; j < C.N; j++) {
      const z = VN.roadZ(j);
      for (const sgn of [-1, 1]) {
        const lz = z + sgn * C.PARK_OFF;
        for (let u = -480; u < 480; u += 6.4) {
          if (rng() > 0.10) continue;
          const n = 3 + Math.floor(rng() * 3);
          for (let k = 0; k < n; k++) {
            const x = u + k * 1.15;
            if (nearStart(x, lz) || !slotFree(x, lz) || inCrossing(x, lz, 1)) break;
            addProp("cone", x, lz + (rng() - 0.5) * 0.3, rng() * 3.14, null, true);
          }
        }
      }
    }
    // ---- mailboxes on the street corners
    for (let i = 0; i < C.N; i++) for (let j = 0; j < C.N; j++) {
      const cx = VN.roadX(i), cz = VN.roadZ(j);
      for (const sgn of [[1, 1], [-1, -1]]) {
        const x = cx + sgn[0] * (VN.aveHW(i) + 1.4), z = cz + sgn[1] * (C.ROAD_HW + 1.4);
        if (nearStart(x, z)) continue;
        if (W.surface(x, z) === 0) continue;
        addProp("mailbox", x, z, Math.atan2(cx - x, cz - z), null, true);
      }
    }
    // ---- the cafes: tables with chairs in front of the shop signs
    P.umbrellas = [];
    const signs = W.signs;
    for (let i = 0; i < signs.length; i++) {
      const s = signs[i];
      if (s.vert) continue;
      const name = VN.SIGNS[s.idx];
      if (!CAFE[name]) continue;
      const nx = Math.sin(s.rot), nz = Math.cos(s.rot), ax = Math.cos(s.rot), az = -Math.sin(s.rot);
      const nt = Math.max(1, Math.min(3, Math.round(s.w / 3.4)));
      for (let k = 0; k < nt; k++) {
        const off = (k - (nt - 1) / 2) * 1.75;
        const tx = s.x + nx * 1.2 + ax * off, tz = s.z + nz * 1.2 + az * off;
        if (nearStart(tx, tz)) continue;
        const t = addProp("table", tx, tz, s.rot, null, true);
        if (!t) continue;
        const nc = 2 + (rng() < 0.5 ? 1 : 0);
        for (let c = 0; c < nc; c++) {
          const a = s.rot + Math.PI + (c - (nc - 1) / 2) * 1.15 + (rng() - 0.5) * 0.25;
          const cx2 = tx + Math.sin(a) * 0.82, cz2 = tz + Math.cos(a) * 0.82;
          addProp("chair", cx2, cz2, a + Math.PI, CHAIR_COL[Math.floor(rng() * CHAIR_COL.length)], true);
        }
        if (rng() < 0.3) P.umbrellas.push({ x: tx, y: t.y, z: tz, ry: s.rot, c: [0.9, 0.9, 0.92], s: 1.0 });
      }
    }
    // ---- beach chairs beside the umbrellas, facing the sea
    for (let i = 0; i < W.umbrellas.length; i++) {
      const u = W.umbrellas[i];
      const x = u.x + 1.05, z = u.z + 0.85;
      if (groundY(x, z) < C.WATER_Y + 0.2) continue;
      addProp("beachchair", x, z, -Math.PI / 2, CHAIR_COL[Math.floor(rng() * CHAIR_COL.length)], true);
    }
    // the cafe umbrellas stand on top of their table
    for (let i = 0; i < P.umbrellas.length; i++) {
      const u = P.umbrellas[i];
      const p = addProp("umbrella", u.x, u.z, u.ry, u.c, false);
      if (p) p.sc = u.s;
    }
    P.count = P.props.length;
  }

  // ------------------------------------------------------------------ geometry
  // The Blender models when they have arrived, the procedural stand-ins from the scenery, and for the new
  // types a small stand-in of our own so the street is never half empty.
  function fallbackGeo(type) {
    const parts = [];
    const add = (g, col, surf) => parts.push({ g: g, color: col, surf: surf || 2 });
    const bx = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
    const cy = (r, h, x, y, z, s) => new THREE.CylinderGeometry(r, r, h, s || 10).translate(x, y, z);
    if (type === "cone") {
      add(new THREE.ConeGeometry(0.17, 0.60, 10).translate(0, 0.36, 0), [1, 1, 1], 0);
      add(bx(0.34, 0.05, 0.34, 0, 0.025, 0), [0.85, 0.85, 0.85], 2);
    } else if (type === "mailbox") {
      add(bx(0.46, 1.00, 0.44, 0, 0.50, 0), [1, 1, 1], 0);
      add(cy(0.22, 0.26, 0, 1.01, 0, 10), [1, 1, 1], 0);
      add(bx(0.05, 0.28, 0.05, 0.24, 0.98, 0), [0.8, 0.1, 0.1], 2);
    } else if (type === "table") {
      add(cy(0.36, 0.04, 0, 0.72, 0, 12), [1, 1, 1], 0);
      add(cy(0.05, 0.72, 0, 0.36, 0, 8), [0.55, 0.55, 0.58], 2);
      add(cy(0.22, 0.03, 0, 0.03, 0, 10), [0.5, 0.5, 0.52], 2);
    } else if (type === "chair") {
      add(bx(0.42, 0.05, 0.42, 0, 0.43, 0), [1, 1, 1], 0);
      add(bx(0.42, 0.40, 0.05, 0, 0.65, -0.19), [1, 1, 1], 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(bx(0.035, 0.43, 0.035, sx * 0.18, 0.215, sz * 0.18), [0.55, 0.55, 0.58], 2);
    } else if (type === "beachchair") {
      add(bx(0.54, 0.05, 0.78, 0, 0.32, 0.12), [1, 1, 1], 0);
      add(bx(0.54, 0.05, 0.40, 0, 0.50, -0.36), [1, 1, 1], 0);
      add(bx(0.54, 0.30, 0.05, 0, 0.63, -0.54), [1, 1, 1], 0);
      for (const sx of [-1, 1]) add(bx(0.04, 0.30, 0.04, sx * 0.25, 0.15, 0.44), [0.6, 0.6, 0.62], 2);
    } else if (type === "meter") {
      add(cy(0.045, 1.30, 0, 0.65, 0, 8), [1, 1, 1], 0);
      add(bx(0.14, 0.26, 0.10, 0, 1.24, 0), [1, 1, 1], 0);
      add(bx(0.11, 0.08, 0.02, 0, 1.26, 0.055), [0.9, 0.75, 0.2], 2);
    } else if (type === "umbrella") {
      add(new THREE.ConeGeometry(1.15, 0.40, 12).translate(0, 2.14, 0), [1, 1, 1], 5);
      add(cy(0.035, 2.05, 0, 1.02, 0, 6), [0.85, 0.85, 0.88], 2);
    }
    return VN.mergeGeoms(parts);
  }
  function geoFor(type) {
    const m = VN.models && VN.models.props;
    if (m && m[type]) return m[type];
    if (VN.scenery.procProps[type]) return VN.scenery.procProps[type];
    return fallbackGeo(type);
  }

  // ------------------------------------------------------------------ instanced pools
  let _m = null, _q = null, _e = null, _p = null, _s = null;
  function scratch() {
    if (_m) return;
    _m = new THREE.Matrix4(); _q = new THREE.Quaternion(); _e = new THREE.Euler(); _p = new THREE.Vector3(); _s = new THREE.Vector3();
  }
  function ensureCap(pool, n) {
    if (n <= pool.cap) return;
    const cap = Math.max(64, n * 2);
    const g = pool.geo.clone();
    const mesh = new THREE.InstancedMesh(g, pool.mat, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute("aIColor", new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
    mesh.geometry.setAttribute("aIFade", new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2));
    mesh.count = 0; mesh.frustumCulled = false;
    if (pool.mesh) { P.scene.remove(pool.mesh); pool.mesh.geometry.dispose(); }
    P.scene.add(mesh);
    pool.mesh = mesh; pool.cap = cap;
  }
  function tintOf(p) {
    if (p.c) return p.c;
    const s = TYPES[p.type];
    return s.col || [1, 1, 1];
  }
  function footR(type) { return shapeOf(type).r; }
  function yawOf(q) {
    const x = q.x, y = q.y, z = q.z, w = q.w;
    return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
  }
  function writeStatic(pool, slot, p) {
    const col = tintOf(p), sc = p.sc || 1;
    _e.set(0, p.ry, 0); _q.setFromEuler(_e); _p.set(p.x, p.y, p.z); _s.set(sc, sc, sc);
    _m.compose(_p, _q, _s); _m.toArray(pool.mesh.instanceMatrix.array, slot * 16);
    const ca = pool.mesh.geometry.attributes.aIColor.array;
    ca[slot * 3] = col[0]; ca[slot * 3 + 1] = col[1]; ca[slot * 3 + 2] = col[2];
    const fa = pool.mesh.geometry.attributes.aIFade.array;
    fa[slot * 2] = 0; fa[slot * 2 + 1] = p.fade === undefined ? 1 : p.fade;
  }
  function writeBody(pool, slot, b) {
    const col = tintOf(b.p);
    _p.set(b.x, b.y, b.z); _s.set(1, 1, 1); _q.copy(b.q);
    _m.compose(_p, _q, _s); _m.toArray(pool.mesh.instanceMatrix.array, slot * 16);
    const ca = pool.mesh.geometry.attributes.aIColor.array;
    ca[slot * 3] = col[0]; ca[slot * 3 + 1] = col[1]; ca[slot * 3 + 2] = col[2];
    const fa = pool.mesh.geometry.attributes.aIFade.array;
    fa[slot * 2] = 0; fa[slot * 2 + 1] = b.fade;
  }

  // ------------------------------------------------------------------ the contact shadows
  const SHADOW_VERT = VN.GLSL_VERT + [
    "attribute vec3 aIColor;",
    "attribute float aIAlpha;",
    "varying vec3 vCol;",
    "varying float vAlpha;",
    "varying vec2 vLocal;",
    "void main() {",
    "  vLocal = position.xz;",
    "  vCol = aIColor;",
    "  vAlpha = aIAlpha;",
    "  vec4 wp = vnWP(position);",
    "  vWorld = wp.xyz;",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");
  const SHADOW_FRAG = VN.GLSL_FRAG + [
    "varying vec3 vCol;",
    "varying float vAlpha;",
    "varying vec2 vLocal;",
    "void main() {",
    "  float r = length(vLocal) * 2.0;",
    "  float a = (1.0 - smoothstep(0.35, 1.0, r)) * vAlpha;",
    "  if (a < 0.004) discard;",
    "  gl_FragColor = vec4(vCol, a);",
    "}"
  ].join("\n");
  const DEBRIS_VERT = VN.GLSL_VERT + [
    "attribute vec3 aIColor;",
    "attribute float aIAlpha;",
    "varying vec3 vCol;",
    "varying float vAlpha;",
    "void main() {",
    "  vCol = aIColor;",
    "  vAlpha = aIAlpha;",
    "  vec4 wp = vnWP(position);",
    "  vWorld = wp.xyz;",
    "  gl_Position = projectionMatrix * viewMatrix * wp;",
    "}"
  ].join("\n");
  const DEBRIS_FRAG = VN.GLSL_FRAG + [
    "varying vec3 vCol;",
    "varying float vAlpha;",
    "void main() {",
    "  gl_FragColor = vec4(vnFog(vCol, vWorld), vAlpha);",
    "}"
  ].join("\n");

  // ------------------------------------------------------------------ the visible set
  const vis = {}, visB = {};
  function gather() {
    for (let i = 0; i < ORDER.length; i++) { const t = ORDER[i]; if (!vis[t]) vis[t] = []; if (!visB[t]) visB[t] = []; vis[t].length = 0; visB[t].length = 0; }
    const R2 = CULL * CULL;
    const ix0 = Math.floor((camX - CULL) / CELL), ix1 = Math.floor((camX + CULL) / CELL);
    const iz0 = Math.floor((camZ - CULL) / CELL), iz1 = Math.floor((camZ + CULL) / CELL);
    for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
      const list = P.grid.get((ix + 256) * 512 + (iz + 256));
      if (!list) continue;
      for (let i = 0; i < list.length; i++) {
        const p = list[i], dx = p.x - camX, dz = p.z - camZ;
        if (dx * dx + dz * dz > R2) continue;
        vis[p.type].push(p);
      }
    }
    for (let i = 0; i < P.bodies.length; i++) {
      const b = P.bodies[i], dx = b.x - camX, dz = b.z - camZ;
      b.slot = -1; b.sh = -1;
      if (dx * dx + dz * dz > R2) continue;
      visB[b.p.type].push(b);
    }
    // the slots: the static props first, then the bodies that are moving
    let s = 0;
    for (let i = 0; i < ORDER.length; i++) {
      const t = ORDER[i], list = vis[t], bl = visB[t];
      for (let j = 0; j < list.length; j++) { list[j].slot = j; list[j].sh = s++; }
      for (let j = 0; j < bl.length; j++) { bl[j].slot = list.length + j; bl[j].sh = s++; }
    }
  }
  function writeShadow(slot, p, b) {
    const gy = groundY(p.x, p.z);
    let x = p.x, z = p.z, ry = p.ry, a = 0.5;
    if (b) { x = b.x; z = b.z; ry = yawOf(b.q); a = 0.5 * (1 - VN.clamp((b.y - b.halfH - gy) / 2.4, 0, 0.85)); }
    const r = footR(p.type) * 1.5;
    _e.set(0, ry, 0); _q.setFromEuler(_e); _p.set(x, gy + 0.025, z); _s.set(r * 2, 1, r * 2);
    _m.compose(_p, _q, _s); _m.toArray(P.shadow.mesh.instanceMatrix.array, slot * 16);
    const ca = P.shadow.mesh.geometry.attributes.aIColor.array;
    ca[slot * 3] = 0.03; ca[slot * 3 + 1] = 0.05; ca[slot * 3 + 2] = 0.11;
    const fa = P.shadow.mesh.geometry.attributes.aIAlpha.array;
    fa[slot] = a;
  }
  function writeAll() {
    let s = 0;
    for (let i = 0; i < ORDER.length; i++) {
      const t = ORDER[i], pool = P.pools[t], list = vis[t], bl = visB[t];
      ensureCap(pool, list.length + bl.length);
      const mesh = pool.mesh;
      let k = 0;
      for (let j = 0; j < list.length; j++) writeStatic(pool, k++, list[j]);
      for (let j = 0; j < bl.length; j++) writeBody(pool, k++, bl[j]);
      mesh.count = k;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.geometry.attributes.aIColor.needsUpdate = true;
      mesh.geometry.attributes.aIFade.needsUpdate = true;
      for (let j = 0; j < list.length; j++) writeShadow(s++, list[j], null);
      for (let j = 0; j < bl.length; j++) writeShadow(s++, bl[j].p, bl[j]);
    }
    ensureShadow(s);
    P.shadow.mesh.count = s;
    P.shadow.mesh.instanceMatrix.needsUpdate = true;
    P.shadow.mesh.geometry.attributes.aIColor.needsUpdate = true;
    P.shadow.mesh.geometry.attributes.aIAlpha.needsUpdate = true;
  }

  // ------------------------------------------------------------------ rigid bodies
  const CP = new Float64Array(72), RC = new Float64Array(3);
  function rotQ(q, x, y, z, out) {
    const qx = q.x, qy = q.y, qz = q.z, qw = q.w;
    const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    out[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy;
    out[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz;
    out[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx;
  }
  function contactPoints(type, out) {
    const s = TYPES[type];
    let n = 0;
    if (s.shape === "box") {
      const a = s.he[0], h = s.he[1], c = s.he[2];
      for (let i = 0; i < 8; i++) {
        out[n * 3] = (i & 1) ? a : -a; out[n * 3 + 1] = (i & 2) ? h : -h; out[n * 3 + 2] = (i & 4) ? c : -c; n++;
      }
    } else if (s.shape === "cone") {
      for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2;
        out[n * 3] = Math.cos(a) * s.r; out[n * 3 + 1] = -s.h / 2; out[n * 3 + 2] = Math.sin(a) * s.r; n++;
      }
      out[n * 3] = 0; out[n * 3 + 1] = s.h / 2; out[n * 3 + 2] = 0; n++;
    } else {
      for (let k = 0; k < 2; k++) for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2;
        out[n * 3] = Math.cos(a) * s.r * 0.9; out[n * 3 + 1] = (k ? 1 : -1) * s.h / 2; out[n * 3 + 2] = Math.sin(a) * s.r * 0.9; n++;
      }
    }
    return n;
  }
  function makeBody(p) {
    const s = TYPES[p.type];
    const I = inertiaOf(p.type, s.mass);
    const b = {
      p: p, x: p.x, y: p.y + p.halfH, z: p.z,
      q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.ry, 0)),
      vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
      mass: s.mass, invM: 1 / s.mass, I: I, invI: 1 / I,
      r: p.r, halfH: p.halfH, age: 0, fade: 1, sleep: false, sleepT: 0, touch: false, hitCool: 0
    };
    P.bodies.push(b);
    p.body = b;
    gridDel(p);
    return b;
  }
  function stepBody(b, h) {
    b.vy -= 9.81 * h;
    b.vx *= 1 - 0.05 * h; b.vz *= 1 - 0.05 * h;
    b.x += b.vx * h; b.y += b.vy * h; b.z += b.vz * h;
    const q = b.q, qx = q.x, qy = q.y, qz = q.z, qw = q.w, hh = 0.5 * h;
    q.x += hh * (b.wx * qw + b.wy * qz - b.wz * qy);
    q.y += hh * (b.wy * qw + b.wz * qx - b.wx * qz);
    q.z += hh * (b.wz * qw + b.wx * qy - b.wy * qx);
    q.w += hh * (-b.wx * qx - b.wy * qy - b.wz * qz);
    const l = Math.hypot(q.x, q.y, q.z, q.w) || 1;
    q.x /= l; q.y /= l; q.z /= l; q.w /= l;
    const n = contactPoints(b.p.type, CP);
    let touch = false;
    for (let i = 0; i < n; i++) {
      rotQ(q, CP[i * 3], CP[i * 3 + 1], CP[i * 3 + 2], RC);
      const rx = RC[0], ry = RC[1], rz = RC[2];
      const gy = groundY(b.x + rx, b.z + rz);
      const pen = gy - (b.y + ry);
      if (pen <= 0) continue;
      touch = true;
      b.y += pen * 0.6;
      const vcx = b.vx + (b.wy * rz - b.wz * ry);
      const vcy = b.vy + (b.wz * rx - b.wx * rz);
      const vcz = b.vz + (b.wx * ry - b.wy * rx);
      if (vcy >= 0) continue;
      const e = VN.clamp(-vcy / 6, 0, 0.30);
      const effN = b.invM + (rx * rx + rz * rz) * b.invI;
      const j = -(1 + e) * vcy / effN;
      b.vy += j * b.invM;
      b.wx += b.invI * j * -rz * 0.5; b.wz += b.invI * j * rx * 0.5;
      const tl = Math.hypot(vcx, vcz);
      if (tl > 1e-4) {
        const ux = vcx / tl, uz = vcz / tl;
        const c1 = ry * uz, c2 = rz * ux - rx * uz, c3 = -ry * ux;
        const effT = b.invM + (c1 * c1 + c2 * c2 + c3 * c3) * b.invI;
        let jt = -tl / effT;
        if (jt < -0.62 * j) jt = -0.62 * j;
        b.vx += ux * jt * b.invM; b.vz += uz * jt * b.invM;
        b.wx += b.invI * jt * c1; b.wy += b.invI * jt * c2; b.wz += b.invI * jt * c3;
      }
    }
    if (touch) {
      b.vx *= 1 - 1.7 * h; b.vz *= 1 - 1.7 * h;
      b.wx *= 1 - 3.2 * h; b.wy *= 1 - 3.2 * h; b.wz *= 1 - 3.2 * h;
    }
    b.touch = touch;
    if (b.hitCool > 0) b.hitCool -= h;
    const sp2 = Math.hypot(b.vx, b.vy, b.vz);
    if (sp2 > 45) { const k = 45 / sp2; b.vx *= k; b.vy *= k; b.vz *= k; }
    const sw2 = Math.hypot(b.wx, b.wy, b.wz);
    if (sw2 > 18) { const k = 18 / sw2; b.wx *= k; b.wy *= k; b.wz *= k; }
    if (W.collideCircle(b.x, b.z, b.r * 0.85, hit)) {
      b.x = hit.x; b.z = hit.z;
      const vn = b.vx * hit.nx + b.vz * hit.nz;
      if (vn < 0) {
        b.vx -= 1.25 * vn * hit.nx; b.vz -= 1.25 * vn * hit.nz;
        b.vx *= 0.85; b.vz *= 0.85;
        b.wx += hit.nz * -vn * 0.5; b.wz -= hit.nx * -vn * 0.5;
        b.sleep = false; b.sleepT = 0;
      }
    }
    const sp = Math.hypot(b.vx, b.vy, b.vz), sw = Math.hypot(b.wx, b.wy, b.wz);
    if (touch && sp < 0.45 && sw < 1.1) {
      b.sleepT += h;
      if (b.sleepT > 0.3) { b.sleep = true; b.vx = 0; b.vy = 0; b.vz = 0; b.wx = 0; b.wy = 0; b.wz = 0; }
    } else b.sleepT = 0;
  }
  // ------------------------------------------------------------------ the cars hit the props
  const CARS = [];
  function collectCars() {
    CARS.length = 0;
    if (VN.player) CARS.push(VN.player);
    const pc = VN.police && VN.police.cars;
    if (pc) for (let i = 0; i < pc.length; i++) CARS.push(pc[i]);
    const tc = VN.traffic && VN.traffic.cars;
    if (tc) for (let i = 0; i < tc.length; i++) if (tc[i].mode !== "parked") CARS.push(tc[i]);
  }
  function carMass(c) {
    if (c === VN.player) return 1300;
    if (c.siren !== undefined) return 1600;
    if (c.type === "bus") return 8000;
    return 1200;
  }
  let offRoadT = -99;                 // when the player's car was last off the carriageway
  function chaseOffRoad() { return time - offRoadT < 2.5; }
  function propHit(c, p, b, sn, cs, circles, cr) {
    let best = -1, bnx = 0, bnz = 0;
    for (let k = 0; k < circles.length; k++) {
      const ox = c.x + sn * circles[k], oz = c.z + cs * circles[k];
      const ex = p.x - ox, ez = p.z - oz, d2 = ex * ex + ez * ez;
      const rr = cr + p.r;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        if (best < 0 || d < best) { best = d; bnx = ex / d; bnz = ez / d; }
      }
    }
    if (best < 0) return false;
    if (b && b.hitCool > 0) return false;
    // What stands in the road goes flying when any car reaches it. The furniture on the pavement is the
    // player's to smash: a police unit that cuts across the pavement on its way past leaves it alone, unless
    // the chase itself has left the road (the player is on the pavement, or was a moment ago). Then the
    // police crash through it just as the player does.
    if (c !== VN.player) {
      const px = b ? b.x : p.x, pz = b ? b.z : p.z;
      if (W.surface(px, pz) !== 0 && !chaseOffRoad()) return false;
    }
    const pvx = b ? b.vx : 0, pvz = b ? b.vz : 0;
    // vn is the closing speed along the normal that points from the car to the prop
    const vn = (c.vx - pvx) * bnx + (c.vz - pvz) * bnz;
    if (vn < 0.7) return false;
    const speed = vn, s = TYPES[p.type], m = s.mass, mc = carMass(c);
    const j = 1.25 * speed / (1 / m + 1 / mc);
    let dv = j / m;
    if (dv > 26) dv = 26;
    if (!b) { freeSlot(); b = makeBody(p); }
    b.vx += bnx * dv; b.vz += bnz * dv;
    b.vy += VN.clamp(0.15 * speed, 0, 5.0);
    b.wx += -bnz * 0.10 * speed; b.wz += bnx * 0.10 * speed;
    b.sleep = false; b.sleepT = 0; b.hitCool = 0.30;
    const dvc = Math.min(2.0, j / mc);
    c.vx -= bnx * dvc; c.vz -= bnz * dvc;
    const pd = Math.hypot(p.x - VN.player.x, p.z - VN.player.z);
    if (speed > 2.2 && VN.audio.impact) VN.audio.impact(s.mat, speed, pd);
    if (speed > 3.5) {
      if (s.spill) spill(p, b, speed);
      if (s.burst && speed > 8) hydrantBurst(b);
    }
    return true;
  }
  function carContacts() {
    collectCars();
    for (let ci = 0; ci < CARS.length; ci++) {
      const c = CARS[ci];
      if (!c || !c.spec) continue;
      const sn = Math.sin(c.heading), cs = Math.cos(c.heading), circles = c.spec.circles, cr = c.spec.cr;
      const ix0 = Math.floor((c.x - 8) / CELL), ix1 = Math.floor((c.x + 8) / CELL);
      const iz0 = Math.floor((c.z - 8) / CELL), iz1 = Math.floor((c.z + 8) / CELL);
      for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) {
        const list = P.grid.get((ix + 256) * 512 + (iz + 256));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const p = list[i];
          if (TYPES[p.type].solid) continue;
          propHit(c, p, null, sn, cs, circles, cr);
        }
      }
      for (let bi = 0; bi < P.bodies.length; bi++) {
        const b = P.bodies[bi];
        if (Math.abs(b.x - c.x) > 8 || Math.abs(b.z - c.z) > 8) continue;
        propHit(c, b.p, b, sn, cs, circles, cr);
      }
    }
  }
  // ------------------------------------------------------------------ debris and water
  const DEB_MAX = 260, WATER_MAX = 300;
  function spill(p, b, speed) {
    const kind = TYPES[p.type].spill;
    const n = kind === "news" ? 9 : 8;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, sp = 1.2 + Math.random() * speed * 0.3;
      if (P.debris.length >= DEB_MAX) return;
      P.debris.push({
        x: b.x + (Math.random() - 0.5) * 0.3, y: b.y + (Math.random() - 0.5) * 0.4, z: b.z + (Math.random() - 0.5) * 0.3,
        vx: Math.cos(a) * sp, vy: 1.5 + Math.random() * 3.2, vz: Math.sin(a) * sp,
        rx: Math.random() * 6.28, ry: Math.random() * 6.28, rz: Math.random() * 6.28,
        wx: (Math.random() - 0.5) * 10, wy: (Math.random() - 0.5) * 10, wz: (Math.random() - 0.5) * 10,
        s: kind === "news" ? 0.36 : 0.15, life: 13 + Math.random() * 9, age: 0, alpha: 1,
        flutter: kind === "news" ? 1 : 0, ph: Math.random() * 6.283,
        col: kind === "news" ? [0.84, 0.83, 0.78] : (Math.random() < 0.5 ? [0.90, 0.88, 0.82] : [0.50, 0.54, 0.58])
      });
    }
  }
  function hydrantBurst(b) {
    if (b.burst) return;
    b.burst = 1;
    P.jets.push({ b: b, x: b.x, y: b.y + b.halfH * 0.55, z: b.z, t: 0, dur: 5 + Math.random() * 3, acc: 0 });
  }
  function splash(x, y, z) {
    for (let i = 0; i < 3; i++) {
      if (P.water.length >= WATER_MAX) return;
      const a = Math.random() * 6.283, sp = 1.1 + Math.random() * 2.6;
      P.water.push({ x: x, y: y + 0.05, z: z, vx: Math.cos(a) * sp, vy: 0.9 + Math.random() * 1.7, vz: Math.sin(a) * sp,
        s: 0.08 + Math.random() * 0.09, life: 0.3 + Math.random() * 0.35, age: 0, alpha: 1, rx: 0, ry: a, rz: 0 });
    }
  }
  function updateDebris(dt) {
    const list = P.debris;
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i];
      d.age += dt;
      if (d.age >= d.life) { list.splice(i, 1); continue; }
      if (d.flutter) {
        d.vy -= 9.81 * 0.16 * dt;
        d.vx += Math.sin(d.age * 5.1 + d.ph) * 2.4 * dt;
        d.vz += Math.cos(d.age * 4.3 + d.ph) * 2.4 * dt;
        d.vx *= 1 - 1.7 * dt; d.vz *= 1 - 1.7 * dt;
      } else d.vy -= 9.81 * dt;
      d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
      d.rx += d.wx * dt; d.ry += d.wy * dt; d.rz += d.wz * dt;
      const gy = groundY(d.x, d.z) + 0.02;
      if (d.y < gy) {
        d.y = gy;
        if (d.vy < 0) d.vy = -d.vy * 0.22;
        d.vx *= 0.72; d.vz *= 0.72;
        d.wx *= 0.55; d.wy *= 0.55; d.wz *= 0.55;
        if (d.flutter) d.vy = Math.abs(d.vy) + 0.5;
      }
      d.alpha = VN.clamp((d.life - d.age) / 2.5, 0, 1);
    }
  }
  function updateWater(dt) {
    const list = P.water;
    for (let i = list.length - 1; i >= 0; i--) {
      const w = list[i];
      w.age += dt;
      if (w.age >= w.life) { list.splice(i, 1); continue; }
      w.vy -= 9.81 * dt;
      w.x += w.vx * dt; w.y += w.vy * dt; w.z += w.vz * dt;
      const gy = groundY(w.x, w.z);
      if (w.y <= gy) { splash(w.x, gy, w.z); list.splice(i, 1); continue; }
      w.alpha = VN.clamp((w.life - w.age) * 2.5, 0, 1);
    }
  }
  function updateJets(dt) {
    for (let i = P.jets.length - 1; i >= 0; i--) {
      const j = P.jets[i];
      j.t += dt;
      if (j.b) { j.x = j.b.x; j.z = j.b.z; j.y = j.b.y + j.b.halfH * 0.55; }
      if (j.t > j.dur) { P.jets.splice(i, 1); continue; }
      j.acc += dt * 65;
      while (j.acc >= 1) {
        j.acc -= 1;
        if (P.water.length >= WATER_MAX) break;
        const a = Math.random() * 6.283, sp = 0.4 + Math.random() * 1.5;
        P.water.push({ x: j.x + (Math.random() - 0.5) * 0.12, y: j.y, z: j.z + (Math.random() - 0.5) * 0.12,
          vx: Math.cos(a) * sp, vy: 6.5 + Math.random() * 3.5, vz: Math.sin(a) * sp,
          s: 0.10 + Math.random() * 0.13, life: 1.3 + Math.random() * 1.2, age: 0, alpha: 1, rx: 0, ry: Math.random() * 6.28, rz: 0 });
      }
    }
  }
  // ------------------------------------------------------------------ build
  function ensureShadow(n) {
    if (n <= P.shadow.cap) return;
    const cap = Math.max(64, n * 2);
    const old = P.shadow.mesh;
    const g = P.shadow.geo.clone();
    g.setAttribute("aIColor", new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3));
    g.setAttribute("aIAlpha", new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
    const mesh = new THREE.InstancedMesh(g, old.material, cap);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.count = 0; mesh.frustumCulled = false;
    mesh.layers.set(1); mesh.renderOrder = 2;
    P.scene.remove(old); old.geometry.dispose();
    P.scene.add(mesh);
    P.shadow.mesh = mesh; P.shadow.cap = cap; P.shadow.geo = g;
  }
  P.build = function (scene) {
    THREE = VN.THREE;
    scratch();
    P.scene = scene;
    buildPlacement();
    const propMat = VN.scenery.propMat(FADE, true);
    for (let i = 0; i < ORDER.length; i++) {
      const t = ORDER[i];
      const pool = { type: t, geo: geoFor(t), mat: propMat, cap: 0, mesh: null };
      P.pools[t] = pool;
      ensureCap(pool, 64);
    }
    // the contact shadows: one soft disc under every prop
    const shadowMat = VN.mat({ vert: SHADOW_VERT, frag: SHADOW_FRAG, transparent: true, depthWrite: false, polygonOffset: 1 });
    const quad = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const sg = quad.clone();
    sg.setAttribute("aIColor", new THREE.InstancedBufferAttribute(new Float32Array(64 * 3).fill(1), 3));
    sg.setAttribute("aIAlpha", new THREE.InstancedBufferAttribute(new Float32Array(64), 1));
    const shMesh = new THREE.InstancedMesh(sg, shadowMat, 64);
    shMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shMesh.count = 0; shMesh.frustumCulled = false;
    shMesh.layers.set(1); shMesh.renderOrder = 2;
    scene.add(shMesh);
    P.shadow = { mesh: shMesh, cap: 64, geo: sg };
    // the debris and the water
    const debrisMat = VN.mat({ vert: DEBRIS_VERT, frag: DEBRIS_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const waterMat = VN.mat({ vert: DEBRIS_VERT, frag: DEBRIS_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const dg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    dg.setAttribute("aIColor", new THREE.InstancedBufferAttribute(new Float32Array(DEB_MAX * 3).fill(1), 3));
    dg.setAttribute("aIAlpha", new THREE.InstancedBufferAttribute(new Float32Array(DEB_MAX), 1));
    const dMesh = new THREE.InstancedMesh(dg, debrisMat, DEB_MAX);
    dMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    dMesh.count = 0; dMesh.frustumCulled = false;
    scene.add(dMesh);
    P.debrisMesh = dMesh;
    const wg = new THREE.PlaneGeometry(1, 1);
    wg.setAttribute("aIColor", new THREE.InstancedBufferAttribute(new Float32Array(WATER_MAX * 3).fill(1), 3));
    wg.setAttribute("aIAlpha", new THREE.InstancedBufferAttribute(new Float32Array(WATER_MAX), 1));
    const wMesh = new THREE.InstancedMesh(wg, waterMat, WATER_MAX);
    wMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    wMesh.count = 0; wMesh.frustumCulled = false;
    scene.add(wMesh);
    P.waterMesh = wMesh;
    needGather = true;
    P.ready = true;
  };

  // ------------------------------------------------------------------ the life of a knocked prop
  function retire(index, b, wet) {
    const p = b.p;
    P.bodies.splice(index, 1);
    p.body = null;
    p.pending = true;
    P.pendingProps.push(p);
    if (wet) {
      for (let k = 0; k < 10; k++) {
        if (P.water.length >= WATER_MAX) break;
        const a = Math.random() * 6.283, sp = 0.8 + Math.random() * 2.2;
        P.water.push({ x: b.x, y: C.WATER_Y + 0.1, z: b.z, vx: Math.cos(a) * sp, vy: 1.5 + Math.random() * 2.4, vz: Math.sin(a) * sp,
          s: 0.12 + Math.random() * 0.14, life: 0.6 + Math.random() * 0.5, age: 0, alpha: 1, rx: 0, ry: Math.random() * 6.28, rz: 0 });
      }
    }
    needGather = true;
  }
  // When the number of active bodies is at the cap, the oldest sleeping one goes back home first.
  function freeSlot() {
    if (P.bodies.length < CAP) return;
    let best = -1, bestAge = -1;
    for (let i = 0; i < P.bodies.length; i++) {
      const b = P.bodies[i];
      if (!b.sleep) continue;
      if (b.age > bestAge) { bestAge = b.age; best = i; }
    }
    if (best < 0) {
      best = 0;
      for (let i = 1; i < P.bodies.length; i++) if (P.bodies[i].age > P.bodies[best].age) best = i;
    }
    retire(best, P.bodies[best], false);
  }
  // A prop goes back to its home spot, but only when nobody can see it happen.
  function respawn() {
    const list = P.pendingProps;
    for (let i = list.length - 1; i >= 0; i--) {
      const p = list[i];
      const dx = p.x - camX, dz = p.z - camZ;
      if (dx * dx + dz * dz < 9025) continue;
      let near = false;
      for (let k = 0; k < CARS.length; k++) {
        const c = CARS[k];
        if (!c) continue;
        const ex = c.x - p.x, ez = c.z - p.z;
        if (ex * ex + ez * ez < 400) { near = true; break; }
      }
      if (near) continue;
      p.pending = false;
      p.fade = 1;
      p.y = groundY(p.x, p.z);
      gridAdd(p);
      list.splice(i, 1);
      needGather = true;
    }
  }
  function physicsStep(h) {
    for (let i = P.bodies.length - 1; i >= 0; i--) {
      const b = P.bodies[i];
      if (!b.sleep) stepBody(b, h);
      b.age += h;
      if (b.age > 20) {
        b.fade = VN.clamp(1 - (b.age - 20) / 1.2, 0, 1);
        if (b.fade <= 0) { retire(i, b, false); continue; }
      }
      if (groundY(b.x, b.z) < C.WATER_Y + 0.05) { retire(i, b, true); continue; }
    }
    // body against body
    for (let i = 0; i < P.bodies.length; i++) {
      const A = P.bodies[i];
      for (let j = i + 1; j < P.bodies.length; j++) {
        const B = P.bodies[j];
        const dx = B.x - A.x, dz = B.z - A.z, rr = A.r + B.r;
        if (dx * dx + dz * dz > rr * rr) continue;
        const d = Math.hypot(dx, dz) || 1e-4;
        const nx = dx / d, nz = dz / d, pen = rr - d;
        A.x -= nx * pen * 0.5; A.z -= nz * pen * 0.5;
        B.x += nx * pen * 0.5; B.z += nz * pen * 0.5;
        const vn = (B.vx - A.vx) * nx + (B.vz - A.vz) * nz;
        if (vn >= 0) continue;
        const jimp = -1.25 * vn / (A.invM + B.invM);
        A.vx -= nx * jimp * A.invM; A.vz -= nz * jimp * A.invM;
        B.vx += nx * jimp * B.invM; B.vz += nz * jimp * B.invM;
        A.sleep = false; B.sleep = false; A.sleepT = 0; B.sleepT = 0;
      }
    }
  }
  function writeParticles() {
    const dm = P.debrisMesh, wm = P.waterMesh;
    let k = 0;
    for (let i = 0; i < P.debris.length; i++) {
      const d = P.debris[i];
      _e.set(d.rx, d.ry, d.rz); _q.setFromEuler(_e); _p.set(d.x, d.y, d.z); _s.set(d.s, d.s, d.s);
      _m.compose(_p, _q, _s); _m.toArray(dm.instanceMatrix.array, k * 16);
      const ca = dm.geometry.attributes.aIColor.array;
      ca[k * 3] = d.col[0]; ca[k * 3 + 1] = d.col[1]; ca[k * 3 + 2] = d.col[2];
      dm.geometry.attributes.aIAlpha.array[k] = d.alpha;
      k++;
    }
    dm.count = k;
    dm.instanceMatrix.needsUpdate = true;
    dm.geometry.attributes.aIColor.needsUpdate = true;
    dm.geometry.attributes.aIAlpha.needsUpdate = true;
    k = 0;
    for (let i = 0; i < P.water.length; i++) {
      const w = P.water[i];
      _e.set(w.rx || 0, w.ry || 0, w.rz || 0); _q.setFromEuler(_e); _p.set(w.x, w.y, w.z); _s.set(w.s, w.s, w.s);
      _m.compose(_p, _q, _s); _m.toArray(wm.instanceMatrix.array, k * 16);
      const ca = wm.geometry.attributes.aIColor.array;
      ca[k * 3] = 0.70; ca[k * 3 + 1] = 0.86; ca[k * 3 + 2] = 1.0;
      wm.geometry.attributes.aIAlpha.array[k] = w.alpha * 0.85;
      k++;
    }
    wm.count = k;
    wm.instanceMatrix.needsUpdate = true;
    wm.geometry.attributes.aIColor.needsUpdate = true;
    wm.geometry.attributes.aIAlpha.needsUpdate = true;
  }

  // ------------------------------------------------------------------ the frame
  P.update = function (dt) {
    if (!P.ready) return;
    dt = Math.min(dt, 0.06);
    time += dt;
    const pl = VN.player;
    if (!pl) return;
    if (W.surface(pl.x, pl.z) !== 0) offRoadT = time;      // the chase has left the road: the police may smash what stands there too
    camX = pl.x; camZ = pl.z;
    acc += dt;
    let steps = 0;
    while (acc >= H && steps < 6) { physicsStep(H); acc -= H; steps++; }
    if (acc > 0.3) acc = 0;
    carContacts();
    respawn();
    updateDebris(dt); updateWater(dt); updateJets(dt);
    if (Math.abs(camX - lastX) > 6 || Math.abs(camZ - lastZ) > 6 || needGather) {
      lastX = camX; lastZ = camZ; needGather = false;
      gather(); writeAll();
    } else {
      for (let i = 0; i < P.bodies.length; i++) {
        const b = P.bodies[i];
        if (b.slot < 0) continue;
        if (b.sleep && b.fade >= 1) continue;
        const pool = P.pools[b.p.type];
        writeBody(pool, b.slot, b);
        writeShadow(b.sh, b.p, b);
        pool.mesh.instanceMatrix.needsUpdate = true;
        pool.mesh.geometry.attributes.aIColor.needsUpdate = true;
        pool.mesh.geometry.attributes.aIFade.needsUpdate = true;
        P.shadow.mesh.instanceMatrix.needsUpdate = true;
        P.shadow.mesh.geometry.attributes.aIAlpha.needsUpdate = true;
      }
    }
    writeParticles();
    let wl = 0, wd = 1e9;
    for (let i = 0; i < P.jets.length; i++) {
      const j = P.jets[i], d = Math.hypot(j.x - camX, j.z - camZ);
      if (d < wd) { wd = d; wl = 1; }
    }
    if (VN.audio.water) VN.audio.water(wl, wd);
  };

  // The Blender models arrive after the city has been built: the instanced pools swap their stand-ins for them.
  P.useModels = function (geo) {
    if (!geo) return;
    for (let i = 0; i < ORDER.length; i++) {
      const t = ORDER[i], g = geo[t], pool = P.pools[t];
      if (!g || !pool) continue;
      pool.geo = g;
      const mesh = pool.mesh;
      const ng = g.clone();
      for (const k in mesh.geometry.attributes) if (mesh.geometry.attributes[k].isInstancedBufferAttribute) ng.setAttribute(k, mesh.geometry.attributes[k]);
      mesh.geometry = ng;
      mesh.boundingSphere = null;
    }
    needGather = true;
  };
})(window.VN = window.VN || {});