(function (VN) {
  'use strict';
  const C = VN.CFG, W = VN.world, F = VN.GLSL_FRAG, V = VN.GLSL_VERT;
  let THREE;
  const PIER_Z = -50, PIER_X0 = -517, PIER_X1 = -612, PIER_HW = 7, PIER_Y = 1.3;
  const WHEEL = { x: -588, y: 23, z: PIER_Z, r: 19, n: 16 };
  const WHITE = [1, 1, 1], TRIM = [0.90, 0.88, 0.84], DARK = [0.05, 0.05, 0.06];
  const NEONC = ['#ff2e97', '#21e6ff', '#b14cff'].map(VN.hex);

  // ------------------------------------------------------------------ procedural textures
  function makeNoiseTexture() {
    const S = 256, data = new Uint8Array(S * S * 4), rng = VN.rng(77);
    const lattices = [[8, 32], [16, 64, 256], [4, 16, 64], [32, 128]];
    for (let ch = 0; ch < 4; ch++) {
      const acc = new Float32Array(S * S);
      let amp = 1, tot = 0;
      for (const cells of lattices[ch]) {
        const lat = new Float32Array(cells * cells);
        for (let i = 0; i < lat.length; i++) lat[i] = rng();
        const step = S / cells;
        for (let y = 0; y < S; y++) {
          const fy = y / step, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty);
          const ya = (y0 % cells) * cells, yb = ((y0 + 1) % cells) * cells;
          for (let x = 0; x < S; x++) {
            const fx = x / step, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx);
            const xa = x0 % cells, xb = (x0 + 1) % cells;
            acc[y * S + x] += ((lat[ya + xa] * (1 - sx) + lat[ya + xb] * sx) * (1 - sy) + (lat[yb + xa] * (1 - sx) + lat[yb + xb] * sx) * sy) * amp;
          }
        }
        tot += amp; amp *= 0.55;
      }
      for (let i = 0; i < S * S; i++) data[i * 4 + ch] = Math.max(0, Math.min(255, ((acc[i] / tot - 0.5) * 2.0 + 0.5) * 255));
    }
    const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return tex;
  }

  function makeBlockTexture() {
    const data = new Uint8Array(16 * 16 * 4), rng = VN.rng(31);
    for (let j = 0; j < 10; j++) for (let i = 0; i < 10; i++) {
      const k = (j * 16 + i) * 4;
      data[k] = W.blocks[j * 10 + i];
      data[k + 1] = Math.floor(rng() * 256); data[k + 2] = Math.floor(rng() * 256); data[k + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, 16, 16, THREE.RGBAFormat);
    tex.magFilter = tex.minFilter = THREE.NearestFilter;
    tex.needsUpdate = true;
    return tex;
  }

  // Neon sign atlas: every sign is drawn with a system font into a canvas (no image files). Each cell is feathered to
  // nothing at its border, so a sign can never read as a filled rectangle.
  function makeSignAtlas() {
    const cols = 4, rows = 8, cw = 512, chh = 128;
    const cv = document.createElement('canvas'); cv.width = cols * cw; cv.height = rows * chh;
    const ctx = cv.getContext('2d');
    const cell = document.createElement('canvas'); cell.width = cw; cell.height = chh;
    const c = cell.getContext('2d');
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const font = (px) => 'italic 900 ' + px + 'px "Arial Black", Impact, "Segoe UI", "Helvetica Neue", Arial, sans-serif';
    for (let i = 0; i < VN.SIGNS.length; i++) {
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, cw, chh);
      let size = 70;
      c.font = font(size);
      const w = c.measureText(VN.SIGNS[i]).width;
      if (w > cw - 160) { size = Math.floor(size * (cw - 160) / w); c.font = font(size); }
      c.shadowColor = 'rgba(255,255,255,0.95)'; c.shadowBlur = 14; c.fillStyle = 'rgba(255,255,255,0.6)';
      c.fillText(VN.SIGNS[i], cw / 2, chh / 2 + 4);
      c.shadowBlur = 5; c.fillStyle = '#ffffff';
      c.fillText(VN.SIGNS[i], cw / 2, chh / 2 + 4);
      c.shadowBlur = 0;
      // feather the cell: nothing may reach its border
      c.globalCompositeOperation = 'destination-in';
      const gx = c.createLinearGradient(0, 0, cw, 0);
      gx.addColorStop(0, 'rgba(0,0,0,0)'); gx.addColorStop(0.12, 'rgba(0,0,0,1)'); gx.addColorStop(0.88, 'rgba(0,0,0,1)'); gx.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gx; c.fillRect(0, 0, cw, chh);
      const gy = c.createLinearGradient(0, 0, 0, chh);
      gy.addColorStop(0, 'rgba(0,0,0,0)'); gy.addColorStop(0.20, 'rgba(0,0,0,1)'); gy.addColorStop(0.80, 'rgba(0,0,0,1)'); gy.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = gy; c.fillRect(0, 0, cw, chh);
      ctx.drawImage(cell, (i % cols) * cw, Math.floor(i / cols) * chh);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
    tex.anisotropy = 4;
    return tex;
  }
  function makeCashTexture() {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#1f9d57'; ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#0f6b3a'; ctx.lineWidth = 8; ctx.strokeRect(10, 10, 236, 108);
    ctx.strokeStyle = '#7be3a4'; ctx.lineWidth = 3; ctx.strokeRect(20, 20, 216, 88);
    ctx.fillStyle = '#b9f5cf'; ctx.beginPath(); ctx.ellipse(128, 64, 44, 38, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0f6b3a'; ctx.font = '900 62px "Arial Black", Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('$', 128, 68);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // The poster in the bus stop light boxes: an original synthwave sunset, drawn here (no image files).
  function makePosterTexture() {
    const W = 256, H = 400, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const ctx = cv.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.62);
    sky.addColorStop(0, '#160a3a'); sky.addColorStop(0.45, '#5a1a8a'); sky.addColorStop(0.78, '#e2387f'); sky.addColorStop(1, '#ffa64d');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    const sx = W / 2, sy = H * 0.44, sr = 74;                       // striped sun
    const sun = ctx.createLinearGradient(0, sy - sr, 0, sy + sr);
    sun.addColorStop(0, '#fff07a'); sun.addColorStop(0.55, '#ff9a3d'); sun.addColorStop(1, '#ff2f7f');
    ctx.save();
    ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = sun; ctx.fillRect(sx - sr, sy - sr, sr * 2, sr * 2);
    ctx.fillStyle = '#5a1a8a';
    for (let i = 0; i < 6; i++) ctx.fillRect(sx - sr, sy + 6 + i * 12, sr * 2, 2 + i * 1.3);
    ctx.restore();
    const hy = H * 0.62;                                            // skyline
    ctx.fillStyle = '#1b0b3f';
    ctx.beginPath(); ctx.moveTo(0, hy);
    for (const p of [[0, 0.60], [0.08, 0.54], [0.14, 0.58], [0.22, 0.50], [0.30, 0.57], [0.38, 0.53], [0.46, 0.59], [0.54, 0.52], [0.63, 0.58], [0.72, 0.49], [0.80, 0.57], [0.88, 0.53], [1, 0.60]]) ctx.lineTo(p[0] * W, p[1] * H);
    ctx.lineTo(W, hy); ctx.closePath(); ctx.fill();
    const fl = ctx.createLinearGradient(0, hy, 0, H);                // glowing grid
    fl.addColorStop(0, '#2a0d5e'); fl.addColorStop(1, '#0b0524');
    ctx.fillStyle = fl; ctx.fillRect(0, hy, W, H - hy);
    ctx.strokeStyle = '#27e0ff'; ctx.lineWidth = 1.6;
    for (let i = -8; i <= 8; i++) { ctx.beginPath(); ctx.moveTo(W / 2 + i * 6, hy); ctx.lineTo(W / 2 + i * 60, H); ctx.stroke(); }
    for (let i = 1; i <= 7; i++) { const y = hy + (H - hy) * Math.pow(i / 7, 1.8); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    ctx.strokeStyle = '#12062e'; ctx.lineCap = 'round';             // palm
    ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(44, H * 0.80); ctx.quadraticCurveTo(50, H * 0.55, 62, H * 0.36); ctx.stroke();
    ctx.lineWidth = 4;
    for (const a of [-2.6, -2.1, -1.6, -1.1, -0.6, -0.1, 0.4]) {
      ctx.beginPath(); ctx.moveTo(62, H * 0.36);
      ctx.quadraticCurveTo(62 + Math.cos(a) * 26, H * 0.36 + Math.sin(a) * 20 - 8, 62 + Math.cos(a) * 44, H * 0.36 + Math.sin(a) * 30 + 10);
      ctx.stroke();
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';          // lettering
    ctx.font = 'italic 900 30px "Arial Black", Impact, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#ff2f8f'; ctx.fillText('NEON COAST', W / 2 + 2, 50 + 2);
    ctx.fillStyle = '#27e0ff'; ctx.fillText('NEON COAST', W / 2, 50);
    ctx.font = '900 13px "Arial Black", Impact, "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = '#ffe9a8'; ctx.fillText('SUMMER NEVER ENDS', W / 2, 84);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.strokeRect(6, 6, W - 12, H - 12);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
    tex.anisotropy = 4;
    return tex;
  }

  // ------------------------------------------------------------------ geometry helpers
  // Scratch objects; created by S.build once Three.js has been imported.
  let _m = null, _q = null, _p = null, _s = null, _e = null;
  function pushM(arr, x, y, z, ry, sx, sy, sz) {
    _e.set(0, ry, 0); _q.setFromEuler(_e); _p.set(x, y, z); _s.set(sx, sy, sz);
    _m.compose(_p, _q, _s);
    const e = _m.elements;
    for (let i = 0; i < 16; i++) arr.push(e[i]);
  }
  // A palm instance: the tree leans a little in a direction of its own, so no two stand the same way.
  function pushMPalm(arr, x, y, z, ry, lean, s) {
    _e.set(lean, ry, 0, 'YXZ');
    _q.setFromEuler(_e);
    _p.set(x, y, z); _s.set(s, s, s);
    _m.compose(_p, _q, _s);
    const e = _m.elements;
    for (let i = 0; i < 16; i++) arr.push(e[i]);
  }
  function instanced(geometry, material, count, matrices, attrs) {
    const g = geometry.clone();
    for (const k in attrs) g.setAttribute(k, new THREE.InstancedBufferAttribute(new Float32Array(attrs[k][0]), attrs[k][1]));
    const mesh = new THREE.InstancedMesh(g, material, count);
    mesh.instanceMatrix.array.set(matrices);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    return mesh;
  }
  function setVerts(g, color, surf) {
    const n = g.getAttribute('position').count;
    const c = new Float32Array(n * 3), s = new Float32Array(n), mr = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { c[i * 3] = color[0]; c[i * 3 + 1] = color[1]; c[i * 3 + 2] = color[2]; s[i] = surf || 0; mr[i * 2 + 1] = 0.85; }
    g.setAttribute('aColor', new THREE.BufferAttribute(c, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(s, 1));
    g.setAttribute('aMR', new THREE.BufferAttribute(mr, 2));       // metalness, roughness
    return g;
  }
  VN.mergeGeoms = function (list) {
    // list: [{ g, color:[r,g,b], surf }] -> one non-indexed geometry with position/normal/aColor/aSurf (+uv if all have it)
    let total = 0;
    const parts = list.map((p) => { const g = p.g.index ? p.g.toNonIndexed() : p.g; total += g.getAttribute('position').count; return { g, color: p.color, surf: p.surf || 0 }; });
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), col = new Float32Array(total * 3), surf = new Float32Array(total), mr = new Float32Array(total * 2);
    const hasUv = parts.every((p) => p.g.getAttribute('uv'));
    const uv = hasUv ? new Float32Array(total * 2) : null;
    let o = 0;
    for (const p of parts) {
      const a = p.g.getAttribute('position'), b = p.g.getAttribute('normal'), u = p.g.getAttribute('uv');
      const sc = p.g.getAttribute('aColor'), ss = p.g.getAttribute('aSurf'), sm = p.g.getAttribute('aMR');
      for (let i = 0; i < a.count; i++) {
        pos[(o + i) * 3] = a.getX(i); pos[(o + i) * 3 + 1] = a.getY(i); pos[(o + i) * 3 + 2] = a.getZ(i);
        nor[(o + i) * 3] = b.getX(i); nor[(o + i) * 3 + 1] = b.getY(i); nor[(o + i) * 3 + 2] = b.getZ(i);
        // a part may keep the colours and the surface class it already carries (color null, surf undefined)
        if (p.color) { col[(o + i) * 3] = p.color[0]; col[(o + i) * 3 + 1] = p.color[1]; col[(o + i) * 3 + 2] = p.color[2]; }
        else if (sc) { col[(o + i) * 3] = sc.getX(i); col[(o + i) * 3 + 1] = sc.getY(i); col[(o + i) * 3 + 2] = sc.getZ(i); }
        else { col[(o + i) * 3] = 1; col[(o + i) * 3 + 1] = 1; col[(o + i) * 3 + 2] = 1; }
        surf[o + i] = p.surf !== undefined ? p.surf : (ss ? ss.getX(i) : 0);
        // metalness and roughness: the part brings its own (mr), or keeps the ones it already carries, or matte paint
        if (p.mr) { mr[(o + i) * 2] = p.mr[0]; mr[(o + i) * 2 + 1] = p.mr[1]; }
        else if (sm) { mr[(o + i) * 2] = sm.getX(i); mr[(o + i) * 2 + 1] = sm.getY(i); }
        else mr[(o + i) * 2 + 1] = 0.85;
        if (uv) { uv[(o + i) * 2] = u.getX(i); uv[(o + i) * 2 + 1] = u.getY(i); }
      }
      o += a.count;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(surf, 1));
    g.setAttribute('aMR', new THREE.BufferAttribute(mr, 2));
    if (uv) g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    return g;
  };
  const boxAt = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const cylAt = (r, h, x, y, z, seg) => new THREE.CylinderGeometry(r, r, h, seg || 8).translate(x, y, z);
  const cylO = (r, h, x, y, z, seg) => new THREE.CylinderGeometry(r, r, h, seg || 8, 1, true).translate(x, y, z);
  // A square bar between two points.
  function beam(a, b, t) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz);
    const g = new THREE.BoxGeometry(t, len, t);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx / len, dy / len, dz / len)));
    return g.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
  }
  // One mesh from a list of coloured parts (surf: 0 tinted, 1 lit lamp, 2 plain, 3 neon tube).
  function staticMesh(parts, material, layer) {
    const g = VN.mergeGeoms(parts);
    if (!g.getAttribute('aIColor')) g.setAttribute('aIColor', new THREE.BufferAttribute(new Float32Array(g.getAttribute('position').count * 3).fill(1), 3));
    const m = new THREE.Mesh(g, material);
    m.frustumCulled = false;
    if (layer) m.layers.set(layer);
    return m;
  }
  // Instanced copies of one prop: items = [{ x, y, z, ry, sx, sy, sz, c }]
  function place(geometry, material, items, layer) {
    const m = [], col = [];
    for (const it of items) { pushM(m, it.x, it.y, it.z, it.ry || 0, it.sx || 1, it.sy || 1, it.sz || 1); const c = it.c || WHITE; col.push(c[0], c[1], c[2]); }
    const mesh = instanced(geometry, material, items.length, m, { aIColor: [col, 3] });
    if (layer) mesh.layers.set(layer);
    return mesh;
  }
  // The city is split into 5 x 5 chunks so whole groups of static props outside the view are skipped.
  const CH = 5, CS = 1000 / CH, CR = CS * 0.7072;
  const chunkOf = (x, z) => VN.clamp(Math.floor((z + 500) / CS), 0, CH - 1) * CH + VN.clamp(Math.floor((x + 500) / CS), 0, CH - 1);
  const chunkCenter = (k) => ({ x: -500 + (k % CH + 0.5) * CS, z: -500 + (Math.floor(k / CH) + 0.5) * CS });
  // Small props are also skipped once their chunk is further than `far` from the player (the shader dithers them out first).
  const cullGroups = [];
  let cullT = -1;
  const DETAIL_FAR = VN.isPhone ? 230 : 400;      // phones draw the small props and facade details closer in: fewer draw calls and triangles
  function addChunked(scene, items, make, far) {
    const lists = [];
    for (const it of items) { const k = chunkOf(it.x, it.z); (lists[k] || (lists[k] = [])).push(it); }
    const rec = far ? { far: Math.min(far, DETAIL_FAR), meshes: [] } : null;
    for (const k in lists) {
      const list = lists[k];
      if (!list) continue;
      const mesh = make(list); mesh.frustumCulled = true; scene.add(mesh);
      if (rec) { const c = chunkCenter(k); rec.meshes.push({ mesh, x: c.x, z: c.z }); }
    }
    if (rec) cullGroups.push(rec);
  }
  // Unit building shell with rounded corners. The corner radius is applied in the vertex shader from
  // aCorner = (corner sign x, corner sign z, arc direction x, arc direction z).
  function roundedBoxTemplate(nseg) {
    const P = [], Cn = [], Fl = [], idx = [];
    const push = (sx, sz, dx, dz, y, arc, u, top) => { P.push(sx, y, sz); Cn.push(sx, sz, dx, dz); Fl.push(arc, u, top); return P.length / 3 - 1; };
    const corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]];
    const dirs = [(a) => [Math.sin(a), Math.cos(a)], (a) => [Math.cos(a), -Math.sin(a)], (a) => [-Math.sin(a), -Math.cos(a)], (a) => [-Math.cos(a), Math.sin(a)]];
    const ring = [];
    for (let c = 0; c < 4; c++) {
      const sx = corners[c][0], sz = corners[c][1];
      let prev = null;
      for (let k = 0; k <= nseg; k++) {
        const a = k / nseg * Math.PI / 2, d = dirs[c](a);
        const b = push(sx, sz, d[0], d[1], 0, 1, k / nseg, 0), t = push(sx, sz, d[0], d[1], 1, 1, k / nseg, 0);
        if (prev) idx.push(prev[0], b, t, prev[0], t, prev[1]);
        prev = [b, t];
        ring.push([sx, sz, d[0], d[1]]);
      }
      const nx = corners[(c + 1) % 4][0], nz = corners[(c + 1) % 4][1], dn = dirs[c](Math.PI / 2), d0 = dirs[(c + 1) % 4](0);
      const b0 = push(sx, sz, dn[0], dn[1], 0, 0, 0, 0), t0 = push(sx, sz, dn[0], dn[1], 1, 0, 0, 0);
      const b1 = push(nx, nz, d0[0], d0[1], 0, 0, 0, 0), t1 = push(nx, nz, d0[0], d0[1], 1, 0, 0, 0);
      idx.push(b0, b1, t1, b0, t1, t0);
    }
    const ctr = push(0, 0, 0, 0, 1, 0, 0, 1);
    const rv = ring.map((q) => push(q[0], q[1], q[2], q[3], 1, 0, 0, 1));
    for (let i = 0; i < rv.length; i++) idx.push(ctr, rv[i], rv[(i + 1) % rv.length]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('aCorner', new THREE.BufferAttribute(new Float32Array(Cn), 4));
    g.setAttribute('aFlags', new THREE.BufferAttribute(new Float32Array(Fl), 3));
    g.setIndex(idx);
    return g;
  }

  // A palm: a trunk that leans further the higher it gets and carries rings of old leaf scars, and a crown
  // of drooping fronds in three tiers. Every frond is a rachis with pairs of leaflets that slant towards the tip,
  // so the crown reads as feathers instead of a handful of green blades.
  // ------------------------------------------------------------------ building accessories
  // One unit each, built in local space: the wall at z = 0, the outside at +z, the floor at y = 0. They are
  // stamped onto the facades later on.
  function quadGeo(a, b, c, d) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]]), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(8), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    return g;
  }
  // A balcony with a railing: the slab, a top rail, a bottom rail and the balusters between them.
  function unitBalcony(w) {
    const p = [], rail = [0.15, 0.17, 0.20], stone = [0.93, 0.91, 0.86];
    p.push({ g: boxAt(w, 0.14, 1.00, 0, 0.07, 0.50), color: stone, surf: 2 });
    p.push({ g: boxAt(w, 0.07, 0.09, 0, 0.93, 0.96), color: rail, surf: 2 });
    p.push({ g: boxAt(w, 0.05, 0.07, 0, 0.31, 0.96), color: rail, surf: 2 });
    const n = Math.max(3, Math.round(w / 0.55));
    for (let i = 1; i < n; i++) p.push({ g: boxAt(0.045, 0.62, 0.045, -w / 2 + i * w / n, 0.62, 0.96), color: rail, surf: 2 });
    return p;
  }
  // The awning over a shop front: four stripes that slope down and out, a valance and a bar along the wall.
  function unitAwning(w, accent) {
    const p = [];
    for (let k = 0; k < 4; k++) {
      const x0 = -w / 2 + k * w / 4, x1 = -w / 2 + (k + 1) * w / 4;
      const col = k % 2 === 0 ? accent : WHITE, surf = k % 2 === 0 ? 6 : 7;
      p.push({ g: quadGeo([x0, 0.02, 1.18], [x1, 0.02, 1.18], [x1, 0.90, 0.02], [x0, 0.90, 0.02]), color: col, surf });
      p.push({ g: quadGeo([x0, -0.30, 1.18], [x1, -0.30, 1.18], [x1, 0.02, 1.18], [x0, 0.02, 1.18]), color: col, surf });
    }
    p.push({ g: boxAt(w, 0.13, 0.13, 0, 0.96, 0.03), color: [0.22, 0.22, 0.24], surf: 2 });
    return p;
  }
  // The entrance: a recessed doorway with a lit transom and a step.
  function unitDoor() {
    const p = [], stone = [0.94, 0.92, 0.87], dark = [0.07, 0.08, 0.10], brass = [0.76, 0.70, 0.52];
    p.push({ g: boxAt(0.18, 2.80, 0.34, -1.00, 1.40, 0.12), color: stone, surf: 2 });
    p.push({ g: boxAt(0.18, 2.80, 0.34, 1.00, 1.40, 0.12), color: stone, surf: 2 });
    p.push({ g: boxAt(2.18, 0.22, 0.34, 0, 2.71, 0.12), color: stone, surf: 2 });
    p.push({ g: boxAt(1.80, 2.44, 0.10, 0, 1.22, 0.03), color: dark, surf: 2 });
    p.push({ g: boxAt(0.07, 2.44, 0.16, 0, 1.22, 0.10), color: brass, surf: 2 });
    p.push({ g: boxAt(1.74, 0.42, 0.08, 0, 2.40, 0.09), color: [0.86, 0.84, 0.72], surf: 1 });
    return p;
  }
  // An air conditioner under a window: a box with a grille and two brackets.
  function unitAC() {
    const p = [];
    p.push({ g: boxAt(0.88, 0.60, 0.46, 0, 0, 0.25), color: [0.74, 0.75, 0.78], surf: 2 });
    p.push({ g: boxAt(0.70, 0.44, 0.07, 0, 0, 0.48), color: [0.40, 0.42, 0.46], surf: 2 });
    return p;
  }
  // A rooftop water tank: a wooden tank on four legs under a conical lid.
  function unitTank() {
    const p = [], wood = [0.47, 0.33, 0.21], dark = [0.30, 0.26, 0.21];
    p.push({ g: new THREE.CylinderGeometry(0.82, 0.88, 1.45, 8).translate(0, 1.62, 0), color: wood, surf: 2 });
    p.push({ g: new THREE.ConeGeometry(0.98, 0.44, 8).translate(0, 2.56, 0), color: dark, surf: 2 });
    for (let i = 0; i < 4; i++) {
      const a = i / 4 * 6.2832 + 0.78;
      p.push({ g: boxAt(0.12, 0.92, 0.12, Math.cos(a) * 0.66, 0.46, Math.sin(a) * 0.66), color: dark, surf: 2 });
    }
    return p;
  }
  // A half-round column that stands on the bay boundaries of a facade (unit height, so it can be stretched).
  function unitColumn(r) {
    return [{ g: new THREE.CylinderGeometry(r * 0.80, r, 1, 6, 1, false, -Math.PI / 2, Math.PI).translate(0, 0.5, 0), color: [0.58, 0.56, 0.52], surf: 2 }];
  }

  function makePalmGeometry(NF, SEG, RINGS, RAD) {
    const P = [], Nn = [], U = [], L = [], Cc = [], HT = [];
    function tri(a, b, c, ua, ub, uc, leaf, col, na, nb, nc) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      P.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      const N0 = na || [nx, ny, nz], N1 = nb || N0, N2 = nc || N0;      // smooth normals for the trunk
      for (const q of [N0, N1, N2]) { Nn.push(q[0], q[1], q[2]); L.push(leaf); Cc.push(col[0], col[1], col[2]); }
      U.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
      HT.push(a[1] / H, b[1] / H, c[1] / H);                            // height along the tree, for the sway
    }
    NF = NF || 14; SEG = SEG || 7; RINGS = RINGS || 6; RAD = RAD || 6;
    const H = 9, bend = 1.55, bark = [0.33, 0.24, 0.16];
    const tc = (t) => [bend * t * t, H * t, 0], tr = (t) => 0.31 - 0.14 * t + 0.17 * Math.exp(-t * 13.0);      // flared base
    for (let r = 0; r < RINGS; r++) {
      const t0 = r / RINGS, t1 = (r + 1) / RINGS, c0 = tc(t0), c1 = tc(t1);
      for (let s = 0; s < RAD; s++) {
        const a0 = s / RAD * 6.2832, a1 = (s + 1) / RAD * 6.2832;
        const p00 = [c0[0] + Math.cos(a0) * tr(t0), c0[1], Math.sin(a0) * tr(t0)], p01 = [c0[0] + Math.cos(a1) * tr(t0), c0[1], Math.sin(a1) * tr(t0)];
        const p10 = [c1[0] + Math.cos(a0) * tr(t1), c1[1], Math.sin(a0) * tr(t1)], p11 = [c1[0] + Math.cos(a1) * tr(t1), c1[1], Math.sin(a1) * tr(t1)];
        const n0 = [Math.cos(a0), 0, Math.sin(a0)], n1 = [Math.cos(a1), 0, Math.sin(a1)];
        tri(p00, p10, p11, [s / RAD, t0], [s / RAD, t1], [(s + 1) / RAD, t1], 0, bark, n0, n0, n1);
        tri(p00, p11, p01, [s / RAD, t0], [(s + 1) / RAD, t1], [(s + 1) / RAD, t0], 0, bark, n0, n1, n1);
      }
    }
    // ---- crown: fronds in three tiers (the first lifts, the second spreads, the third hangs down)
    const top = tc(1), prng = VN.rng(5);
    const SHADE = [[0.80, 0.80, 0.80], [1.12, 1.12, 1.12], [0.94, 0.94, 0.94]];
    for (let f = 0; f < NF; f++) {
      const ang = f / NF * 6.2832 + (prng() - 0.5) * 0.45;
      const dx = Math.cos(ang), dz = Math.sin(ang), sx = -dz, sz = dx;
      const tier = f % 3;
      const len = (tier === 0 ? 4.1 : tier === 1 ? 3.8 : 3.3) + prng() * 0.8;
      const lift = (tier === 0 ? 2.0 : tier === 1 ? 1.0 : 0.35) + prng() * 0.4;
      const droop = (tier === 0 ? 0.9 : tier === 1 ? 1.8 : 2.6) + prng() * 0.6;
      const hw0 = 1.16 + prng() * 0.2;
      const hang = 0.50 + prng() * 0.25;                 // how steeply the leaflets hang off the rachis
      const pt = (u, k) => {
        const out = len * u, up = lift * Math.sin(u * 2.1) - droop * u * u;
        const hw = hw0 * (1 - u * u * 0.70);
        // an inverted V across the frond: the leaflets hang down from the rachis, more toward the tip, so a
        // frond has depth from every side and never shows as a flat strip seen edge-on
        return [top[0] + dx * out + sx * k * hw, top[1] + up - Math.abs(k) * hw * hang * (0.55 + 0.8 * u), top[2] + dz * out + sz * k * hw];
      };
      // the blade of the frond: the fragment shader cuts it into the leaflets that hang off the rachis
      for (let s = 0; s < SEG; s++) {
        const u0 = s / SEG, u1 = (s + 1) / SEG;
        const l0 = pt(u0, -1), s0 = pt(u0, 0), r0 = pt(u0, 1), l1 = pt(u1, -1), s1 = pt(u1, 0), r1 = pt(u1, 1);
        tri(l0, s0, s1, [0, u0], [0.5, u0], [0.5, u1], 1, SHADE[0]);
        tri(l0, s1, l1, [0, u0], [0.5, u1], [0, u1], 1, SHADE[0]);
        tri(s0, r0, r1, [0.5, u0], [1, u0], [1, u1], 1, SHADE[0]);
        tri(s0, r1, s1, [0.5, u0], [1, u1], [0.5, u1], 1, SHADE[0]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(Nn), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(U), 2));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(Cc), 3));
    g.setAttribute('aLeaf', new THREE.BufferAttribute(new Float32Array(L), 1));
    g.setAttribute('aHT', new THREE.BufferAttribute(new Float32Array(HT), 1));
    return g;
  }

  // ------------------------------------------------------------------ camera-facing glow sprites
  const FLARE_VERT = `
uniform float uNeon;
uniform float uMirror;      // 1 while the mirror image under the road is drawn
uniform float uViewK;       // 2 / focal length: the height of the view at one metre, times two
attribute vec3 aPos;
attribute vec4 aCol;
attribute float aSize;
attribute float aNight;
attribute vec3 aMir;        // for the mirror image only: brightness gain, width and height as fractions of the view height at that distance (1, 0, 0 = as in the picture)
varying vec2 vUv;
varying vec3 vCol;
varying float vGain;
void main() {
  vec4 mv = viewMatrix * vec4(aPos, 1.0);
  // a flare right in front of the lens would flood the screen with a white blob: near the camera its size follows
  // the distance, so that it never covers more than a fixed angle; far away it is the size it was given
  float fd = max(-mv.z, 0.0);
  // In the mirror image a light keeps its round glow, a little larger so that it always covers a few texels: the
  // streak pass moves it to the foot of the light (the road straight below it) and runs a streak toward the
  // camera from there. Far lights are dimmer.
  float mk = clamp(45.0 / max(fd, 1.0), 0.25, 1.0);
  // In the picture a light also dims and shrinks as the camera closes in on it (gone inside two metres, back to
  // full at fourteen), so a lamp overhead or a light bar beside the car never fills the frame with a white blob.
  float near = smoothstep(2.0, 14.0, fd);
  vec2 msz = min(vec2(aSize * (1.0 + fd * 0.006) * mix(0.45, 1.0, near) * mix(1.0, 1.6, uMirror)), vec2(fd * 0.42));
  mv.xy += position.xy * msz;
  mv.z += 0.35;
  gl_Position = projectionMatrix * mv;
  vUv = uv;
  vCol = aCol.rgb * aCol.a * mix(1.0, uNeon, aNight);
  vGain = mix(near, aMir.x * mk, uMirror);
}
`;
  const FLARE_FRAG = `
varying vec2 vUv;
varying vec3 vCol;
varying float vGain;
uniform float uFlareDepth;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = pow(max(1.0 - d, 0.0), 2.4) * 0.5 + pow(max(1.0 - d * 2.6, 0.0), 2.0);
  vec3 fc = vCol * (a * vGain);
  // no sprite is brighter than 2.0, whatever it was given, so one light cannot feed the glow an unbounded amount
  float fm = max(fc.r, max(fc.g, fc.b));
  if (fm > 2.0) fc *= 2.0 / fm;
  gl_FragColor = vec4(fc, 1.0);
  // The depth is always written out. A shader that writes gl_FragDepth only inside a condition leaves the depth undefined on the other
  // path, and an undefined depth can pass the depth test: every glow then shows through every building. In the mirror pass a glow must
  // own its depth, the streak kernel finds the foot of a light from it; in the picture this is the sprite's own depth, so anything in
  // front of the light hides it.
  gl_FragDepth = gl_FragCoord.z;
}
`;
  VN.Flares = function (capacity, dynamic) {
    const base = new THREE.PlaneGeometry(1, 1), g = new THREE.InstancedBufferGeometry();
    g.index = base.index;
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('uv', base.getAttribute('uv'));
    const pos = new Float32Array(capacity * 3), col = new Float32Array(capacity * 4), size = new Float32Array(capacity), night = new Float32Array(capacity);
    const aPos = new THREE.InstancedBufferAttribute(pos, 3), aCol = new THREE.InstancedBufferAttribute(col, 4);
    const mir = new Float32Array(capacity * 3);               // per flare, for the mirror image: brightness gain, width, height (0, 0 = as in the picture)
    for (let i = 0; i < mir.length; i += 3) mir[i] = 1;
    const aSize = new THREE.InstancedBufferAttribute(size, 1), aNight = new THREE.InstancedBufferAttribute(night, 1), aMir = new THREE.InstancedBufferAttribute(mir, 3);
    if (dynamic) { aPos.setUsage(THREE.DynamicDrawUsage); aCol.setUsage(THREE.DynamicDrawUsage); aSize.setUsage(THREE.DynamicDrawUsage); aNight.setUsage(THREE.DynamicDrawUsage); aMir.setUsage(THREE.DynamicDrawUsage); }
    g.setAttribute('aPos', aPos); g.setAttribute('aCol', aCol); g.setAttribute('aSize', aSize); g.setAttribute('aNight', aNight); g.setAttribute('aMir', aMir);
    g.instanceCount = 0;
    const mat = VN.mat({ uniforms: { uFlareDepth: { value: 0 }, uMirror: { value: 0 }, uViewK: { value: 1.15 } }, vert: FLARE_VERT, frag: FLARE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, extensions: { fragDepth: true } });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false; mesh.renderOrder = 20; mesh.visible = false;
    this.mesh = mesh; this.mat = mat; this.pos = pos; this.col = col; this.size = size; this.night = night; this.mir = mir; this.capacity = capacity; this.count = 0; this.geo = g; this.attrs = [aPos, aCol, aSize, aNight, aMir];
  };
  VN.Flares.prototype.begin = function () { this.count = 0; };
  // mirrorGain / mirrorWidth / mirrorHeight: what the flare looks like in the mirror image under the road, where a
  // small tall bright light makes a long streak on the wet asphalt. Width and height are fractions of the view
  // height at the flare's distance. Left out, the flare is the same there as in the picture.
  VN.Flares.prototype.add = function (x, y, z, r, g, b, intensity, size, night, mirrorGain, mirrorWidth, mirrorHeight) {
    if (this.count >= this.capacity) return;
    const i = this.count++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = intensity;
    this.size[i] = size; this.night[i] = night || 0;
    this.mir[i * 3] = mirrorGain || 1; this.mir[i * 3 + 1] = mirrorWidth || 0; this.mir[i * 3 + 2] = mirrorHeight || 0;
  };
  VN.Flares.prototype.end = function () {
    this.geo.instanceCount = this.count; this.mesh.visible = this.count > 0;
    for (const a of this.attrs) a.needsUpdate = true;
  };

  // ------------------------------------------------------------------ shaders
  const GROUND_FRAG = F + `
uniform sampler2D uNoise;
uniform sampler2D uBlockTex;
uniform sampler2D uRefl;
uniform mat4 uReflMat;
uniform float uReflOn;
uniform float uWet;
uniform sampler2D uStreak;
uniform float uReflF;
uniform float uReflDir;
// The street lamps. The mirror image of a lamp head hangs far below the foot of its post (and leaves the
// picture altogether for the lamps nearest the camera), so the lamps are not taken from the mirror pass:
// each one is drawn here as a streak that starts at the foot of the post and runs toward the viewer.
vec3 lampOne(vec2 L, vec2 P, vec2 C, float H, vec3 col) {
  vec2 b = L - C;
  float B = length(b);
  vec2 dir = b / max(B, 1e-3);
  vec2 g = P - C;
  float s = dot(g, dir);
  if (s <= 0.3 || s > B) return vec3(0.0);
  float l = g.x * dir.y - g.y * dir.x;
  float sig = 0.016 * s + 0.04;
  float lat = exp(-l * l / (2.0 * sig * sig));
  float rb = uReflF * H * (1.0 / s - 1.0 / B);      // how far below the foot of the post this point of the road lies, in screen heights
  // the streak starts at the foot of the post and runs toward the camera: brightest there, fading with distance
  float prof = exp(-rb / 0.18) * 0.9;
  float fade = smoothstep(0.6, 3.5, s) * (1.0 - smoothstep(140.0, 170.0, B));
  return col * (lat * prof * fade);
}
vec3 lampStreak(vec2 P) {
  if (uLamp < 0.02) return vec3(0.0);
  vec3 sum = vec3(0.0);
  vec2 C = cameraPosition.xz;
  float H = cameraPosition.y;
  float ia = floor((P.x + 550.0) / 100.0);
  if (ia >= 0.0 && ia <= 10.0) {
    float ax = ia * 100.0 - 500.0, hw = ia < 0.5 ? HHW : RHW, k0 = floor(P.y / 50.0);
    for (int j = -3; j <= 3; j++) {
      float k = k0 + float(j), side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
      if (k < -10.0 || k > 9.0) continue;                 // the lamps stop at the ends of the map: no streak without a post
      sum += lampOne(vec2(ax + side * (hw + 1.2), k * 50.0 + 25.0), P, C, H, vnLampColor(ia, 0.0));
    }
  }
  float js = floor((P.y + 550.0) / 100.0);
  if (js >= 0.0 && js <= 10.0) {
    float sz = js * 100.0 - 500.0, k0 = floor(P.x / 50.0);
    for (int j = -3; j <= 3; j++) {
      float k = k0 + float(j), side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
      if (k < -10.0 || k > 9.0) continue;                 // the lamps stop at the ends of the map: no streak without a post
      sum += lampOne(vec2(k * 50.0 + 25.0, sz + side * LAMPO), P, C, H, vnLampColor(js, 1.0));
    }
  }
  return sum * uLamp * 0.9;
}
float lineM(float d, float hw) { return clamp((hw - d) / (fwidth(d) + 1e-5) + 0.5, 0.0, 1.0); }
float ins(float edge, float d) { float w = fwidth(d) + 1e-5; return 1.0 - smoothstep(edge - w, edge + w, d); }
// an arrow painted on the road: a shaft and a head. u runs along the way the traffic goes, v across it.
float vnArrow(float u, float v) {
  float shaft = (1.0 - smoothstep(0.22, 0.34, abs(v))) * step(-2.8, u) * step(u, 0.05);
  float head = step(0.05, u) * step(u, 2.2) * (1.0 - smoothstep(0.0, 0.14, abs(v) - (2.2 - u) * 0.42));
  return clamp(max(shaft, head), 0.0, 1.0);
}
void main() {
  vec2 p = vWorld.xz;
  float dist = distance(cameraPosition, vWorld);
  float fine = 1.0 / (1.0 + dist * 0.035);
  vec4 n1 = texture2D(uNoise, p * 0.017);
  vec4 n2 = texture2D(uNoise, p * 0.11);
  vec4 n3 = texture2D(uNoise, p * 0.83);
  vec4 n4 = texture2D(uNoise, p * 3.7);      // the fine grain of the asphalt, gone in the distance by mip-mapping
  float ia = floor((p.x + 550.0) / 100.0);
  float js = floor((p.y + 550.0) / 100.0);
  float ax = ia * 100.0 - 500.0;
  float sz = js * 100.0 - 500.0;
  float dA = abs(p.x - ax);
  float dS = abs(p.y - sz);
  float hwA = ia < 0.5 ? HHW : RHW;
  float mA = ins(hwA, dA);
  float mS = ins(RHW, dS);
  float inter = mA * mS;
  float onA = mA * (1.0 - mS);
  float onS = mS * (1.0 - mA);
  float hwy = ia < 0.5 ? 1.0 : 0.0;
  float blvd = ia > 4.5 && ia < 5.5 ? 1.0 : 0.0;
  float fA = fwidth(p.y), fS = fwidth(p.x);
  float dA1 = mix(step(0.5, fract(p.y / 9.0)), 0.5, clamp(fA / 2.5, 0.0, 1.0));
  float dS1 = mix(step(0.5, fract(p.x / 9.0)), 0.5, clamp(fS / 2.5, 0.0, 1.0));
  vec3 yel = vec3(0.78, 0.54, 0.05), wht = vec3(0.70, 0.70, 0.66);

  // avenue paint
  float med = ins(0.75, dA) * hwy;
  float pa = lineM(abs(dA - 0.2), 0.085) * (1.0 - hwy) * (1.0 - blvd);
  vec3 pc = yel;
  float t1 = lineM(abs(dA - 1.15), 0.09) * hwy; if (t1 > pa) pa = t1;
  float t2 = lineM(abs(dA - mix(3.4, 4.35, blvd)), 0.08) * dA1 * (1.0 - hwy); if (t2 > pa) { pa = t2; pc = wht; }
  float t7 = lineM(abs(dA - 6.75), 0.06) * (1.0 - hwy); if (t7 > pa) { pa = t7; pc = wht; }
  float t3 = lineM(abs(dA - 4.2), 0.08) * dA1 * hwy; if (t3 > pa) { pa = t3; pc = wht; }
  float t4 = lineM(abs(dA - 7.4), 0.08) * dA1 * hwy; if (t4 > pa) { pa = t4; pc = wht; }
  float t5 = lineM(abs(dA - 10.3), 0.08) * hwy; if (t5 > pa) { pa = t5; pc = wht; }
  float cwA = ins(HHW - 0.6, dS) * (1.0 - ins(RHW + 0.5, dS)) * mix(step(0.5, fract(p.x / 1.5)), 0.5, clamp(fS / 0.8, 0.0, 1.0));
  float slA = lineM(abs(p.y - (sz - RHW - 2.4)), 0.22) * step(p.x, ax - 0.25) * step(ax - hwA, p.x)
            + lineM(abs(p.y - (sz + RHW + 2.4)), 0.22) * step(ax + 0.25, p.x) * step(p.x, ax + hwA);
  float t6 = max(cwA, slA); if (t6 > pa) { pa = t6; pc = wht; }
  pa *= onA;

  // street paint
  float ps = lineM(abs(dS - 0.2), 0.085);
  vec3 pcs = yel;
  float s1 = lineM(abs(dS - 3.4), 0.08) * dS1; if (s1 > ps) { ps = s1; pcs = wht; }
  float s3 = lineM(abs(dS - 6.75), 0.06); if (s3 > ps) { ps = s3; pcs = wht; }
  float cwS = ins(hwA + 3.4, dA) * (1.0 - ins(hwA + 0.6, dA)) * mix(step(0.5, fract(p.y / 1.5)), 0.5, clamp(fA / 0.8, 0.0, 1.0));
  float slS = lineM(abs(p.x - (ax - hwA - 4.4)), 0.22) * step(sz + 0.25, p.y) * step(p.y, sz + 7.0)
            + lineM(abs(p.x - (ax + hwA + 4.4)), 0.22) * step(sz - 7.0, p.y) * step(p.y, sz - 0.25);
  float s2 = max(cwS, slS); if (s2 > ps) { ps = s2; pcs = wht; }
  ps *= onS;

  // worn paint and code-generated asphalt: grain, repaired patches, cracks
  float wear = smoothstep(0.24, 0.58, n2.b * 0.65 + n1.r * 0.35 + (n3.g - 0.5) * 0.35 * fine);
  float paint = max(pa, ps) * (0.28 + 0.72 * wear);
  vec3 paintCol = pa > ps ? pc : pcs;
  // the arrows painted in the lanes: they point the way the traffic runs on that side of the centre line
  float arrowA = 0.0, arrowS = 0.0;
  {
    float sA = p.x - ax, sS = p.y - sz;
    float sdA = sA >= 0.0 ? 1.0 : -1.0, sdS = sS >= 0.0 ? 1.0 : -1.0;
    float uA = sdA > 0.0 ? -p.y : p.y;              // the traffic on the far side of the centre line runs the other way
    float uS = sdS > 0.0 ? p.x : -p.x;
    float vA = sA - sdA * 5.0, vS = sS - sdS * 5.0;
    float uuA = fract((uA + 1.9) / 45.0) * 45.0 - 1.9;
    float uuS = fract((uS + 1.9) / 45.0) * 45.0 - 1.9;
    float laneA = ins(1.05, abs(abs(dA) - 5.0)) * onA * (1.0 - hwy) * (1.0 - blvd);
    float laneS = ins(1.05, abs(abs(dS) - 5.0)) * onS;
    arrowA = vnArrow(uuA, vA) * laneA;
    arrowS = vnArrow(uuS, vS) * laneS;
  }
  float arrowAll = max(arrowA, arrowS);
  float crack = (1.0 - smoothstep(0.0, 0.03, abs(n2.a - 0.5))) * smoothstep(0.42, 0.62, n1.g) * (1.0 - clamp(dist / 110.0, 0.0, 1.0));
  vec3 asphalt = vec3(0.050, 0.054, 0.068) * (0.72 + 0.56 * n1.r) * (0.86 + 0.28 * n2.g) * (1.0 + 0.6 * (n3.r - 0.5) * fine) * (1.0 + 0.45 * (n4.r - 0.5));
  asphalt *= 1.0 - 0.25 * smoothstep(0.60, 0.66, n1.b);
  asphalt *= 1.0 - 0.55 * crack;
  asphalt = mix(asphalt, vec3(0.26, 0.26, 0.27) * (0.8 + 0.4 * n2.r), med);

  // ---- the detail of the road surface: patches, hairline cracks, the wear along the kerb, oil, manhole covers
  float nearR = 1.0 - clamp(dist / 95.0, 0.0, 1.0);            // the fine detail is gone in the distance
  // patched asphalt: squares of newer tar laid over the old surface
  vec2 cell = floor(p / 13.0);
  float ph2 = vnHash(cell);
  vec2 pf = fract(p / 13.0);
  vec2 ew = fwidth(p) * (1.2 / 13.0) + 0.002;
  float patchM = step(0.58, ph2)
    * smoothstep(0.07 - ew.x, 0.07 + ew.x, pf.x) * (1.0 - smoothstep(0.90 + ew.x, 0.90 - ew.x, pf.x))
    * smoothstep(0.07 - ew.y, 0.07 + ew.y, pf.y) * (1.0 - smoothstep(0.90 + ew.y, 0.90 - ew.y, pf.y));
  asphalt = mix(asphalt, asphalt * 0.56 + vec3(0.004, 0.004, 0.007), patchM * 0.9 * nearR);
  // hairline cracks, finer than the wide ones
  float crack2 = (1.0 - smoothstep(0.0, 0.025, abs(n3.a - 0.5))) * nearR * nearR;
  asphalt *= 1.0 - 0.32 * crack2;
  // the asphalt along the kerb is worn pale: the aggregate is showing through
  float kerb = max(smoothstep(1.8, 0.0, abs(dA - hwA)) * onA, smoothstep(1.8, 0.0, abs(dS - RHW)) * onS);
  asphalt *= 1.0 + 0.20 * kerb * (0.4 + 0.6 * n2.a);
  asphalt *= 1.0 - 0.12 * kerb * (1.0 - n1.g);
  // oil: what the cars drip in the parking lane, and what they leave where they wait at the stop line
  float oilZone = max(max(ins(1.2, abs(dA - 7.85)) * onA, ins(1.2, abs(dS - 7.85)) * onS),
                       max((1.0 - smoothstep(3.0, 0.0, abs(abs(p.y - sz) - (RHW + 2.4)))) * onA,
                           (1.0 - smoothstep(3.0, 0.0, abs(abs(p.x - ax) - (RHW + 2.4)))) * onS));
  float oil = oilZone * smoothstep(0.52, 0.86, n2.r * 0.55 + n1.b * 0.45) * nearR;
  asphalt *= 1.0 - 0.52 * oil;
  // manhole covers, one every 50 m in the lane
  float zc = floor((p.y - 25.0) / 50.0 + 0.5) * 50.0 + 25.0;
  float xc = floor((p.x - 25.0) / 50.0 + 0.5) * 50.0 + 25.0;
  float mh = min(length(vec2(p.x - ax - 2.6, p.y - zc)), length(vec2(p.x - xc, p.y - sz - 2.6)));
  float mhFill = 1.0 - smoothstep(0.24, 0.30, mh);
  float mhRim = (1.0 - smoothstep(0.30, 0.35, mh)) * smoothstep(0.24, 0.30, mh);
  asphalt = mix(asphalt, vec3(0.115, 0.110, 0.100) * (0.7 + 0.6 * n3.b), mhFill * 0.9 * nearR * nearR);
  asphalt = mix(asphalt, vec3(0.055, 0.052, 0.048), mhRim * 0.6 * nearR * nearR);
  // tyre marks: the arcs a turning car leaves on the asphalt of a junction
  if (inter > 0.01) {
    vec2 c2 = vec2(p.x - ax, p.y - sz);
    float rr = length(c2);
    float sw2 = rr * 0.24 + 1.7 * cos(atan(c2.y, c2.x) * 2.0);
    float band = abs(fract(sw2) - 0.5);
    asphalt *= 1.0 - 0.34 * smoothstep(0.30, 0.05, band) * smoothstep(21.0, 5.0, rr) * inter;
  }

  // sidewalks, lots, parks, promenade
  float road = max(mA, mS);
  float sw = max(ins(hwA + SWK, dA), ins(RHW + SWK, dS)) * (1.0 - road);
  float pale = mix(1.0, 0.60, uNight);          // pale paving reads as lit concrete at night, not as a white sheet
  vec3 side = vec3(0.46, 0.38, 0.40) * (0.85 + 0.3 * n2.r) * pale;
  float joint = max(step(0.965, fract(p.x / 2.0)), step(0.965, fract(p.y / 2.0))) * (1.0 - clamp(fS / 0.4, 0.0, 1.0));
  side *= 1.0 - 0.2 * joint;
  float curb = max(lineM(abs(dA - hwA - 0.14), 0.14), lineM(abs(dS - RHW - 0.14), 0.14));
  side = mix(side, vec3(0.60, 0.58, 0.58) * pale, curb);
  vec2 bi = floor((p + 500.0) / 100.0);
  vec4 bt = texture2D(uBlockTex, (bi + 0.5) / 16.0);
  float btype = floor(bt.r * 255.0 + 0.5);
  vec2 q = p - (bi * 100.0 - 450.0);
  float gx = abs(fract(p.x / 3.0 + 0.5) - 0.5) * 3.0;
  float gz = abs(fract(p.y / 3.0 + 0.5) - 0.5) * 3.0;
  float lotLines = max(lineM(gx, 0.07) * step(22.0, abs(q.y)) * step(abs(q.y), 36.0), lineM(gz, 0.07) * step(22.0, abs(q.x)) * step(abs(q.x), 36.0));
  vec3 lot = vec3(0.060, 0.062, 0.072) * (0.8 + 0.4 * n1.g);
  lot = mix(lot, vec3(0.6, 0.6, 0.56) * pale, lotLines * 0.8);
  vec3 grass = vec3(0.050, 0.165, 0.050) * (0.7 + 0.6 * n1.b) * (0.85 + 0.3 * n2.r) * mix(1.0, 0.50, uNight);
  float path = max(lineM(abs(q.x), 1.6), lineM(abs(q.y), 1.6));
  path = max(path, ins(7.0, length(q)));                  // a round plaza where the paths cross, grass everywhere else
  grass = mix(grass, vec3(0.60, 0.50, 0.37) * (0.85 + 0.3 * n2.g) * pale, path);
  vec3 pave = vec3(0.34, 0.32, 0.35) * (0.85 + 0.3 * n1.g) * pale;
  float tile = max(lineM(abs(fract(p.x / 5.0 + 0.5) - 0.5) * 5.0, 0.05), lineM(abs(fract(p.y / 5.0 + 0.5) - 0.5) * 5.0, 0.05));
  pave *= 1.0 - 0.25 * tile;
  float qr = length(q);
  vec3 plaza = vec3(0.42, 0.38, 0.40) * (0.85 + 0.3 * n2.r) * pale;
  plaza = mix(plaza, vec3(0.68, 0.62, 0.60) * pale, clamp(lineM(abs(qr - 24.0), 0.3) + lineM(abs(qr - 32.0), 0.15), 0.0, 1.0) * 0.7);
  vec3 inner = btype > 2.5 ? plaza : (btype > 1.5 ? lot : (btype > 0.5 ? grass : pave));
  // the promenade is the strip outside the outermost roads; inside the blocks it must leave the lot, park and plaza surfaces alone
  float prom = ((ia > 9.5 && dA > RHW + SWK) || abs(p.y) > HLF + RHW + SWK) ? 1.0 : 0.0;
  inner = mix(inner, vec3(0.50, 0.36, 0.42) * (0.85 + 0.3 * n2.r) * pale, prom);

  vec3 col = mix(asphalt, paintCol, paint * (1.0 - inter));
  col = mix(col, wht * (0.80 + 0.20 * wear), arrowAll * (0.55 + 0.45 * wear) * (1.0 - inter));
  col = mix(col, side, sw);
  col = mix(col, inner, (1.0 - sw) * (1.0 - road));
  float sand = 0.0;
  if (p.x < -517.0 || p.x > 522.0 || p.y < -522.0 || p.y > 522.0) {
    float h = -0.0123 * max(0.0, -517.0 - p.x) - 0.04 * max(0.0, abs(p.y) - 522.0);
    col = vec3(0.78, 0.66, 0.46) * (0.80 + 0.40 * n1.r) * (0.92 + 0.16 * n2.g);
    col *= mix(1.0, 0.56, 1.0 - smoothstep(0.0, 0.34, h + 0.6));
    col *= mix(1.0, 0.55, uNight);                 // the sand goes dark at night
    road = 0.0; sand = 1.0;
  }

  vec3 n = vec3(0.0, 1.0, 0.0);
  vec3 lampG = vnLamps(vWorld);
  // the park: the lamps make soft, warm pools on the lawn instead of painting it in their own colour
  float grassK = (btype > 0.5 && btype < 1.5) ? (1.0 - path) * (1.0 - sw) * (1.0 - road) : 0.0;
  lampG = mix(lampG, vec3(dot(lampG, vec3(0.30, 0.50, 0.20))) * vec3(1.0, 0.94, 0.78), 0.65 * grassK) * (1.0 - 0.30 * grassK);
  vec3 light = vnHemi(n) + uSunColor * max(uSunDir.y, 0.0) + lampG + vnPolice(vWorld) + vec3(0.92, 0.96, 1.0) * vnHead(vWorld);
  if (sand > 0.5) {
    // Night: no lamp wash over the whole beach, only a soft warm pool round each lamp of the coastal highway.
    float k = floor(p.y / 50.0), side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    vec2 d = vec2(p.x - (side < 0.0 ? -518.0 : 523.0), p.y - (k * 50.0 + 25.0));     // the pool lies on the sand, just off the sea wall
    float pool = exp(-dot(d, d) / 60.0) * step(-10.0, k) * step(k, 9.0);
    light = (vnHemi(n) + uSunColor * max(uSunDir.y, 0.0)) * mix(1.0, 0.50, uNight) + vec3(1.0, 0.68, 0.40) * pool * 0.42 * uLamp
          + (vnPolice(vWorld) + vec3(0.92, 0.96, 1.0) * vnHead(vWorld)) * 0.42;
  }
  light += vnHeli(vWorld) * vnHeliK(col, 0.32 - 0.14 * sand, 1.1);   // the searchlight pools on the dark asphalt, without bleaching it, and only tints pale paving
  vec2 du = p - uUnder.xy;
  light += uUnderCol * exp(-dot(du, du) / (uUnder.z * uUnder.z)) * uUnder.w;
  col *= light;
  col += vnHeli(vWorld) * 0.30 * (1.0 - sand);      // the searchlight's pool on the road itself: dark wet asphalt would otherwise swallow it

  // Wet road at night: the mirror pass holds the scene flipped under the road and the streak pass turns every
  // light in it into a streak that starts at the foot of its source (the post of a lamp, the wheels of a car,
  // the base of a building) and runs toward the viewer. The road is fully glossy, the sidewalks only a little,
  // and nothing else on the ground is wet.
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = 0.06 + 0.94 * pow(1.0 - clamp(v.y, 0.0, 1.0), 3.2);
  float onRoad = step(0.5, road);
  float gloss = uWet * max(road * (1.0 - 0.70 * paint - 0.45 * arrowAll), 0.06 * sw);   // the road is fully glossy, the paint on it and the sidewalks only a little damp
  vec3 refl = vec3(0.0);
  if (gloss > 0.004) {
    float slick = smoothstep(0.46, 0.70, n1.b);
    float D = distance(cameraPosition.xz, p);
    vec3 r = normalize(vec3(-v.x, v.y + 0.02, -v.z));
    if (uReflOn > 0.5) {
      vec4 rc = uReflMat * vec4(p.x, 0.0, p.y, 1.0);
      vec2 uv = clamp(rc.xy / max(rc.w, 1e-3), 0.002, 0.998);
      // On the road: the streaks (each one starts at the foot of its light and runs toward the camera) and a
      // faint, soft mirror image, stronger on the smoother patches of the asphalt. On the sidewalks: only a
      // hint of both, and the mirror image blurred until nothing in it has an edge.
      refl = texture2D(uStreak, uv).rgb * (0.85 + 0.30 * slick) * mix(0.30, 1.0, onRoad)
           + texture2D(uRefl, uv, mix(4.5, 2.75, onRoad)).rgb * uReflDir * (0.4 + 1.2 * slick) * mix(0.6, 1.0, onRoad);
      refl += lampStreak(p) * mix(0.25, 1.0, onRoad);
    } else {
      refl = vnSky(r) + lampStreak(p) * mix(0.25, 1.0, onRoad);
    }
    refl *= gloss * (0.30 + 0.19 * fres) * (0.62 + 0.76 * n3.g) * (0.55 + 0.90 * n4.g) * mix(1.0, 0.62, smoothstep(12.0, 90.0, D));
    refl += vec3(0.010, 0.026, 0.085) * gloss * (0.35 + 0.65 * fres) * (0.75 + 0.5 * n3.r);      // the night sky in the wet surface: the road reads dark blue, not black
    refl += uUnderCol * uUnder.w * gloss * 0.16 * exp(-dot(du, du) / 4.5);      // the underglow in the wet road, kept close to the car so the asphalt around it stays dark
  }
  col *= 1.0 - 0.10 * sw * uWet;              // damp paving is a shade darker
  col = mix(col, col * 0.70, gloss);          // wet asphalt is darker
  col += refl;
  col = vnFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const WATER_VERT = `
