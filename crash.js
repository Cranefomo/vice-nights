(function (VN) {
  'use strict';
  // What a crash does to a car, and what it throws off.
  //   VN.damage - the state of every car's bodywork: dents, broken lamps, loose bumpers and scraped paint. The
  //               car shader draws it (cars.js); the rules that decide what gives way are here.
  //   VN.crash  - the shards and debris that fly from a hit, its sparks and the sound of the crunch.
  const D = VN.damage = { out: { dent: false, lamp: false, bumper: false } };
  // Masses in tonnes. What each kind of car weighs decides how far it is pushed and how hard it spins.
  const MASS = { hatch: 0.95, sedan: 1.3, convertible: 1.25, taxi: 1.4, van: 1.85, pickup: 2.0, bus: 7.5, police: 1.75, police_suv: 2.3, unmarked: 1.45, sports: 1.35 };
  D.mass = function (type) { return MASS[type] || 1.3; };

  D.init = function (c) {
    c.dmg = { dents: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], lamps: [0, 0, 0, 0], bump: [0, 0, 0, 0], scr: [0, 0, 0, 0], scrc: [0, 0, 0, 0], total: 0, dentT: -9 };
    return c;
  };
  D.reset = function (c) { c.dmg = null; };
  // How much of the light is left at one end of a car: all, half, or none.
  D.lampsOk = function (c, front) {
    const d = c.dmg;
    if (!d) return 1;
    return ((d.lamps[front ? 0 : 2] < 0.5 ? 1 : 0) + (d.lamps[front ? 1 : 3] < 0.5 ? 1 : 0)) * 0.5;
  };
  D.lamp = function (d, i, vn) {
    const was = d.lamps[i];
    d.lamps[i] = Math.min(1, was + 0.55 + vn * 0.03);
    return was < 0.5 && d.lamps[i] >= 0.5;
  };

  // A hit on the bodywork. (lx, lz) is the point of impact in the car's own space and (ox, oz) the outward normal
  // of the panel that was struck (0 front, 1 left, 2 rear, 3 right once turned into a side), vn the closing speed
  // and vt the speed the panel was rubbed at. Returns what gave way this time.
  D.hit = function (c, lx, lz, ox, oz, vn, vt) {
    const d = c.dmg || D.init(c).dmg, sp = c.spec, hw = sp.width * 0.5, hl = sp.len * 0.5, out = D.out;
    out.dent = out.lamp = out.bumper = false;
    if (!(vn > 0)) return out;
    lx = VN.clamp(lx, -hw, hw); lz = VN.clamp(lz, -hl, hl);
    d.total += vn;
    const side = Math.abs(oz) > Math.abs(ox) ? (oz > 0 ? 0 : 2) : (ox > 0 ? 1 : 3), now = performance.now() * 0.001;
    if (vn > 2.5 && now - d.dentT > 0.3) {
      d.dentT = now;
      const r = VN.clamp(0.24 + vn * 0.03, 0.28, 0.62), y = 0.45 + Math.min(0.35, vn * 0.02);
      let slot = -1, weak = 1e9;
      for (let i = 0; i < 4; i++) {
        const q = d.dents[i];
        if (q[3] > 0 && Math.hypot(q[0] - lx, q[2] - lz) < 0.55) { q[3] = Math.min(0.8, q[3] + 0.07); q[1] = y; slot = -2; break; }     // the same panel again: a bigger dent
        const s = q[3] * 100 + i; if (s < weak) { weak = s; slot = i; }
      }
      if (slot >= 0) { const q = d.dents[slot]; q[0] = lx; q[1] = y; q[2] = lz; q[3] = r; }
      out.dent = true;
    }
    if (vn > 3.5 && sp.head && sp.tail) {
      const h = sp.head, t = sp.tail;
      if (Math.hypot(lx - h[0], lz - h[2]) < 0.75) out.lamp = D.lamp(d, 0, vn);
      if (Math.hypot(lx + h[0], lz - h[2]) < 0.75) out.lamp = D.lamp(d, 1, vn) || out.lamp;
      if (Math.hypot(lx - t[0], lz - t[2]) < 0.75) out.lamp = D.lamp(d, 2, vn) || out.lamp;
      if (Math.hypot(lx + t[0], lz - t[2]) < 0.75) out.lamp = D.lamp(d, 3, vn) || out.lamp;
    }
    if (vn > 6 && (side === 0 || side === 2) && Math.abs(lz) > hl - 0.5) {
      const k = side === 0 ? 0 : 2;
      if (d.bump[k] === 0) {
        d.bump[k] = VN.clamp(0.08 + (vn - 6) * 0.02, 0.08, 0.3) * (0.7 + Math.random() * 0.6); d.bump[k + 1] = lx >= 0 ? 1 : -1;
        out.bumper = true;
      } else if (vn > 10) d.bump[k] = Math.min(0.42, d.bump[k] + 0.06);
    }
    if (vt > 2.5) D.scrape(c, lx, lz, side, vt * 0.035);
    return out;
  };

  // Paint rubbed off along one side; the scrape runs through the point it was rubbed at.
  D.scrape = function (c, lx, lz, side, amount) {
    const d = c.dmg || D.init(c).dmg, at = side === 0 || side === 2 ? lx : lz;
    d.scr[side] = Math.min(1, d.scr[side] + amount);
    d.scrc[side] = d.scr[side] > amount * 1.5 ? d.scrc[side] * 0.8 + at * 0.2 : at;
  };

  // The state of a car as the instanced car shader reads it: nine texels per instance, one row each for the four
  // dents, the lamps, the bumpers, the scrapes and where they run, and a last row that says whether there is any.
  D.pack = function (c, a, i, stride) {
    const d = c.dmg, o = i * 4, on = d && d.total > 0;
    for (let r = 0; r < 9; r++) {
      const k = o + r * stride;
      if (!on) { a[k] = a[k + 1] = a[k + 2] = a[k + 3] = 0; continue; }
      if (r === 8) { a[k] = d.total; a[k + 1] = a[k + 2] = a[k + 3] = 0; continue; }
      const q = r < 4 ? d.dents[r] : r === 4 ? d.lamps : r === 5 ? d.bump : r === 6 ? d.scr : d.scrc;
      a[k] = q[0]; a[k + 1] = q[1]; a[k + 2] = q[2]; a[k + 3] = q[3];
    }
  };
  // The same for a car that is drawn on its own (the procedural cars).
  D.uniforms = function (c, u) {
    const d = c.dmg, on = d && d.total > 0, z = [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) { const q = on ? d.dents[i] : null; if (q) u.uDent.value[i].set(q[0], q[1], q[2], q[3]); else u.uDent.value[i].set(0, 0, 0, 0); }
    u.uDmgA.value.fromArray(on ? d.lamps : z); u.uDmgB.value.fromArray(on ? d.bump : z);
    u.uDmgC.value.fromArray(on ? d.scr : z); u.uDmgD.value.fromArray(on ? d.scrc : z);
  };

  // ---- the second half of the file follows
  // ------------------------------------------------------------------ shards and debris
  // One instanced triangle per piece: glass from a broken lamp, flakes of paint and bits of trim from a crumpled
  // panel. They tumble, bounce on the road, lie there for a few seconds and shrink away.
  const X = VN.crash = { N: 260 };
  let THREE = null, geo = null, mesh = null, aPos = null, aRot = null, aCol = null;
  const list = [];
  const SHARD_VERT = VN.GLSL_VERT + `
attribute vec3 aPos;
attribute vec4 aRot;     // three angles and the size
attribute vec4 aCol;     // rgb, and 1 for glass
varying vec3 vCol;
varying float vKind;
void main() {
  float cx = cos(aRot.x), sx = sin(aRot.x), cy = cos(aRot.y), sy = sin(aRot.y), cz = cos(aRot.z), sz = sin(aRot.z);
  mat3 R = mat3(cy * cz, sx * sy * cz + cx * sz, -cx * sy * cz + sx * sz, -cy * sz, -sx * sy * sz + cx * cz, cx * sy * sz + sx * cz, sy, -sx * cy, cx * cy);
  vec3 p = aPos + R * (position * aRot.w);
  vWorld = p; vNormal = R * vec3(0.0, 0.0, 1.0); vCol = aCol.rgb; vKind = aCol.a;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;
  const SHARD_FRAG = VN.GLSL_FRAG + `
varying vec3 vCol;
varying float vKind;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal), v = normalize(cameraPosition - vWorld);
  if (dot(n, v) < 0.0) n = -n;
  vec3 light = vnHemi(n) + uSunColor * max(dot(n, uSunDir), 0.0) + vnLamps(vWorld) * 1.3 + vnPolice(vWorld) * 0.6;
  vec3 col = vCol * light;
  if (vKind > 0.5) {
    // glass: it flashes as it turns, and keeps a little of the sky
    float fl = pow(abs(dot(n, v)), 12.0);
    col = vCol * (light * 0.8 + 0.22) + (uAmbSky + vnLamps(vWorld) * 0.5 + vec3(0.9, 0.95, 1.0) * vnHead(vWorld)) * (0.30 + 2.8 * fl);
  }
  gl_FragColor = vec4(vnFog(col, vWorld), 1.0);
}
`;

  X.init = function (scene) {
    THREE = VN.THREE;
    geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.35, 0, 0.5, -0.35, 0, 0.05, 0.6, 0]), 3));
    aPos = new THREE.InstancedBufferAttribute(new Float32Array(X.N * 3), 3);
    aRot = new THREE.InstancedBufferAttribute(new Float32Array(X.N * 4), 4);
    aCol = new THREE.InstancedBufferAttribute(new Float32Array(X.N * 4), 4);
    aPos.setUsage(THREE.DynamicDrawUsage); aRot.setUsage(THREE.DynamicDrawUsage); aCol.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aPos', aPos); geo.setAttribute('aRot', aRot); geo.setAttribute('aCol', aCol); geo.instanceCount = 0;
    mesh = new THREE.Mesh(geo, VN.mat({ vert: SHARD_VERT, frag: SHARD_FRAG, side: THREE.DoubleSide }));
    mesh.frustumCulled = false; mesh.visible = false;
    scene.add(mesh);
  };

  X.spawn = function (x, y, z, vx, vy, vz, size, r, g, b, glass, life) {
    if (list.length >= X.N) return;
    list.push({ x, y, z, vx, vy, vz, rx: Math.random() * 6.28, ry: Math.random() * 6.28, rz: Math.random() * 6.28, wx: (Math.random() - 0.5) * 24, wy: (Math.random() - 0.5) * 24, wz: (Math.random() - 0.5) * 24,
      size, r, g, b, glass: glass ? 1 : 0, life, age: 0, rest: false });
  };

  X.update = function (dt) {
    if (!geo) return;
    const P = aPos.array, R = aRot.array, C = aCol.array, W = VN.world;
    let n = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      p.age += dt;
      if (p.age >= p.life) { list[i] = list[list.length - 1]; list.pop(); i--; continue; }
      if (!p.rest) {
        p.vy -= 19 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        p.rx += p.wx * dt; p.ry += p.wy * dt; p.rz += p.wz * dt;
        const gy = (p.x < -517 || p.x > 522 || Math.abs(p.z) > 522) ? W.sandHeight(p.x, p.z) + 0.02 : 0.025;      // the beach slopes away
        if (p.y < gy && p.vy < 0) {
          p.y = gy;
          if (p.vy > -1.6) { p.rest = true; p.rx = -Math.PI / 2; p.rz = 0; p.vx = p.vy = p.vz = 0; }      // it lies flat on the road
          else { p.vy = -p.vy * 0.36; p.vx *= 0.6; p.vz *= 0.6; p.wx *= 0.5; p.wy *= 0.5; p.wz *= 0.5; }
        }
      }
      P[n * 3] = p.x; P[n * 3 + 1] = p.y; P[n * 3 + 2] = p.z;
      R[n * 4] = p.rx; R[n * 4 + 1] = p.ry; R[n * 4 + 2] = p.rz; R[n * 4 + 3] = p.size * VN.clamp((p.life - p.age) / 0.8, 0, 1);
      C[n * 4] = p.r; C[n * 4 + 1] = p.g; C[n * 4 + 2] = p.b; C[n * 4 + 3] = p.glass;
      n++;
    }
    geo.instanceCount = n; mesh.visible = n > 0;
    if (n > 0) { aPos.needsUpdate = true; aRot.needsUpdate = true; aCol.needsUpdate = true; }
  };
  X.clear = function () { list.length = 0; if (geo) { geo.instanceCount = 0; mesh.visible = false; } };
  X.count = function () { return list.length; };

  function paint(c) {
    const p = c.color || (c.mat && c.mat.uniforms.uPaint.value);
    return !p ? [0.2, 0.2, 0.2] : (p.r === undefined ? p : [p.r, p.g, p.b]);
  }
  // Flakes of paint and bits of trim from the panels of two cars (or one car twice).
  function chips(x, z, vx, vz, vn, pa, pb, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = 1.5 + Math.random() * (2 + vn * 0.35), p = i & 1 ? pa : pb, k = i % 3 === 0 ? 0.08 : 0.7;
      X.spawn(x + (Math.random() - 0.5) * 0.7, 0.4 + Math.random() * 0.5, z + (Math.random() - 0.5) * 0.7, vx * 0.5 + Math.cos(a) * s, 1.5 + Math.random() * (2 + vn * 0.2), vz * 0.5 + Math.sin(a) * s,
        0.09 + Math.random() * 0.14, p[0] * k, p[1] * k, p[2] * k, 0, 7 + Math.random() * 4);
    }
  }
  function glassBits(x, z, vx, vz, vn, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = 2 + Math.random() * (2.5 + vn * 0.3);
      X.spawn(x + (Math.random() - 0.5) * 0.5, 0.55 + Math.random() * 0.3, z + (Math.random() - 0.5) * 0.5, vx * 0.6 + Math.cos(a) * s, 1 + Math.random() * (2.5 + vn * 0.15), vz * 0.6 + Math.sin(a) * s,
        0.05 + Math.random() * 0.07, 0.78, 0.90, 1.0, 1, 6 + Math.random() * 4);
    }
  }

  // Bigger pieces of trim and bumper: a few dark shards that skitter across the road.
  function debris(x, z, vx, vz, vn) {
    const n = Math.min(6, 2 + (vn * 0.16 | 0));
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283, s = 2.5 + Math.random() * (2.5 + vn * 0.3), k = 0.05 + Math.random() * 0.08;
      X.spawn(x + (Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.6, vx * 0.55 + Math.cos(a) * s, 2 + Math.random() * (2.5 + vn * 0.15), vz * 0.55 + Math.sin(a) * s,
        0.18 + Math.random() * 0.16, k, k, k * 1.1, 0, 9 + Math.random() * 4);
    }
  }

  // Two cars meeting at (x, z) with closing speed vn, sliding past each other at vt. (nx, nz) points from the second
  // car to the first. Sparks, debris, glass when a lamp gave way, and the sound, scaled by how far away it is.
  X.fx = function (x, z, nx, nz, vn, vt, A, B, glass) {
    const v = VN.view, dist = v ? Math.hypot(x - v.x, z - v.z) : 0;
    if (dist > 150) return;
    const vx = (A.vx + B.vx) * 0.5, vz = (A.vz + B.vz) * 0.5;
    VN.fx.spray(x, 0.55, z, vx, vz, Math.min(46, 8 + vn * 2 | 0), 4 + vn * 0.42);
    if (vn > 4.5) chips(x, z, vx, vz, vn, paint(A), paint(B), Math.min(22, 5 + (vn - 4.5) * 1.1 | 0));
    if (vn > 7) debris(x, z, vx, vz, vn);
    if (glass || vn > 13) glassBits(x, z, vx, vz, vn, glass ? 20 + (vn * 0.9 | 0) : 10);
    if (VN.audio.crunch) VN.audio.crunch(vn, vt, dist, !!glass);
  };
  // A car that ran into a wall or a pole at (x, z); (nx, nz) is the wall's normal.
  X.wall = function (c, x, z, nx, nz, vn) {
    const vt = Math.sqrt(Math.max(0, c.vx * c.vx + c.vz * c.vz - Math.pow(c.vx * nx + c.vz * nz, 2)));
    VN.fx.spray(x, 0.55, z, c.vx, c.vz, Math.min(46, 8 + vn * 2 | 0), 4 + vn * 0.42);
    if (vn > 6) chips(x, z, c.vx, c.vz, vn, paint(c), paint(c), Math.min(20, 5 + (vn - 6) * 1.0 | 0));
    if (vn > 9) debris(x, z, c.vx, c.vz, vn);
    if (VN.audio.crunch) VN.audio.crunch(vn, vt, 0, false);
  };
})(window.VN = window.VN || {});
