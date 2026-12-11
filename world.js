(function (VN) {
  'use strict';
  const C = VN.CFG;

  function lin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function hex(h) { const n = parseInt(h.slice(1), 16); return [lin(((n >> 16) & 255) / 255), lin(((n >> 8) & 255) / 255), lin((n & 255) / 255)]; }
  VN.hex = hex;

  // Original sign names for the neon atlas (generic words only).
  VN.SIGNS = ['HOTEL', 'FLAMINGO', 'CORAL', 'MIRAGE', 'PALMS', 'NEON', 'LAGOON', 'CABANA', 'TROPIC', 'SUNSET', 'PARADISO', 'OCEANA',
    'VELVET', 'ELECTRA', 'MOONLIGHT', 'STARDUST', 'AURORA', 'SOLARIS', 'BAR', 'CLUB', 'DINER', 'ARCADE',
    'SURF', 'COCKTAILS', 'PIZZA', 'TACOS', 'CAFE', 'LIQUOR', 'PAWN', 'TATTOO', 'MOTEL', 'VACANCY'];

  const W = VN.world = {
    blocks: new Uint8Array(100),   // 0 normal, 1 park, 2 parking lot  (index j * 10 + i)
    buildings: [], neon: [], signs: [], props: [], poles: [], umbrellas: [],
    signals: [], signalHeads: [], lifeguards: [], palms: [], pickups: [], boxes: [], circles: [], lamps: [], cells: null
  };

  function blockRect(i, j) {
    return {
      x0: VN.roadX(i) + VN.aveHW(i) + C.SIDEWALK,
      x1: VN.roadX(i + 1) - C.ROAD_HW - C.SIDEWALK,
      z0: VN.roadZ(j) + C.ROAD_HW + C.SIDEWALK,
      z1: VN.roadZ(j + 1) - C.ROAD_HW - C.SIDEWALK
    };
  }
  W.blockRect = blockRect;

  W.generate = function () {
    const rng = VN.rng(1986);
    const pick = (a) => a[Math.floor(rng() * a.length)];
    const PASTEL = ['#f29bbd', '#f6c28f', '#8fe3c4', '#6fcfe0', '#9d86e8', '#f3e6c4', '#eceae2', '#e8785e', '#86bff0', '#f2e27a', '#5fb7a6', '#d9c7a0', '#e9a15f', '#7d8fb8'].map(hex);
    const NEON = ['#ff2e97', '#21e6ff', '#b14cff'].map(hex);
    const ACCENT = ['#19c3d6', '#ff5fa2', '#8f6bff', '#ffb347', '#2ee6a8', '#ffffff'].map(hex);

    // ---- special blocks: a few parks and parking lots, never on the beachfront row
    const cand = [];
    for (let j = 0; j < 10; j++) for (let i = 1; i < 10; i++) cand.push([i, j]);
    for (let k = cand.length - 1; k > 0; k--) { const r = Math.floor(rng() * (k + 1)); const t = cand[k]; cand[k] = cand[r]; cand[r] = t; }
    for (let k = 0; k < cand.length; k++) W.blocks[cand[k][1] * 10 + cand[k][0]] = k < 8 ? 1 : (k < 15 ? 2 : 0);
    W.blocks[55] = 3;            // the downtown hotel tower stands on its own plaza

    const addPalm = (x, z, s) => {
      W.palms.push({ x, z, s, rot: rng() * 6.283, tint: 0.82 + rng() * 0.36 });
      W.circles.push({ x, z, r: 0.3 * s });
    };
    const addPickup = (x, z) => {
      const r = rng();
      W.pickups.push({ x, z, value: r < 0.4 ? 100 : (r < 0.75 ? 200 : (r < 0.93 ? 250 : 500)), active: true, respawnAt: 0, phase: rng() * 6.283, dirty: false });
    };

    function subdivide(r, maxS, depth, out) {
      const w = r.x1 - r.x0, d = r.z1 - r.z0;
      if (depth >= 4 || (w <= maxS && d <= maxS)) { out.push(r); return; }
      const splitX = w > d ? true : (w < d ? false : rng() < 0.5);
      if (splitX) {
        if (w < 30) { out.push(r); return; }
        const s = r.x0 + VN.clamp(w * (0.36 + rng() * 0.28), 14, w - 14);
        subdivide({ x0: r.x0, x1: s, z0: r.z0, z1: r.z1 }, maxS, depth + 1, out);
        subdivide({ x0: s, x1: r.x1, z0: r.z0, z1: r.z1 }, maxS, depth + 1, out);
      } else {
        if (d < 30) { out.push(r); return; }
        const s = r.z0 + VN.clamp(d * (0.36 + rng() * 0.28), 14, d - 14);
        subdivide({ x0: r.x0, x1: r.x1, z0: r.z0, z1: s }, maxS, depth + 1, out);
        subdivide({ x0: r.x0, x1: r.x1, z0: s, z1: r.z1 }, maxS, depth + 1, out);
      }
    }

    function addBuilding(lot, bi, bj, kind) {
      const inset = 1.2 + rng() * 2.6;
      const x0 = lot.x0 + inset, x1 = lot.x1 - inset, z0 = lot.z0 + inset, z1 = lot.z1 - inset;
      const w = x1 - x0, d = z1 - z0;
      if (w < 9 || d < 9) return;
      let floors;
      if (kind === 2) floors = 3 + Math.floor(rng() * 5);          // beachfront hotels
      else if (kind === 1) floors = 3 + Math.floor(rng() * 6);     // downtown
      else floors = 1 + Math.floor(rng() * rng() * 5);             // low-rise everywhere else
      if (rng() < 0.035) floors += 3;
      const h = floors * C.FLOOR_H + 0.9;
      const wall = pick(PASTEL), accent = pick(ACCENT);
      // beachfront hotels are outlined in pink, cyan and magenta, like the neon coast they stand on (the pick above is
      // kept, so the rest of the city comes out of the same random sequence as before)
      let neon = pick(NEON);
      if (kind === 2) neon = neon === NEON[2] ? hex('#ff3df0') : neon;
      const flick = rng() > 0.94 ? 0.5 + rng() * 0.5 : 0;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const R = blockRect(bi, bj);
      const onW = lot.x0 - R.x0 < 0.01, onE = R.x1 - lot.x1 < 0.01, onN = lot.z0 - R.z0 < 0.01, onS = R.z1 - lot.z1 < 0.01;
      const corner = (onW || onE) && (onN || onS);
      const rad = corner && w > 14 && d > 14 && (kind > 0 || rng() < 0.6) ? 2.0 + rng() * 1.8 : 0.3;
      const b = { x: cx, z: cz, w, d, h, wall, accent, neon, seed: Math.floor(rng() * 997), kind, corner, r: rad, floors, nx: 0, nz: 0, faces: [] };
      W.buildings.push(b);
      W.boxes.push({ x0, x1, z0, z1, h, solid: true });

      // ---- neon trim (pink / cyan / purple)
      const o = 0.13, t = 0.22;
      const nbox = (x, y, z, sx, sy, sz) => W.neon.push({ x, y, z, sx, sy, sz, c: neon, flick });
      const rr = rad > 0.6 ? rad : 0, sw = w - 2 * rr, sd = d - 2 * rr;
      const ring = (y) => {
        nbox(cx, y, z0 - o, sw, t, t); nbox(cx, y, z1 + o, sw, t, t);
        nbox(x0 - o, y, cz, t, t, sd); nbox(x1 + o, y, cz, t, t, sd);
        if (rr > 0) {
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            for (let k = 0; k < 3; k++) {
              const a = (k + 0.5) / 3 * Math.PI / 2, dx = Math.cos(a), dz = Math.sin(a), len = (rr + o) * 0.56;
              nbox(cx + sx * (w / 2 - rr + (rr + o) * dx), y, cz + sz * (d / 2 - rr + (rr + o) * dz), Math.abs(dz) * len + t, t, Math.abs(dx) * len + t);
            }
          }
        }
      };
      ring(h + 0.06);
      if (floors >= 2 && rng() < 0.6) ring(C.FLOOR_H + 0.12);
      if (floors >= 3 && rng() < 0.45) {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) nbox(cx + sx * (w / 2 - rr + (rr + o) * 0.7071), (h + 0.3) / 2, cz + sz * (d / 2 - rr + (rr + o) * 0.7071), t, h - 0.3, t);
      }
      if (floors >= 5 && rng() < 0.5) ring(Math.floor(floors / 2) * C.FLOOR_H);

      // ---- rooftop units
      const units = 1 + Math.floor(rng() * 2);
      for (let u = 0; u < units && w > 10 && d > 10; u++) {
        const sx = 1.6 + rng() * 2.2, sz = 1.6 + rng() * 2.2, sy = 0.8 + rng() * 0.8;
        W.props.push({ x: x0 + 2 + rng() * (w - 4 - sx), y: h + sy / 2, z: z0 + 2 + rng() * (d - 4 - sz), sx, sy, sz, c: [0.5, 0.51, 0.54] });
      }

      // ---- signs on the facade that faces the nearest road (beachfront hotels face the ocean)
      let nx = 0, nz = 0;
      if (kind === 2 && rng() < 0.75) nx = -1;
      else {
        const dl = cx - R.x0, dr = R.x1 - cx, dn = cz - R.z0, ds = R.z1 - cz;
        const m = Math.min(dl, dr, dn, ds);
        if (m === dl) nx = -1; else if (m === dr) nx = 1; else if (m === dn) nz = -1; else nz = 1;
      }
      {
        b.nx = nx; b.nz = nz; b.faces = [[nx, nz]];
        if (corner) { const fl = []; if (onW) fl.push([-1, 0]); if (onE) fl.push([1, 0]); if (onN) fl.push([0, -1]); if (onS) fl.push([0, 1]); b.faces = fl; }
      }
      const fw = nx !== 0 ? d : w;
      const rot = Math.atan2(nx, nz);
      const px = nx !== 0 ? (nx < 0 ? x0 - 0.2 : x1 + 0.2) : cx;
      const pz = nz !== 0 ? (nz < 0 ? z0 - 0.2 : z1 + 0.2) : cz;
      const tint = pick(NEON);
      const idx = Math.floor(rng() * VN.SIGNS.length);
      if (rng() < 0.62) {
        const sw = VN.clamp(Math.min(fw * 0.62, 12), 3.2, 12), sh = sw / 4;
        const sy = floors >= 2 ? C.FLOOR_H + 0.45 + sh / 2 : h + 0.3 + sh / 2;
        W.signs.push({ x: px, y: sy, z: pz, rot, w: sw, h: sh, idx, tint, vert: 0 });
      }
      if (floors >= 4 && rng() < 0.55) {
        // vertical blade sign, the classic hotel marker
        const hb = Math.min(h * 0.55, 11), y0 = h - hb - 0.6, dep = 2.4;
        const off = (rng() - 0.5) * fw * 0.4;
        const bx = nx !== 0 ? (nx < 0 ? x0 - dep / 2 : x1 + dep / 2) : cx + off;
        const bz = nz !== 0 ? (nz < 0 ? z0 - dep / 2 : z1 + dep / 2) : cz + off;
        W.props.push({ x: bx, y: y0 + hb / 2, z: bz, sx: nx !== 0 ? dep : 0.5, sy: hb, sz: nx !== 0 ? 0.5 : dep, c: accent });
        const ex = nx !== 0 ? (nx < 0 ? x0 - dep : x1 + dep) : bx, ez = nz !== 0 ? (nz < 0 ? z0 - dep : z1 + dep) : bz;
        const tx = nz !== 0 ? 1 : 0, tz = nx !== 0 ? 1 : 0;
        nbox(ex + tx * 0.25, y0 + hb / 2, ez + tz * 0.25, t, hb, t);
        nbox(ex - tx * 0.25, y0 + hb / 2, ez - tz * 0.25, t, hb, t);
        nbox(ex, y0, ez, nx !== 0 ? t : 0.5 + 2 * t, t, nx !== 0 ? 0.5 + 2 * t : t);
        nbox(ex, y0 + hb, ez, nx !== 0 ? t : 0.5 + 2 * t, t, nx !== 0 ? 0.5 + 2 * t : t);
        const sw = Math.min(2.0, hb * 0.9 / 4 * 1.2);
        for (const s of [-1, 1]) {
          W.signs.push({ x: bx + tx * s * 0.27, y: y0 + hb / 2, z: bz + tz * s * 0.27, rot: Math.atan2(tx * s, tz * s), w: sw, h: hb * 0.9, idx, tint, vert: 1 });
        }
      }
    }

    for (let j = 0; j < 10; j++) {
      for (let i = 0; i < 10; i++) {
        const type = W.blocks[j * 10 + i];
        const R = blockRect(i, j);
        const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
        if (type === 1) {            // park
          for (let k = 0; k < 14; k++) {
            let x, z, tries = 0;
            do { x = R.x0 + 4 + rng() * (R.x1 - R.x0 - 8); z = R.z0 + 4 + rng() * (R.z1 - R.z0 - 8); tries++; }
            while (tries < 8 && (Math.abs(x - cx) < 3.2 || Math.abs(z - cz) < 3.2 || Math.hypot(x - cx, z - cz) < 8.5));
            addPalm(x, z, 0.85 + rng() * 0.45);
          }
          addPickup(cx, cz);
          if (rng() < 0.6) addPickup(cx + (rng() - 0.5) * 50, cz + (rng() - 0.5) * 50);
          continue;
        }
        if (type === 2) {            // parking lot
          for (let k = 0; k < 6; k++) {
            const side = k % 4, f = (rng() - 0.5) * 60;
            if (side === 0) addPalm(R.x0 + 2, cz + f, 0.8 + rng() * 0.3);
            else if (side === 1) addPalm(R.x1 - 2, cz + f, 0.8 + rng() * 0.3);
            else if (side === 2) addPalm(cx + f, R.z0 + 2, 0.8 + rng() * 0.3);
            else addPalm(cx + f, R.z1 - 2, 0.8 + rng() * 0.3);
          }
          addPickup(cx + (rng() - 0.5) * 40, cz + (rng() - 0.5) * 40);
          if (rng() < 0.5) addPickup(cx + (rng() - 0.5) * 40, cz + (rng() - 0.5) * 40);
          continue;
        }
        if (type === 3) {          // tower plaza
          const wall = hex('#f6ead8'), tiers = [[30, 86, '#19c3d6', 3.2], [22, 104, '#ff5fa2', 2.4], [13, 118, '#8f6bff', 1.6]];
          let y0 = 0;
          tiers.forEach((t, k) => {
            W.buildings.push({ x: cx, z: cz, w: t[0], d: t[0], h: t[1], y0, wall, accent: hex(t[2]), neon: NEON[k % 3], seed: 77 + k, kind: 3, corner: true, r: t[3], floors: Math.round(t[1] / C.FLOOR_H), nx: -1, nz: 0, faces: [[-1, 0], [1, 0], [0, -1], [0, 1]] });
            y0 = t[1];
          });
          W.tower = { x: cx, z: cz, h: 118 };
          W.boxes.push({ x0: cx - 15, x1: cx + 15, z0: cz - 15, z1: cz + 15, h: 118, solid: true });
          for (let k = 0; k < 12; k++) { const a = k / 12 * 6.2832 + 0.26, r = 27 + (k % 2) * 5; addPalm(cx + Math.cos(a) * r, cz + Math.sin(a) * r, 0.9 + rng() * 0.3); }
          addPickup(cx - 23, cz); addPickup(cx, cz + 23);
          continue;
        }
        const kind = i === 0 ? 2 : ((Math.abs(i - 4.5) < 2.6 && Math.abs(j - 4.5) < 2.6) ? 1 : 0);
        const lots = [];
        const maxS = 28 + rng() * 16;
        if (rng() < 0.3) {
          // a drive-through alley splits the block in two
          // the alley runs along the axis that is split: north-south (x) or east-west (z)
          const gap = 7.5;
          if (rng() < 0.5) {
            const m = cx + (rng() - 0.5) * 14;
            subdivide({ x0: R.x0, x1: m - gap / 2, z0: R.z0, z1: R.z1 }, maxS, 0, lots);
            subdivide({ x0: m + gap / 2, x1: R.x1, z0: R.z0, z1: R.z1 }, maxS, 0, lots);
          } else {
            const m = cz + (rng() - 0.5) * 14;
            subdivide({ x0: R.x0, x1: R.x1, z0: R.z0, z1: m - gap / 2 }, maxS, 0, lots);
            subdivide({ x0: R.x0, x1: R.x1, z0: m + gap / 2, z1: R.z1 }, maxS, 0, lots);
          }
        } else subdivide(R, maxS, 0, lots);
        for (const lot of lots) addBuilding(lot, i, j, kind);
      }
    }

    // ---- palms
    for (let j = 0; j < 10; j++) {
      const za = VN.roadZ(j);
      for (let z = za + 16; z <= za + 84.01; z += 13.6) addPalm(-500, z, 0.95 + rng() * 0.35);          // highway median
      for (const z of [za + 12.5, za + 62.5]) { addPalm(-512.7, z, 0.9 + rng() * 0.4); addPalm(-487.3, z, 0.9 + rng() * 0.4); }
    }
    for (const i of [2, 5, 8]) {                                                                        // palm boulevards
      for (let j = 0; j < 10; j++) {
        const z = VN.roadZ(j) + 50;
        addPalm(VN.roadX(i) - 10.3, z, 0.8 + rng() * 0.35); addPalm(VN.roadX(i) + 10.3, z, 0.8 + rng() * 0.35);
      }
    }
    for (let j = 0; j < 10; j++) {                                                                        // planted median of the boulevard (avenue 5)
      const za = VN.roadZ(j);
      for (let z = za + 22; z <= za + 78.01; z += 14) addPalm(0, z, 0.9 + rng() * 0.3);
    }
    for (let z = -505; z <= 505; z += 11) {                                                             // beach edge + scattered
      if (rng() < 0.75 && Math.abs(z + 50) > 14) addPalm(-521 - rng() * 5, z + (rng() - 0.5) * 6, 0.85 + rng() * 0.5);
      if (rng() < 0.3 && Math.abs(z + 50) > 14) addPalm(-536 - rng() * 9, z + (rng() - 0.5) * 8, 0.8 + rng() * 0.4);
    }
    for (let z = -515; z <= 515; z += 26) addPalm(517.5, z + (rng() - 0.5) * 6, 0.8 + rng() * 0.35);      // promenade
    for (let x = -515; x <= 515; x += 26) { addPalm(x + (rng() - 0.5) * 6, -517.5, 0.8 + rng() * 0.35); addPalm(x + (rng() - 0.5) * 6, 517.5, 0.8 + rng() * 0.35); }

    // ---- beach umbrellas + lifeguard towers
    const UMB = ['#ff3b6b', '#ffd23f', '#21c8ff', '#ff8a3d', '#ffffff', '#b14cff', '#2ee6a8'].map(hex);
    for (let z = -490; z <= 490; z += 7.5) {
      for (const x of [-523.5, -528.5, -533.5]) {
        if (rng() < 0.80 && Math.abs(z + 50) > 13) W.umbrellas.push({ x: x + (rng() - 0.5) * 1.5, z: z + (rng() - 0.5) * 4, rot: rng() * 6.283, c: pick(UMB) });
      }
    }
    const HUT = ['#ff8fb8', '#7fe3f0', '#ffe07a', '#a6f0c8'].map(hex);
    [-360, -120, 120, 360].forEach((z, k) => {
      const x = -546;
      W.lifeguards.push({ x, z, c: HUT[k] });          // the tower is drawn in scenery.js: the Blender model, or the procedural hut as fallback
      W.boxes.push({ x0: x - 1.7, x1: x + 1.7, z0: z - 1.7, z1: z + 1.7, h: 4.5, solid: false });
    });

    // ---- street lamps
    // The lamp posts are drawn in scenery.js: the Blender lamp from assets/props.glb, or the procedural pole as fallback.
    W.lamps = VN.lampSpots();
    for (const L of W.lamps) W.circles.push({ x: L.x, z: L.z, r: 0.22, kind: 'lamp' });      // the posts are solid

    // ---- traffic signals (four per intersection, one per approach)
    for (let i = 0; i < C.N; i++) {
      for (let j = 0; j < C.N; j++) {
        const x = VN.roadX(i), z = VN.roadZ(j), hwx = VN.aveHW(i) + 0.9, hwz = C.ROAD_HW + 0.9, ph = VN.nodePhase(i, j);
        const defs = [
          [x - hwx, z - hwz, Math.PI, 0],          // faces southbound traffic
          [x + hwx, z + hwz, 0, 0],                // faces northbound traffic
          [x - hwx, z + hwz, -Math.PI / 2, 1],     // faces eastbound traffic
          [x + hwx, z - hwz, Math.PI / 2, 1]       // faces westbound traffic
        ];
        for (const d of defs) {
          W.signalHeads.push({ x: d[0], z: d[1], ry: d[2] });      // pole and housing: drawn in scenery.js (Blender model, or procedural fallback)
          W.circles.push({ x: d[0], z: d[1], r: 0.18, kind: 'signal' });
          const fx = Math.sin(d[2]) * 0.19, fz = Math.cos(d[2]) * 0.19;
          for (let ci = 0; ci < 3; ci++) {
            W.signals.push({ x: d[0] + fx, y: 4.6 + (1 - ci) * 0.37, z: d[1] + fz, rot: d[2], axis: d[3], phase: ph, ci });
          }
        }
      }
    }

    // ---- highway median barrier
    for (let j = 0; j < 10; j++) {
      const za = VN.roadZ(j), zc = za + 50;
      W.props.push({ x: -500, y: 0.42, z: zc, sx: 0.6, sy: 0.84, sz: 80, c: [0.80, 0.80, 0.84] });
      W.boxes.push({ x0: -500.3, x1: -499.7, z0: za + 10, z1: za + 90, h: 0.84, solid: false });
    }

    // ---- sea wall around the other three sides of the island
    const wallC = [0.66, 0.62, 0.62];
    W.props.push({ x: 3, y: -0.15, z: -522.5, sx: 1040, sy: 1.7, sz: 1, c: wallC });
    W.props.push({ x: 3, y: -0.15, z: 522.5, sx: 1040, sy: 1.7, sz: 1, c: wallC });
    W.props.push({ x: 522.5, y: -0.15, z: 0, sx: 1, sy: 1.7, sz: 1046, c: wallC });
    W.boxes.push({ x0: -517, x1: 523, z0: -523, z1: -522, h: 0.7, solid: false });
    W.boxes.push({ x0: -517, x1: 523, z0: 522, z1: 523, h: 0.7, solid: false });
    W.boxes.push({ x0: 522, x1: 523, z0: -523, z1: 523, h: 0.7, solid: false });

    // ---- cash pickups
    for (let n = 0; n < 44; n++) {
      const i = Math.floor(rng() * C.N), j = Math.floor(rng() * C.N);
      // on the last avenue / street the offset points back into the island, never out into the sea
      const east = i === C.N - 1 ? -1 : 1, south = j === C.N - 1 ? -1 : 1;
      if (rng() < 0.5) addPickup(VN.roadX(i) + (rng() < 0.5 ? -1 : 1) * (2 + rng() * (VN.aveHW(i) - 3.6)), VN.roadZ(j) + south * (18 + rng() * 64));
      else addPickup(VN.roadX(i) + east * (18 + rng() * 64), VN.roadZ(j) + (rng() < 0.5 ? -1 : 1) * (2 + rng() * 3.4));
    }
    for (let n = 0; n < 12; n++) addPickup(-524 - rng() * 30, -480 + rng() * 960);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addPickup(sx * 517, sz * 517);

    buildGrid();
  };

  // ------------------------------------------------------------------ collision grid
  const GX0 = -720, GZ0 = -640, CELL = 20, GW = 64, GH = 64, EMPTY = [];
  let gridCells = null;
  function put(x0, x1, z0, z1, ref) {
    const cx0 = VN.clamp(Math.floor((x0 - GX0) / CELL), 0, GW - 1), cx1 = VN.clamp(Math.floor((x1 - GX0) / CELL), 0, GW - 1);
    const cz0 = VN.clamp(Math.floor((z0 - GZ0) / CELL), 0, GH - 1), cz1 = VN.clamp(Math.floor((z1 - GZ0) / CELL), 0, GH - 1);
    for (let cz = cz0; cz <= cz1; cz++) for (let cx = cx0; cx <= cx1; cx++) { const k = cz * GW + cx; (gridCells[k] || (gridCells[k] = [])).push(ref); }
  }
  function buildGrid() {
    gridCells = new Array(GW * GH);
    for (const b of W.boxes) put(b.x0, b.x1, b.z0, b.z1, { box: b });
    for (const c of W.circles) put(c.x - c.r, c.x + c.r, c.z - c.r, c.z + c.r, { circle: c });
    W.cells = gridCells;
  }
  // Static colliders added after the grid has been built (street furniture, medians, the pier).
  W.addBox = function (b) { W.boxes.push(b); if (gridCells) put(b.x0, b.x1, b.z0, b.z1, { box: b }); };
  W.addCircle = function (c) { W.circles.push(c); if (gridCells) put(c.x - c.r, c.x + c.r, c.z - c.r, c.z + c.r, { circle: c }); };
  W.cellAt = function (x, z) {
    const cx = Math.floor((x - GX0) / CELL), cz = Math.floor((z - GZ0) / CELL);
    return (cx < 0 || cz < 0 || cx >= GW || cz >= GH) ? EMPTY : (W.cells[cz * GW + cx] || EMPTY);
  };

  // Pushes a circle out of all static geometry. Result in `out`: x, z (corrected), nx, nz, depth (deepest contact).
  W.collideCircle = function (x, z, r, out) {
    out.hit = false; out.x = x; out.z = z; out.nx = 0; out.nz = 0; out.depth = 0;
    const cx0 = Math.floor((x - r - GX0) / CELL), cx1 = Math.floor((x + r - GX0) / CELL);
    const cz0 = Math.floor((z - r - GZ0) / CELL), cz1 = Math.floor((z + r - GZ0) / CELL);
    for (let cz = cz0; cz <= cz1; cz++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        if (cx < 0 || cz < 0 || cx >= GW || cz >= GH) continue;
        const list = W.cells[cz * GW + cx];
        if (!list) continue;
        for (let k = 0; k < list.length; k++) {
          const ref = list[k];
          if (ref.box) {
            const b = ref.box;
            const qx = x < b.x0 ? b.x0 : (x > b.x1 ? b.x1 : x), qz = z < b.z0 ? b.z0 : (z > b.z1 ? b.z1 : z);
            const dx = x - qx, dz = z - qz, d2 = dx * dx + dz * dz;
            if (!(d2 < r * r)) continue;                 // also rejects NaN
            let nx, nz, dep;
            if (d2 > 1e-8) { const dd = Math.sqrt(d2); nx = dx / dd; nz = dz / dd; dep = r - dd; }
            else {
              const l = x - b.x0, rr = b.x1 - x, n = z - b.z0, s = b.z1 - z, m = Math.min(l, rr, n, s);
              if (m === l) { nx = -1; nz = 0; dep = l + r; } else if (m === rr) { nx = 1; nz = 0; dep = rr + r; }
              else if (m === n) { nx = 0; nz = -1; dep = n + r; } else { nx = 0; nz = 1; dep = s + r; }
            }
            x += nx * dep; z += nz * dep; out.hit = true;
            if (dep > out.depth) { out.depth = dep; out.nx = nx; out.nz = nz; }
          } else {
            const c = ref.circle, dx = x - c.x, dz = z - c.z, rr = r + c.r, d2 = dx * dx + dz * dz;
            if (!(d2 < rr * rr && d2 > 1e-8)) continue;   // also rejects NaN
            const dd = Math.sqrt(d2), dep = rr - dd, nx = dx / dd, nz = dz / dd;
            x += nx * dep; z += nz * dep; out.hit = true;
            if (dep > out.depth) { out.depth = dep; out.nx = nx; out.nz = nz; }
          }
        }
      }
    }
    out.x = x; out.z = z;
    return out.hit;
  };

  W.inBuilding = function (x, z) {
    const list = W.cellAt(x, z);
    for (let k = 0; k < list.length; k++) {
      const b = list[k].box;
      if (b && b.solid && x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return true;
    }
    return false;
  };
  // True when a building blocks the straight line between two points (used for police sight lines).
  W.blocked = function (x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0, n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 3));
    for (let s = 1; s < n; s++) { const t = s / n; if (W.inBuilding(x0 + dx * t, z0 + dz * t)) return true; }
    return false;
  };

  // 0 road, 1 pavement, 2 sand, 3 grass
  W.surface = function (x, z) {
    if (x < C.BEACH_X || x > 522 || z < -522 || z > 522) return 2;
    const ia = Math.floor((x + 550) / 100), js = Math.floor((z + 550) / 100);
    const dA = Math.abs(x - (ia * 100 - 500)), dS = Math.abs(z - (js * 100 - 500));
    if (dA < VN.aveHW(ia) || dS < C.ROAD_HW) return 0;
    if (dA < VN.aveHW(ia) + 4 || dS < 11) return 1;
    if (ia >= 0 && ia <= 9 && js >= 0 && js <= 9 && W.blocks[js * 10 + ia] === 1) return 3;
    return 1;
  };
  W.sandHeight = (x, z) => -C.BEACH_SLOPE * Math.max(0, C.BEACH_X - x) - 0.04 * Math.max(0, Math.abs(z) - 522);
  W.waterDepth = (x, z, time) => (x > C.BEACH_X ? -1 : C.WATER_Y + 0.07 * Math.sin(time * 0.7) - W.sandHeight(x, z));

  W.updatePickups = function (time, px, pz, onCollect) {
    for (let k = 0; k < W.pickups.length; k++) {
      const p = W.pickups[k];
      if (!p.active) {
        if (time >= p.respawnAt) { p.active = true; p.dirty = true; }
        continue;
      }
      const dx = px - p.x, dz = pz - p.z;
      if (dx * dx + dz * dz < 3.4 * 3.4) { p.active = false; p.respawnAt = time + 45; p.dirty = true; onCollect(p); }
    }
  };
})(window.VN = window.VN || {});