uniform float uTime;
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  wp.y += 0.07 * sin(uTime * 0.7);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const WATER_FRAG = F + `
uniform sampler2D uNoise;
void main() {
  vec2 p = vWorld.xz;
  float t = uTime;
  vec3 v = normalize(cameraPosition - vWorld);
  float dist = distance(cameraPosition, vWorld);
  vec2 g = vec2(0.0);
  g += vec2(0.8, 0.6) * cos(dot(p, vec2(0.8, 0.6)) * 0.55 + t * 1.3) * 0.5;
  g += vec2(-0.5, 0.86) * cos(dot(p, vec2(-0.5, 0.86)) * 0.9 + t * 1.7) * 0.35;
  g += vec2(0.2, -0.98) * cos(dot(p, vec2(0.2, -0.98)) * 1.7 + t * 2.3) * 0.25;
  vec4 na = texture2D(uNoise, p * 0.045 + vec2(t * 0.012, t * 0.02));
  vec4 nb = texture2D(uNoise, p * 0.13 - vec2(t * 0.02, t * 0.011));
  g += (na.rg - 0.5) * 0.9 + (nb.gb - 0.5) * 0.5;
  float fade = 1.0 / (1.0 + dist * 0.012);
  vec3 n = normalize(vec3(-g.x * 0.35 * fade, 1.0, -g.y * 0.35 * fade));
  vec3 r = reflect(-v, n);
  r.y = abs(r.y) + 0.02;
  r = normalize(r);
  vec3 refl = vnSky(r);
  float fres = 0.03 + 0.97 * pow(clamp(1.0 - dot(n, v), 0.0, 1.0), 5.0);
  vec3 amb = uAmbSky * 1.6 + uSunColor * 0.28;
  vec3 deep = vec3(0.012, 0.14, 0.18) * amb;
  vec3 col = mix(deep, refl, fres);
  float sd = max(dot(r, uSunDirTrue), 0.0);
  float sunVis = smoothstep(-0.08, 0.02, uSunDirTrue.y);
  col += uSunGlow * (pow(sd, 350.0) * 5.0 + pow(sd, 60.0) * 0.5) * sunVis;
  float md = max(dot(r, uMoonDir), 0.0);
  col += vec3(0.6, 0.7, 1.0) * pow(md, 120.0) * 0.7 * uNight;
  if (p.x < -517.0) {
    float sandH = -0.0123 * max(0.0, -517.0 - p.x) - 0.04 * max(0.0, abs(p.y) - 522.0);
    float depth = vWorld.y - sandH;
    vec3 shallow = vec3(0.05, 0.40, 0.40) * amb + vec3(0.01, 0.22, 0.24) * uNight;
    col = mix(shallow, col, smoothstep(0.0, 1.1, depth));
    float fo = 1.0 - smoothstep(0.0, 0.14, depth);
    float band = smoothstep(0.55, 0.9, sin(depth * 14.0 + t * 1.6 + na.b * 5.0)) * (1.0 - smoothstep(0.1, 0.7, depth));
    float foam = clamp(fo + band * 0.6, 0.0, 1.0);
    col = mix(col, vec3(0.9) * (uAmbSky * 1.2 + uSunColor * 0.5), foam);
    vec3 sand = vec3(0.78, 0.66, 0.46) * 0.56 * (vnHemi(vec3(0.0, 1.0, 0.0)) + uSunColor * max(uSunDir.y, 0.0));
    col = mix(sand, col, smoothstep(0.0, 0.05, depth));
  }
  col = vnFog(col, vWorld);
  // at night the open sea keeps a soft turquoise glow along the horizon. It belongs to the ocean west of the
  // beach: the bays north, south and east of the island end in the dark. It is painted on the water itself, so
  // every car, palm and building on land stands in front of it.
  float sea = 1.0 - smoothstep(-1400.0, -600.0, p.x);
  float hz = smoothstep(450.0, 2200.0, dist) * uNight * sea;
  col = mix(col, vec3(0.03, 0.80, 0.84) * (0.75 + 0.25 * na.b), hz * 0.6);
  gl_FragColor = vec4(col, 1.0);
}
`;

  // Buildings: one instanced shell with rounded corners; the corner radius comes from the instance.
  const BUILD_VERT = V + `
attribute vec3 aColor;
attribute vec4 aInfo;      // width, height, depth, seed
attribute vec3 aAccent;
attribute vec3 aNeon;      // outline colour of the neon tubes along the floor edges
attribute vec2 aRad;       // corner radius, shop row on/off
attribute vec4 aCorner;
attribute vec3 aFlags;     // on a rounded corner, position along it, roof vertex
varying vec3 vLocal;
varying vec3 vColor;
varying vec4 vInfo;
varying vec3 vAccent;
varying vec3 vNeon;
varying vec4 vArc;
void main() {
  vec2 hs = aInfo.xz * 0.5;
  vec2 xz = aCorner.xy * (hs - aRad.x) + aCorner.zw * aRad.x;
  vec3 p = vec3(xz.x, position.y * aInfo.y, xz.y);
  vec3 n = aFlags.z > 0.5 ? vec3(0.0, 1.0, 0.0) : vec3(aCorner.z, 0.0, aCorner.w);
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorld = wp.xyz; vNormal = n; vLocal = p; vColor = aColor; vInfo = aInfo; vAccent = aAccent; vNeon = aNeon;
  vArc = vec4(aFlags.x, aFlags.y, aRad.y, aRad.x);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const BUILD_FRAG = F + `
