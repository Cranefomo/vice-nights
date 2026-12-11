(function (VN) {
  'use strict';
  // Blender-made models: assets/props.glb (street furniture) and assets/<type>.glb (police car, taxi, convertible,
  // sedan, van, pickup). They are decoded with GLTFLoader + DRACOLoader, baked into the game's vertex formats
  // and handed to scenery.js and cars.js, which swap them in for the procedural geometry. A file that is missing
  // or fails to decode leaves the procedural version of that part in place.
  const M = VN.models = { ready: false, props: null, vehicles: {}, heli: null, errors: [], info: {} };
  const VEHICLES = ['police', 'taxi', 'convertible', 'sedan', 'van', 'pickup', 'hatch', 'police_suv', 'bus', 'coupe', 'wagon'];
  const WHEEL_RE = /^wheel_(FL|FR|RL|RR)/;
  // aSurf classes of the car shader (cars.js)
  const CAR_SURF = { body: 0, body2: 10, glass: 1, chrome: 3, headlight: 4, taillight: 5, siren_red: 6, siren_blue: 7, indicator: 8, lamp: 9, seat: 14, cabin: 14, rail: 14, bumper_f: 16, bumper_r: 17, unit: 18, drv_skin: 19, drv_top: 20, drv_hair: 21, drv_uniform: 22, drv_cap: 22, drv_shades: 23, drv_dark: 2 };
  const CAR_INTERIOR = { 14: 1, 19: 1, 20: 1, 21: 1, 22: 1, 23: 1 };              // cabin parts: only in the full-detail body
  const CAR_COLOR = { rim: [0.26, 0.27, 0.30], caliper: [0.80, 0.12, 0.08] };
  let THREE = null;

  // Float32 copies of position / normal / uv, so matrices can be applied whatever the decoder returned.
  function floatGeo(src) {
    const n = src.attributes.position.count, out = new THREE.BufferGeometry();
    const copy = (name, size) => {
      const a = src.attributes[name];
      if (!a) return null;
      const arr = new Float32Array(n * size);
      for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) arr[i * size + k] = a.getComponent(i, k);
      return new THREE.BufferAttribute(arr, size);
    };
    const pos = copy('position', 3), nrm = copy('normal', 3), uv = copy('uv', 2);
    out.setAttribute('position', pos);
    if (nrm) out.setAttribute('normal', nrm);
    if (uv) out.setAttribute('uv', uv);
    if (src.index) out.setIndex(new THREE.BufferAttribute(src.index.array.slice(), 1));
    if (!nrm) out.computeVertexNormals();
    return out;
  }

  // The meshes of a glTF scene grouped by the name of the node directly under the scene root.
  function roots(scene) {
    scene.updateMatrixWorld(true);
    const out = {};
    scene.traverse(function (o) {
      if (!o.isMesh) return;
      let p = o;
      while (p.parent && p.parent !== scene) p = p.parent;
      const name = (p.userData && p.userData.name) || p.name;
      (out[name] || (out[name] = [])).push(o);
    });
    return out;
  }

  // Street furniture -> the prop vertex format (scenery.js): position, normal, aColor, aSurf.
  // aSurf: 0 tinted per instance, 1 lit panel, 2 plain, 4 lit lamp tinted per instance.
  function bakeProp(name, meshes) {
    const parts = [], posters = [];
    for (const o of meshes) {
      const g = floatGeo(o.geometry);
      g.applyMatrix4(o.matrixWorld);
      const mn = o.material.name || '', c = o.material.color;
      // metalness and roughness come from the Blender material (mr); the special surfaces keep their own
      const mr = [o.material.metalness || 0, o.material.roughness === undefined ? 0.85 : o.material.roughness];
      if (mn === 'poster') { posters.push({ g: g, color: [1, 1, 1], surf: 2, mr: [0, 0.6] }); continue; }
      if (mn === 'tint' || mn === 'cloth') parts.push({ g: g, color: [1, 1, 1], surf: mn === 'cloth' ? 5 : 0, mr: mr });
      else if (mn === 'lamp') parts.push({ g: g, color: [1, 1, 1], surf: 4, mr: [0, 0.4] });
      else if (mn === 'glass' && name === 'shelter') parts.push({ g: g, color: [0.012, 0.024, 0.036], surf: 1, mr: [0, 0.08] });   // the back pane: dark tinted glass, softly lit, never a white wall
      else if (mn === 'glass' && name === 'booth') parts.push({ g: g, color: [0.07, 0.10, 0.12], surf: 1, mr: [0, 0.08] });      // the panes of a phone booth, lit from inside at night
      else parts.push({ g: g, color: [c.r, c.g, c.b], surf: 2, mr: mr });
    }
    let poster = null;
    if (posters.length) {
      // The poster faces keep the game's poster texture: UVs are laid out from the positions, so the picture
      // reads the right way round on both faces of the light box.
      poster = VN.mergeGeoms(posters);
      const P = poster.attributes.position, N = poster.attributes.normal, uv = new Float32Array(P.count * 2);
      let z0 = 1e9, z1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < P.count; i++) { z0 = Math.min(z0, P.getZ(i)); z1 = Math.max(z1, P.getZ(i)); y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i)); }
      for (let i = 0; i < P.count; i++) {
        const outer = N.getX(i) > 0;                    // seen from +X the front of the shelter is on the left
        uv[i * 2] = outer ? (z1 - P.getZ(i)) / (z1 - z0) : (P.getZ(i) - z0) / (z1 - z0);
        uv[i * 2 + 1] = (P.getY(i) - y0) / (y1 - y0);
      }
      poster.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    return { geo: VN.mergeGeoms(parts), poster: poster };
  }

  // A reduced copy of a non-indexed body for cars further away: vertices that fall into the same cell (and
  // carry the same surface class and colour) are merged, their normals averaged, and degenerate triangles dropped.
  function cluster(src, cell) {
    const P = src.attributes.position.array, N = src.attributes.normal.array, C = src.attributes.aColor.array, S = src.attributes.aSurf.array;
    const n = P.length / 3, map = new Map(), remap = new Uint32Array(n), acc = [];
    for (let i = 0; i < n; i++) {
      const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
      const key = Math.round(x / cell) + '_' + Math.round(y / cell) + '_' + Math.round(z / cell) + '_' + S[i] + '_' +
        Math.round(C[i * 3] * 12) + '_' + Math.round(C[i * 3 + 1] * 12) + '_' + Math.round(C[i * 3 + 2] * 12);
      let id = map.get(key);
      if (id === undefined) { id = acc.length / 10; map.set(key, id); acc.push(0, 0, 0, 0, 0, 0, 0, 0, 0, 0); }
      const o = id * 10;
      acc[o] += x; acc[o + 1] += y; acc[o + 2] += z;
      acc[o + 3] += N[i * 3]; acc[o + 4] += N[i * 3 + 1]; acc[o + 5] += N[i * 3 + 2];
      acc[o + 6] += C[i * 3]; acc[o + 7] += C[i * 3 + 1]; acc[o + 8] += C[i * 3 + 2];
      acc[o + 9]++;
      remap[i] = id;
    }
    const oP = [], oN = [], oC = [], oS = [], seen = new Set();
    for (let t = 0; t < n; t += 3) {
      const a = remap[t], b = remap[t + 1], c = remap[t + 2];
      if (a === b || b === c || a === c) continue;
      const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
      const tk = lo * 4294967296 + mid * 65536 + hi;
      if (seen.has(tk)) continue;
      seen.add(tk);
      for (const id of [a, b, c]) {
        const o = id * 10, k = 1 / acc[o + 9], nl = Math.hypot(acc[o + 3], acc[o + 4], acc[o + 5]) || 1;
        oP.push(acc[o] * k, acc[o + 1] * k, acc[o + 2] * k);
        oN.push(acc[o + 3] / nl, acc[o + 4] / nl, acc[o + 5] / nl);
        oC.push(acc[o + 6] * k, acc[o + 7] * k, acc[o + 8] * k);
        oS.push(S[t]);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(oP), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(oN), 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(oC), 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(oS), 1));
    return g;
  }

  // A vehicle -> the car vertex format (cars.js): one body (all nodes except the wheels, calipers included, so
  // they stay put while the wheels turn), a reduced body, and one wheel (the left one; the right side is the
  // same wheel turned half a turn about the vertical axis).
  // (u, v) across a panel that carries a unit number, as a reader standing outside sees it: u runs to the
  // reader's right, v upwards. Every vertex of the panel gets a value. The direction comes from the largest
  // face of the panel and from where the panel sits on the car, never from the first triangle in the file:
  // a panel that is a thin slab starts with an edge face, and the number would then run across its thickness.
  // A panel lying on the roof or the boot is read by somebody standing behind the car: u across, v towards the front.
  function panelUv(g) {
    const src = g.index ? g.toNonIndexed() : g, P = src.attributes.position, n = P.count, out = new Float32Array(n * 2);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), r = new THREE.Vector3(), nn = new THREE.Vector3();
    let best = 0, cx = 0, cz = 0, y0 = 1e9, y1 = -1e9; const on = new THREE.Vector3();
    for (let i = 0; i + 2 < n; i += 3) {
      a.fromBufferAttribute(P, i); b.fromBufferAttribute(P, i + 1); c.fromBufferAttribute(P, i + 2);
      r.crossVectors(b.sub(a), c.sub(a));
      const l = r.lengthSq();
      if (l > best) { best = l; nn.copy(r).normalize(); on.copy(a); }
    }
    for (let i = 0; i < n; i++) { cx += P.getX(i); cz += P.getZ(i); const y = P.getY(i); if (y < y0) y0 = y; if (y > y1) y1 = y; }
    cx /= n; cz /= n;
    const flat = Math.abs(nn.y) > 0.7, side = Math.abs(nn.x) > Math.abs(nn.z);
    const ux = flat ? -1 : (side ? 0 : (cz > 0 ? 1 : -1)), uz = flat ? 0 : (side ? (cx > 0 ? -1 : 1) : 0);
    const vy = flat ? 0 : 1, vz = flat ? 1 : 0;
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (let i = 0; i < n; i++) { const u = P.getX(i) * ux + P.getZ(i) * uz, v = P.getY(i) * vy + P.getZ(i) * vz; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
    const du = Math.max(u1 - u0, 1e-6), dv = Math.max(v1 - v0, 1e-6);
    for (let i = 0; i < n; i++) { out[i * 2] = (P.getX(i) * ux + P.getZ(i) * uz - u0) / du; out[i * 2 + 1] = (P.getY(i) * vy + P.getZ(i) * vz - v0) / dv; }
    return { uv: out, flat: flat, n: nn.clone(), on: on.clone(), cx: cx, cz: cz, x0: -u1, x1: -u0, z0: v0, z1: v1, y0: y0, y1: y1 };
  }
  // A panel that lies on the roof or the boot: the model gives a flat slab, and the crowned bodywork swallows
  // part of it, so the number shows in patches. Rebuild such a panel as a thin decal that follows the paint
  // underneath: its height is sampled on a grid by ray casting against the bodywork around the panel.
  function decalPanel(p, body) {
    const NU = 9, NV = 5, LIFT = 0.006, x0 = p.x0, x1 = p.x1, z0 = p.z0, z1 = p.z1;
    const nn = p.n.clone(), on = p.on.clone();
    if (nn.y < 0) { nn.negate(); on.addScaledVector(nn, p.y1 - p.y0); }      // the largest face is the underside: turn it round
    const pos = [];
    for (let k = 0; k < body.length; k++) {
      if (k === p.at || (body[k].surf !== 0 && body[k].surf !== 10)) continue;                          // the paint only
      const g = body[k].g.index ? body[k].g.toNonIndexed() : body[k].g, P = g.attributes.position;
      for (let i = 0; i + 2 < P.count; i += 3) {
        let near = false;
        for (let j = 0; j < 3 && !near; j++) {
          const x = P.getX(i + j), y = P.getY(i + j), z = P.getZ(i + j);
          near = x > x0 - 0.12 && x < x1 + 0.12 && z > z0 - 0.12 && z < z1 + 0.12 && y > p.y0 - 0.2 && y < p.y1 + 0.15;
        }
        if (near) for (let j = 0; j < 3; j++) pos.push(P.getX(i + j), P.getY(i + j), P.getZ(i + j));
      }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
    const tm = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const ray = new THREE.Raycaster(), dir = nn.clone().negate(), o = new THREE.Vector3(), hits = [];
    const H = new Float32Array(NU * NV), X = (i) => x0 + (x1 - x0) * i / (NU - 1), Z = (j) => z0 + (z1 - z0) * j / (NV - 1);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
      const x = X(i), z = Z(j), base = on.y - (nn.x * (x - on.x) + nn.z * (z - on.z)) / nn.y;      // the top of the slab at this spot
      let y = base;
      if (pos.length) {
        o.set(x, base, z).addScaledVector(nn, 0.1);
        ray.set(o, dir); ray.near = 0; ray.far = 0.4;
        hits.length = 0; ray.intersectObject(tm, false, hits);
        if (hits.length && hits[0].point.y > base - 0.2) y = hits[0].point.y;
      }
      H[j * NU + i] = y + LIFT;
    }
    const op = [], onr = [], uv = [];
    const put = (i, j) => {
      const k = j * NU + i, i0 = Math.max(i - 1, 0), i1 = Math.min(i + 1, NU - 1), j0 = Math.max(j - 1, 0), j1 = Math.min(j + 1, NV - 1);
      const dx = (H[j * NU + i1] - H[j * NU + i0]) / (X(i1) - X(i0)), dz = (H[j1 * NU + i] - H[j0 * NU + i]) / (Z(j1) - Z(j0)), l = Math.hypot(dx, 1, dz);
      op.push(X(i), H[k], Z(j)); onr.push(-dx / l, 1 / l, -dz / l); uv.push((NU - 1 - i) / (NU - 1), j / (NV - 1));
    };
    for (let j = 0; j < NV - 1; j++) for (let i = 0; i < NU - 1; i++) { put(i, j); put(i, j + 1); put(i + 1, j); put(i + 1, j); put(i, j + 1); put(i + 1, j + 1); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(op), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(onr), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    return { g: g, uv: new Float32Array(uv) };
  }
  function bakeVehicle(type, R) {
    const body = [], low = [], wheel = {}, hubs = {}, box = new THREE.Box3(), siren = new THREE.Box3(), glass = [], sign = [], panels = [];
    for (const name in R) {
      const w = WHEEL_RE.exec(name), key = w ? w[1] : null, isLow = name === 'body_lo';
      for (const o of R[name]) {
        const g = floatGeo(o.geometry);
        g.applyMatrix4(o.matrixWorld);
        const mn = o.material.name || '', c = o.material.color;
        const surf = mn.indexOf('pax_') === 0 ? 14 : (CAR_SURF[mn] !== undefined ? CAR_SURF[mn] : 2), color = CAR_COLOR[mn] || [c.r, c.g, c.b];
        if (!key) {
          if (isLow) { low.push({ g: g, color: color, surf: surf }); continue; }                                                                              // the low-detail body of the newer models
          if (mn === 'glass') { glass.push({ g: g, color: color, surf: 1 }); g.computeBoundingBox(); box.union(g.boundingBox); continue; }                   // the panes: a transparent mesh of their own
          if (type === 'bus' && mn === 'sign') { sign.push({ g: g, color: color, surf: 2 }); continue; }                                                        // the destination display
          if (mn === 'unit') panels.push(Object.assign({ at: body.length }, panelUv(g)));
          body.push({ g: g, color: color, surf: surf });
          g.computeBoundingBox(); box.union(g.boundingBox);
          if (mn === 'siren_red' || mn === 'siren_blue') siren.union(g.boundingBox);
          continue;
        }
        if (!hubs[key]) hubs[key] = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
        const h = hubs[key];
        if (mn === 'caliper') body.push({ g: g, color: color, surf: 2 });      // g is already in car space: the hub offset is part of the wheel node's matrix
        else (wheel[key] || (wheel[key] = [])).push({ g: g.translate(-h.x, -h.y, -h.z), color: color, surf: surf });
      }
    }
    const hubs4 = ['FL', 'FR', 'RL', 'RR'].map((k) => hubs[k]);
    if (hubs4.some((h) => !h) || !wheel.FL) throw new Error(type + ': the model needs four wheels');
    for (const p of panels) if (p.flat) { const d = decalPanel(p, body); body[p.at].g = d.g; p.uv = d.uv; }   // roof and boot panels follow the bodywork
    const hi = VN.mergeGeoms(body), wh = VN.mergeGeoms(wheel.FL);
    if (panels.length) {
      // (u, v) across the unit-number panels; -1 on every other vertex
      const uv = new Float32Array(hi.attributes.position.count * 2).fill(-1);
      let o = 0;
      for (let i = 0; i < body.length; i++) {
        const src = body[i].g, cnt = (src.index ? src.toNonIndexed() : src).attributes.position.count;
        for (const p of panels) if (p.at === i) uv.set(p.uv, o * 2);
        o += cnt;
      }
      hi.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    }
    // further away: the model's own low-detail body if it has one; otherwise no cabin, the panes are dark glass, the display a dark panel
    const lo = low.length ? VN.mergeGeoms(low) : cluster(VN.mergeGeoms(body.concat(glass, sign).filter((p) => !CAR_INTERIOR[p.surf])), 0.18);
    const glassGeo = glass.length ? VN.mergeGeoms(glass) : null;
    let signGeo = null;
    if (sign.length) {
      signGeo = VN.mergeGeoms(sign);
      const P = signGeo.attributes.position, uv = new Float32Array(P.count * 2);
      let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
      for (let i = 0; i < P.count; i++) { x0 = Math.min(x0, P.getX(i)); x1 = Math.max(x1, P.getX(i)); y0 = Math.min(y0, P.getY(i)); y1 = Math.max(y1, P.getY(i)); }
      for (let i = 0; i < P.count; i++) { uv[i * 2] = (P.getX(i) - x0) / (x1 - x0); uv[i * 2 + 1] = (P.getY(i) - y0) / (y1 - y0); }      // read from the front: left to right
      signGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    const tris = (g) => g.attributes.position.count / 3;
    return {
      body: hi, bodyLo: lo, wheel: wh, hubs: hubs4, top: box.max.y, glass: glassGeo, sign: signGeo,
      size: [box.max.x - box.min.x, box.max.y - box.min.y, box.max.z - box.min.z],
      siren: siren.isEmpty() ? null : { x: (siren.max.x - siren.min.x) * 0.25, y: (siren.max.y + siren.min.y) * 0.5, z: (siren.max.z + siren.min.z) * 0.5 },
      tris: tris(hi) + (glassGeo ? tris(glassGeo) : 0) + (signGeo ? tris(signGeo) : 0), trisLo: tris(lo), trisWheel: tris(wh)
    };
  }

  // The police helicopter -> its own vertex format (police.js): position, normal, aColor, aSurf.
  // aSurf: 0 paint, 10 red flash, 11 blue flash, 12 nav red, 13 nav green, 14 searchlight lens, 15 glass, 16 chrome.
  // The rotors and the searchlight are kept in the frame of their own node, so that they can turn about it.
  const HELI_SURF = { light_red: 10, light_blue: 11, nav_red: 12, nav_green: 13, searchlight: 14, glass: 15, chrome: 16 };
  const HELI_NODES = { heli_body: 'body', heli_rotor_main: 'rotorMain', heli_rotor_tail: 'rotorTail', heli_searchlight: 'search' };
  // The centres of the separate pieces a mesh is made of (vertices at the same spot are one piece), so that
  // every lamp on the helicopter can be given a flare of its own.
  function pieces(g) {
    const P = g.attributes.position, n = P.count, par = new Int32Array(n), seen = new Map();
    const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
    for (let i = 0; i < n; i++) {
      par[i] = i;
      const key = Math.round(P.getX(i) * 500) + '_' + Math.round(P.getY(i) * 500) + '_' + Math.round(P.getZ(i) * 500);
      const j = seen.get(key);
      if (j === undefined) seen.set(key, i); else par[find(i)] = find(j);
    }
    const acc = new Map();
    for (let i = 0; i < n; i++) {
      const r = find(i);
      let o = acc.get(r);
      if (!o) { o = { n: 0, x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9 }; acc.set(r, o); }
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
      o.n++; if (x < o.x0) o.x0 = x; if (x > o.x1) o.x1 = x; if (y < o.y0) o.y0 = y; if (y > o.y1) o.y1 = y; if (z < o.z0) o.z0 = z; if (z > o.z1) o.z1 = z;
    }
    const out = [];
    for (const o of acc.values()) if (o.n >= 12) out.push([(o.x0 + o.x1) / 2, (o.y0 + o.y1) / 2, (o.z0 + o.z1) / 2]);
    return out;
  }
  function bakeHeli(scene) {
    const out = { body: [], glass: [], rotorMain: [], rotorTail: [], search: [], origin: {}, lens: [0, -0.27, 0], lights: { red: [], blue: [], navRed: [], navGreen: [] } };
    const inv = new THREE.Matrix4(), m = new THREE.Matrix4(), box = new THREE.Box3();
    scene.updateMatrixWorld(true);
    for (const name in HELI_NODES) {
      const node = scene.getObjectByName(name);
      if (!node) throw new Error('helicopter: no node ' + name);
      out.origin[name] = [node.position.x, node.position.y, node.position.z];
      inv.copy(node.matrixWorld).invert();
      node.traverse(function (o) {
        if (!o.isMesh) return;
        const g = floatGeo(o.geometry);
        g.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
        const mn = o.material.name || '', c = o.material.color, surf = HELI_SURF[mn] !== undefined ? HELI_SURF[mn] : 0;
        const key = name === 'heli_body' && mn === 'glass' ? 'glass' : HELI_NODES[name];
        out[key].push({ g: g, color: [c.r, c.g, c.b], surf: surf });
        if (name === 'heli_body' && (mn === 'light_red' || mn === 'light_blue' || mn === 'nav_red' || mn === 'nav_green')) {
          for (const p of pieces(g)) out.lights[mn === 'light_red' ? 'red' : mn === 'light_blue' ? 'blue' : mn === 'nav_red' ? 'navRed' : 'navGreen'].push(p);
        }
        if (mn === 'searchlight') { g.computeBoundingBox(); box.copy(g.boundingBox); out.lens = [0, (box.min.y + box.max.y) / 2, 0]; }
      });
    }
    const mk = (list) => (list.length ? VN.mergeGeoms(list) : null);
    const body = mk(out.body), rotorMain = mk(out.rotorMain), rotorTail = mk(out.rotorTail), search = mk(out.search), glass = mk(out.glass);
    if (!body || !rotorMain || !rotorTail || !search) throw new Error('helicopter: the model is incomplete');
    const reach = (g) => { g.computeBoundingBox(); const b = g.boundingBox; return Math.max(Math.abs(b.min.x), Math.abs(b.max.x), Math.abs(b.min.z), Math.abs(b.max.z)); };
    const tris = (g) => (g ? g.attributes.position.count / 3 : 0);
    return {
      body: body, glass: glass, rotorMain: rotorMain, rotorTail: rotorTail, search: search, origin: out.origin, lens: out.lens, lights: out.lights,
      radius: reach(rotorMain), tailRadius: reach(rotorTail),
      tris: tris(body) + tris(glass) + tris(rotorMain) + tris(rotorTail) + tris(search)
    };
  }

  // o: { GLTFLoader, DRACOLoader, decoderPath, scene }. Resolves true when every file has been dealt with
  // (a file that failed is listed in M.errors and its procedural version stays).
  M.load = function (o) {
    THREE = VN.THREE;
    if (!(o && o.GLTFLoader && o.DRACOLoader && o.scene && VN.scenery && VN.carVis && VN.mergeGeoms)) return Promise.resolve(false);
    let loader;
    try {
      const draco = new o.DRACOLoader();
      draco.setDecoderPath(o.decoderPath);
      loader = new o.GLTFLoader();
      loader.setDRACOLoader(draco);
    } catch (e) { M.errors.push(String(e && e.message ? e.message : e)); return Promise.resolve(false); }
    const get = (url) => loader.loadAsync(url).then((g) => g.scene, (e) => { M.errors.push(url + ': ' + (e && e.message ? e.message : e)); return null; });
    const jobs = [get('assets/props.glb').then(function (scene) {
      if (!scene) return;
      const R = roots(scene), geo = {};
      for (const name in R) { const b = bakeProp(name, R[name]); geo[name] = b.geo; if (b.poster) geo.poster = b.poster; }
      VN.scenery.useModels(geo);
      M.props = geo;
      if (VN.props && VN.props.useModels) VN.props.useModels(geo);      // the knockable props (props.js) swap their stand-ins for the models
    })];
    VEHICLES.forEach((type) => jobs.push(get('assets/' + type + '.glb').then(function (scene) {
      if (!scene) return;
      const b = bakeVehicle(type, roots(scene));
      M.info[type] = { tris: b.tris, trisLo: b.trisLo, trisWheel: b.trisWheel, top: b.top, size: b.size };
      M.vehicles[type] = b;
    }, (e) => { M.errors.push(type + ': ' + (e && e.message ? e.message : e)); })));
    jobs.push(get('assets/helicopter.glb').then(function (scene) {
      if (!scene) return;
      const h = bakeHeli(scene);
      M.info.helicopter = { tris: h.tris, radius: h.radius, tailRadius: h.tailRadius, lights: h.lights.red.length + h.lights.blue.length };
      M.heli = h;
      if (VN.police && VN.police.useHeliModel) VN.police.useHeliModel(h);
    }, (e) => { M.errors.push('helicopter: ' + (e && e.message ? e.message : e)); }));
    return Promise.all(jobs).then(function () {
      if (Object.keys(M.vehicles).length) VN.carVis.useModels(M.vehicles, o.scene);
      M.ready = true;
      return true;
    });
  };
})(window.VN = window.VN || {});
