(function (VN) {
  'use strict';
  const F = VN.GLSL_FRAG, V = VN.GLSL_VERT, W = VN.world;
  let THREE;
  // Scratch objects; created by tmp() once Three.js has been imported.
  let _m = null, _q = null, _p = null, _s = null, _e = null;
  function tmp() {
    if (_m) return;
    THREE = VN.THREE;
    _m = new THREE.Matrix4(); _q = new THREE.Quaternion(); _p = new THREE.Vector3(); _s = new THREE.Vector3(); _e = new THREE.Euler();
  }
  const _hit = { hit: false, x: 0, z: 0, nx: 0, nz: 0, depth: 0 };

  // ------------------------------------------------------------------ mesh helpers
  // Appends a triangle, flipping it when needed so its face normal agrees with the vertex normals.
  function tri(out, a, b, c, na, nb, nc) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * (na[0] + nb[0] + nc[0]) + fy * (na[1] + nb[1] + nc[1]) + fz * (na[2] + nb[2] + nc[2]) < 0) { const t = b; b = c; c = t; const tn = nb; nb = nc; nc = tn; }
    out.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    out.n.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
  }
  function geomFrom(out) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out.p), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(out.n), 3));
    return g;
  }
  // Surface of revolution about the x axis. profile: [[radius, x], ...]; the normal points to the
  // left of the direction of travel, so a profile that runs from -x to +x over the outside faces outward.
  function lathe(profile, seg) {
    const out = { p: [], n: [] }, m = profile.length, pn = [];
    for (let i = 0; i < m; i++) {
      const a = profile[Math.max(i - 1, 0)], b = profile[Math.min(i + 1, m - 1)];
      const dx = b[1] - a[1], dr = b[0] - a[0], l = Math.hypot(dx, dr) || 1;
      pn.push([-dr / l, dx / l]);
    }
    for (let i = 0; i < m - 1; i++) {
      const r0 = profile[i][0], x0 = profile[i][1], r1 = profile[i + 1][0], x1 = profile[i + 1][1], n0 = pn[i], n1 = pn[i + 1];
      for (let s = 0; s < seg; s++) {
        const a0 = s / seg * 6.2832, a1 = (s + 1) / seg * 6.2832, c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const A = [x0, r0 * c0, r0 * s0], B = [x1, r1 * c0, r1 * s0], C = [x1, r1 * c1, r1 * s1], D = [x0, r0 * c1, r0 * s1];
        const NA = [n0[0], n0[1] * c0, n0[1] * s0], NB = [n1[0], n1[1] * c0, n1[1] * s0], NC = [n1[0], n1[1] * c1, n1[1] * s1], ND = [n0[0], n0[1] * c1, n0[1] * s1];
        tri(out, A, B, C, NA, NB, NC); tri(out, A, C, D, NA, NC, ND);
      }
    }
    return geomFrom(out);
  }
  function box(w, h, d, x, y, z, rx) {
    const g = new THREE.BoxGeometry(w, h, d);
    if (rx) g.rotateX(rx);
    g.translate(x, y, z);
    return g;
  }
  // A side profile ([z forward, y up] points) extruded across the car width with a chamfer.
  function profile(pts, width, bevel) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const depth = width - 2 * bevel;
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 2, steps: 1, curveSegments: 1 });
    g.rotateY(-Math.PI / 2);
    g.translate(depth / 2, 0, 0);
    return g;
  }
  function cyl(r, len, x, y, z, seg) {
    return new THREE.CylinderGeometry(r, r, len, seg || 10).rotateX(Math.PI / 2).translate(x, y, z);
  }

  // ------------------------------------------------------------------ body shapes
  // Every car body is a lofted shell. keys: [z, floorY, halfWidth, beltY, roofY, roofHalfWidth, shoulderInset, subSteps]
  // from the nose (+z) to the tail (-z); zones name what the surface is between two keys.
  const GLASS = [0.02, 0.03, 0.05], DARK = [0.025, 0.025, 0.03], WHITE = [1, 1, 1], CHROME = [0.78, 0.80, 0.85];
  const SPECS = {
    sports: {
      len: 4.5, width: 1.96, wheelR: 0.34, wheelW: 0.30, wheels: [1.38, -1.36], track: 0.86, circles: [1.27, 0.635, 0, -0.635, -1.27], cr: 0.98,
      kind: 0, belt: 0.70, hinge: [0.551, 1.50], spokes: 5, head: [0.62, 0.50, 2.20], tail: [0.62, 0.72, -2.27], roof: [0, 1.20, -0.25], lightY: 0.6,
      keys: [
        [2.25, 0.30, 0.62, 0.40, 0.43, 0.50, 0.06, 1], [2.05, 0.26, 0.84, 0.45, 0.49, 0.70, 0.08, 2], [1.40, 0.20, 0.95, 0.55, 0.61, 0.80, 0.09, 2],
        [0.80, 0.20, 0.97, 0.64, 0.70, 0.80, 0.10, 3], [0.00, 0.20, 0.98, 0.72, 1.10, 0.60, 0.12, 2], [-0.50, 0.20, 0.98, 0.76, 1.13, 0.60, 0.12, 3],
        [-1.30, 0.20, 0.98, 0.82, 0.93, 0.74, 0.10, 3], [-2.00, 0.24, 0.96, 0.84, 0.89, 0.82, 0.08, 1], [-2.25, 0.32, 0.90, 0.82, 0.86, 0.78, 0.08, 1]
      ],
      zones: ['hood', 'hood', 'hood', 'ws', 'roof', 'rw', 'deck', 'deck'], sideRW: false
    },
    sedan: {
      len: 4.6, width: 1.86, wheelR: 0.33, wheelW: 0.26, wheels: [1.42, -1.38], track: 0.82, circles: [1.37, 0.685, 0, -0.685, -1.37], cr: 0.93,
      kind: 1, belt: 0.86, spokes: 6, head: [0.62, 0.64, 2.27], tail: [0.64, 0.74, -2.28], roof: [0, 1.44, -0.2], lightY: 0.66,
      keys: [
        [2.30, 0.34, 0.74, 0.56, 0.62, 0.60, 0.06, 1], [2.10, 0.28, 0.88, 0.64, 0.72, 0.74, 0.08, 2], [1.20, 0.24, 0.92, 0.80, 0.86, 0.78, 0.09, 2],
        [0.45, 0.24, 0.93, 0.86, 1.40, 0.60, 0.13, 3], [-0.85, 0.24, 0.93, 0.88, 1.42, 0.60, 0.13, 2], [-1.55, 0.24, 0.92, 0.88, 0.96, 0.76, 0.09, 2],
        [-2.10, 0.28, 0.90, 0.86, 0.91, 0.78, 0.08, 1], [-2.30, 0.34, 0.84, 0.82, 0.86, 0.72, 0.08, 1]
      ],
      zones: ['hood', 'hood', 'ws', 'roof', 'rw', 'deck', 'deck'], pillar: [3, [1]]
    },
    hatch: {
      len: 3.9, width: 1.78, wheelR: 0.31, wheelW: 0.24, wheels: [1.20, -1.22], track: 0.78, circles: [1.06, 0.53, 0, -0.53, -1.06], cr: 0.89,
      kind: 2, belt: 0.86, spokes: 6, head: [0.60, 0.68, 1.92], tail: [0.62, 0.80, -1.93], roof: [0, 1.43, -0.35], lightY: 0.7,
      keys: [
        [1.95, 0.34, 0.72, 0.56, 0.62, 0.58, 0.06, 1], [1.75, 0.28, 0.85, 0.66, 0.74, 0.72, 0.08, 2], [1.05, 0.24, 0.88, 0.80, 0.86, 0.75, 0.09, 2],
        [0.40, 0.24, 0.89, 0.86, 1.40, 0.62, 0.12, 3], [-1.05, 0.24, 0.89, 0.88, 1.42, 0.62, 0.12, 2], [-1.75, 0.26, 0.88, 0.88, 1.00, 0.70, 0.10, 1],
        [-1.95, 0.32, 0.84, 0.84, 0.92, 0.68, 0.09, 1]
      ],
      zones: ['hood', 'hood', 'ws', 'roof', 'rw', 'deck'], pillar: [3, [1]]
    },
    pickup: {
      len: 5.0, width: 1.96, wheelR: 0.39, wheelW: 0.28, wheels: [1.55, -1.55], track: 0.86, circles: [1.52, 0.76, 0, -0.76, -1.52], cr: 0.98,
      kind: 3, belt: 1.0, spokes: 6, head: [0.68, 0.78, 2.47], tail: [0.80, 0.86, -2.48], roof: [0, 1.65, 0.5], lightY: 0.8,
      keys: [
        [2.50, 0.44, 0.80, 0.70, 0.76, 0.66, 0.06, 1], [2.30, 0.36, 0.93, 0.80, 0.88, 0.80, 0.08, 2], [1.55, 0.32, 0.97, 0.94, 1.00, 0.84, 0.09, 2],
        [0.95, 0.32, 0.98, 0.98, 1.62, 0.72, 0.12, 2], [0.05, 0.32, 0.98, 1.00, 1.64, 0.72, 0.12, 1], [-0.05, 0.32, 0.98, 1.00, 1.02, 0.86, 0.09, 4],
        [-2.30, 0.32, 0.98, 1.00, 1.02, 0.86, 0.09, 1], [-2.50, 0.40, 0.94, 0.96, 0.98, 0.82, 0.08, 1]
      ],
      zones: ['hood', 'hood', 'ws', 'roof', 'rw', 'deck', 'deck']
    },
    van: {
      len: 4.9, width: 1.96, wheelR: 0.36, wheelW: 0.26, wheels: [1.50, -1.45], track: 0.86, circles: [1.47, 0.735, 0, -0.735, -1.47], cr: 0.98,
      kind: 4, belt: 1.18, spokes: 6, head: [0.66, 0.84, 2.42], tail: [0.80, 1.0, -2.43], roof: [0, 1.9, 0], lightY: 0.86,
      keys: [
        [2.45, 0.42, 0.80, 0.78, 0.84, 0.68, 0.06, 1], [2.25, 0.34, 0.94, 0.92, 1.00, 0.82, 0.08, 2], [1.70, 0.30, 0.98, 1.10, 1.30, 0.84, 0.10, 2],
        [1.05, 0.30, 0.98, 1.18, 1.88, 0.84, 0.10, 2], [0.15, 0.30, 0.98, 1.18, 1.90, 0.84, 0.10, 4], [-2.25, 0.30, 0.98, 1.18, 1.90, 0.84, 0.10, 1],
        [-2.45, 0.38, 0.94, 1.14, 1.84, 0.80, 0.09, 1]
      ],
      zones: ['hood', 'hood', 'ws', 'roof', 'roof', 'deck'], side: [1.2, 0.2]
    },
    bus: {
      len: 9.6, width: 2.42, wheelR: 0.46, wheelW: 0.32, wheels: [3.1, -2.9], track: 1.04, circles: [3.6, 2.7, 1.8, 0.9, 0, -0.9, -1.8, -2.7, -3.6], cr: 1.2,
      kind: 5, belt: 1.2, spokes: 8, head: [0.85, 0.85, 4.77], tail: [0.92, 1.1, -4.78], roof: [0, 2.95, 0], lightY: 0.88,
      keys: [
        [4.80, 0.50, 1.10, 1.10, 2.70, 1.00, 0.04, 1], [4.60, 0.40, 1.19, 1.16, 2.90, 1.08, 0.05, 1], [4.20, 0.36, 1.21, 1.20, 2.95, 1.10, 0.05, 8],
        [-4.55, 0.36, 1.21, 1.20, 2.95, 1.10, 0.05, 1], [-4.80, 0.46, 1.15, 1.16, 2.85, 1.04, 0.05, 1]
      ],
      zones: ['roof', 'roof', 'roof', 'deck']
    }
  };
  SPECS.police = SPECS.sedan;
  SPECS.taxi = SPECS.sedan;
  // Two more body styles for the traffic; their Blender models are built to these numbers.
  SPECS.coupe = {
    len: 4.5, width: 1.84, wheelR: 0.33, wheelW: 0.26, wheels: [1.40, -1.34], track: 0.81, circles: [1.33, 0.665, 0, -0.665, -1.33], cr: 0.92,
    kind: 1, belt: 0.84, spokes: 5, head: [0.62, 0.62, 2.22], tail: [0.64, 0.72, -2.23], roof: [0, 1.34, -0.35], lightY: 0.64,
    keys: [
      [2.25, 0.34, 0.74, 0.54, 0.60, 0.60, 0.06, 1], [2.05, 0.28, 0.87, 0.62, 0.70, 0.74, 0.08, 2], [1.05, 0.24, 0.91, 0.78, 0.84, 0.77, 0.09, 2],
      [0.25, 0.24, 0.92, 0.84, 1.31, 0.58, 0.13, 3], [-0.75, 0.24, 0.92, 0.86, 1.33, 0.58, 0.13, 2], [-1.45, 0.24, 0.91, 0.86, 0.94, 0.74, 0.09, 2],
      [-2.05, 0.28, 0.89, 0.84, 0.89, 0.76, 0.08, 1], [-2.25, 0.34, 0.83, 0.80, 0.84, 0.70, 0.08, 1]
    ],
    zones: ['hood', 'hood', 'ws', 'roof', 'rw', 'deck', 'deck'], pillar: [3, [1]]
  };
  SPECS.wagon = {
    len: 4.95, width: 1.88, wheelR: 0.34, wheelW: 0.26, wheels: [1.46, -1.46], track: 0.83, circles: [1.5, 0.75, 0, -0.75, -1.5], cr: 0.94,
    kind: 1, belt: 0.87, spokes: 6, head: [0.63, 0.65, 2.44], tail: [0.66, 0.78, -2.45], roof: [0, 1.47, -0.6], lightY: 0.67,
    keys: [
      [2.47, 0.35, 0.75, 0.57, 0.63, 0.61, 0.06, 1], [2.27, 0.29, 0.89, 0.65, 0.73, 0.75, 0.08, 2], [1.30, 0.25, 0.93, 0.81, 0.87, 0.79, 0.09, 2],
      [0.50, 0.25, 0.94, 0.87, 1.43, 0.61, 0.13, 3], [-1.90, 0.25, 0.94, 0.88, 1.45, 0.61, 0.13, 2], [-2.35, 0.27, 0.93, 0.88, 1.38, 0.63, 0.12, 1],
      [-2.47, 0.34, 0.88, 0.85, 0.92, 0.72, 0.08, 1]
    ],
    zones: ['hood', 'hood', 'ws', 'roof', 'roof', 'deck'], pillar: [3, [1]]
  };
  SPECS.unmarked = SPECS.sedan;                       // the unmarked chase car: a dark civilian sedan
  // The police SUV: its own footprint (the Blender model is built to these numbers).
  SPECS.police_suv = {
    len: 4.9, width: 1.96, wheelR: 0.38, wheelW: 0.28, wheels: [1.45, -1.45], track: 0.86, circles: [1.50, 0.75, 0, -0.75, -1.50], cr: 0.98,
    kind: 1, belt: 1.06, spokes: 6, head: [0.70, 0.86, 2.42], tail: [0.72, 0.95, -2.43], roof: [0, 1.78, -0.2], lightY: 0.86,
    keys: [
      [2.45, 0.42, 0.84, 0.80, 0.88, 0.70, 0.06, 1], [2.25, 0.36, 0.95, 0.92, 1.02, 0.82, 0.08, 2], [1.35, 0.32, 0.98, 1.04, 1.10, 0.84, 0.09, 2],
      [0.75, 0.32, 0.98, 1.06, 1.74, 0.66, 0.12, 3], [-1.45, 0.32, 0.98, 1.06, 1.76, 0.66, 0.12, 2], [-2.15, 0.36, 0.96, 1.04, 1.20, 0.78, 0.09, 2],
      [-2.45, 0.44, 0.92, 1.00, 1.08, 0.74, 0.08, 1]
    ],
    zones: ['hood', 'hood', 'ws', 'roof', 'rw', 'deck', 'deck'], pillar: [3, [1]]
  };
  // The cabriolet: the sedan's footprint, a little shorter, with the axles and lamps where the Blender model has them.
  SPECS.convertible = Object.assign({}, SPECS.sedan, { len: 4.5, width: 1.85, wheels: [1.38, -1.34], head: [0.40, 0.55, 2.26], tail: [0.45, 0.655, -2.26], lightY: 0.55, roof: [0, 1.32, 0.7] });

  // Cross-section of the right half of a body: a polyline with rounded corners, from the bottom
  // centre up over the top to the roof centre. Always 21 points so every station lines up.
  const SEG = [[0, 1], [2, 1], [1, 2], [2, 1], [1, 2], [2, 1], [1, 3]];   // [fillet steps, straight steps] per segment
  const RAD = [0, 0.10, 0.05, 0.06, 0.05, 0.05, 0.07, 0];
  function halfRing(C) {
    const n = C.length, out = [], dir = [], len = [], tan = [];
    for (let k = 0; k < n - 1; k++) {
      const dx = C[k + 1][0] - C[k][0], dy = C[k + 1][1] - C[k][1], l = Math.hypot(dx, dy) || 1e-6;
      dir.push([dx / l, dy / l]); len.push(l);
    }
    for (let k = 1; k < n - 1; k++) tan[k] = Math.min(RAD[k], 0.45 * len[k - 1], 0.45 * len[k]);
    for (let k = 0; k < n - 1; k++) {
      const f = SEG[k][0], s = SEG[k][1];
      let bx, by;
      if (k === 0) { out.push([C[0][0], C[0][1]]); bx = C[0][0]; by = C[0][1]; }
      else {
        const t = tan[k], d0 = dir[k - 1], d1 = dir[k];
        const ax = C[k][0] - d0[0] * t, ay = C[k][1] - d0[1] * t;
        bx = C[k][0] + d1[0] * t; by = C[k][1] + d1[1] * t;
        for (let q = 0; q <= f; q++) {
          const u = q / f, w = 1 - u;
          out.push([w * w * ax + 2 * w * u * C[k][0] + u * u * bx, w * w * ay + 2 * w * u * C[k][1] + u * u * by]);
        }
      }
      let ex, ey;
      if (k < n - 2) { const t = tan[k + 1]; ex = C[k + 1][0] - dir[k][0] * t; ey = C[k + 1][1] - dir[k][1] * t; }
      else { ex = C[n - 1][0]; ey = C[n - 1][1]; }
      for (let q = 1; q < s; q++) out.push([bx + (ex - bx) * q / s, by + (ey - by) * q / s]);
      if (k === n - 2) out.push([ex, ey]);
    }
    return out;
  }
  function stations(spec) {
    const zs = [], ki = [], si = [], K = spec.keys;
    for (let k = 0; k < K.length - 1; k++) {
      const n = K[k][7];
      for (let q = 0; q < n; q++) { zs.push(K[k][0] + (K[k + 1][0] - K[k][0]) * q / n); ki.push(k); si.push(q); }
    }
    const last = K.length - 1;
    zs.push(K[last][0]); ki.push(last - 1); si.push(K[last - 1][7]);
    return { zs, ki, si };
  }
  function pick(n, step) {
    const a = [];
    for (let i = 0; i < n; i += step) a.push(i);
    if (a[a.length - 1] !== n - 1) a.push(n - 1);
    return a;
  }

  function loftParts(spec, lod) {
    const st = stations(spec), zs = st.zs, K = spec.keys, M = 40;
    const P = [], cen = [];
    for (let i = 0; i < zs.length; i++) {
      const a = K[st.ki[i]], b = K[st.ki[i] + 1], t = (zs[i] - a[0]) / (b[0] - a[0]), L = (q) => a[q] + (b[q] - a[q]) * t;
      const Fl = L(1), Wd = L(2), Bl = L(3), Rf = L(4), rw = L(5), sh = L(6);
      const h = Math.max(Rf - Bl, 0.02), rr = Math.min(0.07, h * 0.45), sy = Math.min(0.03, h * 0.25);
      const half = halfRing([[0, Fl], [Wd - 0.20, Fl], [Wd, Fl + 0.09], [Wd, Bl], [Wd - sh, Bl + sy], [rw, Rf - rr], [rw - rr * 0.8, Rf], [0, Rf]]);
      const ring = [];
      for (let j = 0; j <= 20; j++) ring.push([half[j][0], half[j][1], zs[i]]);
      for (let j = 19; j >= 1; j--) ring.push([-half[j][0], half[j][1], zs[i]]);
      P.push(ring); cen.push([0, (Fl + Rf) / 2, zs[i]]);
    }
    const surfOf = (i, j) => {
      const jj = j < 20 ? j : 39 - j, zone = spec.zones[st.ki[i]];
      if (jj >= 17) return (zone === 'ws' || zone === 'rw') ? 1 : 0;
      if (jj >= 10) {
        if (zone !== 'ws' && zone !== 'roof' && zone !== 'rw') return 0;
        if (zone === 'rw' && spec.sideRW === false) return 0;
        if (spec.side && (zs[i] > spec.side[0] || zs[i + 1] < spec.side[1])) return 0;
        if (spec.pillar && st.ki[i] === spec.pillar[0] && spec.pillar[1].indexOf(st.si[i]) >= 0) return 0;
        return 1;
      }
      return 0;
    };
    const ii = pick(P.length, lod ? 1 : 2), jj = pick(M, lod ? 1 : 2), ni = ii.length, nj = jj.length;
    const nrm = [];
    for (let a = 0; a < ni; a++) {
      const row = [];
      for (let b = 0; b < nj; b++) {
        const i = ii[a], j = jj[b];
        const p0 = P[i][(j + 1) % M], p1 = P[i][(j - 1 + M) % M], q0 = P[Math.min(i + 1, P.length - 1)][j], q1 = P[Math.max(i - 1, 0)][j];
        const ux = p0[0] - p1[0], uy = p0[1] - p1[1], uz = p0[2] - p1[2], vx = q0[0] - q1[0], vy = q0[1] - q1[1], vz = q0[2] - q1[2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
        const c = cen[i], dx = P[i][j][0] - c[0], dy = P[i][j][1] - c[1];
        if (nx * dx + ny * dy < 0) { nx = -nx; ny = -ny; nz = -nz; }
        row.push([nx, ny, nz]);
      }
      nrm.push(row);
    }
    const out = [null, null];
    const get = (s) => out[s] || (out[s] = { p: [], n: [] });
    for (let a = 0; a < ni - 1; a++) {
      for (let b = 0; b < nj; b++) {
        const b1 = (b + 1) % nj, o = get(surfOf(ii[a], jj[b]));
        const A = P[ii[a]][jj[b]], B = P[ii[a + 1]][jj[b]], C = P[ii[a + 1]][jj[b1]], D = P[ii[a]][jj[b1]];
        const NA = nrm[a][b], NB = nrm[a + 1][b], NC = nrm[a + 1][b1], ND = nrm[a][b1];
        tri(o, A, B, C, NA, NB, NC); tri(o, A, C, D, NA, NC, ND);
      }
    }
    // flat nose and tail panels
    for (let e = 0; e < 2; e++) {
      const a = e === 0 ? 0 : ni - 1, nz = e === 0 ? 1 : -1, o = get(0), c = cen[ii[a]];
      for (let b = 0; b < nj; b++) {
        const b1 = (b + 1) % nj;
        tri(o, c, P[ii[a]][jj[b]], P[ii[a]][jj[b1]], [0, 0, nz], [0, 0, nz], [0, 0, nz]);
      }
    }
    const parts = [];
    for (let s = 0; s < out.length; s++) if (out[s]) parts.push({ g: geomFrom(out[s]), color: s === 1 ? GLASS : WHITE, surf: s });
    return parts;
  }

  function detailParts(type) {
    const s = SPECS[type], parts = [], add = (g, color, surf) => parts.push({ g, color, surf });
    const D2 = [0.03, 0.03, 0.035];
    if (type !== 'sports') {
      for (const sx of [-1, 1]) {
        add(box(0.42, 0.12, 0.08, sx * s.head[0], s.head[1], s.head[2]), [1, 0.95, 0.82], 4);
        add(box(0.46, 0.13, 0.07, sx * s.tail[0], s.tail[1], s.tail[2]), [1, 0.05, 0.05], 5);
        add(box(0.12, 0.10, 0.08, sx * (s.width * 0.5 - 0.14), s.tail[1] - 0.01, s.tail[2] + 0.01), [1, 0.5, 0.05], 8);
        add(box(0.14, 0.06, 0.08, sx * (s.head[0] + 0.30), s.head[1], s.head[2] - 0.01), [1, 0.5, 0.05], 8);
      }
    }
    if (type === 'sports') {
      for (const sx of [-1, 1]) {
        add(box(0.36, 0.10, 0.45, sx * 0.62, 0.551, 1.725), WHITE, 11);                // pop-up headlight pod
        add(box(0.30, 0.075, 0.02, sx * 0.62, 0.556, 1.955), [1, 0.95, 0.82], 12);      // its lens
        add(box(0.16, 0.07, 0.10, sx * 1.03, 0.80, 0.52), WHITE, 0);                    // mirror
        add(box(0.10, 0.03, 0.05, sx * 0.96, 0.78, 0.52), D2, 2);
        add(box(0.03, 0.15, 0.36, sx * 0.86, 1.03, -2.02), WHITE, 0);                   // wing end plate
        add(box(0.05, 0.17, 0.12, sx * 0.50, 0.95, -2.00), D2, 2);                      // wing strut
        add(box(0.05, 0.07, 2.2, sx * 0.975, 0.235, 0), D2, 2);                         // side skirt
        add(box(0.20, 0.05, 0.03, sx * 0.48, 0.375, 2.265), [1, 0.5, 0.05], 8);
        for (const ex of [0.26, 0.40]) add(cyl(0.045, 0.12, sx * ex, 0.43, -2.27, 8), CHROME, 3);
      }
      add(box(1.72, 0.035, 0.34, 0, 1.055, -2.02, -0.10), WHITE, 0);                   // wing
      add(box(1.58, 0.085, 0.04, 0, 0.72, -2.265), [1, 0.05, 0.05], 5);                // full-width tail light bar
      add(box(1.62, 0.30, 0.03, 0, 0.66, -2.258), D2, 2);
      add(box(1.50, 0.16, 0.06, 0, 0.40, -2.255), D2, 2);                              // diffuser
      add(box(1.50, 0.05, 0.32, 0, 0.245, 2.10), D2, 2);                               // splitter
      add(box(1.10, 0.10, 0.04, 0, 0.355, 2.262), D2, 2);                              // nose intake
    }
    if (type === 'police') {
      add(box(1.24, 0.05, 0.32, 0, 1.475, -0.2), D2, 2);
      add(box(0.56, 0.12, 0.28, -0.33, 1.56, -0.2), [1, 0.03, 0.06], 6);
      add(box(0.56, 0.12, 0.28, 0.33, 1.56, -0.2), [0.05, 0.2, 1], 7);
      add(box(0.10, 0.11, 0.28, 0, 1.555, -0.2), CHROME, 3);
      add(box(1.30, 0.06, 0.06, 0, 0.66, 2.40), D2, 2);                                // push bar
      for (const sx of [-1, 1]) { add(box(0.06, 0.44, 0.06, sx * 0.46, 0.50, 2.40), D2, 2); add(box(0.05, 0.05, 0.16, sx * 0.46, 0.62, 2.33), D2, 2); }
      add(box(0.012, 0.55, 0.012, 0.5, 1.25, -1.6), D2, 2);                             // antenna
      add(box(0.10, 0.10, 0.10, -0.86, 1.0, 0.95), D2, 2);                              // spot lamp
    }
    if (type === 'taxi') add(box(0.52, 0.17, 0.22, 0, 1.535, -0.2), [1.0, 0.85, 0.3], 9);
    if (type === 'pickup') add(box(1.60, 0.03, 2.1, 0, 1.0, -1.2), D2, 2);
    // No vehicle gets its glass from a box laid on the body: the bus draws its windows, doors and stripe on the
    // shell itself (vnBusSurf in the shader) and the van's rear window is drawn on its tail panel the same way.
    return parts;
  }

  const geoCache = {}, roofY = {};
  function carGeometry(type, lod) {
    tmp();
    const key = type + lod;
    if (geoCache[key]) return geoCache[key];
    const s = SPECS[type];
    const g = VN.mergeGeoms(loftParts(s, lod).concat(detailParts(type)));
    g.computeBoundingBox();
    if (lod) roofY[type] = g.boundingBox.max.y;   // roof height, read by the chase camera
    return (geoCache[key] = g);
  }

  function wheelGeometry(lod) {
    const seg = lod ? 20 : 10, parts = [];
    parts.push({ g: lathe([[0.60, -0.46], [0.86, -0.50], [0.97, -0.44], [1.0, -0.30], [1.0, 0.30], [0.97, 0.44], [0.86, 0.50], [0.60, 0.46]], seg), color: [0.022, 0.022, 0.026], surf: 2 });
    parts.push({ g: lathe([[0.66, 0.47], [0.615, 0.39], [0.615, -0.39], [0.66, -0.47]], seg), color: CHROME, surf: 3 });
    parts.push({ g: new THREE.CylinderGeometry(0.15, 0.15, 0.80, lod ? 10 : 6).rotateZ(Math.PI / 2), color: CHROME, surf: 3 });
    if (lod) {
      parts.push({ g: new THREE.CylinderGeometry(0.50, 0.50, 0.10, 14).rotateZ(Math.PI / 2), color: [0.10, 0.10, 0.11], surf: 2 });
      const n = 5;
      for (let k = 0; k < n; k++) {
        for (const sx of [-1, 1]) parts.push({ g: new THREE.BoxGeometry(0.07, 0.50, 0.13).translate(sx * 0.33, 0.37, 0).rotateX(k / n * 6.2832), color: [0.80, 0.81, 0.86], surf: 3 });
      }
    }
    return VN.mergeGeoms(parts);
  }

  // ------------------------------------------------------------------ shaders
  const CAR_VERT = V + `
attribute vec3 aColor;
attribute float aSurf;
attribute vec2 aUv;       // across the unit-number panels, -1 everywhere else
uniform vec4 uDent[4];
uniform vec4 uDmgA;     // lamps: head left, head right, tail left, tail right (0 sound .. 1 dark)
uniform vec4 uDmgB;     // bumpers: front angle, front side, rear angle, rear side
uniform vec4 uDmgC;     // scrapes: front, left, rear, right
uniform vec4 uDmgD;     // where each scrape runs
uniform vec4 uBump;     // half width, bumper height, front bumper z, rear bumper z
#ifdef USE_INSTANCING
uniform sampler2D tDmg; // the damage of every car: nine texels per instance
#endif
varying vec4 vDent0;
varying vec4 vDent1;
varying vec4 vDent2;
varying vec4 vDent3;
varying vec4 vDmgA;
varying vec4 vDmgB;
varying vec4 vDmgC;
varying vec4 vDmgD;
vec2 vnDentPush(vec4 q, vec3 p) {
  if (q.w <= 0.0) return vec2(0.0);
  vec3 d = p - q.xyz; d.y *= 1.4;
  float u = length(d) / q.w;
  if (u >= 1.0) return vec2(0.0);
  float k = 1.0 - u * u; k *= k;
  return normalize(vec2(-q.x, -q.z * 0.6) + vec2(1e-4, 0.0)) * (q.w * 0.26 * k);
}
uniform vec3 uPaint;
uniform float uNum;
uniform vec2 uHinge;
uniform float uPop;
uniform vec4 uState;     // lights, brake, siren, hazard of a single car
uniform float uPhase;
#ifdef USE_INSTANCING
attribute vec3 aIColor;
attribute vec4 aIState;  // the same four, per instance
attribute float aIPhase;
attribute float aINum;   // the unit number of a police car
#endif
varying vec3 vColor;
varying float vSurf;
varying vec2 vUv;
varying float vNum;
varying vec3 vLocal;
varying vec3 vNrmL;
varying vec3 vAx;
varying vec3 vAy;
varying vec3 vAz;
varying vec3 vEyeL;
varying vec3 vPaint;
varying vec4 vState;
varying float vPhase;
void main() {
  vec3 p = position, n = normal;
  #ifdef USE_INSTANCING
    int di = gl_InstanceID;
    if (texelFetch(tDmg, ivec2(di, 8), 0).x > 0.0) {
      vDent0 = texelFetch(tDmg, ivec2(di, 0), 0); vDent1 = texelFetch(tDmg, ivec2(di, 1), 0); vDent2 = texelFetch(tDmg, ivec2(di, 2), 0); vDent3 = texelFetch(tDmg, ivec2(di, 3), 0);
      vDmgA = texelFetch(tDmg, ivec2(di, 4), 0); vDmgB = texelFetch(tDmg, ivec2(di, 5), 0);
      vDmgC = texelFetch(tDmg, ivec2(di, 6), 0); vDmgD = texelFetch(tDmg, ivec2(di, 7), 0);
    } else {
      vDent0 = vec4(0.0); vDent1 = vec4(0.0); vDent2 = vec4(0.0); vDent3 = vec4(0.0);
      vDmgA = vec4(0.0); vDmgB = vec4(0.0); vDmgC = vec4(0.0); vDmgD = vec4(0.0);
    }
  #else
    vDent0 = uDent[0]; vDent1 = uDent[1]; vDent2 = uDent[2]; vDent3 = uDent[3];
    vDmgA = uDmgA; vDmgB = uDmgB; vDmgC = uDmgC; vDmgD = uDmgD;
  #endif
  // dents: the panel is pushed in toward the middle of the car
  p.xz += vnDentPush(vDent0, p) + vnDentPush(vDent1, p) + vnDentPush(vDent2, p) + vnDentPush(vDent3, p);
  // a bumper that was knocked loose: one end stays on, the other swings in toward the body and sags
  if (aSurf > 15.5 && aSurf < 17.5) {
    bool fr = aSurf < 16.5;
    float ang = fr ? vDmgB.x : vDmgB.z, sd = fr ? vDmgB.y : vDmgB.w;
    if (ang > 0.0) {
      float hx = -sd * uBump.x, hy = uBump.y, zc = fr ? uBump.z : uBump.w, bk = fr ? 1.0 : -1.0;
      float a1 = -sd * min(ang, 0.15), c1 = cos(a1), s1 = sin(a1);
      vec2 q1 = vec2(p.x - hx, p.y - hy);
      p.x = hx + q1.x * c1 - q1.y * s1; p.y = hy + q1.x * s1 + q1.y * c1;
      vec2 n1 = vec2(n.x, n.y); n.x = n1.x * c1 - n1.y * s1; n.y = n1.x * s1 + n1.y * c1;
      float a2 = sd * bk * ang * 0.7, c2 = cos(a2), s2 = sin(a2);
      vec2 q2 = vec2(p.x - hx, p.z - zc);
      p.x = hx + q2.x * c2 + q2.y * s2; p.z = zc - q2.x * s2 + q2.y * c2;
      vec2 n2 = vec2(n.x, n.z); n.x = n2.x * c2 + n2.y * s2; n.z = -n2.x * s2 + n2.y * c2;
    }
  }
  if (aSurf > 10.5 && aSurf < 12.5) {
    // pop-up headlights: the pods swing up around their rear edge
    float a = -uPop * 0.62, c = cos(a), s = sin(a);
    vec2 d = p.yz - uHinge;
    p.y = uHinge.x + d.x * c - d.y * s;
    p.z = uHinge.y + d.x * s + d.y * c;
    vec2 dn = n.yz;
    n.y = dn.x * c - dn.y * s;
    n.z = dn.x * s + dn.y * c;
  }
  vec4 wp = vnWP(p);
  vWorld = wp.xyz; vNormal = vnWN(n); vColor = aColor; vSurf = aSurf; vLocal = position; vNrmL = n; vUv = aUv;
  #ifdef USE_INSTANCING
    mat4 vnMV = modelViewMatrix * instanceMatrix;
  #else
    mat4 vnMV = modelViewMatrix;
  #endif
  vAx = normalize((vnMV * vec4(1.0, 0.0, 0.0, 0.0)).xyz); vAy = normalize((vnMV * vec4(0.0, 1.0, 0.0, 0.0)).xyz); vAz = normalize((vnMV * vec4(0.0, 0.0, 1.0, 0.0)).xyz);
  #ifdef USE_INSTANCING
    vEyeL = vec3(0.0);
  #else
    vEyeL = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);      // the eye in the car's own space
  #endif
  #ifdef USE_INSTANCING
    vPaint = aIColor; vState = aIState; vPhase = aIPhase; vNum = aINum;
  #else
    vPaint = uPaint; vState = uState; vPhase = uPhase; vNum = uNum;
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  // Wheels: the same vertex format, without the per-car state the body shader needs.
  const WHEEL_VERT = V + `
attribute vec3 aColor;
attribute float aSurf;
varying vec3 vColor;
varying float vSurf;
void main() {
  vec4 wp = vnWP(position);
  vWorld = wp.xyz; vNormal = vnWN(normal); vColor = aColor; vSurf = aSurf;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  // Shared by the body shader and the panes of the bus.
  const CAR_ENV = `
// The same flashers, but a unit's own bar sits right on its roof: without this it bleaches its own paint, glass and rims.
vec3 vnPoliceCar(vec3 p) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 q = uPol[i];
    if (q.w > 0.0) {
      vec2 d = p.xz - q.xy;
      float att = smoothstep(0.9, 3.2, length(d)) / (1.0 + dot(d, d) / 120.0);
      float ph = fract(uTime * 2.6 + q.z);
      vec3 c = ph < 0.5 ? vec3(1.0, 0.04, 0.07) : vec3(0.06, 0.22, 1.0);
      float q4 = fract(ph * 4.0);              // the same double flash as the lenses, with a little light left between the flashes
      float on = 0.35 + 0.65 * smoothstep(0.0, 0.12, q4) * (1.0 - smoothstep(0.55, 0.72, q4));
      s += c * att * att * q.w * on;
    }
  }
  return s;
}
vec3 vnPoliceCarSoft(vec3 p) { vec3 s = vnPoliceCar(p); return s / (1.0 + 0.8 * max(s.r, max(s.g, s.b))); }
// What the paint and glass mirror: the sky, a band of city neon along the horizon, street lamps and police lights.
vec3 vnEnv(vec3 r, vec3 wp) {
  vec3 c = vnSky(normalize(vec3(r.x, abs(r.y) + 0.02, r.z)));
  float hz = exp(-abs(r.y) * 6.0);
  vec3 neon = mix(vec3(1.0, 0.16, 0.58), vec3(0.12, 0.88, 1.0), 0.5 + 0.5 * sin(atan(r.z, r.x) * 3.0 + 1.0));
  c += neon * hz * 0.55 * uNeon;
  c += vnLamps(wp + r * 5.0) * 0.9 + vnPoliceCar(wp + r * 1.5) * 0.8;
  return c;
}
// The street lamps as sharp points in a mirror: the glints that slide over glossy paint and glass.
vec3 vnGlints(vec3 r, vec3 wp) {
  if (uLamp < 0.02) return vec3(0.0);
  vec3 s = vec3(0.0);
  float ia = clamp(floor((wp.x + 550.0) / 100.0), 0.0, 10.0);
  float ax = ia * 100.0 - 500.0, hw = ia < 0.5 ? HHW : RHW;
  float k = floor(wp.z / 50.0);
  float side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
  vec3 L = vec3(ax + side * (hw + 1.2), 7.4, k * 50.0 + 25.0) - wp;
  float d2 = dot(L, L);
  s += vnLampColor(ia, 0.0) * pow(max(dot(r, L * inversesqrt(d2)), 0.0), 260.0) * 14.0 / (1.0 + d2 / 240.0);
  float js = clamp(floor((wp.z + 550.0) / 100.0), 0.0, 10.0);
  float sz = js * 100.0 - 500.0;
  k = floor(wp.x / 50.0);
  side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
  L = vec3(k * 50.0 + 25.0, 7.4, sz + side * LAMPO) - wp;
  d2 = dot(L, L);
  s += vnLampColor(js, 1.0) * pow(max(dot(r, L * inversesqrt(d2)), 0.0), 260.0) * 14.0 / (1.0 + d2 / 240.0);
  return s * uLamp;
}
// What the clear coat mirrors: the sky above the horizon, the dark wet road with its neon streaks below it.
vec3 vnEnvCoat(vec3 r, vec3 wp) {
  vec3 sky = vnSky(normalize(vec3(r.x, max(r.y, 0.0) + 0.02, r.z)));
  float az = atan(r.z, r.x + 1e-5);
  vec3 neon = mix(vec3(1.0, 0.16, 0.58), vec3(0.12, 0.88, 1.0), 0.5 + 0.5 * sin(az * 3.0 + 1.0));
  float hz = exp(-abs(r.y) * 7.0);
  vec3 road = vec3(0.014, 0.016, 0.024) * (0.5 + uLamp) + neon * (0.05 + 0.20 * uNeon) * exp(r.y * 2.5) * (0.55 + 0.45 * sin(az * 11.0 + r.y * 9.0));
  vec3 c = mix(road, sky, smoothstep(-0.035, 0.035, r.y));
  c += vnGlints(r, wp);
  c += neon * hz * 0.6 * uNeon;
  c += vnLamps(wp + r * 5.0) * 0.9;
  return c;
}

`;
  const CAR_FRAG = F + CAR_ENV + `
uniform float uPhase;
uniform float uPop;
uniform float uModel;   // 0 procedural body, 1 Blender-made model (it brings its own wheel arches, trim and livery)
uniform vec4 uArch;     // front axle z, rear axle z, arch radius, axle height
uniform vec4 uKind;     // body type, livery (1 police, 2 taxi), floor height, belt height
uniform vec4 uGlow;     // underglow colour and strength
uniform vec2 uLampPos;   // head lamp centre: x (one side), y
// The dents in the bodywork: xyz in the car's own space, w the radius (0: none).
varying vec4 vDent0;
varying vec4 vDent1;
varying vec4 vDent2;
varying vec4 vDent3;
varying vec4 vDmgA;
varying vec4 vDmgB;
varying vec4 vDmgC;
varying vec4 vDmgD;
uniform sampler2D tDigits;   // the ten digits for the unit numbers
varying vec3 vAx;
varying vec3 vAy;
varying vec3 vAz;
varying vec3 vColor;
varying float vSurf;
varying vec2 vUv;
varying float vNum;
varying vec3 vLocal;
varying vec3 vNrmL;
varying vec3 vEyeL;
varying vec3 vPaint;
varying vec3 vNormal;
varying vec4 vState;    // lights, brake, siren, hazard
varying float vPhase;

void vnDentK(vec4 q, vec3 l, inout float dn, inout vec3 dl) {
  if (q.w > 0.0) {
    vec3 d = l - q.xyz; d.y *= 1.4;
    float k = 1.0 - smoothstep(0.0, q.w, length(d));
    dn = max(dn, k);
    dl += d / max(length(d), 1e-3) * k;
  }
}
// A random number per whole step, and the cracks in a broken lamp: the edges between the cells of a jittered grid.
float vnHash(float x) { return fract(sin(x * 127.1) * 43758.5453); }
float vnCrack(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  float d1 = 9.0, d2 = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = fract(sin(vec2(dot(i + g, vec2(127.1, 311.7)), dot(i + g, vec2(269.5, 183.3)))) * 43758.5453);
    float d = length(g + o - f);
    if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
  }
  return 1.0 - smoothstep(0.0, 0.08, d2 - d1);
}
// ---------------------------------------------------------------- the bus: one shell, its windows drawn on it
// The bus has no separate window panes. The windshield, the rear window, the side band with its pillars, the two
// doors and the stripe are all part of the single lofted body, so no glass can fight with a panel behind it.
// 0 paint, 1 glass, 2 black trim, 9 lit sign, 10 stripe.
float vnBusSurf(vec3 l, vec3 n) {
  float ax = abs(l.x), s = 0.0;
  if (n.z > 0.7) {                                   // nose panel
    if (ax < 0.78 && l.y > 2.43 && l.y < 2.60) s = 9.0;
    else if (ax < 0.99 && l.y > 1.28 && l.y < 2.40) s = (ax > 0.95 || l.y < 1.32 || l.y > 2.36) ? 2.0 : 1.0;
    else if (l.y < 0.60) s = 2.0;
  } else if (n.z < -0.7) {                           // tail panel
    if (ax < 1.04 && l.y > 1.68 && l.y < 2.50) s = (ax > 1.00 || l.y < 1.72 || l.y > 2.46) ? 2.0 : 1.0;
    else if (l.y < 0.58) s = 2.0;
  } else if (abs(n.x) > 0.5 && l.y < 2.60) {         // sides; the roof corner above them is paint
    float m = abs(fract((l.z + 4.40) / 1.4083 + 0.5) - 0.5) * 1.4083;        // metres to the nearest pillar
    float dz0 = abs(l.z - 4.15), dz1 = abs(l.z + 1.20);
    if (l.y > 0.52 && l.y < 2.50 && (dz0 < 0.50 || dz1 < 0.60)) {           // the two doors, each two leaves in a dark frame
      float dz = min(dz0, dz1), hw = dz0 < 0.50 ? 0.50 : 0.60;
      if (dz > hw - 0.045 || dz < 0.02 || l.y < 0.57 || l.y > 2.46 || (l.y > 1.76 && l.y < 1.81)) s = 2.0;
      else s = l.y > 1.31 ? 1.0 : 0.0;
    } else if (ax > 1.0 && abs(l.z) < 4.6 && l.y > 0.94 && l.y < 1.12) s = 10.0;
    else if (l.y > 1.27 && l.y < 2.50 && l.z > -4.40 && l.z < 4.05) s = (m < 0.035 || l.y < 1.31 || l.y > 2.46 || l.z < -4.36 || l.z > 4.01) ? 2.0 : 1.0;
  }
  return s;
}
// A ray against a box (centre c, half size h): where it goes in, or 1e9 when it misses the box within (t0, t1).
float vnBox(vec3 o, vec3 inv, vec3 c, vec3 h, float t0, float t1) {
  vec3 a = (c - h - o) * inv, b = (c + h - o) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  float tn = max(max(lo.x, lo.y), max(lo.z, t0)), tf = min(min(hi.x, hi.y), min(hi.z, t1));
  return tn < tf ? tn : 1e9;
}
// The street behind the bus, seen through a window on its far side.
vec3 vnBusOut(vec3 dir, vec3 w) {
  vec3 sky = vnSky(normalize(vec3(dir.x, max(dir.y, 0.0) + 0.02, dir.z)));
  vec3 ground = vec3(0.05, 0.05, 0.06) * (uAmbSky * 1.5 + vnLamps(w));
  return mix(ground, sky, smoothstep(-0.08, 0.03, dir.y));
}
// What is seen through a bus window: the view ray is followed from the pane to the far wall, the floor or the
// ceiling, and the rows of seats stand in the way. The windows on the far side show the street behind the bus.
vec3 vnBusInside(vec3 ro, vec3 rd, vec3 wp, vec3 vdir) {
  float sx = ro.x < 0.0 ? -1.0 : 1.0;                // the cabin is mirror-symmetric: work in the half it enters
  vec3 o = vec3(abs(ro.x), ro.y, ro.z), d = vec3(rd.x * sx, rd.y, rd.z);
  d.x = abs(d.x) < 1e-5 ? 1e-5 : d.x; d.y = abs(d.y) < 1e-5 ? 1e-5 : d.y; d.z = abs(d.z) < 1e-5 ? 1e-5 : d.z;
  vec3 inv = 1.0 / d;
  vec3 a = (vec3(-1.06, 0.46, -4.70) - o) * inv, b = (vec3(1.06, 2.86, 4.70) - o) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  float tIn = max(max(lo.x, lo.y), max(lo.z, 0.0)), tOut = min(min(hi.x, hi.y), hi.z);
  if (tOut <= tIn) return vec3(0.0);
  vec3 lit = uAmbSky * 0.5 + vec3(1.0, 0.90, 0.74) * (0.02 + 0.55 * uLamp);      // daylight through the windows, cabin lamps at night
  float zin = o.z + d.z * tIn, kf = (2.95 - zin) / 0.86;
  float k = d.z < 0.0 ? floor(kf) : ceil(kf), ks = d.z < 0.0 ? 1.0 : -1.0, tS = 1e9;
  for (int i = 0; i < 6; i++) {                      // the first six rows the ray comes to: cushion, back, headrest
    float zc = 2.95 - 0.86 * (k + ks * float(i));
    if (zc < -4.2 || zc > 3.3) continue;
    float t = min(min(vnBox(o, inv, vec3(0.64, 1.25, zc - 0.25), vec3(0.40, 0.30, 0.25), tIn, tOut),
                      vnBox(o, inv, vec3(0.64, 1.335, zc), vec3(0.40, 0.385, 0.07), tIn, tOut)),
                  vnBox(o, inv, vec3(0.76, 1.83, zc), vec3(0.26, 0.11, 0.07), tIn, tOut));
    if (t < tS) { tS = t; break; }
  }
  vec3 p = o + d * tOut, fw = wp + vdir * tOut, col;
  if (tS < tOut) {                                   // a seat: dark fabric under a pale headrest cover
    vec3 q = o + d * tS;
    col = (q.y > 1.72 ? vec3(0.22, 0.22, 0.24) : vec3(0.035, 0.05, 0.10)) * lit;
  } else if (tOut <= hi.x + 1e-4) {                  // the far side wall: its window band shows the street
    float m = abs(fract((p.z + 4.40) / 1.4083 + 0.5) - 0.5) * 1.4083;
    bool win = p.y > 1.31 && p.y < 2.46 && p.z > -4.36 && p.z < 4.01 && m > 0.035;
    col = win ? vnBusOut(vdir, fw) * 0.5 : vec3(0.20, 0.20, 0.21) * lit;
    if (abs(p.y - 2.04) < 0.02) col = vec3(0.55, 0.42, 0.08) * lit;               // handrail
    if (m < 0.016) col = vec3(0.55, 0.42, 0.08) * lit;                           // stanchions
  } else if (tOut <= hi.y + 1e-4) {                  // the ceiling with its light strip, or the floor
    col = p.y > 2.0 ? (abs(p.x) < 0.10 ? vec3(1.0, 0.95, 0.85) * (0.12 + 1.1 * uLamp) : vec3(0.30, 0.30, 0.31) * lit) : vec3(0.07, 0.07, 0.08) * lit;
  } else if (p.z > 0.0) {                            // the front wall and its windshield
    col = (abs(p.x) < 0.95 && p.y > 1.32 && p.y < 2.36) ? vnBusOut(vdir, fw) * 0.5 : vec3(0.20, 0.20, 0.21) * lit;
  } else {                                           // the rear wall and its window
    col = (abs(p.x) < 1.00 && p.y > 1.72 && p.y < 2.46) ? vnBusOut(vdir, fw) * 0.5 : vec3(0.20, 0.20, 0.21) * lit;
  }
  return col;
}

void main() {
  vec3 n = normalize(vNormal);
  // Dents: a crumpled hollow in the panel. The normal is bent away from the middle of the hollow and the paint is scuffed.
  float dn = 0.0; vec3 dl = vec3(0.0);
  vnDentK(vDent0, vLocal, dn, dl); vnDentK(vDent1, vLocal, dn, dl); vnDentK(vDent2, vLocal, dn, dl); vnDentK(vDent3, vLocal, dn, dl);
  if (dn > 0.0) n = normalize(n + (vAx * dl.x + vAy * dl.y + vAz * dl.z) * 0.55);
  vec3 v = normalize(cameraPosition - vWorld);
  float s = vSurf;
  bool bus = uModel < 0.5 && uKind.x > 4.5;
  if (bus) s = vnBusSurf(vLocal, vNrmL);
  else if (uModel < 0.5 && uKind.x > 3.5 && vNrmL.z < -0.7 && abs(vLocal.x) < 0.72 && vLocal.y > 1.33 && vLocal.y < 1.71) s = 1.0;
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld) * 1.3 + vnPoliceCarSoft(vWorld) + vnHeli(vWorld) * vnHeliK(vColor, 0.18, 0.6)
             + vec3(0.92, 0.96, 1.0) * vnHead(vWorld) * max(dot(n, -uHeadDir), 0.0) * 1.4;
  vec3 r = reflect(-v, n);
  vec3 env = vnEnv(r, vWorld);
  float ndv = clamp(dot(n, v), 0.0, 1.0);
  float fres = pow(1.0 - ndv, 5.0);
  float rs = max(dot(r, uSunDir), 0.0);
  float sunSpec = pow(rs, 160.0) * 3.5 + pow(rs, 18.0) * 0.22;
  // a lamp lens: fluted glass, the fluting fading with distance so that it never shimmers
  float lensFl = 0.80 + 0.20 * sin(vLocal.x * 230.0) * sin(vLocal.y * 230.0 + 1.3);
  lensFl = mix(lensFl, 1.0, smoothstep(7.0, 22.0, length(cameraPosition - vWorld)));
  vec3 col;
  if (s < 0.5 || (s > 9.5 && s < 11.5)) {
    // ---- paint: metallic base under a clear coat, with panel details drawn from the local position
    vec3 base = vPaint;
    vec3 l = vLocal;
    float side = smoothstep(0.35, 0.6, abs(vNrmL.x));
    float top = smoothstep(0.5, 0.8, vNrmL.y);
    float az = min(abs(l.z - uArch.x), abs(l.z - uArch.y));
    float arch = (1.0 - smoothstep(uArch.z - 0.012, uArch.z + 0.012, length(vec2(az, l.y - uArch.w)))) * side;
    float dark = max(arch, (1.0 - smoothstep(uKind.z + 0.10, uKind.z + 0.125, l.y)) * side);
    // scraped paint: long scratches along the side that was rubbed, down to primer and bare metal
    float sc = 0.0;
    float sd = abs(vNrmL.x) > 0.55 ? (vNrmL.x > 0.0 ? 1.0 : 3.0) : (abs(vNrmL.z) > 0.55 ? (vNrmL.z > 0.0 ? 0.0 : 2.0) : -1.0);
    if (sd > -0.5) {
      float amt = sd < 0.5 ? vDmgC.x : (sd < 1.5 ? vDmgC.y : (sd < 2.5 ? vDmgC.z : vDmgC.w));
      if (amt > 0.01) {
        float ctr = sd < 0.5 ? vDmgD.x : (sd < 1.5 ? vDmgD.y : (sd < 2.5 ? vDmgD.z : vDmgD.w));
        float al = (sd < 0.5 || (sd > 1.5 && sd < 2.5)) ? l.x : l.z, span = 1.4 + amt * 1.8;
        float m = (1.0 - smoothstep(span * 0.5, span, abs(al - ctr))) * smoothstep(0.28, 0.40, l.y) * (1.0 - smoothstep(0.84, 1.0, l.y));
        float h = l.y * 46.0 + sin(al * 3.1 + sd) * 0.8;
        float ln = smoothstep(0.45, 0.85, vnHash(floor(h)) * 0.75 + 0.25 * vnHash(floor(h * 0.37 + 3.0)));
        float brk = vnHash(floor(al * 9.0 + floor(h) * 7.3));
        sc = m * ln * smoothstep(0.25, 0.6, brk + amt * 0.5) * min(1.0, amt * 1.6);
      }
    }
    float gloss = 1.0;
    if (uModel > 0.5) {
      // the Blender-made models bring their own wheel arches, trim and liveries
    } else if (uKind.x < 0.5) {
      vec2 iq = abs(vec2(l.z + 0.61, l.y - 0.53)) - vec2(0.40, 0.10);
      float inz = 1.0 - smoothstep(-0.012, 0.012, length(max(iq, 0.0)) + min(max(iq.x, iq.y), 0.0) - 0.035);
      float iny = 1.0;
      float lz = smoothstep(-1.86, -1.78, l.z) * (1.0 - smoothstep(-0.86, -0.78, l.z));
      float louv = lz * (1.0 - smoothstep(0.46, 0.52, abs(l.x))) * top * step(0.45, fract(l.z * 7.0));
      float seam = (1.0 - smoothstep(0.005, 0.012, abs(abs(l.z) - 0.62))) * side * step(l.y, uKind.w + 0.02);
      float rec = step(1.50, l.z) * step(l.z, 1.95) * step(0.44, abs(l.x)) * step(abs(l.x), 0.80) * top * uPop;
      dark = max(dark, max(max(inz * iny * side, louv), max(seam, rec)));
    } else if (uKind.x > 2.5 && uKind.x < 3.5) {
      dark = max(dark, step(l.z, -0.12) * top * (1.0 - smoothstep(0.78, 0.84, abs(l.x))));
    }
    if (uModel < 0.5 && uKind.y > 0.5 && uKind.y < 1.5) {
      float door = step(-1.02, l.z) * step(l.z, 0.92) * side * step(l.y, uKind.w);
      base = mix(base, vec3(0.86, 0.87, 0.90), door);
      base = mix(base, vec3(0.10, 0.75, 0.95), door * step(abs(l.y - (uKind.w - 0.10)), 0.022));
    } else if (uKind.y > 1.5) {
      float band = step(abs(l.y - 0.62), 0.075) * side;
      float chk = mod(floor(l.z * 4.0) + floor((l.y - 0.545) * 13.3), 2.0);
      base = mix(base, mix(vec3(0.02), vec3(0.95), chk), band);
    }
    if (s > 9.5 && s < 10.5) base = bus ? vec3(0.9, 0.2, 0.5) : vColor;
    base = mix(base, base * 0.42 + vec3(0.07), dn * 0.85);          // scuffed, bare paint in the hollow
    base = mix(base, vec3(0.40, 0.41, 0.43), sc * 0.9);      // scraped down to primer and bare metal
    float metal = uKind.x > 4.5 ? 0.15 : 0.5;
    metal = mix(metal, 0.9, sc);       // the bus is painted sheet metal, not metallic paint: its livery must read
    // Two layers: metallic paint under a clear coat. The coat is a sharp mirror (sky above the horizon, the dark wet road
    // below it), the base a broader tinted reflection; the horizon line in the coat is what makes the paint read as glossy.
    float fc = (0.06 + 0.94 * fres) * (1.0 - sc);
    vec3 F0 = mix(vec3(0.04), base, metal);
    vec3 Fr = F0 + (1.0 - F0) * fres;
    col = (base * light * (1.0 - metal * 0.55) + env * Fr * 0.7) * (1.0 - fc) + vnEnvCoat(r, vWorld) * fc + uSunColor * (sunSpec + pow(rs, 420.0) * 4.5);
    col += uGlow.rgb * uGlow.a * exp(-max(l.y - 0.2, 0.0) * 11.0) * 0.55;
    col = mix(col, vec3(0.006) * (light + env * 0.2), dark);
    col *= 1.0 - 0.30 * dn;
  } else if (s < 1.5) {
    // the models' panes are double-sided and some face inward: mirror from whichever side faces the viewer
    float fg = pow(1.0 - abs(dot(n, v)), 5.0);
    col = vec3(0.010, 0.014, 0.024) * light + env * (0.045 + 0.65 * fg) + uSunColor * sunSpec * 0.7;
    if (bus) {
      // one dark tinted glass for every bus window: the cabin behind it, with a faint mirror of the street on it
      vec3 vdir = normalize(vWorld - cameraPosition);
      col = vec3(0.008, 0.011, 0.018) * light + vnBusInside(vLocal, normalize(vLocal - vEyeL), vWorld, vdir) * 0.62
          + env * (0.05 + 0.55 * fg) + uSunColor * sunSpec * 0.7;
    }
  } else if (s < 2.5) {
    col = (bus ? vec3(0.014) : vColor) * light + env * 0.04;
  } else if (s < 3.5) {
    col = env * 0.8 + vColor * light * 0.2 + uSunColor * sunSpec;
  } else if (s > 15.5 && s < 17.5) {
    col = env * 0.8 + vColor * light * 0.2 + uSunColor * sunSpec;          // the bumpers: chrome that a crash can knock loose
  } else if (s > 17.5 && s < 18.5) {
    // the unit number of a police car: two digits from the atlas, on the panel the model provides
    float n = vNum, m = 0.0;
    if (n > 0.5 && vUv.x > -0.5) {
      float tens = floor(n / 10.0), cell = vUv.x < 0.5 ? tens : n - tens * 10.0;
      m = texture2D(tDigits, vec2((cell + clamp(fract(vUv.x * 2.0), 0.06, 0.94)) / 10.0, clamp(vUv.y, 0.04, 0.96))).r;
    }
    col = mix(vec3(0.90, 0.90, 0.88), vec3(0.015, 0.02, 0.05), m) * light + env * 0.04;
  } else if (s > 18.5 && s < 23.5) {
    // the driver: skin, hair and clothes; the cabin lamps light the figure at night so that it reads through the glass
    float h1 = fract(vPhase * 5.31), h2 = fract(vPhase * 11.7), h3 = fract(vPhase * 17.3), h4 = fract(vPhase * 23.9);
    vec3 c = vColor;
    if (s < 19.5) c *= mix(vec3(0.50, 0.42, 0.40), vec3(1.18, 1.10, 1.04), h1);
    else if (s < 20.5) c = h2 < 0.14 ? vec3(0.90, 0.90, 0.88) : (h2 < 0.28 ? vec3(0.95, 0.45, 0.62) : (h2 < 0.42 ? vec3(0.10, 0.72, 0.78) : (h2 < 0.56 ? vec3(0.96, 0.80, 0.22) : (h2 < 0.68 ? vec3(0.82, 0.16, 0.14) : (h2 < 0.80 ? vec3(0.48, 0.26, 0.74) : (h2 < 0.90 ? vec3(0.95, 0.52, 0.16) : vec3(0.10, 0.10, 0.12)))))));
    else if (s < 21.5) c = h3 < 0.30 ? vec3(0.03, 0.025, 0.02) : (h3 < 0.55 ? vec3(0.16, 0.09, 0.05) : (h3 < 0.75 ? vec3(0.34, 0.20, 0.10) : (h3 < 0.90 ? vec3(0.72, 0.56, 0.28) : vec3(0.55, 0.55, 0.56))));
    else if (s > 22.5 && h4 > 0.5) discard;
    col = c * (light * 0.70 + vec3(1.0, 0.90, 0.74) * (0.03 + 0.42 * uLamp)) + env * (s > 22.5 ? 0.35 : 0.03);
  } else if (s > 13.5) {
    // the cabin of the bus: seats, floor, walls and rails under the ceiling lamps, dimmer than the street by day
    col = vColor * (light * 0.55 + vec3(1.0, 0.90, 0.74) * (0.03 + 0.50 * uLamp)) + env * 0.03;
  } else if (s < 4.5 || s > 11.5) {
    // brighter in the middle when it is lit, like a sealed-beam lamp
    float hot = 1.0 - 0.5 * smoothstep(0.02, 0.14, length(vec2(abs(vLocal.x) - uLampPos.x, vLocal.y - uLampPos.y)));
    col = vColor * lensFl * (0.25 + vState.x * 2.2 * hot) + env * 0.08 * lensFl;
  } else if (s < 5.5) {
    col = vec3(1.0, 0.04, 0.05) * lensFl * (0.18 + vState.x * 0.6 + vState.y * 3.0) + env * 0.05 * lensFl;
  } else if (s < 6.5) {
    float ph = fract(uTime * 2.6 + vPhase);
    float on = vState.z * (ph < 0.5 ? step(fract(ph * 4.0), 0.55) : 0.0);
    col = vec3(1.0, 0.03, 0.06) * (0.10 + on * 4.6);
  } else if (s < 7.5) {
    float ph = fract(uTime * 2.6 + vPhase);
    float on = vState.z * (ph >= 0.5 ? step(fract(ph * 4.0), 0.55) : 0.0);
    col = vec3(0.05, 0.2, 1.0) * (0.10 + on * 5.0);
  } else if (s < 8.5) {
    col = vec3(1.0, 0.5, 0.05) * (0.14 + vState.w * step(0.5, fract(uTime * 1.5)) * 3.0);
  } else if (s < 9.5) {
    col = vColor * mix(0.4, 2.0, uLamp);
    if (bus) {                                      // the destination display: amber dots on a dark panel
      vec2 g = fract(vec2(vLocal.x * 11.0, (vLocal.y - 2.43) * 42.0));
      float txt = step(0.22, fract(vLocal.x * 1.9 + 0.15)) * step(0.2, g.x) * step(0.25, g.y);
      col = vec3(1.0, 0.60, 0.12) * (0.10 + 1.9 * txt) * mix(0.45, 1.0, uLamp);
    }
  } else {
    col = vColor * light + env * (0.05 + 0.4 * fres);
  }
  if (s > 3.5 && s < 5.5) {
    // a lamp that took the hit: cracked, and dark once it is broken
    float ld = vLocal.z > 0.0 ? (vLocal.x > 0.0 ? vDmgA.x : vDmgA.y) : (vLocal.x > 0.0 ? vDmgA.z : vDmgA.w);
    if (ld > 0.02) {
      float cr = vnCrack(vLocal.xy * 30.0 + vLocal.z);
      vec3 broken = vec3(0.016, 0.018, 0.022) * light + env * 0.10 + vec3(0.50, 0.55, 0.62) * cr * (light * 0.5 + 0.04);
      col = mix(col, broken, smoothstep(0.02, 0.45, ld));
    }
  }
  // Bright paint (white doors, pastel roofs, chrome) used to clip to a flat white blob and bloom. Roll the
  // brightest channel off above 0.75 so it stays under 1.0 and keeps its shading; lamps and sirens are left alone.
  if (s < 3.5 || (s > 9.5 && s < 11.5) || (s > 15.5 && s < 17.5)) {
    float mx = max(col.r, max(col.g, col.b));
    if (mx > 0.75) col *= (0.75 + 0.25 * (mx - 0.75) / (mx - 0.5)) / mx;
  }
  gl_FragColor = vec4(vnFog(col, vWorld), 1.0);
}
`;

  // The bus: its panes are a transparent mesh of their own (the cabin and the seats show through), drawn with the
  // vertex shader of the body.
  // The destination display above the windshield: amber dots on a dark panel, one of eight routes per bus.
  const ROUTES = ['12 FLAMINGO', '7 OCEANA', '31 STARDUST', '5 PARADISO', '88 MIRAGE', '42 LAGOON', '64 OCEANA BEACH', '9 PARADISO PIER'];
  function makeRouteAtlas() {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 24px Arial, sans-serif';
    for (let i = 0; i < 8; i++) ctx.fillText(ROUTES[i], 128, i * 32 + 17, 236);
    const tex = new THREE.CanvasTexture(cv);
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
    return tex;
  }
  const BUS_SIGN_VERT = V + `
attribute float aIRoute;
varying vec2 vUv;
varying float vRoute;
void main() {
  vec4 wp = vnWP(position);
  vWorld = wp.xyz; vUv = uv; vRoute = aIRoute;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const BUS_SIGN_FRAG = F + `
uniform sampler2D tRoutes;
varying vec2 vUv;
varying float vRoute;
void main() {
  float row = floor(vRoute + 0.5);
  vec3 t = texture2D(tRoutes, vec2(vUv.x, 1.0 - (row + 1.0 - vUv.y) / 8.0)).rgb;
  vec2 gc = vec2(vUv.x * 96.0, vUv.y * 14.0);
  vec2 g = fract(gc) - 0.5;
  // The dots are drawn only while they are bigger than about two pixels; further away they melt into an even
  // glow instead of shimmering (rows of dots one pixel tall used to drop out in bands and cut the letters).
  float res = 1.0 - smoothstep(0.22, 0.55, max(fwidth(gc.x), fwidth(gc.y)));
  float dotk = mix(0.5, 1.0 - smoothstep(0.30, 0.48, length(g)), res);
  vec3 col = vec3(1.0, 0.58, 0.10) * t.r * dotk * mix(0.55, 1.9, uLamp) + vec3(0.012, 0.010, 0.008);
  gl_FragColor = vec4(vnFog(col, vWorld), 1.0);
}
`;

  const BUS_GLASS_FRAG = F + CAR_ENV + `
uniform float uGlassTint;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(cameraPosition - vWorld);
  if (dot(n, v) < 0.0) n = -n;
  vec3 r = reflect(-v, n);
  vec3 env = vnEnv(r, vWorld) + vnGlints(r, vWorld) * 0.5;
  float fg = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
  float rs = max(dot(r, uSunDir), 0.0);
  vec3 col = vec3(0.010, 0.014, 0.024) * (vnHemi(n) + vnLamps(vWorld)) + env * (0.05 + 0.75 * fg) + uSunColor * (pow(rs, 160.0) * 3.5 + pow(rs, 18.0) * 0.22) * 0.7;
  float a = clamp(uGlassTint + 0.3 * fg + 0.3 * max(col.r, max(col.g, col.b)), 0.0, 0.97);      // dark tinted: the cabin shows through, the street behind only faintly
  gl_FragColor = vec4(vnFog(col, vWorld), a);
}
`;

  const WHEEL_FRAG = F + `
varying vec3 vColor;
varying float vSurf;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld) * 1.3 + vnPoliceSoft(vWorld) + vnHeli(vWorld) * vnHeliK(vColor, 0.18, 0.6)
             + vec3(0.92, 0.96, 1.0) * vnHead(vWorld) * max(dot(n, -uHeadDir), 0.0);
  vec3 col = vColor * light;
  if (vSurf > 2.5) {
    vec3 r = reflect(-v, n);
    col = mix(col, vnSky(normalize(vec3(r.x, abs(r.y) + 0.02, r.z))) + vnLamps(vWorld + r * 3.0), 0.6);
  }
  gl_FragColor = vec4(vnFog(col, vWorld), 1.0);
}
`;

  const SHADOW_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }
`;
  const SHADOW_FRAG = `
varying vec2 vUv;
void main() {
  float r = length(abs(vUv - 0.5) * 2.0);
  gl_FragColor = vec4(0.0, 0.0, 0.015, (1.0 - smoothstep(0.35, 1.0, r)) * 0.5);      // the same blob the props use
}
`;

  // Headlight / tail light pools on the road for every car (additive).
  const GLOW_VERT = `
attribute vec2 aKind;
varying vec2 vUv;
varying vec3 vWorld;
varying vec2 vKind;
void main() {
  vUv = uv; vKind = aKind;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const GLOW_FRAG = `