varying vec3 vLocal;
varying vec3 vColor;
varying vec4 vInfo;
varying vec3 vAccent;
varying vec3 vNeon;
varying vec3 vNormal;
varying vec4 vArc;
// a neon tube: x = coordinate along the wall, c = centre, hw = half width, px = pixel footprint. A tube thinner
// than a pixel keeps a minimum width and fades a little instead of shimmering.
float tube(float x, float c, float hw, float px) {
  float w = max(hw, px * 0.9);
  return (1.0 - smoothstep(w - px, w + px, abs(x - c))) * max(hw / w, 0.42);
}
// the grime that gathers at the foot of a wall, and the streaks the rain leaves down it
vec3 vnGrime(vec3 wall, float fv, float fu, float seed) {
  float g = smoothstep(2.8, 0.0, fv);
  float streak = vnHash3(vec3(floor(fu * 2.1), floor(seed * 5.0), 7.0));
  float amt = clamp(g * (0.40 + 0.60 * streak), 0.0, 1.0);
  return wall * mix(vec3(1.0), vec3(0.68, 0.66, 0.61), amt);
}
void main() {
  vec3 n = normalize(vNormal);
  float w = vInfo.x, h = vInfo.y, d = vInfo.z, seed = vInfo.w;
  float rad = vArc.w, shopOn = vArc.z;
  bool xf = abs(n.x) > 0.5;
  float fw = (xf ? d : w) - 2.0 * rad;
  float fu = (xf ? vLocal.z : vLocal.x) + fw * 0.5;
  float fv = vLocal.y;
  float fl = fv / 3.3;
  float fi = floor(fl), ff = fract(fl);
  float cols = max(1.0, floor(fw / 3.6 + 0.5));
  float cu = fu / fw * cols;
  float ci = floor(cu), cf = fract(cu);
  float px = max(fwidth(cu), fwidth(fl));
  float lod = clamp((px - 0.22) * 3.2, 0.0, 1.0);
  float shop = (fi < 0.5 ? 1.0 : 0.0) * shopOn;

  vec3 v = normalize(cameraPosition - vWorld);
  vec3 lampL = vnLamps(vWorld);
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + lampL * 0.6 + vnPoliceSoft(vWorld) + vnHeli(vWorld) * vnHeliK(vColor, 0.10, 0.45);
  light += vec3(0.92, 0.96, 1.0) * vnHead(vWorld) * max(dot(n, -uHeadDir), 0.0) * 1.6;
  // eyebrow ledges over every floor: a pale strip with a shadow underneath
  float brow = step(0.79, ff) * step(ff, 0.85) * (1.0 - shop);
  float shade = 1.0 - 0.42 * step(0.72, ff) * step(ff, 0.79) * (1.0 - shop);
  // neon: a tube along every floor edge and the roofline, and up both ends of most facades, in the building's own
  // colour; the wall around it picks up a little glow
  vec3 nc = vNeon;
  float npx = max(fwidth(fl), 1e-4);
  float nline = tube(ff, 0.83, 0.020, npx) * step(0.5, fi);
  nline = max(nline, tube(ff, 0.905, 0.020, npx) * shop);
  nline = max(nline, tube(fv, h - 0.32, 0.07, max(fwidth(fv), 1e-4)));
  float vOn = step(0.42, vnHash(vec2(seed * 1.9 + 4.1, 5.3))) * step(vArc.x, 0.5) * step(3.4, fv);
  float upx = max(fwidth(fu), 1e-4);
  float vline = vOn * (tube(fu, 0.18, 0.06, upx) + tube(fu, fw - 0.18, 0.06, upx));
  float neon = max(nline, vline);
  float halo = (exp(-abs(ff - 0.83) * 15.0) * step(0.5, fi) + exp(-abs(ff - 0.905) * 15.0) * shop + exp(-abs(fv - (h - 0.32)) * 2.4)) * 0.20;
  // every building has its own value, a little darker or lighter than its neighbour, and darkens toward the street
  float bval = 0.78 + 0.44 * vnHash(vec2(seed * 3.7 + 0.5, 1.3));
  vec3 col;
  if (vArc.x > 0.5) {
    // rounded corner: smooth stucco with the ledges wrapping around and a vertical accent stripe
    float stripe = 1.0 - smoothstep(0.11, 0.14, abs(vArc.y - 0.5));
    float lines = 1.0 - smoothstep(0.0, 0.03, abs(abs(vArc.y - 0.5) - 0.25));
    vec3 wall = mix(vColor * bval, vAccent, stripe);
    wall = mix(wall, vec3(0.93, 0.92, 0.88), lines * 0.45);
    wall = mix(wall, vec3(0.96, 0.95, 0.92), brow * 0.7);
    wall = mix(wall, vAccent, step(h - 0.9, fv));
    wall = vnGrime(wall, fv, fu, seed);
    col = wall * shade * (0.74 + 0.26 * smoothstep(0.0, 7.0, fv)) * light;
  } else if (n.y > 0.5) {
    col = vec3(0.20, 0.20, 0.22) * (0.8 + 0.4 * vnHash(floor(vWorld.xz * 0.25))) * light;
  } else {
    // the window opening, with a pale frame around it, a sill under it and a mullion through a wide window
    float wx0 = mix(0.14, 0.06, shop), wx1 = mix(0.86, 0.94, shop);
    float wy0 = mix(0.24, 0.10, shop), wy1 = mix(0.78, 0.82, shop);
    float aa = max(fwidth(cf), fwidth(ff)) + 0.0012;
    float win = smoothstep(wx0 - aa, wx0 + aa, cf) * (1.0 - smoothstep(wx1 - aa, wx1 + aa, cf))
              * smoothstep(wy0 - aa, wy0 + aa, ff) * (1.0 - smoothstep(wy1 - aa, wy1 + aa, ff));
    float fr = 0.055;
    float fx = smoothstep(wx0 - fr - aa, wx0 - fr + aa, cf) * (1.0 - smoothstep(wx1 + fr - aa, wx1 + fr + aa, cf));
    float fy = smoothstep(wy0 - fr - aa, wy0 - fr + aa, ff) * (1.0 - smoothstep(wy1 + fr - aa, wy1 + fr + aa, ff));
    float frame = max(0.0, fx * fy - win) * (1.0 - lod);
    float sill = fx * smoothstep(wy0 - fr - 0.07 - aa, wy0 - fr - 0.07 + aa, ff)
               * (1.0 - smoothstep(wy0 - fr - aa, wy0 - fr + aa, ff)) * (1.0 - lod);
    float mull = win * smoothstep(0.5 - 0.016 - aa, 0.5 - 0.016 + aa, cf) * (1.0 - smoothstep(0.5 + 0.016 - aa, 0.5 + 0.016 + aa, cf));
    mull = max(mull, win * shop * smoothstep(0.28 - 0.014 - aa, 0.28 - 0.014 + aa, cf) * (1.0 - smoothstep(0.28 + 0.014 - aa, 0.28 + 0.014 + aa, cf)));
    mull = max(mull, win * shop * smoothstep(0.72 - 0.014 - aa, 0.72 - 0.014 + aa, cf) * (1.0 - smoothstep(0.72 + 0.014 - aa, 0.72 + 0.014 + aa, cf)));
    mull *= (1.0 - lod);
    win = mix(win, 0.40, lod);

    vec3 wall = vColor * bval;
    wall = mix(wall, vec3(0.96, 0.95, 0.92), brow * 0.7);
    wall = mix(wall, vAccent, step(h - 0.9, fv));
    wall = mix(wall, vAccent * 0.8, step(h - 1.25, fv) * step(fv, h - 1.05));
    wall = mix(wall, vAccent, shop * step(0.84, ff));
    vec3 trim = vec3(0.95, 0.94, 0.90);                    // pale stone: the frames and the sills
    wall = mix(wall, trim, frame * 0.85);
    wall = mix(wall, trim * 1.04, sill * 0.9);
    float groove = 1.0 - smoothstep(0.0, 0.05, min(cf, 1.0 - cf));   // the wall is panelled, not a flat sheet
    wall *= 1.0 - 0.20 * groove * (1.0 - shop);
    wall *= (0.74 + 0.26 * smoothstep(0.0, 7.0, fv)) * shade * (1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.10, cf)) * (1.0 - shop));
    wall = vnGrime(wall, fv, fu, seed);              // the street does not keep a wall clean
    vec3 wcol = wall * light;

    vec3 r = reflect(-v, n);
    vec3 sky = vnSky(normalize(vec3(r.x, abs(r.y) + 0.05, r.z)));
    float fres = pow(clamp(1.0 - dot(n, v), 0.0, 1.0), 3.0);
    // the sky in the glass, and the street lamps in it as well: no two panes catch it in the same way
    float pane = 0.45 + 0.55 * vnHash3(vec3(ci * 5.3, fi * 2.9, seed * 1.7));
    vec3 glass = mix(vec3(0.015, 0.02, 0.035), sky * (0.72 + 0.56 * pane), 0.14 + 0.62 * fres);
    glass += lampL * 0.20 * fres;

    float faceId = n.x > 0.5 ? 1.0 : (n.x < -0.5 ? 2.0 : (n.z > 0.5 ? 3.0 : 4.0));
    float r1 = vnHash3(vec3(ci, fi, seed + faceId * 7.0));
    float r2 = vnHash3(vec3(ci + 31.0, fi + 17.0, seed * 1.7 + faceId));
    float prob = mix(0.03, mix(0.50, 0.96, shop), uNight);
    float lit = mix(step(1.0 - prob, r1), prob, lod);
    // the light inside: every window has its own colour and its own brightness, and one in ten is a television
    float r3 = vnHash3(vec3(ci * 7.7, fi * 4.3, seed * 2.3 + faceId));
    vec3 lc = r2 < 0.46 ? vec3(1.0, 0.74, 0.40)        // a lamp, warm
            : r2 < 0.62 ? vec3(0.95, 0.92, 0.86)        // a ceiling light, near white
            : r2 < 0.74 ? vec3(0.45, 0.90, 1.00)        // a cold one
            : r2 < 0.84 ? vec3(1.00, 0.38, 0.70)        // pink
            : vec3(0.62, 0.45, 1.00);                   // violet
    lc = mix(lc, vec3(1.0, 0.56, 0.20), shop * 0.85);          // shop fronts glow warm amber
    float inten = mix(0.28, 1.25, vnHash3(vec3(ci * 3.1, fi * 1.3, seed)));      // warm and bright, but under the bloom threshold: a glow, not a white block
    float tv = step(0.90, r3);
    inten *= 1.0 - tv * 0.42 * (0.5 + 0.5 * sin(uTime * 8.3 + r3 * 40.0));         // the television in the corner
    lc = mix(lc, vec3(0.55, 0.72, 1.0), tv * 0.65);
    float blind = mix(1.0, 0.50 + 0.50 * step(0.5, fract(ff * 16.0)), max(step(0.6, r2), shop) * (1.0 - lod));      // blinds, and roller shutters on the shop fronts
    float glow = (0.55 + 0.45 * smoothstep(0.85, 0.25, ff)) * blind;
    col = mix(wcol, glass, win) + lc * inten * lit * win * glow * mix(0.25, 1.0, uNight) * mix(1.0, 0.62, shop);
    col = mix(col, trim * light * mix(0.50, 1.0, uNight), mull * 0.85);      // the mullion stands in front of the glass
  }
  if (n.y < 0.5) col += (nc * 2.0 * neon + nc * halo * (1.0 - neon)) * uNeon;
  col = vnFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const NEON_VERT = V + `
attribute vec3 aColor;
attribute float aFlick;
varying vec3 vColor;
varying float vFlick;
void main() {
  #ifdef USE_INSTANCING
    vec3 sc = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  #else
    vec3 sc = vec3(1.0);
  #endif
  // keep far-away tubes at least ~1.5 px wide so they do not shimmer
  float dist = distance(cameraPosition, (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz);
  float grow = max(0.0, dist * 0.0013 - 0.2);
  vec3 p = position * (sc + grow * step(sc, vec3(0.9))) / sc;
  vec4 wp = vnWP(p);
  vWorld = wp.xyz; vColor = aColor; vFlick = aFlick;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const NEON_FRAG = F + `
