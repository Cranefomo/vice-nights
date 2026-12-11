(function (VN) {
  'use strict';
  const C = VN.CFG, W = VN.world, N = C.N;
  const TYPES = ['sedan', 'sedan', 'hatch', 'hatch', 'coupe', 'coupe', 'wagon', 'convertible', 'pickup', 'van', 'taxi', 'bus'];
  const PAINTS = ['#19b3a6', '#e23d8e', '#f08a5d', '#f1e6c8', '#8fd6b4', '#f2f2ee', '#16181d', '#7c1f2c', '#1d3163', '#aab2bb', '#f0bf2c', '#c5222b', '#6a45a8', '#6fb2e4', '#e5762a', '#1f5f4c'].map(VN.hex);     // 80s colours: teal, hot pink, coral, cream, mint, white, black, burgundy, navy, silver, yellow, red, purple, sky blue, orange, dark green
  const TAXI = VN.hex('#f7c61b'), BUS = ['#f1ead9', '#7fd6cd', '#f6a183', '#bfa6e6', '#f3d27c'].map(VN.hex);     // pastel liveries
  const occ = new Array(N * N).fill(null), occT = new Float32Array(N * N);
  const _hit = { hit: false, x: 0, z: 0, nx: 0, nz: 0, depth: 0 };
  const T = VN.traffic = { cars: [], scene: null, spawnTimer: 0 };
  const crossHW = (axis, i) => (axis === 0 ? C.ROAD_HW : VN.aveHW(i));
  // lane centres from the road centre line, per road
  const lanes = (axis, idx) => (axis === 0 && idx === 0 ? C.LANES_HWY : (axis === 0 && idx === C.BLVD ? C.LANES_BLVD : C.LANES_STREET));

  function release(c) { if (occ[c.to] === c) occ[c.to] = null; }

  function planTurn(c) {
    const b = c.to, bi = b % N, bj = (b / N) | 0, opts = [];
    if (bi > 0) opts.push(b - 1); if (bi < N - 1) opts.push(b + 1); if (bj > 0) opts.push(b - N); if (bj < N - 1) opts.push(b + N);
    let n = opts[Math.floor(Math.random() * opts.length)];
    if (Math.random() < 0.35) { const s = c.dx !== 0 ? (c.dx > 0 ? b + 1 : b - 1) : (c.dz > 0 ? b + N : b - N); if (opts.indexOf(s) >= 0) n = s; }
    const ni = n % N, nj = (n / N) | 0;
    const dx1 = Math.sign(VN.roadX(ni) - VN.roadX(bi)), dz1 = Math.sign(VN.roadZ(nj) - VN.roadZ(bj));
    const axis1 = dx1 !== 0 ? 1 : 0, ls = lanes(axis1, axis1 === 0 ? bi : bj);
    const li = Math.min(c.laneIdx, ls.length - 1), off = ls[li], e = crossHW(axis1, bi) + 1.5;
    const ex = VN.roadX(bi) - c.dx * c.e1 + c.rx, ez = VN.roadZ(bj) - c.dz * c.e1 + c.rz;
    const xx = VN.roadX(bi) + dx1 * e - dz1 * off, xz = VN.roadZ(bj) + dz1 * e + dx1 * off;
    const straight = dx1 === c.dx && dz1 === c.dz;
    c.next = n; c.nextLane = li;
    c.turnSpeed = straight ? c.cruise : ((dx1 * -c.dz + dz1 * c.dx) > 0 ? 5.5 : 8.5);
    c.path = [ex, ez];
    if (straight) c.path.push(xx, xz);
    else {
      const qx = c.dx !== 0 ? ex : xx, qz = c.dx !== 0 ? xz : ez, STEPS = 8;
      for (let k = 1; k <= STEPS; k++) {
        const t = k / STEPS, u = 1 - t;
        c.path.push(u * u * ex + 2 * u * t * qx + t * t * xx, u * u * ez + 2 * u * t * qz + t * t * xz);
      }
    }
    c.pathLen = [0];
    for (let k = 2; k < c.path.length; k += 2) c.pathLen.push(c.pathLen[c.pathLen.length - 1] + Math.hypot(c.path[k] - c.path[k - 2], c.path[k + 1] - c.path[k - 1]));
    c.turnLen = c.pathLen[c.pathLen.length - 1];
  }

  // Places the car on the directed leg a -> b, lane laneIdx, at distance s from the start of the leg.
  function setupLeg(c, a, b, laneIdx, s) {
    const ai = a % N, aj = (a / N) | 0, bi = b % N, bj = (b / N) | 0;
    const dx = Math.sign(VN.roadX(bi) - VN.roadX(ai)), dz = Math.sign(VN.roadZ(bj) - VN.roadZ(aj));
    c.from = a; c.to = b; c.dx = dx; c.dz = dz; c.axis = dx !== 0 ? 1 : 0;
    const ls = lanes(c.axis, c.axis === 0 ? ai : aj);
    c.laneIdx = Math.min(laneIdx, ls.length - 1);
    const off = ls[c.laneIdx];
    c.rx = -dz * off; c.rz = dx * off;                       // right-hand side of the centre line
    c.e0 = crossHW(c.axis, ai) + 1.5; c.e1 = crossHW(c.axis, bi) + 1.5;
    c.legLen = C.BLOCK - c.e0 - c.e1;
    c.s = s; c.phase = 'leg';
    c.x = VN.roadX(ai) + dx * (c.e0 + s) + c.rx;
    c.z = VN.roadZ(aj) + dz * (c.e0 + s) + c.rz;
    c.heading = Math.atan2(dx, dz);
    c.cruise = c.axis === 0 && ai === 0 ? c.hwySpeed : c.citySpeed;
    planTurn(c);
  }

  function followLimit(c, player, police) {
    let lim = 99;
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading), half = c.spec.len * 0.5;
    // Look further ahead the faster the car goes, and allow only the speed it can still stop from.
    const range = 24 + c.speed * 2.6;
    const check = (o, pad) => {
      const dx = o.x - c.x, dz = o.z - c.z, along = dx * fx + dz * fz;
      if (along < 0.5 || along > range) return;
      if (Math.abs(dx * fz - dz * fx) > 1.9 + pad) return;
      const v = Math.sqrt(11.0 * Math.max(0, along - half - o.spec.len * 0.5 - 2.4));
      if (v < lim) lim = v;
    };
    const cars = T.cars;
    for (let i = 0; i < cars.length; i++) if (cars[i] !== c) check(cars[i], 0);
    if (player) check(player, 0.3);
    if (police) for (let i = 0; i < police.length; i++) check(police[i], 0.3);
    return lim;
  }

  function updateRail(c, dt, time, player, police) {
    let target;
    if (c.phase === 'leg') {
      const remain = c.legLen - c.s, b = c.to, bi = b % N, bj = (b / N) | 0;
      const sig = VN.signal(c.axis, VN.nodePhase(bi, bj), time);
      const holder = occ[b];
      const canGo = sig === 2 || (sig === 1 && remain < 3 && c.speed > 5);
      const free = !holder || holder === c || (holder.mode === 'rail' && holder.from === c.from && holder.to === c.to);
      let lim = Math.sqrt(c.turnSpeed * c.turnSpeed + 2 * 2.6 * Math.max(0, remain));
      if (!(canGo && free)) lim = Math.min(lim, Math.sqrt(2 * 3.2 * Math.max(0, remain - 0.4)));
      target = Math.min(c.cruise, lim, followLimit(c, player, police));
      c.s += c.speed * dt;
      if (c.s >= c.legLen) {
        if (canGo && free) { c.phase = 'turn'; c.turnS = 0; c.pathI = 0; occ[b] = c; occT[b] = time; }
        else { c.s = c.legLen - 0.02; c.speed = 0; }
      }
      const ai = c.from % N, aj = (c.from / N) | 0;
      c.x = VN.roadX(ai) + c.dx * (c.e0 + c.s) + c.rx;
      c.z = VN.roadZ(aj) + c.dz * (c.e0 + c.s) + c.rz;
      c.heading = Math.atan2(c.dx, c.dz);
    } else {
      target = Math.min(c.turnSpeed, followLimit(c, player, police));
      c.turnS += c.speed * dt;
      if (c.turnS >= c.turnLen) {
        release(c);
        setupLeg(c, c.to, c.next, c.nextLane, 0);
      } else {
        let k = c.pathI;
        while (k < c.pathLen.length - 2 && c.pathLen[k + 1] < c.turnS) k++;
        c.pathI = k;
        const t = (c.turnS - c.pathLen[k]) / Math.max(1e-5, c.pathLen[k + 1] - c.pathLen[k]);
        const x0 = c.path[k * 2], z0 = c.path[k * 2 + 1], x1 = c.path[k * 2 + 2], z1 = c.path[k * 2 + 3];
        c.x = x0 + (x1 - x0) * t; c.z = z0 + (z1 - z0) * t;
        c.heading += VN.angleDiff(Math.atan2(x1 - x0, z1 - z0), c.heading) * Math.min(1, dt * 10);
      }
    }
    const dv = target - c.speed;
    c.speed += VN.clamp(dv, -9.5 * dt, (c.speed < 6 ? 3.2 : 2.2) * dt);
    c.brake = dv < -0.6 ? 1 : 0;
    c.vx = Math.sin(c.heading) * c.speed; c.vz = Math.cos(c.heading) * c.speed;
    c.wheelSpin += c.speed * dt / c.spec.wheelR;
  }

  // A car that has been hit slides freely, bounces off buildings, then becomes a wreck.
  function updateLoose(c, dt) {
    VN.carVis.tilt(c, dt);                      // the body rocks on its springs after the hit
    // a car that was knocked loose runs into the next one
    for (let k = 0; k < T.cars.length; k++) {
      const o = T.cars[k];
      if (o !== c && Math.abs(o.x - c.x) <= 12 && Math.abs(o.z - c.z) <= 12) VN.collideCars(c, o);
    }
    const sp = Math.hypot(c.vx, c.vz);
    if (sp > 0.01) {
      const dec = Math.min(sp, (4.5 + sp * 0.9) * dt);
      c.vx -= c.vx / sp * dec; c.vz -= c.vz / sp * dec;
    }
    c.x += c.vx * dt; c.z += c.vz * dt;
    c.heading += c.w * dt; c.w *= Math.exp(-2.2 * dt);
    const sn = Math.sin(c.heading), cs = Math.cos(c.heading), circ = c.spec.circles;
    for (let k = 0; k < circ.length; k++) {
      const cx = c.x + sn * circ[k], cz = c.z + cs * circ[k];
      if (!W.collideCircle(cx, cz, c.spec.cr, _hit)) continue;
      c.x += _hit.x - cx; c.z += _hit.z - cz;
      const vn = c.vx * _hit.nx + c.vz * _hit.nz;
      if (vn < 0) { c.vx -= 1.3 * vn * _hit.nx; c.vz -= 1.3 * vn * _hit.nz; c.w *= 0.6; }
    }
    c.speed = sp * (c.vx * sn + c.vz * cs >= 0 ? 1 : -1);
    c.wheelSpin += c.speed * dt / c.spec.wheelR;
    c.brake = 1;
    c.looseT += dt;
    if (sp < 0.5 && c.looseT > 0.8) { c.mode = 'wreck'; c.wreckT = 0; c.hazard = 1; c.vx = c.vz = 0; c.w = 0; c.speed = 0; }
  }

  function removeCar(c) {
    release(c);
    T.scene.remove(c.mesh);
    c.mat.dispose();
    const i = T.cars.indexOf(c);
    if (i >= 0) T.cars.splice(i, 1);
  }

  function makeCar() {
    const type = TYPES[Math.floor(Math.random() * TYPES.length)];
    const paint = type === 'taxi' ? TAXI : (type === 'bus' ? BUS[Math.floor(Math.random() * BUS.length)] : PAINTS[Math.floor(Math.random() * PAINTS.length)]);
    const c = VN.carVis.make(type, paint);
    if (type === 'bus') c.route = Math.floor(Math.random() * 8);          // which destination the display shows
    c.mode = 'rail'; c.speed = 0; c.vx = 0; c.vz = 0; c.w = 0; c.mass = VN.damage ? VN.damage.mass(type) : (type === 'bus' ? 4.5 : 1.2);
    c.citySpeed = 9 + Math.random() * 5; c.hwySpeed = 21 + Math.random() * 7;
    c.lastHit = -99; c.looseT = 0; c.wreckT = 0; c.smokeT = 0; c.brake = 0; c.hazard = 0; c.siren = 0;
    c.onKnock = () => release(c);
    T.scene.add(c.mesh);
    return c;
  }

  function trySpawn(initial, player) {
    // Sample the leg's start node near the player (a little ahead at speed), so most attempts land in
    // the ring the spawn rules allow instead of anywhere on the map.
    const ps = Math.hypot(player.vx, player.vz), far = initial ? 270 : 300 + Math.min(280, ps * 4.5), R = far, p1 = ps || 1;
    const shift = initial ? 0 : Math.min(150, ps * 2.5);
    const cx = player.x + player.vx / p1 * shift, cz = player.z + player.vz / p1 * shift;
    const i = VN.clamp(Math.round((cx + C.HALF) / C.BLOCK) + Math.round((Math.random() * 2 - 1) * R / C.BLOCK), 0, N - 1);
    const j = VN.clamp(Math.round((cz + C.HALF) / C.BLOCK) + Math.round((Math.random() * 2 - 1) * R / C.BLOCK), 0, N - 1);
    const a = j * N + i, nb = [];
    if (i > 0) nb.push(a - 1); if (i < N - 1) nb.push(a + 1); if (j > 0) nb.push(a - N); if (j < N - 1) nb.push(a + N);
    const b = nb[Math.floor(Math.random() * nb.length)], tmp = { hwySpeed: 0, citySpeed: 0 };
    const li = Math.floor(Math.random() * lanes(b % N === i ? 0 : 1, b % N === i ? i : j).length);
    setupLeg(tmp, a, b, li, 0);
    const s = Math.random() * tmp.legLen * 0.92;
    const x = VN.roadX(i) + tmp.dx * (tmp.e0 + s) + tmp.rx, z = VN.roadZ(j) + tmp.dz * (tmp.e0 + s) + tmp.rz;
    const d = Math.hypot(x - player.x, z - player.z);
    if (!(d >= (initial ? 30 : 125) && d <= far)) return false;       // also rejects NaN
    const v = VN.view;
    if (v && !initial) {
      const cx = x - v.x, cz = z - v.z, cd = Math.hypot(cx, cz);
      if (cd < 240 && (cx * v.fx + cz * v.fz) / cd > 0.25) return false;
    }
    for (const o of T.cars) if (Math.hypot(o.x - x, o.z - z) < 17) return false;
    const c = makeCar();
    setupLeg(c, a, b, li, s);
    c.speed = c.cruise * 0.9;
    T.cars.push(c);
    return true;
  }

  T.init = function (scene) { T.scene = scene; };

  // Takes over a parked car that has been knocked loose: it gets its own mesh and slides like any wreck.
  T.adopt = function (c) {
    const m = VN.carVis.make(c.type, c.color);
    c.mesh = m.mesh; c.mat = m.mat; c.top = m.top; c.roll = 0; c.pitch = 0; c.steerVis = 0; c.lights = 0; c.brake = 0; c.siren = 0; c.hazard = 0;
    c.mode = 'loose'; c.looseT = 0; c.wreckT = 0; c.smokeT = 0; c.lastHit = -99; c.onKnock = null;
    T.scene.add(c.mesh); T.cars.push(c);
  };

  T.populate = function (player) {
    for (let k = 0; k < 400 && T.cars.length < C.MAX_TRAFFIC; k++) trySpawn(true, player);
  };

  T.clear = function () { while (T.cars.length) removeCar(T.cars[0]); occ.fill(null); };

  // Removes traffic close to a point (used when the player is respawned).
  T.clearNear = function (x, z, r) {
    for (let k = T.cars.length - 1; k >= 0; k--) { const c = T.cars[k]; if (Math.hypot(c.x - x, c.z - z) < r) removeCar(c); }
  };

  // Collides a physics car (player or police) with all traffic. Returns the strongest impact speed.
  T.collideWith = function (A, onHit) {
    let best = 0;
    const cars = T.cars;
    for (let k = 0; k < cars.length; k++) {
      const c = cars[k];
      if (!(Math.abs(c.x - A.x) <= 12 && Math.abs(c.z - A.z) <= 12)) continue;   // also rejects NaN
      const ox = c.x - A.x, oz = c.z - A.z;             // offset before the contact pushes the cars apart
      const imp = VN.collideCars(A, c);
      if (imp > 0) { if (onHit) onHit(c, imp, ox, oz); if (imp > best) best = imp; }
    }
    return best;
  };

  T.update = function (dt, time, player, police, night) {
    const cars = T.cars, lights = VN.sky.lamp > 0.45 ? 1 : 0, ps2 = player.vx * player.vx + player.vz * player.vz;
    let rail = 0;
    for (let k = cars.length - 1; k >= 0; k--) {
      const c = cars[k];
      const d = Math.hypot(c.x - player.x, c.z - player.z);
      if (c.mode === 'rail') {
        // drop cars left far behind; cars far ahead stay until the player has passed them
        const ahead = ps2 > 1 && (c.x - player.x) * player.vx + (c.z - player.z) * player.vz > 0;
        if (d > 330 && (!ahead || d > 620)) { removeCar(c); continue; }
        rail++;
        updateRail(c, dt, time, player, police);
      } else if (c.mode === 'loose') {
        updateLoose(c, dt);
      } else {
        c.wreckT += dt;
        if (c.wreckT < 9) {
          c.smokeT -= dt;
          if (c.smokeT <= 0) {
            c.smokeT = 0.12;
            VN.fx.smoke(c.x + Math.sin(c.heading) * 1.2, 1.0, c.z + Math.cos(c.heading) * 1.2, (Math.random() - 0.5) * 0.8, 1.6 + Math.random(), (Math.random() - 0.5) * 0.8, 0.6, 1.1, 1.6, 0.22, 0.5);
          }
        }
        if (c.wreckT > 14 && (d > 75 || c.wreckT > 45) || d > 220) removeCar(c);
      }
      c.lights = lights;
    }
    // stale reservations (e.g. a wreck left sitting in the box)
    for (let k = 0; k < occ.length; k++) if (occ[k] && time - occT[k] > 14) occ[k] = null;
    T.spawnTimer -= dt;
    if (rail < C.MAX_TRAFFIC && cars.length < C.MAX_TRAFFIC + 10 && T.spawnTimer <= 0) { trySpawn(false, player); T.spawnTimer = 0.3; }
  };
})(window.VN = window.VN || {});