uniform float uLamp;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vUv;
varying vec3 vWorld;
varying vec2 vKind;
void main() {
  float along = 1.0 - vUv.y;                 // 0 at the car, 1 at the far end of the quad
  float side = abs(vUv.x - 0.5) * 2.0;
  float d = distance(vWorld, cameraPosition) * uFogDensity;
  float fog = exp(-d * d);
  vec3 col;
  if (vKind.x < 0.5) {
    float w = 0.22 + along * 0.62;
    float a = exp(-side * side / (w * w)) * smoothstep(0.0, 0.10, along) * pow(max(1.0 - along, 0.0), 1.5);
    col = vec3(1.0, 0.95, 0.8) * a * 0.20 * uLamp * vKind.y;
  } else {
    float a = exp(-side * side / 0.18) * smoothstep(0.0, 0.2, along) * pow(max(1.0 - along, 0.0), 2.0);
    col = vec3(1.0, 0.05, 0.05) * a * (0.16 + 0.5 * vKind.y) * uLamp;
  }
  gl_FragColor = vec4(col * fog, 1.0);
}
`;

  // ------------------------------------------------------------------ arcade car physics
  // c: { x, z, heading, vx, vz, w, steer, speed, maxSpeed, accel, brakeDecel, grip, slip, latAcc, spec }
  // The arcade core (the car goes where it points and the tyres pull the sideways speed back in) with what a real
  // car adds: a steering lock that shrinks with speed, a tyre grip curve, a rear axle that lets go under the
  // handbrake, on the power and under braking, weight transfer, and a body on springs that rocks over kerbs and bumps.
  const WB = 2.7;                                           // wheelbase the steering geometry uses
  const sstep = (x, a, b) => { const t = VN.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // Rough patches on the roads: the same places every time, so the suspension is worked wherever the car goes.
  function roughAt(x, z) {
    const gx = Math.floor(x / 9), gz = Math.floor(z / 9);
    for (let ix = gx - 1; ix <= gx + 1; ix++) {
      for (let iz = gz - 1; iz <= gz + 1; iz++) {
        let h = Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        if ((h & 255) > 64) continue;
        const dx = x - (ix + ((h >>> 8) & 255) / 255) * 9, dz = z - (iz + ((h >>> 16) & 255) / 255) * 9;
        if (dx * dx + dz * dz < 0.3) return true;
      }
    }
    return false;
  }

  VN.stepCar = function (c, inp, dt) {
    if (c.dentCool > 0) c.dentCool -= dt;
    const surf = W.surface(c.x, c.z), sand = surf === 2, grass = surf === 3;
    const spinning = c.spinT > 0;                 // knocked out of control: the car slides and rotates
    if (spinning) c.spinT -= dt;
    const gripMul = sand ? 0.55 : (grass ? 0.72 : 1);
    const vmax = Math.max(1, c.maxSpeed * (sand ? 0.45 : (grass ? 0.62 : 1)));
    let sn = Math.sin(c.heading), cs = Math.cos(c.heading);
    const vf0 = c.vx * sn + c.vz * cs;
    let vf = vf0, vl = c.vx * cs - c.vz * sn;
    const av = Math.abs(vf), fast = sstep(av, 24, 55);

    let sliding = false, yawT = 0;
    if (spinning) {
      // a spin-out: the car keeps sliding the way it was going, scrubbing off speed, while it comes all the way round
      const v = Math.hypot(vf, vl), k = v > 1e-3 ? Math.max(0, v - 5.5 * dt) / v : 0;
      vf *= k; vl *= k;
      yawT = VN.clamp((c.spinLeft || 0) * 4, -9, 9);
      if (c.spinLeft !== undefined) c.spinLeft -= yawT * dt;
      c.w = yawT; sliding = true;
    } else {
      // Steering lock shrinks with speed: at speed it is only a little more than the angle that asks for the most
      // the tyres can give, so a tap makes a small correction and a held key takes the car to its limit.
      const steerMax = Math.min(0.60, Math.atan(WB * c.latAcc * 1.5 / Math.max(vf * vf, 1)) + 0.012);
      c.steer += (-inp.steer * steerMax - c.steer) * Math.min(1, dt * (inp.steer === 0 ? 9 : 6));

      let acc = 0;
      if (inp.throttle > 0) {
        if (vf >= -0.5) acc += c.accel * inp.throttle * Math.max(0.05, 1 - Math.pow(Math.max(vf, 0) / vmax, 2.5));
        else acc += c.brakeDecel * 1.1;
      }
      if (inp.brake > 0) {
        if (vf > 0.8) acc -= c.brakeDecel * inp.brake;
        else acc -= c.accel * 0.6 * inp.brake * Math.max(0, 1 - Math.abs(vf) / Math.max(1, c.maxSpeed * 0.32));
      }
      if (inp.handbrake) acc -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, 8.5);
      acc -= vf * (0.03 + 0.0006 * Math.abs(vf)) * (sand ? 14 : (grass ? 5 : 1));
      if (inp.throttle === 0 && inp.brake === 0) acc -= Math.sign(vf) * Math.min(Math.abs(vf) / dt, 1.3);
      vf += acc * dt;

      // Tyres. sr is the tangent of the slip angle of the whole car. The grip is at its best up to the peak and
      // then comes off gradually, down to about half in a big slide, instead of switching off at a threshold.
      const sr = Math.abs(vl) / Math.max(av, 4);
      sliding = sr > 0.13 || Math.abs(vl) > c.slip;
      // How much of the cornering the driver is asking for, and how hard the tyres are already working.
      const yawCap = av > 5.5 ? c.latAcc / av : 2.6;
      const ask = VN.clamp(Math.abs(vf / WB * Math.tan(c.steer)) / yawCap, 0, 1), hard = Math.max(sstep(sr, 0.035, 0.17), ask * ask);
      // The rear axle carries the drive: the handbrake locks it, and it goes light on the power in a hard corner
      // or when the load moves forward under braking, more so at speed. It lets go at once and comes back over
      // about a third of a second, so a slide can be held and caught.
      const hb = !!inp.handbrake, gas = inp.throttle > 0.5 && vf > 3, brake = inp.brake > 0.3 && vf > 8;
      const rearT = hb ? 0.14 : 1 - (0.30 + 0.38 * fast) * (gas ? hard : 0) - (0.50 + 0.10 * fast) * (brake ? hard : 0);
      let rear = c.sRear === undefined ? 1 : c.sRear;
      rear += (rearT - rear) * Math.min(1, dt * (rearT < rear ? 16 : 3.4));
      c.sRear = rear;
      const curve = 1 - 0.5 * sstep(sr, 0.06, 0.55);
      vl -= vl * Math.min(1, c.grip * gripMul * curve * (0.10 + 0.90 * rear) * dt);

      yawT = VN.clamp(vf / WB * Math.tan(c.steer), -yawCap, yawCap);
      if (hb) yawT *= 1.55;
      else yawT *= 1 + (0.25 + 0.45 * fast) * (1 - rear) * hard;      // a light tail steps out further than the steering asks for
      c.w += (yawT - c.w) * Math.min(1, dt * (c.slideT > 0 ? 3.2 : 9));      // after a hit the car takes a moment to answer the wheel again
      if (c.slideT > 0) c.slideT -= dt;
    }
    c.heading += c.w * dt;

    c.x += (sn * vf + cs * vl) * dt; c.z += (cs * vf - sn * vl) * dt;
    // Kerbs and rough patches: each axle kicks the body when it crosses a kerb or meets a rough patch.
    if (!spinning) {
      const ax = c.spec.wheels;
      for (let k = 0; k < 2; k++) {
        const px = c.x + sn * ax[k], pz = c.z + cs * ax[k], up = W.surface(px, pz) === 1 ? 1 : 0, st = up | (roughAt(px, pz) ? 2 : 0);
        const key = k === 0 ? 'kF' : 'kR', was = c[key] === undefined ? st : c[key], v = (Math.min(av, 34) + 8) * (k === 0 ? 1 : -1);
        if (st !== was) {
          if ((was & 1) !== (st & 1)) {                               // onto the pavement, or back down
            c.heaveV = (c.heaveV || 0) + (st & 1 ? 0.026 : -0.020) * (Math.min(av, 30) + 8);
            c.pitchV = (c.pitchV || 0) - v * (st & 1 ? 0.016 : 0.012);    // the nose lifts when the front wheels climb
            if (st & 1) vf *= 0.985;                                   // the tyres scrub against the kerb
          }
          if ((was & 2) !== (st & 2)) {                               // a rough patch
            c.heaveV = (c.heaveV || 0) + 0.022 * Math.min(av, 34);
            c.pitchV = (c.pitchV || 0) - v * 0.011;
          }
        }
        c[key] = st;
      }
    }
    c.vx = sn * vf + cs * vl; c.vz = cs * vf - sn * vl;
    c.speed = vf; c.vl = vl;
    c.slipping = sliding || (inp.handbrake && Math.abs(vf) > 4) || (inp.throttle > 0.8 && vf < 5 && vf > -1);
    c.accelLong = (vf - vf0) / dt; c.accelLat = c.w * vf;
    c.surface = surf;
    c.wheelSpin += vf * dt / c.spec.wheelR;

    // static geometry: a row of circles along the body, close enough together that nothing fits between them
    c.impact = 0; c.wallNx = 0; c.wallNz = 0;
    sn = Math.sin(c.heading); cs = Math.cos(c.heading);
    const circ = c.spec.circles;
    for (let k = 0; k < circ.length; k++) {
      const cx = c.x + sn * circ[k], cz = c.z + cs * circ[k];
      if (!W.collideCircle(cx, cz, c.spec.cr, _hit)) continue;
      c.x += _hit.x - cx; c.z += _hit.z - cz;
      const vn = c.vx * _hit.nx + c.vz * _hit.nz;
      if (vn < 0) {
        c.vx -= 1.28 * vn * _hit.nx; c.vz -= 1.28 * vn * _hit.nz;
        c.vx *= 0.985; c.vz *= 0.985;
        const rx = sn * circ[k], rz = cs * circ[k];
        if (!spinning) c.w += (rz * _hit.nx - rx * _hit.nz) * (-vn) * 0.10;
        if (-vn > c.impact) { c.impact = -vn; c.wallNx = _hit.nx; c.wallNz = _hit.nz; c.wallX = cx - _hit.nx * c.spec.cr; c.wallZ = cz - _hit.nz * c.spec.cr; }
        if (-vn > 0.4 && VN.damage) {                         // grinding along a wall rubs the paint off
          const vt = Math.sqrt(Math.max(0, c.vx * c.vx + c.vz * c.vz - vn * vn));
          if (vt > 5) {
            const hx = cx - _hit.nx * c.spec.cr - c.x, hz = cz - _hit.nz * c.spec.cr - c.z;
            const ox = -(_hit.nx * cs - _hit.nz * sn), oz = -(_hit.nx * sn + _hit.nz * cs);
            VN.damage.scrape(c, hx * cs - hz * sn, hx * sn + hz * cs, Math.abs(oz) > Math.abs(ox) ? (oz > 0 ? 0 : 2) : (ox > 0 ? 1 : 3), vt * dt * 0.3 * Math.min(1, -vn / 1.2));
          }
        }
      }
    }
    c.w = VN.clamp(c.w, spinning ? -9 : -4, spinning ? 9 : 4);
    if (c.impact > 0) {
      // the body jumps and rocks on a hit, and the panel takes a dent
      c.heaveV = (c.heaveV || 0) + Math.min(1.5, c.impact * 0.07);
      c.rollV = (c.rollV || 0) - (c.wallNx * cs - c.wallNz * sn) * Math.min(12, c.impact) * 0.05;
      if (c.impact > 2.5 && VN.carVis.dent) VN.carVis.dent(c, c.wallX, c.wallZ, c.impact, c.wallNx, c.wallNz);
    }
  };

  // Two cars as rigid bodies: each has a mass and a moment of inertia, and the impulse of a contact acts at the
  // point of contact. The lighter car is pushed further and spins harder, and a nudge at a corner spins a car that
  // a square hit leaves alone. B may be a rail or parked car: it is knocked loose on contact.
  // Returns the closing speed of the hardest contact; VN.carHit says where that contact was.
  VN.carHit = { x: 0, z: 0, nx: 0, nz: 0, vt: 0, lamp: false };
  VN.collideCars = function (A, B) {
    const ca = A.spec.circles, cb = B.spec.circles, ra = A.spec.cr, rb = B.spec.cr;
    const sa = Math.sin(A.heading), csa = Math.cos(A.heading), sb = Math.sin(B.heading), csb = Math.cos(B.heading);
    const ma = A.mass || 1.3, mb = (B.mass || 1.3) * (B.mode === 'wreck' ? 2.5 : 1);
    const ia = ma * (A.spec.len * A.spec.len + A.spec.width * A.spec.width) * 0.096, ib = mb * (B.spec.len * B.spec.len + B.spec.width * B.spec.width) * 0.096;
    const pl = VN.player, ka = A === pl ? 0.55 : 1, kb = B === pl ? 0.55 : 1;      // the player's car keeps a little more of its line
    let impact = 0, hx = 0, hz = 0, hnx = 0, hnz = 0, hvt = 0;
    for (let i = 0; i < ca.length; i++) {
      for (let j = 0; j < cb.length; j++) {
        const ax = A.x + sa * ca[i], az = A.z + csa * ca[i];
        const bx = B.x + sb * cb[j], bz = B.z + csb * cb[j];
        const dx = ax - bx, dz = az - bz, rr = ra + rb, d2 = dx * dx + dz * dz;
        if (!(d2 < rr * rr && d2 > 1e-8)) continue;          // also rejects NaN
        const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, pen = rr - d;
        if (B.mode === 'rail' || B.mode === 'parked') {
          B.vx = sb * (B.speed || 0); B.vz = csb * (B.speed || 0); B.w = 0; B.mode = 'loose'; B.looseT = 0;
          if (B.onKnock) B.onKnock();
        }
        A.x += nx * pen * (mb / (ma + mb)); A.z += nz * pen * (mb / (ma + mb));
        B.x -= nx * pen * (ma / (ma + mb)); B.z -= nz * pen * (ma / (ma + mb));
        // the offset of the contact from the middle of each car, and how fast each is moving there
        const rax = sa * ca[i], raz = csa * ca[i], rbx = sb * cb[j], rbz = csb * cb[j];
        const rvx = A.vx + A.w * raz - B.vx - B.w * rbz, rvz = A.vz - A.w * rax - B.vz + B.w * rbx;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          const tx = -nz, tz = nx, vt = rvx * tx + rvz * tz;
          const ran = raz * nx - rax * nz, rbn = rbz * nx - rbx * nz;
          const jn = -1.22 * vn / (1 / ma + 1 / mb + ran * ran / ia + rbn * rbn / ib);
          // the cars rub along each other: friction drags the other one round
          const rat = raz * tx - rax * tz, rbt = rbz * tx - rbx * tz;
          const jt = VN.clamp(-vt / (1 / ma + 1 / mb + rat * rat / ia + rbt * rbt / ib), -0.4 * jn, 0.4 * jn);
          const jx = nx * jn + tx * jt, jz = nz * jn + tz * jt;
          A.vx += jx / ma; A.vz += jz / ma; B.vx -= jx / mb; B.vz -= jz / mb;
          A.w += ka * (raz * jx - rax * jz) / ia; B.w -= kb * (rbz * jx - rbx * jz) / ib;
          if (-vn > impact) { impact = -vn; hx = ax - nx * ra; hz = az - nz * ra; hnx = nx; hnz = nz; hvt = Math.abs(vt); }
          // both bodies rock on their springs
          if (-vn > 1.5) {
            const k0 = Math.min(1.4, -vn * 0.07), kA = k0 * mb / (ma + mb) * 2, kB = k0 * ma / (ma + mb) * 2;
            A.heaveV = (A.heaveV || 0) + kA; B.heaveV = (B.heaveV || 0) + kB;
            A.rollV = (A.rollV || 0) - (nx * csa - nz * sa) * kA * 0.9; B.rollV = (B.rollV || 0) + (nx * csb - nz * sb) * kB * 0.9;
          }
        }
      }
    }
    if (impact > 1.5) {
      const H = VN.carHit;
      H.x = hx; H.z = hz; H.nx = hnx; H.nz = hnz; H.vt = hvt; H.lamp = false;
      if (VN.damage) {
        const lax = hx - A.x, laz = hz - A.z, lbx = hx - B.x, lbz = hz - B.z;
        const la = VN.damage.hit(A, lax * csa - laz * sa, lax * sa + laz * csa, -(hnx * csa - hnz * sa), -(hnx * sa + hnz * csa), impact, hvt).lamp;
        const lb = VN.damage.hit(B, lbx * csb - lbz * sb, lbx * sb + lbz * csb, hnx * csb - hnz * sb, hnx * sb + hnz * csb, impact, hvt).lamp;
        H.lamp = la || lb;
      }
      if (pl && (A === pl || B === pl) && impact > 5) pl.slideT = Math.min(0.7, 0.2 + impact * 0.03);
      if (impact > 2.5 && VN.crash) VN.crash.fx(hx, hz, hnx, hnz, impact, hvt, A, B, H.lamp);
    }
    return impact;
  };

  // ------------------------------------------------------------------ visuals
  const MAXC = 48;
  const CV = VN.carVis = { wheels: null, wheelsLo: null, shadows: null, glows: null, flares: null, wheelN: 0, wheelLoN: 0, shadowN: 0, glowN: 0 };
  CV.SPECS = SPECS;
  CV.geometry = carGeometry;
  CV.wheelGeometry = wheelGeometry;

  CV.init = function (scene) {
    THREE = VN.THREE; tmp();
    const wm = VN.mat({ vert: WHEEL_VERT, frag: WHEEL_FRAG });
    CV.wheelMat = wm;                                          // the Blender wheels get their own double-sided copy (their rim barrel is a single strip)
    const wheels = new THREE.InstancedMesh(wheelGeometry(1), wm, MAXC * 8);
    wheels.frustumCulled = false; wheels.count = 0;
    scene.add(wheels); CV.wheels = wheels;
    const wheelsLo = new THREE.InstancedMesh(wheelGeometry(0), wm, MAXC * 8);
    wheelsLo.frustumCulled = false; wheelsLo.count = 0;
    scene.add(wheelsLo); CV.wheelsLo = wheelsLo;

    const shadows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      VN.mat({ vert: SHADOW_VERT, frag: SHADOW_FRAG, transparent: true, depthWrite: false, polygonOffset: 2 }), MAXC * 5);
    shadows.frustumCulled = false; shadows.count = 0; shadows.renderOrder = 2; shadows.layers.set(1);
    scene.add(shadows); CV.shadows = shadows;

    const gg = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0, 0, 0.5);
    const glows = new THREE.InstancedMesh(gg, VN.mat({ vert: GLOW_VERT, frag: GLOW_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }), MAXC * 2);
    const kind = new Float32Array(MAXC * 2 * 2);
    const aKind = new THREE.InstancedBufferAttribute(kind, 2); aKind.setUsage(THREE.DynamicDrawUsage);
    glows.geometry.setAttribute('aKind', aKind);
    glows.frustumCulled = false; glows.count = 0; glows.renderOrder = 3; glows.layers.set(1);
    scene.add(glows); CV.glows = glows; CV.kind = kind; CV.aKind = aKind;

    CV.flares = new VN.Flares(MAXC * 6, true);
    scene.add(CV.flares.mesh);
  };

  // The digits 0-9 for the unit numbers of the police cars, white on black, one cell each.
  let digitsTex = null;
  function digitTexture() {
    if (digitsTex) return digitsTex;
    const c = document.createElement('canvas'); c.width = 640; c.height = 96;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, 640, 96);
    x.fillStyle = '#fff'; x.font = '900 84px Arial Black, Impact, Segoe UI, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let i = 0; i < 10; i++) x.fillText(String(i), i * 64 + 32, 52);
    digitsTex = new THREE.CanvasTexture(c);
    digitsTex.generateMipmaps = false; digitsTex.minFilter = THREE.LinearFilter; digitsTex.magFilter = THREE.LinearFilter;
    return digitsTex;
  }
  // The damage of every instanced car: one column per instance, nine rows (see VN.damage.pack).
  let dmgTex = null, dmgArr = null;
  function dmgTexture() {
    if (dmgTex) return dmgTex;
    if (!THREE) THREE = VN.THREE;
    dmgArr = new Float32Array(GCAP * 9 * 4);
    dmgTex = new THREE.DataTexture(dmgArr, GCAP, 9, THREE.RGBAFormat, THREE.FloatType);
    dmgTex.minFilter = THREE.NearestFilter; dmgTex.magFilter = THREE.NearestFilter; dmgTex.generateMipmaps = false; dmgTex.needsUpdate = true;
    return dmgTex;
  }
  CV.material = function (type, paint, model) {
    const spec = SPECS[type];
    return VN.mat({
      uniforms: {
        uPaint: { value: new THREE.Color().setRGB(paint ? paint[0] : 1, paint ? paint[1] : 1, paint ? paint[2] : 1) },
        uState: { value: new THREE.Vector4() }, uModel: { value: model ? 1 : 0 }, uPhase: { value: Math.random() }, uPop: { value: 0 },
        uHinge: { value: new THREE.Vector2(spec.hinge ? spec.hinge[0] : 0, spec.hinge ? spec.hinge[1] : 0) },
        uArch: { value: new THREE.Vector4(spec.wheels[0], spec.wheels[1], spec.wheelR + 0.085, spec.wheelR) },
        uKind: { value: new THREE.Vector4(spec.kind, type === 'police' ? 1 : (type === 'taxi' ? 2 : 0), spec.keys[3][1], spec.belt) },
        uGlow: { value: new THREE.Vector4(0, 0, 0, 0) }, uGlassTint: { value: type === 'bus' ? 0.8 : 0.62 }, uLampPos: { value: new THREE.Vector2(spec.head[0], spec.head[1]) },
        tDigits: { value: digitTexture() }, uNum: { value: 0 },
        uDent: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
        uDmgA: { value: new THREE.Vector4() }, uDmgB: { value: new THREE.Vector4() }, uDmgC: { value: new THREE.Vector4() }, uDmgD: { value: new THREE.Vector4() },
        uBump: { value: new THREE.Vector4(spec.width * 0.5 - 0.03, 0.42, spec.len * 0.5 - 0.08, -spec.len * 0.5 + 0.08) },
        tDmg: { value: dmgTexture() }
      },
      vert: CAR_VERT, frag: CAR_FRAG
    });
  };

  CV.make = function (type, paint) {
    if (!THREE) THREE = VN.THREE;
    tmp();
    carGeometry(type, 1);
    const mat = CV.material(type, paint);
    const mesh = new THREE.Mesh(carGeometry(type, 1), mat);
    mesh.rotation.order = 'YXZ';
    return { type, spec: SPECS[type], top: roofY[type], mesh, mat, x: 0, z: 0, heading: 0, steerVis: 0, wheelSpin: 0, roll: 0, pitch: 0, lights: 0, brake: 0, siren: 0, hazard: 0, pop: 0, vx: 0, vz: 0, w: 0 };
  };

  CV.begin = function () {
    CV.wheelN = 0; CV.wheelLoN = 0; CV.shadowN = 0; CV.glowN = 0; CV.flares.begin();
    if (CV.glb) for (const t in CV.glb) { const g = CV.glb[t]; g.hi.n = 0; g.lo.n = 0; g.wheels.n = 0; if (g.glass) g.glass.n = 0; if (g.sign) g.sign.n = 0; }
  };

  // Wheels and the soft shadow under a body; shared by moving cars and the instanced parked cars.
  CV.wheelsFor = function (c, far) {
    tmp();
    const spec = c.spec, h = c.heading, sn = Math.sin(h), cs = Math.cos(h), wx = spec.track, wz = spec.wheels;
    _s.set(spec.wheelW, spec.wheelR, spec.wheelR);
    for (let i = 0; i < 4; i++) {
      const lx = (i % 2 === 0 ? -1 : 1) * wx, lz = i < 2 ? wz[0] : wz[1];
      _p.set(c.x + cs * lx + sn * lz, spec.wheelR, c.z - sn * lx + cs * lz);
      _e.set(c.wheelSpin || 0, h + (i < 2 ? (c.steerVis || 0) : 0), 0, 'YXZ'); _q.setFromEuler(_e);
      _m.compose(_p, _q, _s);
      if (far) { if (CV.wheelLoN < MAXC * 8) _m.toArray(CV.wheelsLo.instanceMatrix.array, CV.wheelLoN++ * 16); }
      else if (CV.wheelN < MAXC * 8) _m.toArray(CV.wheels.instanceMatrix.array, CV.wheelN++ * 16);
    }
  };
  CV.shadowFor = function (c) {
    tmp();
    if (CV.shadowN >= MAXC * 5) return;
    const spec = c.spec, h = c.heading, sn = Math.sin(h), cs = Math.cos(h), A = CV.shadows.instanceMatrix.array;
    const gy = (c.x < -517 || c.x > 522 || Math.abs(c.z) > 522) ? VN.world.sandHeight(c.x, c.z) + 0.03 : 0.03;      // the beach slopes away
    _e.set(0, h, 0, 'XYZ'); _q.setFromEuler(_e);
    _p.set(c.x, gy, c.z); _s.set(spec.width + 0.7, 1, spec.len + 0.8);
    _m.compose(_p, _q, _s); _m.toArray(A, CV.shadowN++ * 16);
    _s.set(spec.wheelW + 0.45, 1, spec.wheelR * 1.7);                 // a dark patch where each tyre meets the road
    for (let i = 0; i < 4; i++) {
      const lx = (i % 2 === 0 ? -1 : 1) * spec.track, lz = i < 2 ? spec.wheels[0] : spec.wheels[1];
      _p.set(c.x + cs * lx + sn * lz, gy + 0.005, c.z - sn * lx + cs * lz);
      _m.compose(_p, _q, _s); _m.toArray(A, CV.shadowN++ * 16);
    }
  };

  // ------------------------------------------------------------------ Blender-made vehicles
  // assets/<type>.glb baked into the car vertex format (VN.models). Every type is drawn with three instanced
  // meshes: the body at full detail, a reduced body for the cars further away, and the wheels of the nearest cars
  // (cars further away get the simple procedural wheels).
  const GCAP = 96;
  CV.glb = null;
  // How the head lamps and the light bar look in the mirror image under the road (brightness gain, width and length
  // as fractions of the view height at that distance): a thin bar there becomes a long streak on the wet asphalt.
  CV.mir = { head: [1.2, 0.012, 0.30], siren: [0.65, 0.012, 0.30] };
  CV.useModels = function (models, scene) {
    tmp();
    const out = {};
    for (const type in models) {
      const b = models[type], mat = CV.material(type, null, true);
      const body = (geo, m) => {
        const g = geo.clone(), mesh = new THREE.InstancedMesh(g, m || mat, GCAP);
        const at = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(GCAP * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
        const col = at(3), st = at(4), ph = at(1), num = at(1);
        g.setAttribute('aIColor', col); g.setAttribute('aIState', st); g.setAttribute('aIPhase', ph); g.setAttribute('aINum', num);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.frustumCulled = false; mesh.count = 0;
        scene.add(mesh);
        return { mesh, col, st, ph, num, n: 0 };
      };
      const wm = new THREE.InstancedMesh(b.wheel.clone(), VN.mat({ vert: WHEEL_VERT, frag: WHEEL_FRAG, side: THREE.DoubleSide }), GCAP * 4);
      wm.instanceMatrix.setUsage(THREE.DynamicDrawUsage); wm.frustumCulled = false; wm.count = 0;
      scene.add(wm);
      const rec = { type, hi: body(b.body), lo: body(b.bodyLo), wheels: { mesh: wm, n: 0 }, hubs: b.hubs, top: b.top, siren: b.siren || null };
      if (b.glass) {
        const gm = VN.mat({ uniforms: CV.material(type, null, true).uniforms, vert: CAR_VERT, frag: BUS_GLASS_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide });
        rec.glass = body(b.glass, gm);
      }
      if (b.sign) {
        const g = b.sign.clone(), mesh = new THREE.InstancedMesh(g, VN.mat({ uniforms: { tRoutes: { value: makeRouteAtlas() } }, vert: BUS_SIGN_VERT, frag: BUS_SIGN_FRAG }), GCAP);
        const route = new THREE.InstancedBufferAttribute(new Float32Array(GCAP), 1); route.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute('aIRoute', route);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.frustumCulled = false; mesh.count = 0;
        scene.add(mesh);
        rec.sign = { mesh, route, n: 0 };
      }
      out[type] = rec;
    }
    CV.glb = out;
  };

  // Writes a car into the instanced meshes of its Blender-made model; false when there is none for its type.
  // hiDist / wheelDist: the distance (m) up to which the full body / the model's own wheels are drawn.
  CV.glbFor = function (c, hiDist, wheelDist) {
    const g = CV.glb && (CV.glb[c.type] || (c.type === 'unmarked' ? CV.glb.sedan : null));
    if (!g) return false;
    tmp();
    const h = c.heading, sn = Math.sin(h), cs = Math.cos(h), vw = VN.view;
    const dc = (c.x - vw.x) * (c.x - vw.x) + (c.z - vw.z) * (c.z - vw.z);
    const L = dc > hiDist * hiDist ? g.lo : g.hi;
    if (L.n < GCAP) {
      const i = L.n++;
      _p.set(c.x, c.heave || 0, c.z); _e.set(c.pitch || 0, h, c.roll || 0, 'YXZ'); _q.setFromEuler(_e); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
      _m.toArray(L.mesh.instanceMatrix.array, i * 16);
      const pc = c.color || c.mat.uniforms.uPaint.value, flat = pc.r === undefined;
      L.col.array[i * 3] = flat ? pc[0] : pc.r; L.col.array[i * 3 + 1] = flat ? pc[1] : pc.g; L.col.array[i * 3 + 2] = flat ? pc[2] : pc.b;
      const st = L.st.array, k = i * 4;
      st[k] = c.lights || 0; st[k + 1] = c.brake || 0; st[k + 2] = c.siren || 0; st[k + 3] = c.hazard || 0;
      L.ph.array[i] = c.mat ? c.mat.uniforms.uPhase.value : 0;
      L.num.array[i] = c.unit || 0;
      if (VN.damage && dmgArr) { VN.damage.pack(c, dmgArr, i, GCAP * 4); CV.dmgDirty = true; }
      if (L === g.hi) {
        if (g.glass && g.glass.n < GCAP) { const j = g.glass.n++; _m.toArray(g.glass.mesh.instanceMatrix.array, j * 16); }
        if (g.sign && g.sign.n < GCAP) { const j = g.sign.n++; _m.toArray(g.sign.mesh.instanceMatrix.array, j * 16); g.sign.route.array[j] = c.route || 0; }
      }
    }
    if (dc < wheelDist * wheelDist) {
      const W = g.wheels;
      for (let k = 0; k < 4 && W.n < GCAP * 4; k++) {
        const hub = g.hubs[k], front = k < 2;
        _p.set(c.x + cs * hub.x + sn * hub.z, hub.y, c.z - sn * hub.x + cs * hub.z);
        _e.set(c.wheelSpin || 0, h + (front ? (c.steerVis || 0) : 0) + (hub.x > 0 ? 0 : Math.PI), 0, 'YXZ'); _q.setFromEuler(_e); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
        _m.toArray(W.mesh.instanceMatrix.array, W.n++ * 16);
      }
    } else CV.wheelsFor(c, true);
    return true;
  };

  CV.draw = function (c, time) {
    tmp();
    const spec = c.spec, h = c.heading, sn = Math.sin(h), cs = Math.cos(h);
    const m = c.mesh, u = c.mat.uniforms, glb = CV.glb && (CV.glb[c.type] || (c.type === 'unmarked' ? CV.glb.sedan : null));
    if (glb) {
      m.visible = false;                               // drawn by the instanced model of its type instead
      c.top = glb.top;
      const bus = c.type === 'bus'; CV.glbFor(c, bus ? 110 : 55, bus ? 80 : 45);
    } else {
      m.position.set(c.x, c.heave || 0, c.z);
      m.rotation.set(c.pitch, h, c.roll);
      u.uState.value.set(c.lights, c.brake, c.siren, c.hazard); u.uPop.value = c.pop || 0; u.uNum.value = c.unit || 0; if (VN.damage) VN.damage.uniforms(c, u);
      const vw = VN.view, dc = (c.x - vw.x) * (c.x - vw.x) + (c.z - vw.z) * (c.z - vw.z);
      const far = dc > 75 * 75;
      if (c.model) VN.carModel.draw(c, time);            // the glTF player car brings its own body, wheels and lamps
      else { m.geometry = carGeometry(c.type, far ? 0 : 1); CV.wheelsFor(c, far); }
    }
    CV.shadowFor(c);

    // light pools + flares
    if (c.lights > 0.5) {
      const lamps = c.dmg ? c.dmg.lamps : null;
      const ga = CV.glows.instanceMatrix.array, okF = VN.damage ? VN.damage.lampsOk(c, true) : 1, okR = VN.damage ? VN.damage.lampsOk(c, false) : 1;
      if (okF > 0) {                                   // the pool of the head lamps, gone when both are broken
        const k = CV.glowN * 2;
        _s.set(5.5, 1, 11);
        _p.set(c.x + sn * (spec.len * 0.5 - 0.5), 0.05, c.z + cs * (spec.len * 0.5 - 0.5)); _e.set(0, h, 0, 'XYZ'); _q.setFromEuler(_e);
        _m.compose(_p, _q, _s); _m.toArray(ga, CV.glowN * 16);
        CV.kind[k] = 0; CV.kind[k + 1] = 1; CV.glowN++;
      }
      if (okR > 0) {
        const k = CV.glowN * 2;
        _s.set(3.2, 1, 4);
        _p.set(c.x - sn * (spec.len * 0.5 - 0.3), 0.05, c.z - cs * (spec.len * 0.5 - 0.3)); _e.set(0, h + Math.PI, 0, 'XYZ'); _q.setFromEuler(_e);
        _m.compose(_p, _q, _s); _m.toArray(ga, CV.glowN * 16);
        CV.kind[k] = 1; CV.kind[k + 1] = c.brake; CV.glowN++;
      }

      const fl = CV.flares, tl = 0.45 + c.brake * 1.6, M = CV.mir.head;
      if (c.model) {
        // the glows sit on the model's own lamps: four round tail lamps in the light bar, and the head lamps only when they face the camera
        const L = c.model.vis.lamps, vw = VN.view;
        const ahead = (vw.x - c.x) * sn + (vw.z - c.z) * cs > 0.5;
        for (let i = 0; i < L.length; i++) {
          const q = L[i], broken = lamps && lamps[q.head ? (q.x > 0 ? 0 : 1) : (q.x > 0 ? 2 : 3)] >= 0.5;
          if (broken) continue;
          if (q.head) { if (ahead) fl.add(c.x + cs * q.x + sn * q.z, q.y, c.z - sn * q.x + cs * q.z, 1.0, 0.95, 0.8, 0.95, 0.55, 1, M[0], M[1], M[2]); }
          else for (const k of [1, 0.42]) fl.add(c.x + cs * q.x * k + sn * q.z, q.y, c.z - sn * q.x * k + cs * q.z, 1.0, 0.05, 0.05, k < 1 ? tl * 0.8 : tl, k < 1 ? 0.3 : 0.38, 0);
        }
      } else {
        const hy = spec.lightY + (c.pop || 0) * 0.26;
        // like the light bar, the head lamp glow shrinks with the camera near it and is gone inside three metres, so a
        // car right in front of the camera does not wash out the view
        const near = VN.clamp((Math.hypot(c.x - VN.view.x, c.z - VN.view.z) - 3) / 9, 0, 1);
        for (let sgn = -1; sgn <= 1; sgn += 2) {
          const lx = sgn * spec.head[0], lz = spec.head[2];
          if (near > 0.02 && !(lamps && lamps[sgn > 0 ? 0 : 1] >= 0.5)) fl.add(c.x + cs * lx + sn * lz, hy, c.z - sn * lx + cs * lz, 1.0, 0.95, 0.8, 0.95 * near, 0.55, 1, M[0], M[1], M[2]);
          const tx = sgn * spec.tail[0], tz = spec.tail[2];
          if (!(lamps && lamps[sgn > 0 ? 2 : 3] >= 0.5)) fl.add(c.x + cs * tx + sn * tz, spec.tail[1], c.z - sn * tx + cs * tz, 1.0, 0.05, 0.05, tl, 0.5, 0);
        }
      }
    }
    if (c.siren > 0.5) {
      const ph = (time * 2.6 + u.uPhase.value) % 1, fl = CV.flares, sp = glb && glb.siren;
      const y = sp ? sp.y : spec.roof[1] + 0.16, z = sp ? sp.z : spec.roof[2], sx = sp ? sp.x : 0.33;
      const on = (ph * 4) % 1 < 0.55;
      if (on) {
        const red = ph < 0.5;
        // close to the camera the flare shrinks with it and is gone inside six metres, so the light bar stays readable instead of washing out the roof
        const near = VN.clamp((Math.hypot(c.x - VN.view.x, c.z - VN.view.z) - 6) / 16, 0, 1);
        if (near > 0.02) fl.add(c.x + cs * (red ? -sx : sx) + sn * z, y, c.z - sn * (red ? -sx : sx) + cs * z, red ? 1 : 0.1, red ? 0.05 : 0.3, red ? 0.08 : 1, 1.7 * near, 2.3 * near, 0, CV.mir.siren[0], CV.mir.siren[1], CV.mir.siren[2]);
      }
    }
  };

  // body lean from cornering / acceleration, the visible front wheel angle, and the pop-up lights
  // The sprung body. Pitch, roll and heave are damped springs: the body squats on the power, dives under braking,
  // leans out of a corner, and rocks over kerbs, rough patches and hits instead of snapping to a pose.
  CV.tilt = function (c, dt) {
    const k = Math.min(dt, 0.033);
    const pT = VN.clamp(-(c.accelLong || 0) * 0.0042, -0.065, 0.08), rT = VN.clamp((c.accelLat || 0) * 0.0062, -0.10, 0.10);
    c.pitchV = (c.pitchV || 0) + ((pT - (c.pitch || 0)) * 95 - (c.pitchV || 0) * 11) * k;
    c.pitch = (c.pitch || 0) + c.pitchV * k;
    c.rollV = (c.rollV || 0) + ((rT - (c.roll || 0)) * 95 - (c.rollV || 0) * 10) * k;
    c.roll = (c.roll || 0) + c.rollV * k;
    c.heaveV = (c.heaveV || 0) + (-(c.heave || 0) * 170 - (c.heaveV || 0) * 9) * k;
    c.heave = VN.clamp((c.heave || 0) + c.heaveV * k, -0.06, 0.14);
    c.steerVis = c.steer || 0;
    c.pop = VN.damp(c.pop || 0, c.lights > 0.5 ? 1 : 0, 7, dt);
  };

  // Damage where something struck the car at (wx, wz) with closing speed power; (nx, nz) is the normal of the
  // surface that was struck (a wall's normal, or the direction the other car came from). The state is kept on the
  // car (VN.damage) and drawn by the car shader; the player's glTF model is dented for real as well.
  CV.dent = function (c, wx, wz, power, nx, nz) {
    if (!c) return;
    const sn = Math.sin(c.heading), cs = Math.cos(c.heading), dx = wx - c.x, dz = wz - c.z, sp = c.spec;
    const lx = VN.clamp(dx * cs - dz * sn, -sp.width * 0.5, sp.width * 0.5), lz = VN.clamp(dx * sn + dz * cs, -sp.len * 0.5, sp.len * 0.5);
    if (nx === undefined) { nx = -dx; nz = -dz; }
    const vt = Math.sqrt(Math.max(0, c.vx * c.vx + c.vz * c.vz - Math.pow(c.vx * nx + c.vz * nz, 2)));
    if (VN.damage) VN.damage.hit(c, lx, lz, -(nx * cs - nz * sn), -(nx * sn + nz * cs), power, vt);
    if (c.model && VN.carModel.dent && !(c.dentCool > 0)) { c.dentCool = 0.25; VN.carModel.dent(c, wx, wz, power); }
  };

  CV.end = function () {
    CV.wheels.count = CV.wheelN; CV.wheels.instanceMatrix.needsUpdate = true;
    CV.wheelsLo.count = CV.wheelLoN; CV.wheelsLo.instanceMatrix.needsUpdate = true;
    CV.shadows.count = CV.shadowN; CV.shadows.instanceMatrix.needsUpdate = true;
    CV.glows.count = CV.glowN; CV.glows.instanceMatrix.needsUpdate = true; CV.aKind.needsUpdate = true;
    CV.flares.end();
    if (CV.dmgDirty && dmgTex) { dmgTex.needsUpdate = true; CV.dmgDirty = false; }
    if (CV.glb) for (const t in CV.glb) {
      const g = CV.glb[t];
      for (const L of [g.hi, g.lo]) { L.mesh.count = L.n; L.mesh.instanceMatrix.needsUpdate = true; L.col.needsUpdate = true; L.st.needsUpdate = true; L.ph.needsUpdate = true; L.num.needsUpdate = true; }
      g.wheels.mesh.count = g.wheels.n; g.wheels.mesh.instanceMatrix.needsUpdate = true;
      if (g.glass) { g.glass.mesh.count = g.glass.n; g.glass.mesh.instanceMatrix.needsUpdate = true; }
      if (g.sign) { g.sign.mesh.count = g.sign.n; g.sign.mesh.instanceMatrix.needsUpdate = true; g.sign.route.needsUpdate = true; }
    }
  };
})(window.VN = window.VN || {});