varying vec3 vColor;
varying float vFlick;
void main() {
  float fl = vFlick > 0.0 ? 0.72 + 0.28 * step(0.25, fract(sin(floor(uTime * 11.0) * 12.9898 + vFlick * 78.233) * 43758.5453)) : 1.0;
  vec3 off = mix(vec3(dot(vColor, vec3(0.333))), vColor, 0.75) * 0.45;
  vec3 col = mix(off, vColor * 2.8 * fl, uNeon);
  col = vnFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
}
`;

  const SIGN_VERT = `
attribute vec4 aUv;
attribute float aRot;
attribute vec3 aColor;
varying vec2 vUv;
varying vec2 vLocal;
varying vec3 vWorld;
varying vec3 vColor;
void main() {
  vLocal = uv;
  vec2 q = uv;
  if (aRot > 0.5) q = vec2(1.0 - q.y, q.x);
  vUv = aUv.xy + q * aUv.zw;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWorld = wp.xyz; vColor = aColor;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const SIGN_FRAG = `
uniform sampler2D uAtlas;
uniform float uNeon;
uniform vec3 uFogColor;
uniform float uFogDensity;
varying vec2 vUv;
varying vec2 vLocal;
varying vec3 vWorld;
varying vec3 vColor;
void main() {
  vec4 t = texture2D(uAtlas, vUv);
  // the quad must never show as a panel: its border is forced to nothing, and a sign whose lettering can no longer be
  // resolved fades out instead of turning into a pale block
  vec2 q = abs(vLocal - 0.5) * 2.0;
  float edge = (1.0 - smoothstep(0.78, 1.0, q.x)) * (1.0 - smoothstep(0.70, 1.0, q.y));
  float foot = max(fwidth(vUv.x) * 2048.0, fwidth(vUv.y) * 1024.0);      // atlas texels per pixel
  float sharp = 1.0 - smoothstep(5.0, 20.0, foot);
  float a = t.a * edge * sharp;
  if (a < 0.004) discard;
  vec3 tint = mix(vColor, vec3(1.0), smoothstep(0.86, 1.0, t.a) * 0.25);
  vec3 col = tint * t.rgb * mix(0.6, 1.5, uNeon);
  float d = distance(vWorld, cameraPosition) * uFogDensity;
  float f = 1.0 - exp(-d * d);
  gl_FragColor = vec4(mix(col, uFogColor, f), a * (1.0 - f * 0.85));
}
`;
  const PALM_VERT = V + `
uniform float uTime;
attribute float aLeaf;
attribute vec3 aColor;
attribute vec3 aIColor;
attribute float aPhase;
attribute float aHT;      // the height along the tree: 0 at the foot, 1 at the crown
varying vec2 vUv;
varying vec3 vColor;
varying float vLeaf;
void main() {
  vec3 p = position;
  float sway = sin(uTime * 1.3 + aPhase) * 0.6 + sin(uTime * 2.7 + aPhase * 1.9) * 0.3;
  float ht = clamp(aHT, 0.0, 1.0);
  float k = aLeaf > 0.5 ? 1.0 + uv.y * uv.y * 1.6 : ht * ht;
  p.x += sway * 0.22 * k;
  p.z += sway * 0.10 * k * sin(aPhase * 3.0);
  vec4 wp = vnWP(p);
  vWorld = wp.xyz; vNormal = vnWN(normal); vUv = uv; vLeaf = aLeaf;
  // the trunk keeps its own colour, the rachis is cut into leaflets by the fragment shader, and the leaflets
  // carry the shade they were given
  vColor = aLeaf < 0.5 ? aColor * aIColor
         : (aLeaf < 1.5 ? mix(vec3(0.09, 0.28, 0.06), vec3(0.26, 0.52, 0.12), uv.y) * aIColor
                        : mix(vec3(0.10, 0.30, 0.07), vec3(0.31, 0.57, 0.14), uv.y) * aIColor * aColor);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const PALM_FRAG = F + `
varying vec2 vUv;
varying vec3 vColor;
varying float vLeaf;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  float cov = 1.0, shade = 1.0;
  if (vLeaf > 0.5) {
    // the blade of the frond is cut into separate leaflets: the phase runs along the frond and is shifted
    // across it, so the gaps between the leaflets slant towards the tip. A leaflet keeps its full length over
    // most of its width, tapers to a point, and meets its neighbours at the rachis, which always stays.
    float x = abs(vUv.x - 0.5) * 2.0;
    float prof = pow(sin(3.14159 * clamp(vUv.y * 0.94 + 0.06, 0.0, 1.0)), 0.55);
    float ph = vUv.y * 26.0 - x * 2.3;
    float tt = fract(ph);
    float aa = fwidth(ph) * 1.1 + 0.015;
    float leaf = smoothstep(0.0, aa * 2.0, tt) * (1.0 - smoothstep(1.0 - aa * 2.0, 1.0 - aa, tt));
    float e = max(prof * clamp(leaf * 1.8, 0.0, 1.0) - x, 0.05 - x);     // > 0 inside a leaflet or on the rachis
    float cNear = clamp(e / (fwidth(e) + 1e-4) + 0.5, 0.0, 1.0);         // a smooth edge instead of a hard cut
    // Once a leaflet is narrower than a pixel its gaps can no longer be resolved: the pulse above collapses and
    // the frond would fade to a bare rachis. From there on the blade is drawn as the solid outline of the whole
    // frond, so the crown keeps its full silhouette at every distance and never thins out to a bald trunk.
    float s = max(prof - x, 0.05 - x);
    float cFar = clamp(s / (fwidth(s) + 1e-4) + 0.5, 0.0, 1.0);
    float lod = smoothstep(0.15, 0.45, fwidth(ph));
    cov = mix(cNear, cFar, lod);
    if (cov < 0.01) discard;
    shade = mix((0.86 + 0.28 * vnHash(vec2(floor(ph), step(0.5, vUv.x)))) * (1.0 + 0.45 * (1.0 - smoothstep(0.03, 0.07, x))), 1.0, lod);
  }
  if (!gl_FrontFacing) n = -n;
  vec3 light = vnHemi(n) + uSunColor * (max(dot(n, uSunDir), 0.0) + 0.35 * max(dot(-n, uSunDir), 0.0)) + vnLamps(vWorld) * 1.9 + vnPolice(vWorld);      // the fronds catch the warm lamps from below
  // the palms along the beach are lit from below at night: blue-violet on the trunks, a soft green fill on the fronds
  float beach = step(vWorld.x, -516.0) * uNight;
  light += beach * (vLeaf > 0.5 ? vec3(0.42, 0.62, 0.40) * 0.55 : vec3(0.30, 0.34, 1.0) * 0.75);
  vec3 col = vColor * light * shade;
  if (vLeaf < 0.5) {
    // trunk: a ring of old leaf scars every half metre, each with a dark shadow under its lip, and the
    // diamond of scars that the rings cross
    float rp = fract(vUv.y * 19.0);
    float body = 0.70 + 0.30 * smoothstep(0.0, 0.30, rp);
    float lip = (1.0 - smoothstep(0.0, 0.11, rp)) * 0.42;
    float dia = abs(fract(vUv.y * 9.5 + vUv.x * 7.0) - 0.5) * 2.0;
    float grain = vnHash(vec2(floor(vUv.y * 19.0), floor(vUv.x * 11.0)));
    col *= (body - lip) * (0.80 + 0.20 * smoothstep(0.15, 0.60, dia)) * (0.90 + 0.20 * grain);
  }
  col = vnFog(col, vWorld);
  gl_FragColor = vec4(col, cov);
}
`;

  // Props and static detail. aSurf: 0 tinted, 1 lit lamp / sign, 2 plain, 3 neon tube, 4 lit lamp tinted per instance,
  // 5 cloth that keeps its own colour at night, 6 and 7 the two stripes of a glowing awning.
  const PROP_VERT = V + `
attribute vec3 aColor;
attribute float aSurf;
attribute vec3 aIColor;
attribute vec2 aMR;        // x = metalness, y = roughness
#ifdef PROP_FADE
attribute vec2 aIFade;    // per instance: y = visibility (1 solid, 0 gone); only on the meshes that fade (props.js)
#endif
varying vec3 vColor;
varying float vSurf;
varying vec2 vMR;
#ifdef PROP_FADE
varying float vVis;
#endif
void main() {
  vec4 wp = vnWP(position);
  vWorld = wp.xyz; vNormal = vnWN(normal); vColor = (aSurf > 1.5 && aSurf < 3.5) ? aColor : aColor * aIColor; vSurf = aSurf;
  // a geometry that carries no aMR of its own (an imported model) reads as matte paint
  vMR = (aMR.y > 0.002 && aMR.y < 0.999 && aMR.x >= 0.0 && aMR.x <= 1.0) ? aMR : vec2(0.0, 0.85);
  #ifdef PROP_FADE
  vVis = aIFade.y;
  #endif
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const PROP_FRAG = F + `
varying vec3 vColor;
varying float vSurf;
varying vec2 vMR;
#ifdef PROP_FADE
varying float vVis;
#endif
varying vec3 vNormal;
uniform vec2 uFade;      // dithered fade-out: starts at x, fully gone at x + y (far away from the camera)
void main() {
  float fd = distance(vWorld, cameraPosition);
  if (fd > uFade.x) {
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (fd > uFade.x + uFade.y * ign) discard;
  }
  #ifdef PROP_FADE
  if (vVis < 0.999) {
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    if (ign > vVis) discard;
  }
  #endif
  vec3 n = normalize(vNormal);
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld) + vnPoliceSoft(vWorld) + vnHeli(vWorld) * vnHeliK(vColor, 0.12, 0.45)
             + vec3(0.92, 0.96, 1.0) * vnHead(vWorld) * max(dot(n, -uHeadDir), 0.0);
  vec3 col = vColor * light;
  if (vSurf > 6.5) col = vColor * mix(0.5, 0.75, uLamp);         // awning stripe, the dimmer one
  else if (vSurf > 5.5) col = vColor * mix(0.5, 1.25, uLamp);    // awning stripe that glows, but stays under the bloom threshold
  else if (vSurf > 4.5) col = vColor * (light + 0.18 * uNight);  // cloth that keeps its own colour at night
  else if (vSurf > 3.5) col = vColor * mix(0.6, 2.4, uLamp);
  else if (vSurf > 2.5) col = vColor * mix(0.30, 2.6, uNeon);
  else if (vSurf > 1.5) col = vColor * light;
  else if (vSurf > 0.5) col = vColor * mix(0.5, 2.0, uLamp);
  // The surface itself, from aMR: a metal keeps a sharp reflection of the sky in its own colour, a rough
  // surface only a broad soft sheen. The lamps that light it are already in the light above.
  if (vSurf < 0.5 || (vSurf > 1.5 && vSurf < 2.5)) {
    float metal = vMR.x, rough = vMR.y;
    vec3 v = normalize(cameraPosition - vWorld);
    vec3 r = reflect(-v, n);
    float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), mix(5.0, 2.5, rough));
    vec3 sky = vnSky(normalize(vec3(r.x, abs(r.y) + 0.03, r.z)));
    col += vColor * sky * fres * metal * (1.0 - rough * 0.75) * 1.5;          // the metal: the sky, tinted
    float sheen = pow(max(dot(n, normalize(v + vec3(0.0, 1.0, 0.0))), 0.0), mix(3.0, 36.0, 1.0 - rough));
    col += (uAmbSky * 1.5 + vec3(0.90, 0.95, 1.0) * vnHead(vWorld) * 0.7) * sheen * (1.0 - metal) * (1.0 - rough) * 0.55;
  }
  gl_FragColor = vec4(vnFog(col, vWorld), 1.0);
}
`;

  // The contact shadow under a prop: a soft patch of darkness on the ground, so the prop stands on the road
  // instead of hovering over it. The recipe is the one the knockable props use (props.js), so the two match.
  const CSHADOW_VERT = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }
`;
  const CSHADOW_FRAG = `
varying vec2 vUv;
void main() {
  vec2 q = abs(vUv - 0.5) * 2.0;
  float r = length(q);
  gl_FragColor = vec4(0.02, 0.04, 0.10, (1.0 - smoothstep(0.35, 1.0, r)) * 0.5);
}
`;

  // The poster in the light boxes: back-lit, but kept under the bloom threshold so it never blows out to white.
  const POSTER_VERT = V + `
varying vec2 vUv;
void main() {
  vec4 wp = vnWP(position);
  vWorld = wp.xyz; vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
  const POSTER_FRAG = F + `
uniform sampler2D tPoster;
varying vec2 vUv;
void main() {
  vec3 col = texture2D(tPoster, vUv).rgb * mix(0.80, 1.0, uLamp);
  gl_FragColor = vec4(vnFog(col, vWorld), 1.0);
}`;

  // Pedestrians: legs and arms swing about their joints in the vertex shader.
  const PED_VERT = V + `
uniform float uTime;
attribute vec3 aColor;
attribute float aPart;     // 0 shirt, 1 trousers, 2 skin, 3 hair, 4 shoes
attribute float aLimb;     // 0 none, 1 left leg, 2 right leg, 3 left arm, 4 right arm
attribute vec3 aIColor;
attribute vec3 aIPants;
attribute float aPhase;
varying vec3 vColor;
void main() {
  vec3 p = position;
  float sw = sin(uTime * 5.4 + aPhase) * 0.6;
  float a = aLimb < 0.5 ? 0.0 : (aLimb < 1.5 ? sw : (aLimb < 2.5 ? -sw : (aLimb < 3.5 ? -sw * 0.7 : sw * 0.7)));
  float piv = aLimb < 2.5 ? 0.90 : 1.42;
  float c = cos(a), s = sin(a);
  vec2 dd = vec2(p.y - piv, p.z);
  p.y = piv + dd.x * c - dd.y * s;
  p.z = dd.x * s + dd.y * c;
  p.y += abs(sw) * 0.03;
  vec4 wp = vnWP(p);
  vWorld = wp.xyz; vNormal = vnWN(normal);
  vColor = aPart < 0.5 ? aIColor : (aPart < 1.5 ? aIPants : aColor);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const PED_FRAG = F + `
varying vec3 vColor;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld) + vnPolice(vWorld);
  gl_FragColor = vec4(vnFog(vColor * light, vWorld), 1.0);
}
`;

  const SIG_VERT = V + `
uniform float uTime;
attribute vec3 aSig;
varying vec3 vColor;
void main() {
  vec4 wp = vnWP(position);
  vWorld = wp.xyz;
  float c = mod(uTime + aSig.y, 16.0);
  float st = aSig.x < 0.5 ? (c < 6.5 ? 2.0 : (c < 8.0 ? 1.0 : 0.0)) : (c < 8.0 ? 0.0 : (c < 14.5 ? 2.0 : 1.0));
  float on = abs(st - aSig.z) < 0.5 ? 1.0 : 0.0;
  vec3 base = aSig.z < 0.5 ? vec3(1.0, 0.05, 0.05) : (aSig.z < 1.5 ? vec3(1.0, 0.6, 0.05) : vec3(0.1, 1.0, 0.35));
  vColor = base * mix(0.05, 3.2, on);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const SIG_FRAG = F + `
varying vec3 vColor;
void main() { gl_FragColor = vec4(vnFog(vColor, vWorld), 1.0); }
`;

  const CASH_VERT = `
uniform float uTime;
attribute float aPhase;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vLocal;
varying vec2 vUv;
void main() {
  float a = uTime * 2.2 + aPhase;
  float c = cos(a), s = sin(a);
  vec3 p = vec3(c * position.x + s * position.z, position.y, -s * position.x + c * position.z);
  vec3 n = vec3(c * normal.x + s * normal.z, normal.y, -s * normal.x + c * normal.z);
  p.y += 1.15 + sin(uTime * 2.6 + aPhase) * 0.16;
  vec4 wp = modelMatrix * instanceMatrix * vec4(p, 1.0);
  vWorld = wp.xyz; vNormal = n; vLocal = position; vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const CASH_FRAG = F + `
uniform sampler2D uCash;
varying vec3 vNormal;
varying vec3 vLocal;
varying vec2 vUv;
void main() {
  vec3 n = normalize(vNormal);
  vec2 uv = abs(n.y) < 0.5 ? vec2(0.05, 0.5) : vUv;
  vec3 base = mix(texture2D(uCash, uv).rgb, vec3(0.95, 0.93, 0.85), step(abs(vLocal.x), 0.16));
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld);
  gl_FragColor = vec4(vnFog(base * (light + 0.5), vWorld), 1.0);
}
`;

  // ------------------------------------------------------------------ build
  // spots: where the knockable props stand (props.js places and draws them); procProps: their procedural stand-ins
  const S = VN.scenery = { pickupsMesh: null, pickupFlares: null, pickupBase: [], time: 0, spots: [], procProps: {} };
  let wheelGroup = null, gondolas = null, wheelFl = null, pedMesh = null, pedAttr = null;
  const peds = [];
  const parked = { slots: [], near: [], mesh: {}, col: {}, attr: {}, n: {}, cx: 1e9, cz: 1e9, t: -99, dirty: true };
  S.parkedSlots = parked.slots;          // the puddle layout keeps clear of the cars parked in the gutter

  // Props whose geometry is replaced by the Blender-made model once it has been decoded (VN.models), and the
  // procedural meshes that are hidden when it arrives.
  const swaps = {}, fallbacks = {};
  function swap(key, mesh) { (swaps[key] || (swaps[key] = [])).push(mesh); }
  function fallback(key, mesh) { (fallbacks[key] || (fallbacks[key] = [])).push(mesh); }
  S.useModels = function (geo) {
    for (const key in swaps) {
      const g = geo[key];
      if (!g) continue;
      for (const m of swaps[key]) {
        const ng = g.clone(), old = m.geometry;
        for (const k in old.attributes) if (old.attributes[k].isInstancedBufferAttribute) ng.setAttribute(k, old.attributes[k]);
        m.geometry = ng; m.boundingSphere = null;
      }
      for (const m of fallbacks[key] || []) m.visible = false;
    }
  };

  // The prop material for meshes built outside S.build (props.js). fade = [start, width] of the distance fade.
  // perInstance: the meshes carry aIFade (y = visibility) and are dithered out as it drops.
  S.propMat = function (fade, perInstance) { return VN.mat({ vert: PROP_VERT, frag: PROP_FRAG, defines: perInstance ? { PROP_FADE: 1 } : {}, uniforms: { uFade: { value: new VN.THREE.Vector2(fade[0], fade[1]) } } }); };

  S.build = function (scene) {
    THREE = VN.THREE;
    _m = new THREE.Matrix4(); _q = new THREE.Quaternion(); _p = new THREE.Vector3(); _s = new THREE.Vector3(); _e = new THREE.Euler();
    VN.U.uNoise.value = makeNoiseTexture();
    VN.U.uBlockTex.value = makeBlockTexture();
    const CV = VN.carVis;
    const propMat = VN.mat({ vert: PROP_VERT, frag: PROP_FRAG, uniforms: { uFade: { value: new VN.THREE.Vector2(700, 200) } } });
    const propNear = VN.mat({ vert: PROP_VERT, frag: PROP_FRAG, uniforms: { uFade: { value: new VN.THREE.Vector2(230, 300) } } });
    const propFar = VN.mat({ vert: PROP_VERT, frag: PROP_FRAG, uniforms: { uFade: { value: new VN.THREE.Vector2(380, 300) } } });
    const propTiny = VN.mat({ vert: PROP_VERT, frag: PROP_FRAG, uniforms: { uFade: { value: new VN.THREE.Vector2(70, 70) } } });
    // ---- contact shadows: a soft patch of darkness on the ground under every static prop
    const shadowMat = VN.mat({ vert: CSHADOW_VERT, frag: CSHADOW_FRAG, transparent: true, depthWrite: false, polygonOffset: 2 });
    // One quad per prop. The patch is about one and a half times the footprint of the prop; with perItem the
    // footprint of the prop itself is used. The quad lies on the ground, a couple of centimetres above it.
    const shadowMesh = (list, sx, sz, perItem) => {
      const m = [];
      for (const it of list) {
        const a = perItem ? (it.sx || 1) * 1.5 : sx, b = perItem ? (it.sz || 1) * 1.5 : sz;
        pushM(m, it.x, (it.y || 0) + 0.025, it.z, it.ry || it.rot || 0, a, 1, b);
      }
      const mesh = instanced(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadowMat, list.length, m, {});
      mesh.frustumCulled = false; mesh.renderOrder = 2; mesh.layers.set(1);
      return mesh;
    };
    const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    const hash2 = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };

    // ---- facade details: cornices, awnings, balconies, fins, rooftop signs
    const detail = [];
    let dk = 0;
    const add = (g, color, surf) => (detail[dk] || (detail[dk] = [])).push({ g, color, surf });
    // The corner radius of a building. Only the tower keeps a square corner: every other building gets a real
    // rounded one, which is what stops the skyline from reading as a row of boxes.
    const radiusOf = (b) => (b.r > 0.6 || b.kind === 3) ? b.r : VN.clamp(Math.min(b.w, b.d) * 0.11, 0.9, 2.3);
    // The neon trim follows the corners. Buildings that the map generator left square because a neon strip runs
    // up their corners are rounded here as well, so their trim is rebuilt for the radius they really have: the
    // tubes along the walls stop short of the curve, three short tubes carry each ring round it, and the strips
    // that run up the corners stand on the middle of the curve.
    for (const b of W.buildings) {
      if (b.kind === 3 || b.r > 0.6) continue;
      const r = radiusOf(b), o = 0.13, t = 0.22, hx = b.w / 2, hz = b.d / 2, rings = new Map();
      for (const n of W.neon) {
        const ax = Math.abs(n.x - b.x), az = Math.abs(n.z - b.z);
        if (n.sy < 0.5 && n.sx > 0.5 && ax < 0.05 && Math.abs(az - hz - o) < 0.3) { n.sx = b.w - 2 * r; rings.set(n.y, n); }
        else if (n.sy < 0.5 && n.sz > 0.5 && az < 0.05 && Math.abs(ax - hx - o) < 0.3) { n.sz = b.d - 2 * r; rings.set(n.y, n); }
        else if (n.sy > 2.5 && n.sx < 0.5 && n.sz < 0.5 && Math.abs(ax - hx) < 0.4 && Math.abs(az - hz) < 0.4) {
          n.x = b.x + Math.sign(n.x - b.x) * (hx - r + (r + o) * 0.7071);
          n.z = b.z + Math.sign(n.z - b.z) * (hz - r + (r + o) * 0.7071);
        }
      }
      for (const [y, n] of rings) for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let k = 0; k < 3; k++) {
        const a = (k + 0.5) / 3 * Math.PI / 2, dx = Math.cos(a), dz = Math.sin(a), len = (r + o) * 0.56;
        W.neon.push({ x: b.x + sx * (hx - r + (r + o) * dx), y, z: b.z + sz * (hz - r + (r + o) * dz), sx: Math.abs(dz) * len + t, sy: t, sz: Math.abs(dx) * len + t, c: n.c, flick: n.flick });
      }
    }
    for (const b of W.buildings) {
      if (b.kind === 3) continue;
      dk = chunkOf(b.x, b.z);
      const r = radiusOf(b), hx = b.w / 2, hz = b.d / 2;
      add(boxAt(b.w - 2 * r + 0.5, 0.3, 0.45, b.x, b.h - 0.15, b.z - hz - 0.1), TRIM, 2);
      add(boxAt(b.w - 2 * r + 0.5, 0.3, 0.45, b.x, b.h - 0.15, b.z + hz + 0.1), TRIM, 2);
      add(boxAt(0.45, 0.3, b.d - 2 * r + 0.5, b.x - hx - 0.1, b.h - 0.15, b.z), TRIM, 2);
      add(boxAt(0.45, 0.3, b.d - 2 * r + 0.5, b.x + hx + 0.1, b.h - 0.15, b.z), TRIM, 2);
      for (let fi = 0; fi < b.faces.length; fi++) {
        const nx = b.faces[fi][0], nz = b.faces[fi][1];
        const fwid = (nx !== 0 ? b.d : b.w) - 2 * r;
        if (fwid < 6) continue;
        const fx = b.x + nx * hx, fz = b.z + nz * hz, tx = nz !== 0 ? 1 : 0, tz = nx !== 0 ? 1 : 0;
        const along = (u, out, y, len, sy, dep, c) => add(boxAt(tx ? len : dep, sy, tx ? dep : len, fx + tx * u + nx * out, y, fz + tz * u + nz * out), c, 2);
        const h1 = hash(b.seed * 3.1 + fi * 17.3), h2 = hash(b.seed * 5.7 + fi * 9.1), h3 = hash(b.seed * 7.3 + fi * 3.7);
        const hotel = b.kind > 0 || h3 < 0.25;
        const cols = Math.max(1, Math.floor(fwid / 3.6 + 0.5)), bayW = fwid / cols, bay = Math.floor(h2 * cols);
        if (hotel && b.floors >= 3) {
          for (let k = 1; k < b.floors; k++) {
            const y = k * C.FLOOR_H + 0.72, u = -fwid / 2 + (bay + 0.5) * bayW;
            along(u, 0.5, y, bayW * 0.86, 0.1, 1.0, TRIM);
            along(u, 0.98, y + 0.42, bayW * 0.86, 0.55, 0.05, [0.10, 0.24, 0.28]);
          }
        }
        // the long eyebrows: a ledge over the whole shop front on the first upper floor and one under the cornice
        if (hotel && b.floors >= 3 && fi === 0) {
          along(0, 0.42, C.FLOOR_H + 0.72, fwid, 0.1, 0.84, TRIM);
          along(0, 0.42, b.h - 0.55, fwid, 0.1, 0.84, TRIM);
        } else if (b.floors >= 2) along(0, 0.35, b.h - 0.55, fwid, 0.1, 0.7, TRIM);
        if (b.floors >= 3 && h1 > 0.55) {
          const u = hotel ? -fwid / 2 + 0.7 : 0, top = b.h + 1.8;
          along(u, 0.2, (3.4 + top) / 2, 1.3, top - 3.4, 0.5, b.accent);
          along(u, 0.2, top + 0.45, 0.8, 0.9, 0.5, TRIM);
        }
        // vertical blade sign on the hotels: a dark box that sticks out from the facade, lettered on both sides,
        // with a neon tube along its outer edge
        if (hotel && b.floors >= 3 && h3 > 0.30) {
          const bw = 1.5, bh = 6.0, by = 3.9 + bh / 2, u = -fwid / 2 + 1.6 + (h1 > 0.8 ? fwid - 3.2 : 0);
          const bx = fx + tx * u + nx * (0.2 + bw / 2), bz = fz + tz * u + nz * (0.2 + bw / 2);
          const tint = NEONC[Math.floor(hash(b.seed * 2.3 + fi * 5.1) * 3)], idx = Math.floor(hash(b.seed * 4.1 + fi * 2.7) * VN.SIGNS.length);
          W.props.push({ x: bx, y: by, z: bz, sx: tx ? 0.16 : bw, sy: bh, sz: tx ? bw : 0.16, c: [0.04, 0.04, 0.06] });
          for (const s of [-1, 1]) W.signs.push({ x: bx + tx * s * 0.09, y: by, z: bz + tz * s * 0.09, rot: Math.atan2(tx, tz) + (s > 0 ? 0 : Math.PI), w: bw * 0.9, h: bh * 0.94, idx, tint, vert: 1 });
          W.neon.push({ x: bx + nx * (bw / 2 + 0.06), y: by, z: bz + nz * (bw / 2 + 0.06), sx: 0.10, sy: bh + 0.24, sz: 0.10, c: tint, flick: 0 });
        }
        if (b.floors >= 2 ? h2 > 0.45 : h2 > 0.80) {
          const sw = VN.clamp(fwid * (h1 > 0.5 ? 0.5 : 0.32), 3.5, 10), sh = sw / 4, tint = b.neon;
          W.signs.push({ x: fx + nx * 0.1, y: b.h + 1.0 + sh / 2, z: fz + nz * 0.1, rot: Math.atan2(nx, nz), w: sw, h: sh, idx: Math.floor(hash(b.seed + fi) * VN.SIGNS.length), tint, vert: 0 });
          along(-sw * 0.36, -0.15, b.h + 0.5, 0.1, 1.0, 0.1, DARK);
          along(sw * 0.36, -0.15, b.h + 0.5, 0.1, 1.0, 0.1, DARK);
          W.neon.push({ x: fx + nx * 0.14, y: b.h + 0.95, z: fz + nz * 0.14, sx: tx ? sw : 0.12, sy: 0.12, sz: tx ? 0.12 : sw, c: tint, flick: 0 });
        }
      }
    }

    // ---- building accessories: balconies with railings, shop awnings, entrance doors, half-round columns
    // ---- between the bays, air conditioners and rooftop water tanks. They go into the chunked static detail
    // ---- mesh, so they cost triangles but no extra draw calls.
    {
      const balcony = VN.mergeGeoms(unitBalcony(2.2));
      const door = VN.mergeGeoms(unitDoor());
      const ac = VN.mergeGeoms(unitAC());
      const tank = VN.mergeGeoms(unitTank());
      const column = VN.mergeGeoms(unitColumn(0.30));
      const awnCache = new Map();
      const awningFor = (accent) => {
        let g = awnCache.get(accent);
        if (!g) { g = VN.mergeGeoms(unitAwning(3.4, accent)); awnCache.set(accent, g); }
        return g;
      };
      const mat = new THREE.Matrix4(), one = new THREE.Vector3(1, 1, 1);
      const emit = (geo, x, y, z, ry, sy, sx) => {
        const g = geo.clone();
        mat.makeRotationY(ry || 0);
        if ((sy && sy !== 1) || (sx && sx !== 1)) { one.set(sx || 1, sy || 1, 1); mat.scale(one); }
        mat.setPosition(x, y, z);
        g.applyMatrix4(mat);
        add(g, null, undefined);
      };
      // puts a unit on a facade: the wall in the plane of the face, the outside along the face normal
      const onFace = (geo, b, nx, nz, u, y, sy, sx) => {
        const ry = Math.atan2(nx, nz), lx = nx !== 0 ? -u : u;
        const fx = b.x + nx * b.w / 2, fz = b.z + nz * b.d / 2;
        emit(geo, fx + Math.cos(ry) * lx, y, fz - Math.sin(ry) * lx, ry, sy, sx);
      };
      for (const b of W.buildings) {
        dk = chunkOf(b.x, b.z);
        const h = b.h, hx = b.w / 2, hz = b.d / 2, y0 = b.y0 || 0;
        // ---- the crown: the roof steps back, so the building never ends in a cut-off box
        const cw = b.w - 3.2, cd = b.d - 3.2;
        if (b.kind !== 3 && cw > 4 && cd > 4) {
          add(boxAt(cw, 1.30, cd, b.x, h + 0.90, b.z), b.wall, 2);
          add(boxAt(cw + 0.55, 0.26, cd + 0.55, b.x, h + 1.68, b.z), TRIM, 2);
          const c2 = cw - 2.2;
          if (b.floors >= 6 && c2 > 4) {
            add(boxAt(c2, 0.95, c2, b.x, h + 2.28, b.z), b.wall, 2);
            add(boxAt(c2 + 0.50, 0.24, c2 + 0.50, b.x, h + 2.87, b.z), TRIM, 2);
          }
          // ---- a water tank on the roof ledge
          if (hash(b.seed * 1.7) < 0.45) {
            const sx = hash(b.seed * 2.3) < 0.5 ? -1 : 1, sz = hash(b.seed * 3.1) < 0.5 ? -1 : 1;
            emit(tank, b.x + sx * (hx - 0.85), h, b.z + sz * (hz - 0.85), hash(b.seed * 4.7) * 6.2832);
          }
          // ---- air conditioners standing on the crown
          if (hash(b.seed * 6.1) < 0.60) {
            const high = b.floors >= 6 && c2 > 4, top = high ? h + 2.75 : h + 1.81, span = Math.max(0.5, (high ? c2 : cw) - 3.5);
            const n = 1 + Math.floor(hash(b.seed * 6.7) * 3);
            for (let i = 0; i < n; i++) emit(ac, b.x + (hash(b.seed * 7.7 + i * 3.3) - 0.5) * span, top + 0.30, b.z + (hash(b.seed * 8.9 + i * 5.1) - 0.5) * span, Math.floor(hash(b.seed * 9.3 + i) * 4) * Math.PI / 2);
          }
        }
        for (let fi = 0; fi < b.faces.length; fi++) {
          const nx = b.faces[fi][0], nz = b.faces[fi][1];
          const fwid = (nx !== 0 ? b.d : b.w) - 2 * radiusOf(b);
          if (fwid < 5) continue;
          const cols = Math.max(1, Math.floor(fwid / 3.6 + 0.5)), bay = fwid / cols;
          const mid = -fwid / 2 + (Math.floor(cols / 2) + 0.5) * bay;
          // ---- the awning over the shop front
          if (b.kind !== 3 || y0 < 1) {
            const aw = awningFor(b.accent), n = Math.max(1, Math.round(fwid / 7)), stp = fwid / n;
            for (let k = 0; k < n; k++) onFace(aw, b, nx, nz, -fwid / 2 + (k + 0.5) * stp, y0 + 3.05, 1, stp / 3.4);
          }
          // ---- the entrance and the air conditioner beside it
          onFace(door, b, nx, nz, mid, y0);
          onFace(ac, b, nx, nz, Math.max(-fwid / 2 + 1.0, mid - bay * 0.95), y0 + 1.55);
          // ---- half-round columns on the bay boundaries, above the awning
          if ((fi === 0 || b.kind === 3) && cols >= 4 && h - y0 > 5.2) {
            const step = b.kind === 3 ? 2 : 1;                    // the tower carries them on every other bay
            for (let k = 1; k < cols; k += step) onFace(column, b, nx, nz, -fwid / 2 + k * bay, y0 + 4.05, h - y0 - 4.40);
          }
          // ---- balconies with railings on the upper storeys: the middle bay on every floor, the two end bays on
          // ---- every other floor
          if (fi === 0 && b.floors >= 3) {
            const cb = Math.floor(cols / 2), ends = cols >= 4;
            for (let k = 1; k < b.floors; k++) {
              onFace(balcony, b, nx, nz, -fwid / 2 + (cb + 0.5) * bay, y0 + k * C.FLOOR_H + 0.72, 1, bay * 0.86 / 2.2);
              if (ends && k % 2 === 1) for (const bi of [0, cols - 1]) onFace(balcony, b, nx, nz, -fwid / 2 + (bi + 0.5) * bay, y0 + k * C.FLOOR_H + 0.72, 1, bay * 0.86 / 2.2);
            }
          }
        }
      }
    }

    // ---- the downtown hotel tower: neon crown, corner fins, spire and its signs
    if (W.tower) {
      dk = -1;                                   // the tower's own details stay visible from anywhere in the city
      const T = W.tower, cy = NEONC[1], pk = NEONC[0], pu = NEONC[2];
      const nb = (x, y, z, sx, sy, sz, c) => W.neon.push({ x, y, z, sx, sy, sz, c, flick: 0 });
      const ringT = (y, half, rad, c) => {
        nb(T.x, y, T.z - half - 0.15, 2 * (half - rad), 0.3, 0.3, c); nb(T.x, y, T.z + half + 0.15, 2 * (half - rad), 0.3, 0.3, c);
        nb(T.x - half - 0.15, y, T.z, 0.3, 0.3, 2 * (half - rad), c); nb(T.x + half + 0.15, y, T.z, 0.3, 0.3, 2 * (half - rad), c);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) for (let k = 0; k < 3; k++) {
          const a = (k + 0.5) / 3 * Math.PI / 2, dx = Math.cos(a), dz = Math.sin(a), len = (rad + 0.15) * 0.56;
          nb(T.x + sx * (half - rad + (rad + 0.15) * dx), y, T.z + sz * (half - rad + (rad + 0.15) * dz), Math.abs(dz) * len + 0.3, 0.3, Math.abs(dx) * len + 0.3, c);
        }
      };
      ringT(86.2, 15, 3.2, cy); ringT(104.2, 11, 2.4, pk); ringT(118.2, 6.5, 1.6, pu);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) nb(T.x + sx * (15 - 3.2 + 3.35 * 0.7071), 45, T.z + sz * (15 - 3.2 + 3.35 * 0.7071), 0.3, 82, 0.3, cy);
      add(boxAt(3.2, 0.5, 3.2, T.x, 118.6, T.z), TRIM, 2);
      add(boxAt(0.5, 16, 0.5, T.x, 126.5, T.z), TRIM, 2);
      nb(T.x, 124, T.z, 0.9, 0.5, 0.9, pk);
      W.props.push({ x: T.x - 16.6, y: 58, z: T.z, sx: 3.0, sy: 20, sz: 0.5, c: [0.05, 0.05, 0.08] });
      for (const s of [-1, 1]) W.signs.push({ x: T.x - 16.6, y: 58, z: T.z + s * 0.27, rot: s > 0 ? 0 : Math.PI, w: 2.6, h: 18, idx: 0, tint: pk, vert: 1 });
      W.signs.push({ x: T.x - 11.25, y: 96, z: T.z, rot: -Math.PI / 2, w: 13, h: 3.25, idx: 10, tint: cy, vert: 0 });
    }
    W.signs.push({ x: PIER_X0 - 0.45, y: 6.6, z: PIER_Z, rot: Math.PI / 2, w: 9, h: 2.25, idx: 11, tint: NEONC[1], vert: 0 });

    // ---- ground: one flat island quad + a sloping beach strip, both using the procedural ground shader
    const groundMat = VN.mat({
      uniforms: { uNoise: VN.U.uNoise, uBlockTex: VN.U.uBlockTex },
      vert: V + 'void main() { vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; vNormal = vec3(0.0, 1.0, 0.0); gl_Position = projectionMatrix * viewMatrix * wp; }',
      frag: GROUND_FRAG
    });
    const island = new THREE.Mesh(new THREE.PlaneGeometry(1039, 1044).rotateX(-Math.PI / 2).translate(2.5, 0, 0), groundMat);
    island.frustumCulled = false; island.layers.set(1);
    scene.add(island);
    let beach = null;
    {
      const NZ = 40, pos = [], idx = [];
      for (let k = 0; k <= NZ; k++) {
        const z = -566 + 1132 * k / NZ;
        pos.push(-517, W.sandHeight(-517, z), z, -700, W.sandHeight(-700, z), z);
        if (k < NZ) { const a = 2 * k; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
      g.setIndex(idx);
      beach = new THREE.Mesh(g, groundMat);
      beach.frustumCulled = false; beach.layers.set(1);
      scene.add(beach);
    }

    // ---- ocean
    const water = new THREE.Mesh(new THREE.PlaneGeometry(18000, 18000).rotateX(-Math.PI / 2), VN.mat({ uniforms: { uNoise: VN.U.uNoise }, vert: WATER_VERT, frag: WATER_FRAG }));
    water.position.y = C.WATER_Y; water.frustumCulled = false; water.renderOrder = 5; water.layers.set(1);
    scene.add(water);
    S.groundMeshes = [island, beach, water];      // hidden while the mirror pass renders: they read the reflection texture
    S.cullGroups = cullGroups;                      // the chunks of small props and facade details (phones leave them out of the mirror pass)

    // ---- buildings
    {
      const geo = roundedBoxTemplate(4), mat = VN.mat({ vert: BUILD_VERT, frag: BUILD_FRAG });
      addChunked(scene, W.buildings, (list) => {
        const m = [], col = [], info = [], acc = [], neon = [], rad = [];
        for (const b of list) {
          pushM(m, b.x, b.y0 || 0, b.z, 0, 1, 1, 1);
          col.push(b.wall[0], b.wall[1], b.wall[2]); info.push(b.w, b.h, b.d, b.seed); acc.push(b.accent[0], b.accent[1], b.accent[2]);
          neon.push(b.neon[0], b.neon[1], b.neon[2]);
          rad.push(radiusOf(b), b.y0 ? 0 : 1);
        }
        return instanced(geo, mat, list.length, m, { aColor: [col, 3], aInfo: [info, 4], aAccent: [acc, 3], aNeon: [neon, 3], aRad: [rad, 2] });
      });
    }
    {
      const rec = { far: DETAIL_FAR, meshes: [] };
      for (const k in detail) {
        const parts = detail[k];
        if (k === '-1' || !parts || !parts.length) continue;
        const mesh = staticMesh(parts, propFar, 1); mesh.frustumCulled = true; scene.add(mesh);
        const c = chunkCenter(k); rec.meshes.push({ mesh, x: c.x, z: c.z });
      }
      cullGroups.push(rec);
      if (detail[-1]) scene.add(staticMesh(detail[-1], propMat, 1));
    }

    // ---- neon tubes
    {
      const geo = new THREE.BoxGeometry(1, 1, 1), mat = VN.mat({ vert: NEON_VERT, frag: NEON_FRAG });
      addChunked(scene, W.neon, (list) => {
        const m = [], col = [], fl = [];
        for (const n of list) { pushM(m, n.x, n.y, n.z, 0, n.sx, n.sy, n.sz); col.push(n.c[0], n.c[1], n.c[2]); fl.push(n.flick); }
        return instanced(geo, mat, list.length, m, { aColor: [col, 3], aFlick: [fl, 1] });
      });
    }

    // ---- neon signs
    {
      const geo = new THREE.PlaneGeometry(1, 1), mat = VN.mat({ uniforms: { uAtlas: { value: makeSignAtlas() } }, vert: SIGN_VERT, frag: SIGN_FRAG, transparent: true, depthWrite: false });
      addChunked(scene, W.signs, (list) => {
        const m = [], uv = [], rot = [], col = [];
        for (const s of list) {
          pushM(m, s.x, s.y, s.z, s.rot, s.w, s.h, 1);
          const cx = s.idx % 4, cy = Math.floor(s.idx / 4);
          uv.push(cx / 4, 1 - (cy + 1) / 8, 1 / 4, 1 / 8);
          rot.push(s.vert); col.push(s.tint[0], s.tint[1], s.tint[2]);
        }
        const mesh = instanced(geo, mat, list.length, m, { aUv: [uv, 4], aRot: [rot, 1], aColor: [col, 3] });
        mesh.renderOrder = 12;
        return mesh;
      });
    }

    // ---- street furniture along the sidewalks. Every sidewalk of every road gets the same treatment, so
    // ---- the city is furnished from the beachfront to the far end of the last avenue.
    const furn = { bench: [], hydrant: [], bin: [], booth: [], planter: [], box: [], shelter: [], bollard: [] };
    const planterPalms = [];
    {
      const rng = VN.rng(4242);
      const BOXCOL = ['#1f4fb5', '#c0392b', '#e6b422', '#16a085'].map(VN.hex);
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
          for (let u = s.a + rng() * 4; u < s.b; u += 5.2 + rng() * 3.6) {
            const r0 = rng(), r1 = rng(), r2 = rng();
            if (r0 < 0.12) continue;
            const x = s.ax === 0 ? s.f : u, z = s.ax === 0 ? u : s.f;
            if (Math.hypot(x - VN.CFG.START.x, z - VN.CFG.START.z) < 13) continue;       // keep the opening shot clear: nothing stands between the title camera and the car
            const k = Math.floor((s.ax === 0 ? z : x) / 50);
            if (Math.abs((s.ax === 0 ? z : x) - (k * 50 + 25)) < 3 && ((k % 2 === 0 ? -1 : 1) === (s.ax === 0 ? s.nx : s.nz))) continue;
            let clear = true;
            for (let q = 0; q < W.palms.length; q++) { const p = W.palms[q]; if (Math.abs(p.x - x) < 2.2 && Math.abs(p.z - z) < 2.2) { clear = false; break; } }
            if (!clear) continue;
            const it = { x, y: 0, z, ry };
            if (r1 < 0.22) { furn.bench.push(it); S.spots.push({ type: 'bench', x, y: 0, z, ry }); }
            else if (r1 < 0.38) { furn.hydrant.push(it); S.spots.push({ type: 'hydrant', x, y: 0, z, ry }); }
            else if (r1 < 0.54) { furn.bin.push(it); S.spots.push({ type: 'bin', x, y: 0, z, ry }); }
            else if (r1 < 0.63) { furn.booth.push(it); W.addCircle({ x, z, r: 0.62 }); }
            else if (r1 < 0.76) { furn.planter.push(it); planterPalms.push({ x, y: 0.5, z, rot: r2 * 6.283, s: 0.40 + r2 * 0.08 }); W.addCircle({ x, z, r: 0.9 }); }
            else if (r1 < 0.86) { it.c = BOXCOL[Math.floor(r2 * 4)]; furn.box.push(it); S.spots.push({ type: 'newsbox', x, y: 0, z, ry, c: it.c }); }
            else if (r1 < 0.93) {
              furn.shelter.push(it);
              const lx = s.nz !== 0 ? 1.9 : 0.9, lz = s.nz !== 0 ? 0.9 : 1.9;        // the shelter stands along the kerb
              W.addBox({ x0: x - lx, x1: x + lx, z0: z - lz, z1: z + lz, h: 2.5, solid: false });
            }
            else { furn.bollard.push(it); W.addCircle({ x, z, r: 0.15 }); }
          }
        }
      }
      // The last avenue and the last street have a pavement on their far side as well: the strip between the
      // kerb and the sea wall.
      const outer = [
        { ax: 0, f: 511.9, a: -500, b: 500, nx: 1, nz: 0 },
        { ax: 0, f: -513.9, a: -500, b: 500, nx: -1, nz: 0 },
        { ax: 1, f: -511.9, a: -500, b: 500, nx: 0, nz: -1 },
        { ax: 1, f: 511.9, a: -500, b: 500, nx: 0, nz: 1 }
      ];
      for (const s of outer) {
        const ry = Math.atan2(s.nx, s.nz);
        for (let u = s.a + 12; u < s.b; u += 6.5 + rng() * 5.5) {
          const r1 = rng(), r2 = rng();
          const x = s.ax === 0 ? s.f : u, z = s.ax === 0 ? u : s.f;
          const it = { x, y: 0, z, ry };
          if (r1 < 0.26) { furn.bench.push(it); S.spots.push({ type: 'bench', x, y: 0, z, ry }); }
          else if (r1 < 0.46) { furn.bin.push(it); S.spots.push({ type: 'bin', x, y: 0, z, ry }); }
          else if (r1 < 0.62) { furn.hydrant.push(it); S.spots.push({ type: 'hydrant', x, y: 0, z, ry }); }
          else if (r1 < 0.80) { furn.planter.push(it); planterPalms.push({ x, y: 0.5, z, rot: r2 * 6.283, s: 0.40 + r2 * 0.08 }); W.addCircle({ x, z, r: 0.9 }); }
          else { furn.bollard.push(it); W.addCircle({ x, z, r: 0.15 }); }
        }
      }
    }
    {
      const geoOf = new Map();
      // mr: x = metalness, y = roughness. Wood, paint, chrome, glass and concrete each read differently.
      const P = (list, g, color, surf, mr) => { if (!geoOf.has(list)) geoOf.set(list, []); geoOf.get(list).push({ g, color, surf: surf || 2, mr: mr }); };
      const wood = [0.42, 0.26, 0.13], iron = [0.05, 0.05, 0.06], red = [0.75, 0.07, 0.05], green = [0.07, 0.24, 0.15];
      const MRWOOD = [0.0, 0.82], MRIRON = [0.75, 0.32], MRPAINT = [0.45, 0.40], MRPLASTIC = [0.35, 0.45];
      P(furn.bench, boxAt(1.7, 0.07, 0.46, 0, 0.46, 0.02), wood, 2, MRWOOD); P(furn.bench, boxAt(1.7, 0.42, 0.06, 0, 0.78, -0.22), wood, 2, MRWOOD);
      P(furn.bench, boxAt(0.07, 0.46, 0.5, -0.72, 0.23, 0), iron, 2, MRIRON); P(furn.bench, boxAt(0.07, 0.46, 0.5, 0.72, 0.23, 0), iron, 2, MRIRON);
      P(furn.hydrant, cylO(0.13, 0.5, 0, 0.27, 0, 6), red, 2, MRPAINT); P(furn.hydrant, new THREE.ConeGeometry(0.14, 0.18, 6).translate(0, 0.61, 0), red, 2, MRPAINT);
      P(furn.hydrant, cylO(0.17, 0.06, 0, 0.03, 0, 6), red, 2, MRPAINT); P(furn.hydrant, boxAt(0.38, 0.1, 0.1, 0, 0.38, 0), red, 2, MRPAINT);
      P(furn.bin, cylO(0.27, 0.82, 0, 0.41, 0, 8), green, 2, MRPAINT); P(furn.bin, cylO(0.30, 0.07, 0, 0.84, 0, 8), [0.2, 0.22, 0.22], 2, MRIRON);
      P(furn.bin, new THREE.CircleGeometry(0.28, 8).rotateX(-Math.PI / 2).translate(0, 0.80, 0), DARK, 2, [0.1, 0.7]);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) P(furn.booth, boxAt(0.07, 2.1, 0.07, sx * 0.42, 1.05, sz * 0.42), [0.75, 0.77, 0.8], 2, [0.55, 0.35]);
      P(furn.booth, boxAt(0.84, 1.7, 0.03, 0, 1.05, -0.42), [0.20, 0.33, 0.42], 1, [0.9, 0.07]);
      for (const sx of [-1, 1]) P(furn.booth, boxAt(0.03, 1.7, 0.84, sx * 0.42, 1.05, 0), [0.20, 0.33, 0.42], 1, [0.9, 0.07]);
      P(furn.booth, boxAt(0.96, 0.2, 0.96, 0, 2.2, 0), [0.1, 0.2, 0.5], 2, [0.35, 0.5]); P(furn.booth, boxAt(0.98, 0.12, 0.98, 0, 2.36, 0), [1.0, 0.25, 0.6], 3, [0.85, 0.18]);
      P(furn.booth, boxAt(0.25, 0.4, 0.12, 0, 1.25, -0.33), DARK, 2, [0.1, 0.7]);
      P(furn.planter, boxAt(1.5, 0.5, 1.5, 0, 0.25, 0), [0.60, 0.58, 0.56], 2, [0.0, 0.92]); P(furn.planter, boxAt(1.3, 0.04, 1.3, 0, 0.51, 0), [0.16, 0.11, 0.07], 2, [0.0, 0.95]);
      P(furn.box, boxAt(0.45, 0.95, 0.4, 0, 0.475, 0), WHITE, 0, MRPLASTIC); P(furn.box, boxAt(0.35, 0.3, 0.02, 0, 0.68, 0.21), [0.8, 0.85, 0.9], 2, [0.85, 0.12]);
      P(furn.bollard, cylO(0.075, 0.74, 0, 0.37, 0, 6), [0.17, 0.18, 0.20], 2, [0.5, 0.45]);
      P(furn.bollard, new THREE.CylinderGeometry(0.12, 0.09, 0.20, 6).translate(0, 0.83, 0), [1.0, 0.80, 0.52], 4, [0.2, 0.35]);
      P(furn.shelter, boxAt(3.6, 0.1, 1.5, 0, 2.5, 0), [0.2, 0.22, 0.25], 2, [0.45, 0.5]);
      for (const sx of [-1, 1]) P(furn.shelter, boxAt(0.08, 2.5, 0.08, sx * 1.7, 1.25, -0.65), [0.2, 0.22, 0.25], 2, [0.45, 0.5]);
      P(furn.shelter, boxAt(3.4, 1.9, 0.04, 0, 1.35, -0.68), [0.16, 0.27, 0.33], 1, [0.85, 0.08]);
      P(furn.shelter, boxAt(0.10, 1.7, 1.1, 1.72, 1.3, 0), [0.07, 0.07, 0.09], 2, [0.5, 0.5]);        // the light box: a dark frame round the poster
      P(furn.shelter, boxAt(2.2, 0.07, 0.4, -0.3, 0.46, -0.4), wood, 2, MRWOOD);
      const keys = Object.keys(furn);
      const keyOf = { box: 'newsbox' };
      for (const k of keys) {
        const geo = VN.mergeGeoms(geoOf.get(furn[k])), gk = keyOf[k] || k;
        if (gk === 'bench' || gk === 'hydrant' || gk === 'bin' || gk === 'newsbox') { S.procProps[gk] = geo; continue; }   // knockable: props.js places and draws them
        addChunked(scene, furn[k], (list) => { const mesh = place(geo, propNear, list, 1); swap(gk, mesh); return mesh; }, 250);
      }
      // the shadow under the props that stand on the pavement: booths, planters, shelters, bollards
      const shadowSizes = { booth: [1.6, 1.6], planter: [2.3, 2.3], shelter: [5.4, 2.4], bollard: [0.62, 0.62] };
      for (const k in shadowSizes) {
        const list = furn[k];
        if (!list || !list.length) continue;
        const sz = shadowSizes[k];
        addChunked(scene, list, (l) => shadowMesh(l, sz[0], sz[1]), 250);
      }
      // the poster on both faces of every light box
      {
        const faces = [new THREE.PlaneGeometry(1.0, 1.6).rotateY(Math.PI / 2).translate(1.72 + 0.056, 1.3, 0), new THREE.PlaneGeometry(1.0, 1.6).rotateY(-Math.PI / 2).translate(1.72 - 0.056, 1.3, 0)];
        const geo = VN.mergeGeoms(faces.map((g) => ({ g, color: WHITE })));
        const mat = VN.mat({ uniforms: { tPoster: { value: makePosterTexture() } }, vert: POSTER_VERT, frag: POSTER_FRAG, polygonOffset: 1 });
        addChunked(scene, furn.shelter, (list) => {
          const m = [];
          for (const it of list) pushM(m, it.x, it.y, it.z, it.ry || 0, 1, 1, 1);
          const mesh = instanced(geo, mat, list.length, m, {});
          mesh.layers.set(1); swap('poster', mesh);
          return mesh;
        }, 250);
      }
    }

    // ---- palms (street trees and the ones in the planters)
    {
      const palmMat = VN.mat({ vert: PALM_VERT, frag: PALM_FRAG, side: THREE.DoubleSide });
      palmMat.alphaToCoverage = true;        // the leaflet edges of the fronds are cut in the shader: MSAA smooths them
      const mk = (geo, layer) => (list) => {
        const m = [], col = [], ph = [];
        for (const p of list) {
          // every tree leans a little differently and stands a little taller or shorter than its neighbours
          const lean = (0.02 + hash2(p.x, p.z) * 0.11) * (hash2(p.z, p.x) < 0.5 ? -1 : 1);
          const sc = (p.s || 1) * (0.85 + hash2(p.x + 7.3, p.z - 4.1) * 0.32);
          pushMPalm(m, p.x, p.y || 0, p.z, p.rot, lean, sc);
          const t = p.tint || 1; col.push(t, t * 0.98, t * 0.92); ph.push(p.rot * 5.0);
        }
        const mesh = instanced(geo, palmMat, list.length, m, { aIColor: [col, 3], aPhase: [ph, 1] });
        if (layer) mesh.layers.set(layer);
        return mesh;
      };
      addChunked(scene, W.palms, mk(makePalmGeometry(), 0));
      if (planterPalms.length) addChunked(scene, planterPalms, mk(makePalmGeometry(11, 4, 3, 5), 1), 320);
    }

    // ---- props: boxes, poles, umbrellas
    {
      const boxed = (geo, layer) => (list) => {
        const m = [], col = [];
        for (const p of list) { pushM(m, p.x, p.y, p.z, p.rot || 0, p.sx || 1, p.sy || 1, p.sz || 1); const c = p.c || WHITE; col.push(c[0], c[1], c[2]); }
        const mesh = instanced(geo, propMat, list.length, m, { aIColor: [col, 3] });
        if (layer) mesh.layers.set(layer);
        return mesh;
      };
      const boxGeo = setVerts(new THREE.BoxGeometry(1, 1, 1), [1, 1, 1], 0);
      const poleGeo = setVerts(new THREE.CylinderGeometry(0.5, 0.5, 1, 6, 1, true).translate(0, 0.5, 0), [1, 1, 1], 0);
      // the posts, the arms and the housings are painted metal: they catch a reflection of the sky
      const setMR = (g, m, r) => { const a = g.getAttribute('aMR'); for (let i = 0; i < a.count; i++) { a.setX(i, m); a.setY(i, r); } a.needsUpdate = true; return g; };
      const poleMetal = setMR(poleGeo.clone(), 0.55, 0.36), boxMetal = setMR(boxGeo.clone(), 0.42, 0.46);
      const none = new THREE.BoxGeometry(1e-4, 1e-4, 1e-4).translate(0, 0.05, 0);      // stands in for a Blender prop until it has loaded
      const fb = (key, make) => (list) => { const mesh = make(list); fallback(key, mesh); return mesh; };
      addChunked(scene, W.props, boxed(boxGeo, 0));
      addChunked(scene, W.poles, boxed(poleGeo, 1));
      // the boxes and the poles: a shadow only under the ones that stand on the ground, and none under the
      // long ones (the sea wall, the barrier in the middle of the highway)
      const onGround = (list) => list.filter((it) => Math.abs((it.y || 0) - (it.sy || 1) * 0.5) < 0.2 && (it.sx || 1) < 6 && (it.sz || 1) < 6);
      addChunked(scene, onGround(W.props), (list) => shadowMesh(list, 1, 1, true), 250);
      addChunked(scene, onGround(W.poles), (list) => shadowMesh(list, 1, 1, true), 250);
      const cone = new THREE.ConeGeometry(1.9, 0.7, 10).translate(0, 2.45, 0), pole = new THREE.CylinderGeometry(0.04, 0.04, 2.2, 5).translate(0, 1.1, 0);
      const umb = W.umbrellas.map((u) => ({ x: u.x, y: W.sandHeight(u.x, u.z), z: u.z, rot: u.rot, c: u.c, sx: 1.25, sy: 1.25, sz: 1.25 }));
      const umbMake = boxed(VN.mergeGeoms([{ g: cone, color: [1, 1, 1], surf: 5 }, { g: pole, color: [0.85, 0.85, 0.85] }]), 0);
      addChunked(scene, umb, (list) => { const mesh = umbMake(list); swap('umbrella', mesh); return mesh; });
      addChunked(scene, umb, (list) => shadowMesh(list, 4.6, 4.6), 250);          // the shadow under the umbrellas on the sand

      // street lamps: the Blender lamp (pole, curved arm, lamp head) once it has loaded, the procedural pole, arm
      // and glowing head until then
      {
        const poles = [], arms = [], heads = [], posts = [];
        for (const L of W.lamps) {
          const ax = L.axis === 0 ? L.dir : 0, az = L.axis === 1 ? L.dir : 0, grey = [0.32, 0.33, 0.36];
          poles.push({ x: L.x, y: 0, z: L.z, sx: 0.2, sy: 7.4, sz: 0.2, c: grey });
          arms.push({ x: L.x + ax * 1.1, y: 7.42, z: L.z + az * 1.1, sx: L.axis === 0 ? 2.3 : 0.14, sy: 0.14, sz: L.axis === 1 ? 2.3 : 0.14, c: grey });
          heads.push({ x: L.x + ax * 2.2, y: 7.3, z: L.z + az * 2.2, sx: L.axis === 0 ? 0.9 : 0.42, sy: 0.16, sz: L.axis === 1 ? 0.9 : 0.42, c: L.col });
          posts.push({ x: L.x, y: 0, z: L.z, ry: Math.atan2(ax, az), c: L.col });
        }
        const neonMat = VN.mat({ vert: NEON_VERT, frag: NEON_FRAG });
        const neonBox = (list) => {
          const m = [], col = [], fl = [];
          for (const n of list) { pushM(m, n.x, n.y, n.z, 0, n.sx, n.sy, n.sz); col.push(n.c[0], n.c[1], n.c[2]); fl.push(0); }
          const mesh = instanced(new THREE.BoxGeometry(1, 1, 1), neonMat, list.length, m, { aColor: [col, 3], aFlick: [fl, 1] });
          mesh.layers.set(1); fallback('lamp', mesh);
          return mesh;
        };
        addChunked(scene, poles, fb('lamp', boxed(poleMetal, 1)));
        addChunked(scene, arms, fb('lamp', boxed(boxMetal, 1)));
        addChunked(scene, heads, (list) => { const mesh = neonBox(list); (S.lampHeads || (S.lampHeads = [])).push(mesh); return mesh; });
        addChunked(scene, posts, (list) => { const mesh = place(none, propMat, list, 0); swap('lamp', mesh); return mesh; });
        addChunked(scene, posts, (list) => shadowMesh(list, 0.5, 0.5), 250);        // the shadow under the lamp posts
      }

      // traffic signals: pole and housing from the Blender model, the lit lenses stay procedural
      {
        const poles = [], boxes = [], heads = [];
        for (const s of W.signalHeads) {
          poles.push({ x: s.x, y: 0, z: s.z, sx: 0.18, sy: 5.3, sz: 0.18, c: [0.2, 0.2, 0.22] });
          boxes.push({ x: s.x, y: 4.6, z: s.z, sx: 0.42, sy: 1.2, sz: 0.36, c: [0.06, 0.06, 0.07] });
          heads.push({ x: s.x, y: 0, z: s.z, ry: s.ry, c: WHITE });
        }
        addChunked(scene, poles, fb('signal', boxed(poleMetal, 1)));
        addChunked(scene, boxes, fb('signal', boxed(boxMetal, 1)));
        addChunked(scene, heads, (list) => { const mesh = place(none, propMat, list, 0); swap('signal', mesh); return mesh; });
        addChunked(scene, heads, (list) => shadowMesh(list, 0.5, 0.5), 250);        // the shadow under the signal poles
      }

      // lifeguard towers on the beach
      {
        const huts = [], posts = [];
        for (const g of W.lifeguards) {
          const y = W.sandHeight(g.x, g.z);
          huts.push({ x: g.x, y: y + 2.65, z: g.z, sx: 3.2, sy: 2.3, sz: 3.2, c: g.c });
          huts.push({ x: g.x, y: y + 3.9, z: g.z, sx: 3.9, sy: 0.2, sz: 3.9, c: [0.95, 0.95, 0.95] });
          for (const sx of [-1.35, 1.35]) for (const sz of [-1.35, 1.35]) huts.push({ x: g.x + sx, y: y + 0.75, z: g.z + sz, sx: 0.2, sy: 1.5, sz: 0.2, c: [0.9, 0.9, 0.9] });
          posts.push({ x: g.x, y, z: g.z, ry: 0, c: WHITE });
        }
        addChunked(scene, huts, fb('lifeguard', boxed(boxMetal, 0)));
        addChunked(scene, posts, (list) => { const mesh = place(none, propMat, list, 0); swap('lifeguard', mesh); return mesh; });
        addChunked(scene, posts, (list) => shadowMesh(list, 5.4, 5.4), 250);        // the shadow under the lifeguard towers
      }

      // parking meters: props.js places them along the kerbs (they are knockable)
    }

    // ---- traffic signal lamps
    {
      const geo = new THREE.BoxGeometry(1, 1, 1), mat = VN.mat({ vert: SIG_VERT, frag: SIG_FRAG });
      addChunked(scene, W.signals, (list) => {
        const m = [], sig = [];
        for (const s of list) { pushM(m, s.x, s.y, s.z, s.rot, 0.22, 0.22, 0.02); sig.push(s.axis, s.phase, s.ci); }
        return instanced(geo, mat, list.length, m, { aSig: [sig, 3] });
      });
    }

    // ---- street lamp glow sprites
    {
      const fl = new VN.Flares(W.lamps.length, false);
      for (const L of W.lamps) {
        const ax = L.axis === 0 ? L.dir : 0, az = L.axis === 1 ? L.dir : 0;
        fl.add(L.x + ax * 2.2, 7.2, L.z + az * 2.2, L.col[0], L.col[1], L.col[2], 1.5, 3.0, 1);
      }
      fl.end();
      scene.add(fl.mesh);
      S.lampFlares = fl.mesh;      // the lamps are drawn as streaks by the ground shader, so their glow stays out of the mirror pass
    }

    // ---- cash pickups
    {
      const m = [], ph = [];
      for (const p of W.pickups) { pushM(m, p.x, 0, p.z, 0, 1, 1, 1); ph.push(p.phase); }
      const mesh = instanced(new THREE.BoxGeometry(1.3, 0.36, 0.7), VN.mat({ uniforms: { uCash: { value: makeCashTexture() } }, vert: CASH_VERT, frag: CASH_FRAG }), W.pickups.length, m, { aPhase: [ph, 1] });
      scene.add(mesh);
      S.pickupsMesh = mesh;
      for (const p of W.pickups) S.pickupBase.push(new THREE.Matrix4().makeTranslation(p.x, 0, p.z));
      S.pickupFlares = new VN.Flares(W.pickups.length, false);
      scene.add(S.pickupFlares.mesh);
      S.refreshPickups();
    }

    // ---- curbs
    {
      const items = [], cc = [0.60, 0.58, 0.57];
      for (let i = 0; i < C.N; i++) {
        const x = VN.roadX(i), hw = VN.aveHW(i);
        for (let j = 0; j < C.N - 1; j++) {
          const z0 = VN.roadZ(j) + C.ROAD_HW + 0.35, z1 = VN.roadZ(j + 1) - C.ROAD_HW - 0.35;
          for (const s of [-1, 1]) items.push({ x: x + s * (hw + 0.12), y: 0.07, z: (z0 + z1) / 2, sx: 0.24, sy: 0.14, sz: z1 - z0, c: cc });
        }
      }
      for (let j = 0; j < C.N; j++) {
        const z = VN.roadZ(j);
        for (let i = 0; i < C.N - 1; i++) {
          const x0 = VN.roadX(i) + VN.aveHW(i) + 0.35, x1 = VN.roadX(i + 1) - VN.aveHW(i + 1) - 0.35;
          for (const s of [-1, 1]) items.push({ x: (x0 + x1) / 2, y: 0.07, z: z + s * (C.ROAD_HW + 0.12), sx: x1 - x0, sy: 0.14, sz: 0.24, c: cc });
        }
      }
      scene.add(place(setVerts(new THREE.BoxGeometry(1, 1, 1), WHITE, 0), propMat, items, 1));
    }

    // ---- planted median of the boulevard
    {
      const parts = [], x = VN.roadX(C.BLVD);
      for (let j = 0; j < C.N - 1; j++) {
        const z0 = VN.roadZ(j) + 15, z1 = VN.roadZ(j + 1) - 15, zc = (z0 + z1) / 2, len = z1 - z0;
        parts.push({ g: boxAt(3.2, 0.22, len, x, 0.11, zc), color: [0.60, 0.58, 0.57], surf: 2 });
        parts.push({ g: boxAt(2.7, 0.06, len - 0.7, x, 0.24, zc), color: [0.09, 0.24, 0.07], surf: 2 });
        for (let z = z0 + 5; z < z1 - 4; z += 7) parts.push({ g: boxAt(1.5, 0.5, 1.5, x, 0.5, z), color: [0.07, 0.20, 0.06], surf: 2 });
        W.addBox({ x0: x - 1.6, x1: x + 1.6, z0, z1, h: 0.3, solid: false });
      }
      scene.add(staticMesh(parts, propMat, 1));
    }

    // ---- pier with a lit ferris wheel
    {
      const parts = [], z0 = PIER_Z, hw = PIER_HW, y = PIER_Y, xa = PIER_X0, xb = PIER_X1;
      const padd = (g, color, surf) => parts.push({ g, color, surf: surf || 2 });
      const wood = [0.34, 0.23, 0.15], conc = [0.62, 0.58, 0.56], rail = [0.86, 0.86, 0.88];
      padd(boxAt(xa - xb, 0.4, hw * 2, (xa + xb) / 2, y - 0.2, z0), wood);
      padd(boxAt(26, 1.7, hw * 2, xa - 13, 0.45, z0), conc);
      for (let x = xa - 32; x > xb + 2; x -= 9) for (const s of [-1, 1]) padd(cylAt(0.3, 6, x, y - 3.2, z0 + s * (hw - 0.7), 8), [0.26, 0.18, 0.12]);
      for (const s of [-1, 1]) {
        padd(boxAt(xa - xb, 0.08, 0.1, (xa + xb) / 2, y + 1.0, z0 + s * (hw - 0.1)), rail);
        padd(boxAt(xa - xb, 0.05, 0.05, (xa + xb) / 2, y + 0.55, z0 + s * (hw - 0.1)), rail);
        for (let x = xa - 1; x > xb; x -= 3.2) padd(boxAt(0.08, 1.0, 0.08, x, y + 0.5, z0 + s * (hw - 0.1)), rail);
      }
      const bulbs = ['#ff2e97', '#21e6ff', '#ffd23f'].map(VN.hex);
      const fl = new VN.Flares(140, false);
      let nb = 0;
      for (let x = xa - 2; x > xb; x -= 3.2) for (const s of [-1, 1]) {
        const c = bulbs[nb++ % 3];
        padd(boxAt(0.16, 0.16, 0.16, x, y + 1.14, z0 + s * (hw - 0.1)), c, 3);
        fl.add(x, y + 1.14, z0 + s * (hw - 0.1), c[0], c[1], c[2], 0.8, 0.9, 1);
      }
      fl.end(); scene.add(fl.mesh);
      for (const s of [-1, 1]) padd(boxAt(0.5, 5.2, 0.5, xa - 0.8, 2.6, z0 + s * (hw - 0.6)), [0.92, 0.9, 0.86]);
      padd(boxAt(0.6, 0.7, hw * 2 - 0.4, xa - 0.8, 5.3, z0), [0.92, 0.9, 0.86]);
      for (let z = z0 - hw + 1.2; z < z0 + hw; z += 2.4) padd(boxAt(0.3, 0.9, 0.3, xa + 0.7, 0.45, z), [0.9, 0.75, 0.15]);
      padd(boxAt(5, 2.6, 3.2, xa - 14, y + 1.3, z0 - 3.2), [0.95, 0.72, 0.80]);
      padd(boxAt(5.4, 0.25, 3.6, xa - 14, y + 2.72, z0 - 3.2), [0.95, 0.95, 0.95]);
      padd(boxAt(3.4, 1.1, 0.06, xa - 14, y + 1.6, z0 - 1.57), [1.0, 0.85, 0.6], 1);
      const wx = WHEEL.x, wy = WHEEL.y, wz = WHEEL.z, R = WHEEL.r, N = WHEEL.n;
      for (const s of [-1, 1]) for (const t of [-1, 1]) padd(beam([wx + s * 1.7, y, wz + t * 7.5], [wx + s * 1.7, wy, wz], 0.5), [0.88, 0.88, 0.92]);
      padd(new THREE.CylinderGeometry(0.9, 0.9, 4.2, 12).rotateZ(Math.PI / 2).translate(wx, wy, wz), [0.9, 0.2, 0.5]);
      scene.add(staticMesh(parts, propMat, 0));

      const wp = [], SEG = 32;
      const wadd = (g, color, surf) => wp.push({ g, color, surf: surf || 2 });
      for (const s of [-1, 1]) {
        for (let k = 0; k < SEG; k++) {
          const a0 = k / SEG * 6.2832, a1 = (k + 1) / SEG * 6.2832;
          wadd(beam([s, Math.sin(a0) * R, Math.cos(a0) * R], [s, Math.sin(a1) * R, Math.cos(a1) * R], 0.22), k % 2 === 0 ? NEONC[0] : NEONC[1], 3);
          wadd(beam([s, Math.sin(a0) * R * 0.55, Math.cos(a0) * R * 0.55], [s, Math.sin(a1) * R * 0.55, Math.cos(a1) * R * 0.55], 0.14), [0.85, 0.85, 0.9]);
        }
        for (let k = 0; k < N; k++) { const a = k / N * 6.2832; wadd(beam([s, 0, 0], [s, Math.sin(a) * R, Math.cos(a) * R], 0.12), [0.85, 0.85, 0.9]); }
      }
      for (let k = 0; k < N; k++) { const a = k / N * 6.2832; wadd(beam([-1, Math.sin(a) * R, Math.cos(a) * R], [1, Math.sin(a) * R, Math.cos(a) * R], 0.14), [0.85, 0.85, 0.9]); }
      wheelGroup = new THREE.Group();
      wheelGroup.position.set(wx, wy, wz);
      wheelGroup.add(staticMesh(wp, propMat, 0));
      scene.add(wheelGroup);

      const gp = [
        { g: boxAt(1.7, 1.1, 1.7, 0, -0.35, 0), color: WHITE, surf: 0 },
        { g: boxAt(1.74, 0.5, 1.74, 0, 0.42, 0), color: [1.0, 0.86, 0.6], surf: 1 },
        { g: boxAt(1.9, 0.14, 1.9, 0, 0.74, 0), color: [0.92, 0.92, 0.95], surf: 2 },
        { g: boxAt(0.08, 0.8, 0.08, 0, 1.15, 0), color: [0.85, 0.85, 0.9], surf: 2 }
      ];
      const gm = [], gc = [], GOND = ['#ff8fb8', '#7fe3f0', '#ffe07a', '#a6f0c8'];
      for (let k = 0; k < N; k++) { gm.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0); const c = VN.hex(GOND[k % 4]); gc.push(c[0], c[1], c[2]); }
      gondolas = instanced(VN.mergeGeoms(gp), propMat, N, gm, { aIColor: [gc, 3] });
      gondolas.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(gondolas);
      wheelFl = new VN.Flares(N * 2 + 2, true);
      scene.add(wheelFl.mesh);
      W.addBox({ x0: xb, x1: xa + 1, z0: z0 - hw, z1: z0 + hw, h: 1.3, solid: false });
    }

    // ---- parked cars: fixed slots along the parking lanes, only the ones near the player exist
    {
      const rng = VN.rng(909);
      const TYPES = ['sedan', 'sedan', 'sedan', 'sedan', 'convertible', 'convertible', 'convertible', 'pickup', 'pickup', 'van', 'sports', 'taxi'];
      const PAINTS = ['#f6c9d0', '#bfe3f5', '#c9f0d2', '#fbe3b0', '#d9c8f2', '#f9d2b8', '#b8e6e0', '#f2f2e6', '#c7d6f5', '#f5b8c8', '#e8f0b0', '#ffd9a8', '#ff2e97', '#21e6ff'].map(VN.hex);
      const TAXI = VN.hex('#f7c61b');
      const mk = (x, z, h) => {
        if (rng() < 0.46) return;
        const type = TYPES[Math.floor(rng() * TYPES.length)];
        parked.slots.push({ x, z, h, type, color: type === 'taxi' ? TAXI : PAINTS[Math.floor(rng() * PAINTS.length)], dead: 0, car: null });
      };
      for (let i = 1; i < C.N; i++) {
        const x = VN.roadX(i);
        for (let j = 0; j < C.N - 1; j++) for (let u = VN.roadZ(j) + 17; u <= VN.roadZ(j + 1) - 17; u += 6.4) for (const s of [-1, 1]) mk(x + s * C.PARK_OFF, u + (rng() - 0.5) * 0.8, s < 0 ? 0 : Math.PI);
      }
      for (let j = 0; j < C.N; j++) {
        const z = VN.roadZ(j);
        for (let i = 0; i < C.N - 1; i++) for (let u = VN.roadX(i) + VN.aveHW(i) + 17; u <= VN.roadX(i + 1) - VN.aveHW(i + 1) - 17; u += 6.4) for (const s of [-1, 1]) mk(u + (rng() - 0.5) * 0.8, z + s * C.PARK_OFF, s > 0 ? Math.PI / 2 : -Math.PI / 2);
      }
      for (const s of parked.slots) {
        if (parked.mesh[s.type]) continue;
        const cap = parked.slots.filter((q) => q.type === s.type).length;
        const mesh = new THREE.InstancedMesh(CV.geometry(s.type, 0).clone(), CV.material(s.type, null), cap);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const col = new Float32Array(cap * 3), attr = new THREE.InstancedBufferAttribute(col, 3);
        attr.setUsage(THREE.DynamicDrawUsage);
        mesh.geometry.setAttribute('aIColor', attr);
        mesh.geometry.setAttribute('aIState', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
        mesh.geometry.setAttribute('aIPhase', new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
        mesh.frustumCulled = false; mesh.count = 0;
        scene.add(mesh);
        parked.mesh[s.type] = mesh; parked.col[s.type] = col; parked.attr[s.type] = attr; parked.n[s.type] = 0;
      }
    }

    // ---- pedestrians strolling up and down the sidewalks
    {
      const rng = VN.rng(31337);
      const SHIRTS = ['#ff5fa2', '#21c8ff', '#ffd23f', '#f4f4f4', '#2ee6a8', '#ff8a3d', '#b14cff', '#1f2f5a', '#e84393', '#00b894'].map(VN.hex);
      const PANTS = ['#1c2233', '#2b3a67', '#d8d2c4', '#3a3a3f', '#5b3a29', '#7a8ba8'].map(VN.hex);
      for (let n = 0; n < 150; n++) {
        const i = Math.floor(rng() * 10), j = Math.floor(rng() * 10), R = W.blockRect(i, j), side = Math.floor(rng() * 4);
        let ax, az, bx, bz, ix = 0, iz = 0;
        if (side === 0) { ax = bx = R.x0 - 2.3; az = R.z0 + 3; bz = R.z1 - 3; ix = 1; }
        else if (side === 1) { ax = bx = R.x1 + 2.3; az = R.z0 + 3; bz = R.z1 - 3; ix = -1; }
        else if (side === 2) { az = bz = R.z0 - 2.3; ax = R.x0 + 3; bx = R.x1 - 3; iz = 1; }
        else { az = bz = R.z1 + 2.3; ax = R.x0 + 3; bx = R.x1 - 3; iz = -1; }
        const len = Math.hypot(bx - ax, bz - az);
        peds.push({ ax, az, bx, bz, len, ix, iz, t: rng() * len, dir: rng() < 0.5 ? 1 : -1, sp: 1.0 + rng() * 0.5, ph: rng() * 6.283,
          shirt: SHIRTS[Math.floor(rng() * SHIRTS.length)], pants: PANTS[Math.floor(rng() * PANTS.length)], s: 0.92 + rng() * 0.16, dodge: 0 });
      }
      const parts = [], SKIN = [0.60, 0.40, 0.29], HAIR = [0.07, 0.05, 0.04], SHOE = [0.9, 0.9, 0.9];
      const pp = (w, h, d, x, y, z, part, limb, color) => parts.push({ g: boxAt(w, h, d, x, y, z), color: color || WHITE, surf: 0, part, limb: limb || 0 });
      for (const s of [-1, 1]) {
        pp(0.15, 0.86, 0.17, s * 0.1, 0.47, 0, 1, s < 0 ? 1 : 2);
        pp(0.16, 0.09, 0.27, s * 0.1, 0.045, 0.04, 4, s < 0 ? 1 : 2, SHOE);
        pp(0.10, 0.50, 0.12, s * 0.26, 1.17, 0, 0, s < 0 ? 3 : 4);
        pp(0.09, 0.10, 0.10, s * 0.26, 0.87, 0, 2, s < 0 ? 3 : 4, SKIN);
      }
      pp(0.40, 0.60, 0.22, 0, 1.20, 0, 0, 0);
      pp(0.20, 0.24, 0.21, 0, 1.63, 0, 2, 0, SKIN);
      pp(0.22, 0.10, 0.23, 0, 1.77, -0.01, 3, 0, HAIR);
      const g = VN.mergeGeoms(parts);
      const nv = g.getAttribute('position').count, aPart = new Float32Array(nv), aLimb = new Float32Array(nv);
      let o = 0;
      for (const p of parts) { const cnt = p.g.index ? p.g.index.count : p.g.getAttribute('position').count; for (let i = 0; i < cnt; i++) { aPart[o + i] = p.part; aLimb[o + i] = p.limb; } o += cnt; }
      g.setAttribute('aPart', new THREE.BufferAttribute(aPart, 1));
      g.setAttribute('aLimb', new THREE.BufferAttribute(aLimb, 1));
      pedMesh = new THREE.InstancedMesh(g, VN.mat({ vert: PED_VERT, frag: PED_FRAG }), peds.length);
      pedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const mkA = (n) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(peds.length * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
      pedAttr = [mkA(3), mkA(3), mkA(1)];
      g.setAttribute('aIColor', pedAttr[0]); g.setAttribute('aIPants', pedAttr[1]); g.setAttribute('aPhase', pedAttr[2]);
      pedMesh.frustumCulled = false; pedMesh.count = 0; pedMesh.layers.set(1);
      scene.add(pedMesh);
    }
  };

  // ------------------------------------------------------------------ per-frame
  S.update = function (dt, time, player) {
    S.time = time;
    const v = VN.view;

    // small props: skip the chunks that are too far away to matter
    if (time - cullT > 0.2 || time < cullT) {
      cullT = time;
      for (const g of cullGroups) for (const m of g.meshes) m.mesh.visible = Math.hypot(player.x - m.x, player.z - m.z) - CR < g.far;
    }

    // ferris wheel: the rim turns, the gondolas stay upright and the lights follow
    if (wheelGroup) {
      const a0 = time * 0.12, R = WHEEL.r, N = WHEEL.n;
      wheelGroup.rotation.x = a0;
      wheelFl.begin();
      for (let k = 0; k < N; k++) {
        const a = k / N * 6.2832 - a0, y = WHEEL.y + Math.sin(a) * R, z = WHEEL.z + Math.cos(a) * R;
        _p.set(WHEEL.x, y - 1.5, z); _q.identity(); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
        _m.toArray(gondolas.instanceMatrix.array, k * 16);
        wheelFl.add(WHEEL.x, y - 1.1, z, 1.0, 0.85, 0.6, 0.9, 1.5, 1);
        const b = a + 3.1416 / N, c = k % 2 === 0 ? NEONC[0] : NEONC[1];
        wheelFl.add(WHEEL.x, WHEEL.y + Math.sin(b) * R, WHEEL.z + Math.cos(b) * R, c[0], c[1], c[2], 1.1, 1.3, 1);
      }
      wheelFl.add(WHEEL.x, WHEEL.y, WHEEL.z, 1.0, 0.3, 0.6, 1.6, 3.0, 1);
      gondolas.instanceMatrix.needsUpdate = true;
      wheelFl.end();
    }

    // pedestrians
    if (pedMesh) {
      let n = 0;
      const pv = player.vx * player.vx + player.vz * player.vz;
      for (let k = 0; k < peds.length; k++) {
        const p = peds[k];
        p.t += p.dir * p.sp * dt;
        if (p.t > p.len) { p.t = p.len; p.dir = -1; } else if (p.t < 0) { p.t = 0; p.dir = 1; }
        const f = p.t / p.len, dx = (p.bx - p.ax) / p.len, dz = (p.bz - p.az) / p.len;
        let x = p.ax + (p.bx - p.ax) * f, z = p.az + (p.bz - p.az) * f;
        const ex = x - player.x, ez = z - player.z, d2 = ex * ex + ez * ez;
        p.dodge = VN.damp(p.dodge, d2 < 49 && pv > 9 ? 1.5 : 0, 6, dt);
        x += p.ix * p.dodge; z += p.iz * p.dodge;
        if (d2 > 14400) continue;
        const vx = x - v.x, vz = z - v.z, along = vx * v.fx + vz * v.fz;
        if (along < -6 || Math.abs(vx * v.fz - vz * v.fx) > along * 1.45 + 8) continue;
        _e.set(0, Math.atan2(dx * p.dir, dz * p.dir), 0); _q.setFromEuler(_e); _p.set(x, 0, z); _s.set(p.s, p.s, p.s); _m.compose(_p, _q, _s);
        _m.toArray(pedMesh.instanceMatrix.array, n * 16);
        pedAttr[0].array[n * 3] = p.shirt[0]; pedAttr[0].array[n * 3 + 1] = p.shirt[1]; pedAttr[0].array[n * 3 + 2] = p.shirt[2];
        pedAttr[1].array[n * 3] = p.pants[0]; pedAttr[1].array[n * 3 + 1] = p.pants[1]; pedAttr[1].array[n * 3 + 2] = p.pants[2];
        pedAttr[2].array[n] = p.ph;
        n++;
      }
      pedMesh.count = n;
      pedMesh.instanceMatrix.needsUpdate = true;
      for (const a of pedAttr) a.needsUpdate = true;
    }

    // parked cars near the player
    if (parked.dirty || Math.abs(player.x - parked.cx) + Math.abs(player.z - parked.cz) > 10 || time - parked.t > 2) {
      parked.cx = player.x; parked.cz = player.z; parked.t = time; parked.dirty = false;
      const near = parked.near, slots = parked.slots;
      near.length = 0;
      for (let k = 0; k < slots.length; k++) {
        const s = slots[k], dx = s.x - player.x, dz = s.z - player.z, d2 = dx * dx + dz * dz;
        if (s.dead) { if (time > s.dead && d2 > 62500) s.dead = 0; continue; }
        if (d2 > 13225) continue;
        if (!s.car) s.car = { type: s.type, color: s.color, spec: VN.carVis.SPECS[s.type], x: s.x, z: s.z, heading: s.h, vx: 0, vz: 0, w: 0, speed: 0, mode: 'parked', mass: 1.2, wheelSpin: 0, slot: s };
        near.push(s.car);
      }
    }
  };

  // Collides a physics car with the parked cars around it. A parked car that is hit becomes a loose wreck.
  S.collideParked = function (A, onHit) {
    const near = parked.near;
    let best = 0;
    for (let k = 0; k < near.length; k++) {
      const c = near[k];
      if (c.mode !== 'parked' || Math.abs(c.x - A.x) > 12 || Math.abs(c.z - A.z) > 12) continue;
      const ox = c.x - A.x, oz = c.z - A.z, imp = VN.collideCars(A, c);
      if (c.mode === 'loose') {
        c.slot.dead = S.time + 150; c.slot.car = null;
        near.splice(k--, 1); parked.dirty = true;
        VN.traffic.adopt(c);
      }
      if (imp > 0) { if (onHit) onHit(c, imp, ox, oz); if (imp > best) best = imp; }
    }
    return best;
  };

  // Called between carVis.begin() and carVis.end(): writes the visible parked cars into their instanced meshes.
  S.drawParked = function () {
    const v = VN.view, near = parked.near;
    for (const t in parked.n) parked.n[t] = 0;
    for (let k = 0; k < near.length; k++) {
      const c = near[k], dx = c.x - v.x, dz = c.z - v.z, along = dx * v.fx + dz * v.fz;
      if (along < -9 || Math.abs(dx * v.fz - dz * v.fx) > along * 1.45 + 16) continue;
      if (VN.carVis.glbFor(c, 36, 26)) continue;                 // a Blender-made model draws this one
      const i = parked.n[c.type]++;
      _e.set(0, c.heading, 0); _q.setFromEuler(_e); _p.set(c.x, 0, c.z); _s.set(1, 1, 1); _m.compose(_p, _q, _s);
      _m.toArray(parked.mesh[c.type].instanceMatrix.array, i * 16);
      const col = parked.col[c.type];
      col[i * 3] = c.color[0]; col[i * 3 + 1] = c.color[1]; col[i * 3 + 2] = c.color[2];
      VN.carVis.wheelsFor(c, true);
      VN.carVis.shadowFor(c);
    }
    for (const t in parked.mesh) {
      const mesh = parked.mesh[t];
      mesh.count = parked.n[t];
      mesh.instanceMatrix.needsUpdate = true; parked.attr[t].needsUpdate = true;
    }
  };

  let ZERO = null;
  S.refreshPickups = function () {
    if (!ZERO) ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
    let dirty = false;
    const mesh = S.pickupsMesh, fl = S.pickupFlares;
    for (let i = 0; i < W.pickups.length; i++) {
      const p = W.pickups[i];
      if (!p.dirty) continue;
      p.dirty = false; dirty = true;
      mesh.setMatrixAt(i, p.active ? S.pickupBase[i] : ZERO);
    }
    if (dirty) mesh.instanceMatrix.needsUpdate = true;
    fl.begin();
    for (const p of W.pickups) if (p.active) fl.add(p.x, 1.2, p.z, 0.35, 1.0, 0.55, 0.9, 2.6, 0);
    fl.end();
  };
})(window.VN = window.VN || {});
