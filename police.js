(function (VN) {
  'use strict';
  const C = VN.CFG, W = VN.world, N = C.N;
  const BLACK = VN.hex('#0e0e12');
  // Box slots around the player: [side, ahead] in metres, in the frame of the player's travel. The first three
  // sit right on the tail (the chase camera pulls back so they stay in view), then the flanks, then the front.
  // Box slots around the player: [side, ahead] in metres, in the frame of the player's travel. The tail row sits just
  // behind the car (the chase camera pulls back so it stays in view), then the flanks, then the front, then a second
  // row on the tail. The first four are the opening pack.
  const SLOTS = [[-1.5, -6.4], [1.5, -6.4], [-3.4, 0.6], [3.4, 0.6], [-3.0, 6.4], [3.0, 6.4], [0, 9.8], [-1.5, -12.4], [1.5, -12.4]];
  const SLOT_BIAS = [0, 0, 2, 2, 4, 4, 5, 6, 6];
  // Opening formation: four units right behind the player, two rows of two.
  const FORM = [[-1.5, -6.4], [1.5, -6.4], [-1.5, -12.4], [1.5, -12.4]];
  // The chase pack at each wanted level: patrol sedans, the heavy SUV unit and the unmarked chase car.
  // 3 stars: 4 cars (2 patrol, 1 SUV, 1 unmarked) - 4 stars: 6 (3 patrol, 2 SUV, 1 unmarked)
  // 5 stars: 8 (4 patrol, 2 SUV, 2 unmarked). The roadblocks and the spike strips are extra.
  const MIX = [null,
    { police: 1, unmarked: 1 },
    { police: 2, unmarked: 1 },
    { police: 2, police_suv: 1, unmarked: 1 },
    { police: 3, police_suv: 2, unmarked: 1 },
    { police: 4, police_suv: 2, unmarked: 2 }];
  const MAX_ACTIVE = 12;         // every police car on the road at once, the roadblocks included
  const SPIKE_TIME = 6;          // seconds of burst tyres after a strip
  const SPIKE_MUL = 0.62;        // the top speed left with a flat
  const SPIKE_GAP = 4.2;         // the gap left at one kerb: the way past for the units
  const TIP_TIME = 4;      // seconds out of sight during which the radio still passes on where the car was
  const HELI_SPEED = 68, HELI_SIGHT = 100, HEAT_TIME = 40, HELI_LOW = 12.5, HELI_HIGH = 52, HELI_SCALE = 1.4, BEAM_R = 4.0;
  const P = VN.police = {
    cars: [], wanted: 0, unseen: 0, seen: false, lastKnown: { x: 0, z: 0 }, fresh: false, spawnTimer: 0,
    nextFlank: 1, spike: null, spikeT: 0, spikeAge: 0, spikeGrip: 0, spikeTimer: 14,
    bustT: 0, heat: 0, intro: false, hold: false, time: 0, blockTimer: 0, block: null, slotTimer: 0, contactX: 0, contactZ: 0, spins: 0,
    histT: 0, hx0: 0, hz0: 0, hx1: 0, hz1: 0, hx2: 0, hz2: 0, tipT: 2.5, fixT: 0, lastFix: 0,
    accel: 0, psPrev: 0, lastHit: -99,
    heli: { active: false, state: 'off', x: 0, y: 70, z: 0, vx: 0, vz: 0, yaw: 0, roll: 0, pitch: 0, sx: 0, sz: 0, sees: false, t: 0, road: 0, dx: 0, dz: 1, dT: 0, ox: 0, oz: 0, blindT: 0, crab: 0, face: false, fwd: 0 },
    scene: null, dist: new Int16Array(N * N), bfsTimer: 0, onChange: null, onClear: null, onBust: null, onDrop: null, onRoadblock: null, onStrip: null, onSpike: null
  };
  // The player's recent path: units behind it follow the road it actually took instead of cutting corners.
  const TRAIL_N = 110, TRAIL_STEP = 1.5, K_SIDE = 0.75, K_HEAD = 1.1;
  const trail = { x: new Float64Array(TRAIL_N), z: new Float64Array(TRAIL_N) };
  const tr = { arc: 0, side: 0, dist: 0, hx: 0, hz: 1, qx: 0, qz: 0, corner: 999, bend: 0, len: 0, cx: 0, cz: 0, back: 999 };
  let unitSeq = 0;
  // The dispatcher's radio: a short history of where the car has been, for the position passed on when nobody has eyes on it.
  const FIX_N = 12, fixX = new Float64Array(FIX_N), fixZ = new Float64Array(FIX_N);
  let fixI = 0;
  function trailReset(player) {
    const fx = Math.sin(player.heading), fz = Math.cos(player.heading);
    for (let i = 0; i < TRAIL_N; i++) { trail.x[i] = player.x - fx * i * TRAIL_STEP; trail.z[i] = player.z - fz * i * TRAIL_STEP; }
  }
  function trailPush(player) {
    const X = trail.x, Z = trail.z, dx = player.x - X[1], dz = player.z - Z[1];      // point 1 is the last one committed
    if (dx * dx + dz * dz < TRAIL_STEP * TRAIL_STEP) { X[0] = player.x; Z[0] = player.z; return; }
    X.copyWithin(1, 0, TRAIL_N - 1); Z.copyWithin(1, 0, TRAIL_N - 1);
    X[0] = player.x; Z[0] = player.z;
  }
  // Where a point sits on the trail: metres behind the player, signed offset to the right of the path,
  // and the direction of the path a few metres further on.
  function trailLocate(px, pz, fx, fz) {
    const X = trail.x, Z = trail.z;
    let best = 1e18, bi = 0, bacc = 0, acc = 0, bu = 0;
    for (let i = 0; i < TRAIL_N - 1; i++) {
      const ex = X[i] - X[i + 1], ez = Z[i] - Z[i + 1], l2 = ex * ex + ez * ez, len = Math.sqrt(l2);
      let u = l2 > 1e-9 ? ((px - X[i + 1]) * ex + (pz - Z[i + 1]) * ez) / l2 : 0;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const qx = X[i + 1] + ex * u - px, qz = Z[i + 1] + ez * u - pz, d2 = qx * qx + qz * qz;
      if (d2 < best) { best = d2; bi = i; bacc = acc + len * u; bu = u; }
      acc += len;
    }
    const ex = X[bi] - X[bi + 1], ez = Z[bi] - Z[bi + 1], l = Math.hypot(ex, ez) || 1, tx = ex / l, tz = ez / l;
    tr.len = acc;
    tr.arc = bacc; tr.dist = Math.sqrt(best);
    tr.qx = X[bi + 1] + ex * bu; tr.qz = Z[bi + 1] + ez * bu;
    tr.side = (px - X[bi + 1]) * -tz + (pz - Z[bi + 1]) * tx;
    // metres along the path to the next real bend: a net change of heading, so weaving and lane changes do not count
    let corner = 999, bend = 0, far = 0, found = false, cpx = 0, cpz = 0, ci = -1;
    const ox = X[bi + 1], oz = Z[bi + 1];
    for (let i = bi; i >= 0; i--) {
      far += Math.hypot(X[i] - X[i + 1], Z[i] - Z[i + 1]);
      if (i !== bi && (bi - i) % 4 !== 0) continue;                 // one chord every 6 m
      const cx = X[i] - ox, cz = Z[i] - oz, a = Math.abs(Math.atan2(cx * tz - cz * tx, cx * tx + cz * tz));
      if (found) { if (a > bend) bend = a; break; }
      if (a > 0.35) { corner = far; bend = a; found = true; cpx = X[i]; cpz = Z[i]; ci = i; }
      if (far > 100) break;
    }
    tr.corner = corner; tr.bend = bend;
    // the corner the car has just taken: the point where its path changed direction by more than half a radian
    let nci = -1, ncpx = 0, ncpz = 0;
    const h0x = X[0] - X[1], h0z = Z[0] - Z[1];
    for (let i = 4; i < TRAIL_N - 1; i += 4) {
      const dx = X[i] - X[i + 1], dz = Z[i] - Z[i + 1], l = Math.hypot(dx, dz);
      if (l < 0.2) continue;
      const a = Math.atan2(h0x * dz - h0z * dx, h0x * dx + h0z * dz);
      if (Math.abs(a) > 0.5) { nci = i; ncpx = X[i]; ncpz = Z[i]; break; }
    }
    // how far back the car has gone since that corner: the units behind it can cut it
    let back = 999;
    if (nci >= 0) { back = 0; for (let i = 0; i < nci; i++) back += Math.hypot(X[i] - X[i + 1], Z[i] - Z[i + 1]); }
    tr.cx = ncpx; tr.cz = ncpz; tr.back = back;
    const j = Math.max(0, bi - 4), k = Math.max(0, j - 1), m = j + 2;
    let hx = X[k] - X[m], hz = Z[k] - Z[m];
    if (j === 0 || hx * hx + hz * hz < 1e-6) { hx = fx; hz = fz; }
    const hl = Math.hypot(hx, hz) || 1;
    tr.hx = hx / hl; tr.hz = hz / hl;
    return tr;
  }
  // True when a unit is in front of the camera.
  function inShot(p) {
    const v = VN.view;
    if (!v) return true;
    const dx = p.x - v.x, dz = p.z - v.z, d = Math.hypot(dx, dz) || 1;
    return d < 30 || (d < 170 && (dx * v.fx + dz * v.fz) / d > 0.4);
  }
  let THREE = null, heliGroup = null, heliRotor = null, heliTail = null, heliFl = null, _down = null, _v = null, curUnit = null, curSpeed = 0, curVx = 0, curVz = 0;
  // The Blender-made helicopter (assets/helicopter.glb), swapped in by models.js; the procedural one stays as the fallback.
  let heliModel = null, heliParts = null, heliFan = null, heliDisc = null, heliBeam = null, heliLights = null, heliLens = null, _lens = null, _m4 = null;
  let heliSpin = 0, heliBeamI = 0, heliUseModel = false;

  // ------------------------------------------------------------------ route finding over the street grid
  function bfs(goal) {
    const d = P.dist, q = [goal];
    d.fill(999); d[goal] = 0;
    for (let h = 0; h < q.length; h++) {
      const n = q[h], i = n % N, j = (n / N) | 0, nd = d[n] + 1;
      if (i > 0 && d[n - 1] > nd) { d[n - 1] = nd; q.push(n - 1); }
      if (i < N - 1 && d[n + 1] > nd) { d[n + 1] = nd; q.push(n + 1); }
      if (j > 0 && d[n - N] > nd) { d[n - N] = nd; q.push(n - N); }
      if (j < N - 1 && d[n + N] > nd) { d[n + N] = nd; q.push(n + N); }
    }
  }
  function bestNeighbour(node, px, pz, hx, hz) {
    const i = node % N, j = (node / N) | 0, d = P.dist;
    let best = node, bd = d[node] + 0.5;
    const tryN = (n) => {
      if (d[n] > 900) return;
      const dx = VN.roadX(n % N) - px, dz = VN.roadZ((n / N) | 0) - pz, l = Math.hypot(dx, dz) || 1;
      const ahead = (dx * hx + dz * hz) / l > 0.2 ? 0 : 0.6;      // prefer roads that lie ahead of the car
      if (d[n] + ahead < bd) { bd = d[n] + ahead; best = n; }
    };
    if (i > 0) tryN(node - 1); if (i < N - 1) tryN(node + 1); if (j > 0) tryN(node - N); if (j < N - 1) tryN(node + N);
    return best;
  }

  // ------------------------------------------------------------------ units
  function remove(p) {
    P.scene.remove(p.mesh); p.mat.dispose();
    const i = P.cars.indexOf(p);
    if (i >= 0) P.cars.splice(i, 1);
  }
  // The three kinds of unit: the patrol sedan, the heavy SUV (the roadblocks and the boxing in) and the
  // unmarked chase car, which is quicker, has no light bar and hangs back out of sight to try a PIT.
  const UNITS = {
    police: { paint: BLACK, mass: 1.7, accel: 18, grip: 7.5, latAcc: 17, top: 1.00 },
    police_suv: { paint: BLACK, mass: 2.45, accel: 15, grip: 6.7, latAcc: 13.5, top: 0.97 },
    unmarked: { paint: VN.hex('#20242c'), mass: 1.45, accel: 20, grip: 8.2, latAcc: 18, top: 1.06 }
  };
  function makeUnit(x, z, heading, type) {
    type = UNITS[type] ? type : 'police';
    const U = UNITS[type];
    const c = VN.carVis.make(type, U.paint);
    c.x = x; c.z = z; c.heading = heading; c.vx = 0; c.vz = 0; c.w = 0; c.steer = 0; c.speed = 0;
    c.accel = U.accel; c.brakeDecel = 28; c.grip = U.grip; c.slip = 4.5; c.latAcc = U.latAcc; c.mass = U.mass; c.maxSpeed = 40;
    c.input = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    c.role = 'chase'; c.slot = -1; c.form = -1; c.sees = false; c.phase = c.mat.uniforms.uPhase.value;
    c.stuckT = 0; c.reverseT = 0; c.retireT = 0; c.lostT = 0; c.lastHit = -99; c.lastSpin = -99; c.spinT = 0; c.spinLeft = 0; c.blockT = 0; c.revSteer = 0;
    c.progT = 0; c.progD = 0; c.farT = 0; c.graceT = 6; c.stuckN = 0; c.stuckAge = 0; c.slotK = 1; c.wallT = 0;
    c.id = ++unitSeq; c.vslot = null; c.after = false;
    c.ramT = 0; c.ramCd = 2 + Math.random() * 3; c.ramSide = 1; c.leave = false; c.bx = 0; c.bz = 0; c.arm = false; c.armT = 0; c.av = 0;
    c.siren = 1; c.lights = 0; c.brake = 0; c.outT = 0; c.unit = 10 + (c.id * 7) % 90;      // the number painted on its doors
    c.type = type; c.topMul = U.top; c.flank = P.nextFlank; c.pitSide = P.nextFlank;
    c.pitCd = 4 + Math.random() * 5; c.pitT = 0; c.boxSlot = false; c.cutT = 0; c.cutX = 0; c.cutZ = 0;
    if (type === 'unmarked') c.siren = 0;                                                   // no light bar on an unmarked car
    P.scene.add(c.mesh); P.cars.push(c);
    return c;
  }
  // The kind of unit that is still missing from the pack, taken from the mix for the wanted level.
  function pickType() {
    const m = MIX[VN.clamp(P.wanted, 1, 5)] || MIX[3], have = { police: 0, police_suv: 0, unmarked: 0 };
    for (const u of P.cars) if (!u.leave && u.role !== 'block') have[u.type] = (have[u.type] || 0) + 1;
    const want = [];
    for (const k in m) if (have[k] < m[k]) want.push(k);
    if (!want.length) return 'police';                                   // the pack is full: a plain patrol car
    return want[(Math.random() * want.length) | 0];
  }
  function spawnUnit(player) {
    const v = VN.view, ps = Math.hypot(player.vx, player.vz);
    // the units come in from both sides: the next one is sent to the flank the pack is thinnest on
    const pfx = ps > 4 ? player.vx / ps : Math.sin(player.heading), pfz = ps > 4 ? player.vz / ps : Math.cos(player.heading);
    const prx = -pfz, prz = pfx;
    let best = -1, bestScore = -1e9;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const x = VN.roadX(i), z = VN.roadZ(j), dx = x - player.x, dz = z - player.z, d = Math.hypot(dx, dz);
        if (d < C.SIGHT_RANGE + 25 || Math.hypot(x - P.lastKnown.x, z - P.lastKnown.z) > 260) continue;   // out of sight of the car, and near enough to the last fix to be sent there
        if (v) { const cx = x - v.x, cz = z - v.z, cd = Math.hypot(cx, cz); if (cd < 230 && (cx * v.fx + cz * v.fz) / cd > 0.25) continue; }
        const ahead = ps > 4 ? (dx * player.vx + dz * player.vz) / (d * ps) : 0;
        // they close in from the side streets; once the car has been out of sight for a while they no longer appear ahead of it
        const side = dx * prx + dz * prz;
        const score = -Math.abs(d - 190) * 0.5 + ahead * (P.unseen > 3 ? -40 : 45) + Math.random() * 40 + (Math.sign(side) === P.nextFlank ? 30 : -16);
        if (score > bestScore) { bestScore = score; best = j * N + i; }
      }
    }
    if (best < 0) return false;
    const x = VN.roadX(best % N), z = VN.roadZ((best / N) | 0);
    for (const p of P.cars) if (Math.hypot(p.x - x, p.z - z) < 28) return false;
    const nb = bestNeighbour(best, x, z, player.x - x, player.z - z);
    const c = makeUnit(x, z, Math.atan2(VN.roadX(nb % N) - x, VN.roadZ((nb / N) | 0) - z), pickType());
    c.speed = 8; c.vx = Math.sin(c.heading) * 8; c.vz = Math.cos(c.heading) * 8;
    P.nextFlank = -P.nextFlank;
    return true;
  }
  // A unit that hits something hard loses control for a moment and spins out.
  function spin(p, time, why) {
    if (p.spinT > 0 || time - p.lastSpin < 2.5 || p.role === 'block') return;
    p.spinT = 1.3 + Math.random() * 0.6; p.lastSpin = time; p.outT = p.spinT + 2.0 + Math.random() * 1.6;      // and it is out of it for a few seconds after that
    p.spinLeft = (Math.random() < 0.5 ? -1 : 1) * Math.PI * 2;      // one full turn: it comes back round facing the way it was going
    p.role = 'chase'; p.slot = -1; p.vslot = null; p.reverseT = 0; p.stuckT = 0; p.arm = false;
    p.spinWhy = why || '';
    P.spins++;
  }

  // Hand the free units a box slot each, nearest first: tail, then flanks, then the front.
  const ramWait = () => (P.wanted >= 5 ? 2.6 + Math.random() * 3.2 : (P.wanted >= 4 ? 4.2 + Math.random() * 4.2 : 6 + Math.random() * 6));
  // A unit between two assignments holds a loose position: out on a flank or trailing the pack.
  function looseSlot(p) { const k = (p.id >> 1) % 3; return [(p.id & 1 ? 1 : -1) * (2.6 + 1.2 * (k & 1)), -(13 + 5 * k)]; }
  function assignSlots(player, fx, fz, rx, rz) {
    const units = [];
    for (const u of P.cars) if (!u.leave && (u.role === 'chase' || u.role === 'slot' || u.role === 'form')) units.push(u);
    units.sort((a, b) => Math.hypot(a.x - player.x, a.z - player.z) - Math.hypot(b.x - player.x, b.z - player.z));
    const used = [];
    for (const u of units) {
      const dx = u.x - player.x, dz = u.z - player.z, al = dx * fx + dz * fz, sd = dx * rx + dz * rz;
      let best = -1, bs = 1e9;
      for (let k = 0; k < SLOTS.length; k++) {
        if (used[k]) continue;
        const S = SLOTS[k];
        if (Math.abs(al - S[1]) > 13) continue;                        // too far along the road to take it yet
        let cost = Math.abs(sd - S[0]) + Math.abs(al - S[1]) * 0.35 + SLOT_BIAS[k];
        if (S[0] !== 0 && (sd > 0) !== (S[0] > 0)) cost += 2;         // cross to the other side only when that is clearly better
        if (u.slot === k) cost -= 1.5;                                 // stay put unless another slot is clearly better
        if (u.after && (k === 2 || k === 3) && S[0] * sd > 0) cost -= 2.5;   // just rammed: hold the flank
        if (u.arm && ((k === 2 && u.ramSide < 0) || (k === 3 && u.ramSide > 0))) cost -= 8;   // about to ram: pull up alongside on its own side
        if (cost < bs) { bs = cost; best = k; }
      }
      if (best >= 0 && bs < 16) {
        used[best] = true; u.slot = best; u.role = 'slot'; u.vslot = null; u.after = false;
        u.boxSlot = best >= 4; u.boxSide = (best === 2 || best === 3);       // in front of the car, or beside it
      }
      else { u.slot = -1; if (u.role !== 'form') u.role = 'chase'; if (!u.vslot) u.vslot = looseSlot(u); }
    }
  }
  // ------------------------------------------------------------------ driving
  // Lane offset from the road centre line for a unit travelling along it (right-hand side).
  const laneOff = (axis, idx) => (axis === 0 ? (idx === 0 || idx === C.BLVD ? 5.6 : 3.4) : 3.4);
  const V_TURN = 11, A_BRAKE = 20;                 // speed for a junction turn, comfortable braking
  const _pp = { x: 0, z: 0 }, _gr = { tx: 0, tz: 0, v: 0 };
  // A point on the path the player drove: `arc` metres behind the car (negative = ahead of it, along its velocity),
  // `side` metres to the right of the path there.
  function pathPoint(player, fx, fz, arc, side) {
    if (arc <= 0) { _pp.x = player.x - fx * arc - fz * side; _pp.z = player.z - fz * arc + fx * side; return _pp; }
    const f = Math.min(arc / TRAIL_STEP, TRAIL_N - 1.001), i = f | 0, u = f - i;
    const X = trail.x, Z = trail.z, ax = X[i], az = Z[i], bx = X[i + 1], bz = Z[i + 1], l = Math.hypot(ax - bx, az - bz);
    if (l < 1e-4) { _pp.x = ax - fz * side; _pp.z = az + fx * side; return _pp; }
    const tx = (ax - bx) / l, tz = (az - bz) / l;
    _pp.x = ax + (bx - ax) * u - tz * side; _pp.z = az + (bz - az) * u + tx * side;
    return _pp;
  }
  // A point on the pavement moved onto the nearest road, just inside the kerb.
  function roadSnap(q) {
    const ia = VN.clamp(Math.round((q.x + C.HALF) / C.BLOCK), 0, N - 1), js = VN.clamp(Math.round((q.z + C.HALF) / C.BLOCK), 0, N - 1);
    const ax = VN.roadX(ia), az = VN.roadZ(js), dA = Math.abs(q.x - ax) - VN.aveHW(ia), dS = Math.abs(q.z - az) - C.ROAD_HW;
    if (dA < dS) q.x = ax + (q.x < ax ? -1 : 1) * (VN.aveHW(ia) - 1.7); else q.z = az + (q.z < az ? -1 : 1) * (C.ROAD_HW - 1.7);
  }
  // Out of sight: follow the street grid toward the last known position. Writes the point to drive at and the speed.
  function gridRoute(p, top, sp) {
    const lkx = P.lastKnown.x, lkz = P.lastKnown.z, dist = P.dist;
    const ai = VN.clamp(Math.round((p.x + C.HALF) / C.BLOCK), 0, N - 1), aj = VN.clamp(Math.round((p.z + C.HALF) / C.BLOCK), 0, N - 1);
    const gi = VN.clamp(Math.round((lkx + C.HALF) / C.BLOCK), 0, N - 1), gj = VN.clamp(Math.round((lkz + C.HALF) / C.BLOCK), 0, N - 1);
    const cx = VN.roadX(ai), cz = VN.roadZ(aj), dxa = p.x - cx, dzs = p.z - cz;
    const onAve = Math.abs(dxa) < VN.aveHW(ai) + 4.5, onSt = Math.abs(dzs) < C.ROAD_HW + 4.5;
    const hx = Math.sin(p.heading), hz = Math.cos(p.heading), ahead = VN.clamp(10 + sp * 0.5, 12, 30);
    let tx = lkx, tz = lkz, v = top * 0.92;
    if (ai === gi && aj === gj) {
      // the chase is in this block: straight at it, or to the junction first when a building is in the way
      if (!P.seen && P.time - P.lastFix > 4 && Math.hypot(lkx - p.x, lkz - p.z) < 16) {
        // nothing there: fan out to a random junction nearby
        const g = VN.nearestNode(lkx + (Math.random() - 0.5) * 320, lkz + (Math.random() - 0.5) * 320);
        P.lastKnown.x = VN.roadX(g.i); P.lastKnown.z = VN.roadZ(g.j); P.bfsTimer = 0;
        tx = P.lastKnown.x; tz = P.lastKnown.z;
      } else if (W.blocked(p.x, p.z, lkx, lkz)) { tx = cx; tz = cz; v = Math.min(v, 30); }
    } else if (onAve && onSt) {
      // in a junction: leave by the road that leads to the chase
      const nb = bestNeighbour(aj * N + ai, p.x, p.z, hx, hz);
      if (nb !== aj * N + ai) {
        const ex = Math.sign(VN.roadX(nb % N) - cx), ez = Math.sign(VN.roadZ((nb / N) | 0) - cz);
        const sNew = dxa * ex + dzs * ez, along = Math.max(13, sNew + 13), lo = laneOff(ex !== 0 ? 1 : 0, ex !== 0 ? ai : aj);
        tx = cx + ex * along - ez * lo; tz = cz + ez * along + ex * lo;                 // right of the exit direction is (-ez, ex)
        v = Math.min(v, Math.abs(ex * hx + ez * hz) < 0.7 ? 12 + Math.max(0, sNew) * 0.9 : 12);
      }
    } else if (onAve || onSt) {
      // on a road between two junctions: make for the end that leads to the chase
      const ave = onAve, idx = ave ? ai : aj, pos = ave ? p.z : p.x, hs = ave ? hz : hx, cc = ave ? cx : cz;
      const j0 = VN.clamp(Math.floor((pos + C.HALF) / C.BLOCK), 0, N - 1), j1 = Math.min(N - 1, j0 + 1);
      const c0 = -C.HALF + j0 * C.BLOCK, c1 = -C.HALF + j1 * C.BLOCK, d0 = Math.abs(pos - c0), d1 = Math.abs(pos - c1);
      const n0 = ave ? j0 * N + idx : idx * N + j0, n1 = ave ? j1 * N + idx : idx * N + j1;
      const end = (n, c, dd, other) => {
        const dir = c < pos ? -1 : 1, nb = bestNeighbour(n, ave ? cc : pos, ave ? pos : cc, ave ? 0 : dir, ave ? dir : 0);
        return { n, c, d: dd, dir, nb, cost: dist[n] + dd / C.BLOCK + ((c - pos) * hs < -1 ? 0.35 : 0) + (nb === other ? 1 : 0) };
      };
      const e0 = end(n0, c0, d0, n1), e1 = end(n1, c1, d1, n0), e = e0.cost <= e1.cost ? e0 : e1;
      const lo = laneOff(ave ? 0 : 1, idx);
      if (ave) { tx = cc - e.dir * lo; tz = pos + e.dir * ahead; } else { tx = pos + e.dir * ahead; tz = cc + e.dir * lo; }
      const sameRoad = ave ? (e.nb % N) === idx : ((e.nb / N) | 0) === idx;
      if ((e.c - pos) * hs < -1) v = Math.min(v, 12);                                   // facing the wrong way: turn round at low speed
      else if (!sameRoad || e.nb === (e === e0 ? n1 : n0)) v = Math.min(v, Math.sqrt(V_TURN * V_TURN + 2 * A_BRAKE * Math.max(0, e.d - 11)));
    } else {
      // off the roads: make for the nearest one
      if (Math.abs(dxa) < Math.abs(dzs)) { const dir = hz >= 0 ? 1 : -1; tx = cx - dir * laneOff(0, ai); tz = p.z + dir * ahead; }
      else { const dir = hx >= 0 ? 1 : -1; tx = p.x + dir * ahead; tz = cz + dir * laneOff(1, aj); }
      v = Math.min(v, 24);
    }
    _gr.tx = tx; _gr.tz = tz; _gr.v = v;
  }

  // What is in the way of a unit: slower cars ahead each block a strip of road (ivLo..ivHi, sideways in the frame of the
  // line being steered along, + = right). The nearest line past all of them is the sideways shift to make.
  const IV_MAX = 24, ivX = new Float64Array(IV_MAX), ivZ = new Float64Array(IV_MAX);
  let nIv = 0;
  const _hit = { hit: false, x: 0, z: 0, nx: 0, nz: 0, depth: 0 };
  // Something solid on the straight line between two points (a wall, a median, a lamp post)?
  function solidBetween(x0, z0, x1, z1) {
    const dx = x1 - x0, dz = z1 - z0, n = Math.min(9, Math.max(1, Math.ceil(Math.hypot(dx, dz) / 3.5)));
    for (let i = 1; i <= n; i++) if (W.collideCircle(x0 + dx * i / n, z0 + dz * i / n, 1.25, _hit)) return true;
    return false;
  }

  // What a unit does each frame: hold a slot on the path the player drove (box), run at the player (direct), follow the
  // street grid to the last known position (grid), or its roadblock / ram duty.
  function drive(p, dt, player, d) {
    const inp = p.input;
    inp.handbrake = false;
    if (p.spinT > 0) { inp.throttle = 0; inp.brake = 0; inp.steer = 0; return; }
    if (p.outT > 0) { inp.throttle = 0; inp.brake = 1; inp.steer = 0; inp.handbrake = true; return; }      // out of it after the crash: it sits there with its hood smoking      // sliding: leave it to come round on its own (braking here would back it up)
    if (p.impact > 0.4) p.wallT = 0.4;                                                 // touching something solid (set by the last physics step)
    if (P.hold) { inp.throttle = 0; inp.brake = 1; inp.steer = 0; inp.handbrake = true; return; }
    const ps = Math.hypot(player.vx, player.vz), sp = Math.abs(p.speed);
    let fx, fz;
    if (ps > 4) { fx = player.vx / ps; fz = player.vz / ps; } else { fx = Math.sin(player.heading); fz = Math.cos(player.heading); }
    const rx = -fz, rz = fx;
    const dx = p.x - player.x, dz = p.z - player.z, al = dx * fx + dz * fz, sd = dx * rx + dz * rz;
    const top = p.maxSpeed;
    const hx = Math.sin(p.heading), hz = Math.cos(p.heading), look = 14 + sp * 0.9;
    const t = trailLocate(p.x, p.z, fx, fz);
    p.td = t.dist; p.tc = t.corner;
    const free = P.wanted > 0 && !p.leave && (p.role === 'chase' || p.role === 'slot' || p.role === 'form');
    // box: the slot this unit is after, and the point it steers at (only when nothing solid is in between)
    let inBox = false, S = null, ahead = false, arc = 0, L = 0, tp = null, side0 = 0;
    if (free && d < 100 && t.dist < 28) {
      S = p.role === 'form' ? FORM[p.form] : (p.slot >= 0 ? SLOTS[p.slot] : (p.vslot || (p.vslot = looseSlot(p))));
      ahead = al > 0.5 && t.arc < 2 && t.dist > al * 0.6;                 // beyond the end of the trail, not merely beside a bend in it
      arc = ahead ? -al : t.arc;                                          // metres behind the player along the path (negative: ahead of it)
      L = VN.lerp(12, VN.clamp(7 + sp * 0.5, 9, 32), VN.clamp(arc / 10, 0, 1));
      side0 = ahead && S[1] < 0 ? (sd >= 0 ? 4.2 : -4.2) : S[0] * p.slotK;
      tp = pathPoint(player, fx, fz, ahead && S[1] < 0 ? (ps >= 12 ? arc - 12 : -S[1]) : arc - L, side0);
      if (!ahead && W.surface(tp.x, tp.z) === 1) roadSnap(tp);                 // the pavement is the player's: the pack keeps to the road
      // a wall, a median or a lamp post on the straight line to that point: aim at a nearer point on the path instead
      for (let k = 0; k < 3 && !ahead && solidBetween(p.x, p.z, tp.x, tp.z); k++) {
        L = k === 0 ? L * 0.5 : (k === 1 ? 7 : 3); side0 = k === 2 ? 0 : side0 * 0.5;
        tp = pathPoint(player, fx, fz, arc - L, side0);
        if (W.surface(tp.x, tp.z) === 1) roadSnap(tp);
      }
      inBox = !W.blocked(p.x, p.z, tp.x, tp.z);
    }


    // what is in the way. Slower cars ahead block a strip each: the nearest free line past all of them becomes a sideways
    // shift of the point being steered at, and whatever cannot be steered round in time sets a speed limit.
    let bias = 0, cap = 1e9, shift = 0, clear = true, behind = false;
    if (p.role !== 'block' && p.role !== 'form') {
      let ux = hx, uz = hz;
      if (inBox) { const ex = tp.x - p.x, ez = tp.z - p.z, l = Math.hypot(ex, ez) || 1; ux = ex / l; uz = ez / l; }
      nIv = 0;
      const tc = VN.traffic.cars;
      for (let i = 0; i < tc.length; i++) {
        const c = tc[i], ex = c.x - p.x, ez = c.z - p.z, a = ex * ux + ez * uz;
        if (a < 1.5 || a > look) continue;
        const lat = -ex * uz + ez * ux;
        if (lat > 8.5 || lat < -8.5) continue;
        if ((c.vx || 0) * ux + (c.vz || 0) * uz > sp + 1) continue;       // pulling away from us
        if (nIv < IV_MAX) { ivX[nIv] = ex; ivZ[nIv] = ez; nIv++; }
      }
      for (let i = 0; i < P.cars.length; i++) {
        const c = P.cars[i];
        if (c === p) continue;
        const ex = c.x - p.x, ez = c.z - p.z, a = ex * ux + ez * uz;
        if (a < 1.5 || a > look * 0.7) continue;
        const lat = -ex * uz + ez * ux;
        if (lat > 8.5 || lat < -8.5) continue;
        if (c.vx * ux + c.vz * uz > sp + 1) continue;
        // a pack mate in the next lane at the same speed is not in the way; one that is slower, or closing in on it, is
        if (inBox && c.mode === 'box' && c.spinT <= 0 && c.speed > sp - 4 && Math.abs(lat) > 2.6) continue;
        if (nIv < IV_MAX) { ivX[nIv] = ex; ivZ[nIv] = ez; nIv++; }
      }
      if (inBox && !ahead) {
        // the slot's own line is blocked by a slower car: fall in on the path the player drove, and spread out again when the way is clear
        const lx = tp.x - p.x, lz = tp.z - p.z, ll = Math.hypot(lx, lz) || 1, vx = lx / ll, vz = lz / ll;
        let shut = false;
        for (let i = 0; i < nIv; i++) {
          const a = ivX[i] * vx + ivZ[i] * vz;
          if (a < 1.5 || a > ll + 5) continue;
          const lat = -ivX[i] * vz + ivZ[i] * vx;
          if (lat > -2.5 && lat < 2.5) { shut = true; break; }
        }
        p.slotK = VN.damp(p.slotK, shut ? 0 : 1, shut ? 4 : 1.2, dt);
      }
      if (nIv > 0) {
        // nearest free line, preferring the right-hand side of the road, that stays on the road and clear of walls
        let best = 99, bc = 1e9;
        for (let k = -20; k <= 20; k++) {
          const c = k * 0.5, cost = Math.abs(c) + (c < 0 ? 0.35 : 0) + (c * p.av < 0 ? 0.3 : 0);
          if (cost >= bc) continue;
          let qx, qz;
          if (inBox) { const q = pathPoint(player, fx, fz, ahead && S[1] < 0 ? (ps >= 12 ? arc - 12 : -S[1]) : arc - L, side0 + c); if (W.surface(q.x, q.z) === 1) roadSnap(q); qx = q.x; qz = q.z; }
          else { const r = Math.min(look, 30); qx = p.x + ux * r - uz * c; qz = p.z + uz * r + ux * c; }
          // the pavement will do if nothing solid stands on the way there (police do not stop for the kerb)
          if (W.surface(qx, qz) > 1 || W.blocked(p.x, p.z, qx, qz)) continue;
          // the whole line to that point has to pass every car ahead of the unit, not just its far end
          const lx = qx - p.x, lz = qz - p.z, ll = Math.hypot(lx, lz) || 1, vx = lx / ll, vz = lz / ll;
          let ok = true;
          for (let i = 0; i < nIv; i++) {
            const a = ivX[i] * vx + ivZ[i] * vz;
            if (a < 1.5 || a > ll + 5) continue;
            const lat = -ivX[i] * vz + ivZ[i] * vx;
            if (lat > -2.5 && lat < 2.5) { ok = false; break; }
          }
          if (!ok) continue;
          let solid = false;
          for (let s = 1; s <= 3 && !solid; s++) solid = W.collideCircle(p.x + (qx - p.x) * s / 3, p.z + (qz - p.z) * s / 3, 1.3, _hit);
          if (solid) continue;
          bc = cost; best = c;
        }
        if (best > 50) clear = false; else shift = best;
      }
      // dead ahead in the direction of travel: brake for it when there is no way round, or when it is too close to steer round
      const close = clear ? Math.min(look, 8 + sp * 0.6 + Math.abs(shift) * 8) : look;       // a free line still takes distance to reach
      for (let i = 0; i < tc.length; i++) {
        const c = tc[i], ex = c.x - p.x, ez = c.z - p.z, a = ex * hx + ez * hz;
        if (a < -4.5 || a > close) continue;
        const lat = -ex * hz + ez * hx, al2 = Math.abs(lat);
        if (a <= 1.5) { if (al2 < 3.0) bias += (lat > 0 ? -1 : 1) * (3.0 - al2) * 0.6; continue; }   // alongside: keep a car's width apart
        if (al2 > 2.3) continue;
        const ov = (c.vx || 0) * hx + (c.vz || 0) * hz;
        if (ov < -1) continue;                                          // coming the other way
        behind = true; cap = Math.min(cap, Math.sqrt(ov * ov + 40 * Math.max(0, a - 5.2)));
      }
      for (let i = 0; i < P.cars.length; i++) {
        const c = P.cars[i];
        if (c === p) continue;
        const ex = c.x - p.x, ez = c.z - p.z, a = ex * hx + ez * hz;
        if (a < -4.5 || a > look * 0.7) continue;
        const lat = -ex * hz + ez * hx, al2 = Math.abs(lat);
        if (al2 > 3.1) continue;
        if (a <= 4) bias += (lat > 0 ? -1 : 1) * (3.1 - al2) * (a <= 1.5 ? 0.6 : 0.35);      // alongside, or just ahead to one side: keep a car's width apart
        if (a <= 1.5) continue;
        const ov = c.vx * hx + c.vz * hz;
        if (al2 < 2.0 && ov > -1 && ov <= sp + 1) { behind = true; cap = Math.min(cap, Math.sqrt(ov * ov + 40 * Math.max(0, a - 5.2))); }
      }
      if (inBox) {                                                     // the player's own tail lights
        const a = -(dx * hx + dz * hz), al2 = Math.abs(-dx * hz + dz * hx);
        if (a > 1.5 && al2 < 1.7 && p.speed > ps) cap = Math.min(cap, Math.sqrt(ps * ps + 40 * Math.max(0, a - 5.2)));
      }
    }
    // the spike strip: the units know it is there and take the gap left at the kerb
    if (P.spike && p.role !== 'block') {
      const S = P.spike, dxs = p.x - S.x, dzs = p.z - S.z;
      const u = dxs * S.nx + dzs * S.nz, v = dxs * S.hx + dzs * S.hz;        // back towards the car, and along the strip
      if (u > 0 && u < 44 && Math.abs(v) < S.len * 0.5 + 6) {
        const gv = S.len * 0.5 - S.gap * 0.5, sg = gv - v >= 0 ? 1 : -1;    // the way past: the gap at the end of the strip
        const cross = hx * (S.hz * sg) - hz * (S.hx * sg);                 // +: the gap is off to the left
        bias += (cross > 0 ? -1 : 1) * 0.8;
        if (u < 20) cap = Math.min(cap, 20);
      }
    }
    p.av = VN.damp(p.av, shift, 8, dt);
    // stopped behind something with a way round: back up a little, swinging the nose that way, then creep round it
    const blocked = behind && cap < 2.5 && sp < 2.5;
    if (blocked && p.reverseT <= 0) p.blockT += dt; else p.blockT = 0;
    if (p.blockT > 0.4) {
      p.blockT = 0;
      if (shift !== 0) { p.reverseT = 0.8; p.revSteer = shift > 0 ? 1 : -1; }
      else {
        // no way round from here: back right up, swinging toward the middle of the road, and look again from further back
        const n = VN.nearestNode(p.x, p.z), dA = p.x - VN.roadX(n.i), dS = p.z - VN.roadZ(n.j);
        p.reverseT = 1.3; p.revSteer = (Math.abs(dA) / VN.aveHW(n.i) < Math.abs(dS) / C.ROAD_HW ? dA * hz : -dS * hx) > 0 ? 1 : -1;
      }
    }
    if (clear && shift !== 0 && cap < 4) cap = 4;
    const avAng = -Math.atan2(p.av, Math.max(12, sp * 0.45));           // the same shift as an angle off the heading (right = negative)


    // cutting the corner: a unit that is off the car's path and has the corner ahead of it goes straight across
    // the junction the car took, instead of following the road around it
    let cutting = false;
    if (!inBox && (p.role === 'chase' || p.role === 'slot') && t.back < 80 && t.arc < t.back - 4) {
      const node = VN.nearestNode(t.cx, t.cz);
      const nx = VN.roadX(node.i), nz = VN.roadZ(node.j);
      if (Math.hypot(nx - t.cx, nz - t.cz) < 30 && !W.blocked(p.x, p.z, nx, nz)) {
        const dd = Math.hypot(nx - p.x, nz - p.z);
        if (dd > 9 && dd < 130) { cutting = true; p.cutX = nx; p.cutZ = nz; }
      }
    }
    let hDes = p.heading, vdes = top, track = false, slow = true;
    p.mode = 'stand';
    if (P.wanted === 0 || p.leave) {
      // stand down: roll away from the player
      const n = VN.nearestNode(p.x, p.z), si = Math.sign(p.x - player.x) || 1, sj = Math.sign(p.z - player.z) || 1;
      hDes = Math.atan2(VN.roadX(VN.clamp(n.i + si * 3, 0, N - 1)) - p.x, VN.roadZ(VN.clamp(n.j + sj * 3, 0, N - 1)) - p.z);
      vdes = 15;
    } else if (p.role === 'block') {
      p.mode = 'block';
      // roadblock: drive across the road into the slot and stop there
      const bd = Math.hypot(p.bx - p.x, p.bz - p.z);
      if (bd < 1.3) { inp.throttle = 0; inp.brake = 0; inp.steer = 0; inp.handbrake = true; return; }
      hDes = Math.atan2(p.bx - p.x, p.bz - p.z); vdes = Math.min(30, Math.sqrt(2 * 10 * Math.max(0, bd - 0.6))); track = true; slow = false;
    } else if (p.role === 'ram') {
      p.mode = 'ram';
      // ram: turn in at the player's flank, as hard as the speed allows
      const pf = Math.atan2(fx, fz), lim = VN.clamp(5.5 / Math.max(sp, 1), 0.09, 0.3);
      hDes = pf + VN.clamp(VN.angleDiff(Math.atan2(player.x + player.vx * 0.2 - p.x, player.z + player.vz * 0.2 - p.z), pf), -lim, lim);
      slow = false;
    } else if (p.role === 'pit') {
      p.mode = 'pit';
      // PIT: up on the player's rear quarter, then turn in so the nose catches the back of the car
      const qx = player.x - fx * 2.3 + rx * p.pitSide * 1.7, qz = player.z - fz * 2.3 + rz * p.pitSide * 1.7;
      const dq = Math.hypot(qx - p.x, qz - p.z);
      if (dq > 5.5) {
        hDes = Math.atan2(qx - p.x, qz - p.z);
        vdes = VN.clamp(ps + 7, 10, top);
      } else {
        hDes = Math.atan2(player.x - p.x, player.z - p.z);            // turn in on the quarter panel
        vdes = VN.clamp(ps * 0.98, 8, top);
      }
      slow = false;
    } else if (inBox) {
      p.mode = 'box';
      // box: hold a slot on the path the player drove and match its speed
      const eA = S[1] * (ps < 8 ? 0.82 : 1) + arc;                        // metres to gain (+) or lose (-) along the path
      if (ahead && S[1] < 0) {
        // ahead of the car with nowhere to go but behind it: move over and let the car by, or turn round and tuck in when the car is slow
        const q = pathPoint(player, fx, fz, ps >= 12 ? arc - 12 : -S[1], side0 + p.av);
        hDes = Math.atan2(q.x - p.x, q.z - p.z);
        vdes = ps >= 12 ? Math.max(9, ps - 16) : Math.min(top, 9);
      } else {
        const q = pathPoint(player, fx, fz, arc - L, S[0] + p.av);
        if (W.surface(q.x, q.z) === 1) roadSnap(q);
        hDes = Math.atan2(q.x - p.x, q.z - p.z);
        const gain = 16 + VN.clamp((arc - 20) * 0.5, 0, 30);                             // left behind: the further back, the harder it pushes to come back
        vdes = ps + VN.clamp(P.accel, -30, 12) * 0.2 + VN.clamp(eA * 1.1, -16, gain);    // aim a little ahead of the player's speed, so the pack brakes with it without stretching out
        vdes = VN.clamp(vdes, 0, top);
        // boxing in: a unit in front of the car holds the line and matches its speed, one beside it holds position
        if (p.boxSlot) vdes = VN.clamp(ps + 2, 0, top);
        else if (P.wanted >= 4 && p.boxSide) vdes = VN.clamp(ps - 1, 0, top);
      }
      if (!ahead && t.corner < 900) {                                     // brake for the bend ahead on the path
        const vc = VN.clamp(Math.sqrt(150 / Math.max(t.bend, 0.3)), 11, 16);
        vdes = Math.min(vdes, Math.sqrt(vc * vc + 2 * A_BRAKE * Math.max(0, t.corner - 5)));
      }
      track = true; slow = false;
    } else if (cutting) {
      p.mode = 'cut';
      // cut the corner: straight across the junction, keeping the speed up
      hDes = Math.atan2(p.cutX - p.x, p.cutZ - p.z) + avAng;
      vdes = VN.clamp(Math.min(top, ps + 6), 12, top);
      slow = false;
    } else if (p.sees) {
      p.mode = 'direct';
      // in sight but off the path: run at where the player is about to be - or, coming head-on, pull over and let it by
      if (al > 6 && hx * fx + hz * fz < -0.2) {
        hDes = Math.atan2(fx, fz) + VN.clamp(((sd >= 0 ? 4.5 : -4.5) - sd) * 0.12, -0.4, 0.4);
        vdes = Math.min(top, Math.max(8, ps * 0.35));
      } else {
        const lead = Math.min(1.1, d / 45);
        hDes = Math.atan2(player.x + player.vx * lead - p.x, player.z + player.vz * lead - p.z) + avAng;
      }
    } else {
      p.mode = 'grid';
      // out of sight: along the street grid toward the last known position
      gridRoute(p, P.seen ? top : C.POLICE_TOP[P.wanted] * 0.88, sp);
      const ex = _gr.tx - p.x, ez = _gr.tz - p.z, l = Math.hypot(ex, ez) || 1;
      hDes = Math.atan2(ex, ez) + avAng * Math.min(1, l / 12);
      vdes = _gr.v;
    }

    // walls and street furniture dead ahead, as far as the point being steered at: brake for them, steer for the open side
    if (p.role !== 'block' && p.role !== 'form' && !p.leave && p.reverseT <= 0) {
      const reach = (p.mode === 'box' ? Math.hypot(tp.x - p.x, tp.z - p.z) : p.mode === 'grid' ? Math.hypot(_gr.tx - p.x, _gr.tz - p.z) : d) + 6;
      let wallD = 1e9;
      for (let s = 1; s <= 3; s++) {
        const dd = 4 + sp * 0.22 * s;
        if (dd > reach) break;
        if (W.collideCircle(p.x + hx * dd, p.z + hz * dd, 1.3, _hit)) { wallD = dd; break; }
      }
      if (wallD < 1e8) {
        cap = Math.min(cap, Math.sqrt(52 * Math.max(0, wallD - 5)) + 3);
        const openL = !W.collideCircle(p.x + hx * 7 + hz * 6, p.z + hz * 7 - hx * 6, 1.3, _hit), openR = !W.collideCircle(p.x + hx * 7 - hz * 6, p.z + hz * 7 + hx * 6, 1.3, _hit);
        if (openL !== openR) bias += openL ? -0.9 : 0.9;
      }
    }

    const err = VN.angleDiff(hDes, p.heading), ad = Math.abs(err);
    inp.steer = VN.clamp(VN.clamp(-err * (track ? K_HEAD : 2.0), -1, 1) + bias * Math.min(1, 14 / Math.max(sp, 1)) - (inBox ? avAng * 1.5 : 0), -1, 1);      // in the box the shift is in the target, so steer for it directly (avAng is a heading offset: right = negative)
    let turnV = slow ? vdes * (1 - 0.6 * Math.min(1, ad / 1.3)) : vdes;
    if (ad > 1.0 && turnV > 13) turnV = 13;                  // facing the wrong way: turn round at a speed the car can manage
    if (track && ad > 1.2 && t.dist > 6 && turnV > 7) turnV = 7;   // ...in the box too, when it has come off the path: a spun unit turns round on the spot instead of pushing into a wall
    if (ad > 0.6 && p.role !== 'block' && p.role !== 'form') turnV = Math.min(turnV, Math.max(12, 30 - 30 * (ad - 0.6)));   // mid-turn: a car still pointing well away from where it is going carries less speed
    if (cap < turnV) turnV = cap;
    // pressed against a wall: turn away from it and ease off until it is clear
    if (p.wallT > 0) {
      p.wallT -= dt;
      const nl = -p.wallNx * hz + p.wallNz * hx;                            // which way the wall pushes (+: out to the right)
      if (Math.abs(nl) > 0.12) inp.steer = nl > 0 ? 1 : -1;
      turnV = Math.min(turnV, 13);
    }
    if (track) {
      // proportional speed tracking: no on/off brake flicker while rolling up to a car
      const dv = turnV - p.speed;
      inp.throttle = dv > 0.5 ? VN.clamp(dv / 1.2, 0.3, 1) : 0;
      inp.brake = dv < -0.4 ? VN.clamp(-dv / 3, 0, 1) : 0;
      if (turnV < 1.5 && p.speed < 1.5) { inp.throttle = 0; inp.brake = 0; inp.handbrake = true; }
    } else {
      inp.throttle = p.speed < turnV ? 1 : 0;
      inp.brake = p.speed > turnV + 4 ? 1 : 0;
      if (ad > 2.2 && p.speed > 7 && p.speed < 14) inp.handbrake = true;      // right about: swing the tail round
    }
    // unstick: back up for a moment when pinned against something
    if (inp.throttle > 0 && sp < 1.2) p.stuckT += dt; else p.stuckT = Math.max(0, p.stuckT - dt);
    p.stuckAge += dt; if (p.stuckAge > 7) p.stuckN = 0;
    if (p.stuckT > 0.9) { p.reverseT = p.stuckN > 0 ? 1.6 : 1.0; p.stuckT = 0; p.revSteer = 0; p.stuckN++; p.stuckAge = 0; }   // pinned again: back up for longer
    if (p.reverseT > 0) {
      p.reverseT -= dt;
      inp.throttle = 0; inp.brake = 1; inp.steer = p.revSteer || -inp.steer; inp.handbrake = false;
    } else p.revSteer = 0;
  }

  // A fresh unit joins from behind, on the road the player came along and already up to speed. It is out of shot when it appears.
  function spawnBehind(player, fx, fz) {
    const v = VN.view, ps = Math.hypot(player.vx, player.vz), len = trailLocate(player.x, player.z, fx, fz).len;
    if (len < 30) return false;
    for (let k = 0; k < 10; k++) {
      const arc = Math.min(len - 6, 26 + Math.random() * 40), side = P.nextFlank * (1.7 + Math.random() * 1.3);   // the side the pack is thin on
      const q = pathPoint(player, fx, fz, arc, side), x = q.x, z = q.z, q2 = pathPoint(player, fx, fz, arc - 4, side);
      if (W.surface(x, z) !== 0) continue;
      if (v) { const cx = x - v.x, cz = z - v.z, cd = Math.hypot(cx, cz) || 1; if (cd < 14 || (cd < 170 && (cx * v.fx + cz * v.fz) / cd > 0.4)) continue; }   // would be seen popping in
      let ok = true;
      for (const c of P.cars) if (Math.hypot(c.x - x, c.z - z) < 18) { ok = false; break; }
      if (ok) for (const c of VN.traffic.cars) if (Math.abs(c.x - x) < 12 && Math.abs(c.z - z) < 12) { ok = false; break; }
      if (!ok) continue;
      const h = Math.atan2(q2.x - x, q2.z - z), u = makeUnit(x, z, h, pickType()), s = Math.min(C.POLICE_TOP[P.wanted] + 14, Math.max(ps + 10, 25));
      u.speed = s; u.vx = Math.sin(h) * s; u.vz = Math.cos(h) * s;
      P.nextFlank = -P.nextFlank;
      return true;
    }
    return false;
  }
  function histReset(player) { P.histT = 0; P.hx0 = P.hx1 = P.hx2 = player.x; P.hz0 = P.hz1 = P.hz2 = player.z; fixX.fill(player.x); fixZ.fill(player.z); P.fixT = 0; P.tipT = 2; P.lastFix = P.time; }

  // ------------------------------------------------------------------ roadblocks (four stars and up)
  function planBlock(player) {
    const n = VN.nearestNode(player.x, player.z);
    const onAve = Math.abs(player.x - VN.roadX(n.i)) < VN.aveHW(n.i) + 1.5, onSt = Math.abs(player.z - VN.roadZ(n.j)) < C.ROAD_HW + 1.5;
    let axis, idx, dir, along;
    if (onAve && (!onSt || Math.abs(player.vz) >= Math.abs(player.vx))) { axis = 0; idx = n.i; dir = player.vz >= 0 ? 1 : -1; along = player.z; }
    else if (onSt) { axis = 1; idx = n.j; dir = player.vx >= 0 ? 1 : -1; along = player.x; }
    else return false;
    // the next intersection far enough ahead for the units to get into place
    const node = dir > 0 ? Math.ceil((along + 255) / C.BLOCK) * C.BLOCK : Math.floor((along - 255) / C.BLOCK) * C.BLOCK;      // far enough ahead to be in place before the car gets there
    if (node > C.HALF || node < -C.HALF) return false;
    const hw = axis === 0 ? VN.aveHW(idx) : C.ROAD_HW;
    // four stars: two units with the middle left open. five: three across with a gap at one kerb - which side it is, the driver has to find
    const mirror = Math.random() < 0.5 ? -1 : 1;
    const offs = P.wanted >= 5 ? (hw > 10 ? [-5.4, 0, 5.4] : [-6.5 * mirror, -1.5 * mirror, 3.55 * mirror]) : [-4.7, 4.7];
    const cx = axis === 0 ? VN.roadX(idx) : node, cz = axis === 0 ? node : VN.roadZ(idx);
    const inward = idx === 0 ? 1 : (idx === N - 1 ? -1 : 0);          // on an edge road the units come from inside the island: the far side is sea wall or ocean
    VN.traffic.clearNear(cx, cz, 24);                                   // and nothing is left queued in the junction to hold them up
    // the unit with furthest to go across the road leads, so that no unit has to drive past one that is already parked
    const order = offs.map((off, k) => {
      const side = inward !== 0 ? inward : (off < -0.1 ? -1 : (off > 0.1 ? 1 : (k % 2 ? 1 : -1)));
      return { off, side, depth: hw - side * off };
    }).sort((a, b) => b.depth - a.depth);
    const units = [];
    for (let k = 0; k < order.length; k++) {
      // each unit comes in along the cross street, in the right-hand lane, and stops side-on across the road
      const off = order[k].off, side = order[k].side;
      const far = hw + 42 + k * 7, lane = (axis === 1 ? side : -side) * 3.2;
      const btype = k < 2 ? 'police_suv' : 'police';            // the roadblock is the heavy SUV unit
      const u = axis === 0 ? makeUnit(cx + side * far, cz + lane, side > 0 ? -Math.PI / 2 : Math.PI / 2, btype) : makeUnit(cx + lane, cz + side * far, side > 0 ? Math.PI : 0, btype);
      u.speed = 20; u.vx = Math.sin(u.heading) * 20; u.vz = Math.cos(u.heading) * 20;
      u.role = 'block'; u.slot = -1; u.bx = axis === 0 ? cx + off : cx; u.bz = axis === 0 ? cz : cz + off;
      units.push(u);
    }
    P.block = { units, axis, idx, coord: node, dir, t: 0 };
    if (P.onRoadblock) P.onRoadblock();
    return true;
  }
  function releaseBlock() {
    for (const u of P.cars) if (u.role === 'block') { u.role = 'chase'; u.slot = -1; }
    P.block = null;
  }

  // ------------------------------------------------------------------ spike strips (five stars)
  // A strip of spikes laid across the road ahead of the car. The units know it is there and take the gap left
  // at the kerb; the car is warned and drives over it. The tyres go: for six seconds the top speed and the grip
  // drop and the rims throw sparks.
  const SPIKE_VERT = VN.GLSL_VERT + `
varying vec2 vUvS;
void main() {
  vUvS = uv;
  vec4 wp = vnWP(position);
  vWorld = wp.xyz; vNormal = vnWN(normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const SPIKE_FRAG = VN.GLSL_FRAG + `
varying vec2 vUvS;
varying vec3 vNormal;
void main() {
  float st = step(0.5, fract(vUvS.x * 16.0 + vUvS.y * 1.5));
  vec3 base = mix(vec3(0.05, 0.05, 0.06), vec3(0.92, 0.68, 0.05), st);
  vec3 n = normalize(vNormal);
  vec3 light = vnHemi(n) * 1.7 + uSunColor * max(dot(n, uSunDir), 0.0) + vec3(0.30, 0.40, 0.70) * uNight * (0.4 + 0.6 * max(n.y, 0.0));
  gl_FragColor = vec4(vnFog(base * light, vWorld), 1.0);
}
`;
  function buildSpike(len) {
    const g = new THREE.Group();
    const mat = VN.mat({ vert: SPIKE_VERT, frag: SPIKE_FRAG });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.85).rotateX(-Math.PI / 2), mat);
    plane.position.y = 0.035;
    g.add(plane);
    const cn = Math.max(8, Math.round(len / 0.5));
    const spikes = new THREE.InstancedMesh(new THREE.ConeGeometry(0.10, 0.30, 6), mat, cn);
    const m4 = new THREE.Matrix4();
    for (let i = 0; i < cn; i++) {
      m4.makeTranslation(-len * 0.5 + (i + 0.5) * (len / cn), 0.17, (i % 2 ? 0.17 : -0.17));
      spikes.setMatrixAt(i, m4);
    }
    spikes.instanceMatrix.needsUpdate = true;
    spikes.frustumCulled = false;
    g.add(spikes);
    return g;
  }
  function clearSpike() {
    if (!P.spike) return;
    P.scene.remove(P.spike.mesh);
    P.spike.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    P.spike = null;
  }
  // Lays a strip across the road the car is on, some way ahead of it. The gap at one end is the way past.
  function planSpike(player, fx, fz) {
    for (let k = 0; k < 10; k++) {
      const D = 55 + k * 15 + Math.random() * 22;
      const alongX = Math.abs(fx) > Math.abs(fz);           // travelling along x (a street) or along z (an avenue)
      let cx, cz, len, hx, hz;
      if (alongX) {
        const j = VN.clamp(Math.round((player.z + C.HALF) / C.BLOCK), 0, N - 1);
        const rz = VN.roadZ(j);
        if (Math.abs(player.z - rz) > C.ROAD_HW + 1) continue;
        cx = player.x + fx * D; cz = rz; len = C.ROAD_HW * 2 - 0.6; hx = 0; hz = 1;
      } else {
        const i = VN.clamp(Math.round((player.x + C.HALF) / C.BLOCK), 0, N - 1);
        const rx = VN.roadX(i);
        if (Math.abs(player.x - rx) > VN.aveHW(i) + 1) continue;
        cx = rx; cz = player.z + fz * D; len = VN.aveHW(i) * 2 - 0.6; hx = 1; hz = 0;
      }
      if (Math.abs(cx) > C.HALF - 8 || Math.abs(cz) > C.HALF - 8) continue;
      if (W.surface(cx, cz) !== 0) continue;                 // on the road, not on the kerb
      if (P.block && Math.hypot(cx - (P.block.axis === 0 ? VN.roadX(P.block.idx) : P.block.coord), cz - (P.block.axis === 0 ? P.block.coord : VN.roadZ(P.block.idx))) < 40) continue;
      const mesh = buildSpike(len);
      mesh.position.set(cx, 0, cz);
      mesh.rotation.y = Math.atan2(-hz, hx);
      P.scene.add(mesh);
      P.spike = { x: cx, z: cz, hx: hx, hz: hz, nx: -fx, nz: -fz, len: len, gap: SPIKE_GAP, mesh: mesh, t: 0 };
      if (P.onStrip) P.onStrip();
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ helicopter (five stars)
  // The procedural helicopter below is the fallback; models.js swaps in the Blender-made one (assets/helicopter.glb)
  // as soon as it has been decoded. Both fly the same path, tilt the same way and carry the same lights.
  // aSurf classes of this shader: 0 paint, 10 red flash, 11 blue flash, 12 nav red, 13 nav green, 14 searchlight lens, 16 chrome.
  const ROTOR_SPEED = 26.7;      // rad/s: 4.25 turns a second, 17 blade passes a second (the rate of the rotor sound)
  const HELI_VERT = VN.GLSL_VERT + `
attribute vec3 aColor;
attribute float aSurf;
varying vec3 vColor;
varying float vSurf;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz; vNormal = normalize(mat3(modelMatrix) * normal); vColor = aColor; vSurf = aSurf;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const HELI_FRAG = VN.GLSL_FRAG + `
varying vec3 vColor;
varying vec3 vNormal;
varying float vSurf;
void main() {
  vec3 n = normalize(vNormal);
  float k = floor(vSurf + 0.5);
  vec3 light = vnHemi(n) * 1.5 + uSunColor * max(dot(n, uSunDir), 0.0) + vec3(0.30, 0.40, 0.70) * uNight * (0.4 + 0.6 * max(n.y, 0.0)) + vnHeli(vWorld) * 0.4;
  light += vec3(0.50, 0.34, 0.62) * uNight * (0.55 - 0.45 * n.y) * 0.55;      // the neon city glows up at it from below
  vec3 col = vColor * (light + 0.035);
  vec3 v = normalize(vWorld - cameraPosition), r = reflect(v, n);
  vec3 env = vnSky(r) + vec3(0.50, 0.30, 0.66) * uNight * exp(-abs(r.y) * 4.0);     // the sky, and the neon along the horizon
  vec3 emis = vec3(0.0);
  float redOn = fract(uTime * 2.4) < 0.5 ? 1.0 : 0.0;
  if (k > 15.5) col = mix(col, env, 0.62);                                                        // chrome
  else if (k > 14.5) emis = vec3(1.0, 0.97, 0.90) * 3.2;                                          // searchlight lens
  else if (k > 13.5) emis = vec3(0.05, 1.0, 0.26) * 1.5;                                          // green, starboard
  else if (k > 12.5) emis = vec3(1.0, 0.05, 0.04) * 1.5;                                          // red, port
  else if (k > 11.5) emis = vec3(0.05, 0.22, 1.0) * (0.2 + 3.0 * (1.0 - redOn));                  // blue flash
  else if (k > 10.5) emis = vec3(1.0, 0.04, 0.03) * (0.2 + 3.0 * redOn);                          // red flash
  else if (k < 0.5) col += env * (0.03 + 0.45 * pow(1.0 - max(dot(n, -v), 0.0), 4.0));           // paint: a clear coat
  gl_FragColor = vec4(vnFog(col, vWorld) + emis, 1.0);
}
`;
  // The canopy: dark tinted glass that lets the pilot be seen through it head-on and turns into a mirror at a slant.
  const HELI_GLASS_FRAG = VN.GLSL_FRAG + `
varying vec3 vColor;
varying vec3 vNormal;
varying float vSurf;
void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vWorld - cameraPosition);
  if (dot(n, v) > 0.0) n = -n;
  float f = pow(1.0 - max(dot(n, -v), 0.0), 3.0);
  vec3 r = reflect(v, n);
  vec3 env = vnSky(r) + vec3(0.50, 0.30, 0.66) * uNight * exp(-abs(r.y) * 4.0);
  vec3 light = vnHemi(n) * 1.4 + uSunColor * max(dot(n, uSunDir), 0.0) + vec3(0.30, 0.40, 0.70) * uNight;
  gl_FragColor = vec4(vnFog(vColor * light + env * (0.10 + 0.80 * f), vWorld), mix(0.40, 0.96, f));
}
`;
  // The blades while they spin: the solid rotor is hidden and a fan of fading copies is drawn in its place.
  const HELI_BLUR_VERT = VN.GLSL_VERT + `
attribute vec3 aColor;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz; vNormal = normalize(mat3(modelMatrix) * normal); vColor = aColor; vAlpha = aAlpha;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const HELI_BLUR_FRAG = VN.GLSL_FRAG + `
varying vec3 vColor;
varying float vAlpha;
varying vec3 vNormal;
void main() {
  vec3 n = normalize(vNormal);
  vec3 light = vnHemi(n) * 1.5 + uSunColor * max(dot(n, uSunDir), 0.0) + vec3(0.30, 0.40, 0.70) * uNight * (0.4 + 0.6 * max(n.y, 0.0));
  gl_FragColor = vec4(vnFog(vColor * (light + 0.035), vWorld), vAlpha);
}
`;
  const DISC_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
  // The rotor disc: a faint translucent haze with soft edges, a slightly brighter tip path and wide lobes that turn
  // with the blades. It only ever adds light, so it can never show as a grey plate.
  const DISC_FRAG = `
varying vec2 vUv;
uniform float uSpin;
uniform float uGain;
uniform float uBlades;
uniform vec3 uAmbSky;
uniform vec3 uSunColor;
uniform float uNight;
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float a = atan(p.y, p.x);
  float body = smoothstep(0.06, 0.36, r) * (1.0 - smoothstep(0.76, 1.0, r));
  float lobe = pow(0.5 + 0.5 * cos(uBlades * (a - uSpin)), 2.5);
  float tip = exp(-pow((r - 0.91) / 0.045, 2.0));
  float k = body * (0.045 + 0.060 * lobe) + tip * (0.020 + 0.035 * lobe);
  vec3 col = (uAmbSky * 1.2 + uSunColor * 0.5 + vec3(0.30, 0.40, 0.70) * uNight + vec3(0.50, 0.34, 0.62) * uNight * 0.4) * vec3(0.80, 0.86, 1.0);
  gl_FragColor = vec4(col * k * uGain, 1.0);
}`;
  // The searchlight beam: a cone from the lens to the spot on the road. Its brightness follows the thickness of
  // the cone along the line of sight, so the silhouette edges stay soft, and it thins out from the lens to the road.
  const BEAM_VERT = `
varying vec3 vWorld;
varying vec3 vN;
varying vec3 vV;
varying vec3 vA;
varying float vT;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * wp;
  vWorld = wp.xyz;
  vN = normalize(normalMatrix * normal);
  vA = normalize(normalMatrix * vec3(0.0, -1.0, 0.0));      // the direction of the beam, in view space
  vV = -mv.xyz;
  vT = -position.y;                     // the cone runs from the lens at y = 0 down to the road at y = -1
  gl_Position = projectionMatrix * mv;
}
`;
  const BEAM_FRAG = VN.GLSL_FRAG + `
varying vec3 vN;
varying vec3 vV;
varying vec3 vA;
varying float vT;
uniform float uBeam;
void main() {
  float e = abs(dot(normalize(vN), normalize(vV)));
  float t = clamp(vT, 0.0, 1.0);
  float near = smoothstep(4.0, 22.0, length(vV));
  // Seen from the side the brightness follows the thickness of the cone, with a long soft shoulder, so the beam has
  // no edge to show as a wedge. Looked into along its axis (the chase camera sits almost on the beam when the
  // helicopter is ahead) every wall is edge-on; there the light is the depth of the cone behind each point, deepest
  // down the middle: bright at the lamp, nothing at the rim of the spot on the road.
  float endOn = smoothstep(0.75, 0.97, abs(dot(normalize(vA), normalize(vV))));
  float core = mix(exp(-3.4 * (1.0 - e * e)), 0.8 * (1.0 - t), endOn);
  // brightest at the lens, thinning out all the way down, to nothing at the road
  float along = (0.10 + 0.90 * pow(1.0 - t, 1.7)) * smoothstep(1.0, 0.80, t);
  float k = core * along * near * uBeam * mix(0.30, 1.0, uNight);
  gl_FragColor = vec4(vec3(0.78, 0.87, 1.0) * k, 1.0);
}
`;
  function discGeometry(plane, radius) {
    return plane === 'xz' ? new THREE.CircleGeometry(radius, 48).rotateX(-Math.PI / 2) : new THREE.CircleGeometry(radius, 28).rotateY(Math.PI / 2);
  }
  function discMaterial(blades) {
    return VN.mat({
      vert: DISC_VERT, frag: DISC_FRAG, uniforms: { uSpin: { value: 0 }, uGain: { value: 1 }, uBlades: { value: blades } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
  }
  function blurMaterial() { return VN.mat({ vert: HELI_BLUR_VERT, frag: HELI_BLUR_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide }); }
  // The spinning rotor: the blades smeared over the angle they sweep in a frame, each copy fainter than the one
  // before it, so that the rotor reads as a soft blur instead of four hard sticks.
  function blurFan(geo, axis, K, span, base) {
    const src = geo.index ? geo.toNonIndexed() : geo, n = src.attributes.position.count;
    const pos = new Float32Array(n * K * 3), nor = new Float32Array(n * K * 3), col = new Float32Array(n * K * 3), al = new Float32Array(n * K);
    for (let k = 0; k < K; k++) {
      const g = k ? src.clone() : src;
      if (axis === 'y') g.rotateY(-span * k / K); else g.rotateX(-span * k / K);
      pos.set(g.attributes.position.array, k * n * 3); nor.set(g.attributes.normal.array, k * n * 3); col.set(g.attributes.aColor.array, k * n * 3);
      al.fill(base * Math.pow(0.55, k), k * n, (k + 1) * n);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    out.setAttribute('aColor', new THREE.BufferAttribute(col, 3)); out.setAttribute('aAlpha', new THREE.BufferAttribute(al, 1));
    return out;
  }
  function makeBeam() {
    const g = new THREE.CylinderGeometry(0.05, 1, 1, 40, 1, true).translate(0, -0.5, 0);      // as wide as the lens at y = 0, down to the road at y = -1
    const m = new THREE.Mesh(g, VN.mat({ vert: BEAM_VERT, frag: BEAM_FRAG, uniforms: { uBeam: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    m.frustumCulled = false; m.renderOrder = 6; m.visible = false;
    P.scene.add(m);
    return m;
  }
  function buildHeli() {
    const T = THREE, navy = [0.035, 0.055, 0.13], white = [0.86, 0.88, 0.92], glass = [0.02, 0.03, 0.06], dark = [0.03, 0.03, 0.035];
    const parts = [], add = (g, color) => parts.push({ g, color, surf: 2 });
    const sph = (sx, sy, sz, x, y, z, color, ws, hs) => add(new T.SphereGeometry(1, ws || 14, hs || 10).scale(sx, sy, sz).translate(x, y, z), color);
    sph(1.05, 1.0, 2.2, 0, 0, 0.2, white);                                                // cabin
    sph(0.93, 0.80, 1.25, 0, 0.2, 1.35, glass);                                           // canopy
    add(new T.BoxGeometry(1.9, 0.34, 2.6).translate(0, -0.72, 0.1), navy);                 // navy belly band
    add(new T.CylinderGeometry(0.15, 0.36, 4.8, 8).rotateX(Math.PI / 2).translate(0, 0.3, -4.3), white);  // tail boom
    add(new T.BoxGeometry(0.08, 1.5, 0.9).translate(0, 0.95, -6.45), navy);                // fin
    add(new T.BoxGeometry(1.7, 0.07, 0.5).translate(0, 0.35, -5.9), navy);                 // stabiliser
    add(new T.CylinderGeometry(0.11, 0.11, 0.6, 8).translate(0, 1.25, 0.1), dark);         // rotor mast
    for (const sx of [-1, 1]) {
      add(new T.CylinderGeometry(0.055, 0.055, 3.6, 6).rotateX(Math.PI / 2).translate(sx * 0.95, -1.5, 0.3), dark);
      for (const sz of [-0.8, 1.2]) add(new T.CylinderGeometry(0.04, 0.04, 0.95, 5).rotateZ(sx * 0.42).translate(sx * 0.78, -1.1, sz), dark);
    }
    sph(0.27, 0.27, 0.27, 0, -1.02, 1.3, dark, 8, 6);                                      // searchlight pod
    const mat = VN.mat({ vert: HELI_VERT, frag: HELI_FRAG });
    heliGroup = new T.Group();
    heliGroup.rotation.order = 'YXZ';
    heliGroup.scale.setScalar(HELI_SCALE);
    heliGroup.add(new T.Mesh(VN.mergeGeoms(parts), mat));
    const bar = (a, b) => VN.mergeGeoms([{ g: new T.BoxGeometry(a, 0.05, b), color: dark, surf: 2 }, { g: new T.BoxGeometry(b, 0.05, a), color: dark, surf: 2 }]);
    heliRotor = new T.Mesh(bar(11.6, 0.36), mat); heliRotor.position.set(0, 1.58, 0.1); heliGroup.add(heliRotor);
    heliFan = new T.Mesh(blurFan(heliRotor.geometry, 'y', 6, 0.9, 0.42), blurMaterial()); heliFan.position.copy(heliRotor.position); heliFan.renderOrder = 4; heliGroup.add(heliFan);
    heliRotor.visible = false;
    heliDisc = new T.Mesh(discGeometry('xz', 5.8), discMaterial(4)); heliDisc.position.set(0, 1.6, 0.1); heliDisc.renderOrder = 5; heliGroup.add(heliDisc);
    heliTail = new T.Mesh(bar(1.5, 0.14), mat); heliTail.position.set(0.13, 0.95, -6.55); heliGroup.add(heliTail);
    heliGroup.visible = false;
    P.scene.add(heliGroup);
    heliFl = new VN.Flares(12, true);
    P.scene.add(heliFl.mesh);
    _down = new T.Vector3(0, -1, 0); _v = new T.Vector3(); _lens = new T.Vector3(); _m4 = new T.Matrix4(); heliLens = new T.Vector3(0, -0.27, 0);
    heliBeam = makeBeam();
  }

  // The Blender-made helicopter: the body with its glass, the two rotors and the searchlight on its own gimbal.
  P.useHeliModel = function (m) {
    if (heliModel || !P.scene || !m || !m.body || !m.rotorMain || !m.rotorTail || !m.search) return false;
    const T = THREE, mat = VN.mat({ vert: HELI_VERT, frag: HELI_FRAG }), blur = blurMaterial();
    const g = heliModel = new T.Group();
    g.rotation.order = 'YXZ';
    g.scale.setScalar(HELI_SCALE);
    const add = (geo, material, order) => { const mesh = new T.Mesh(geo, material); mesh.frustumCulled = false; if (order) mesh.renderOrder = order; g.add(mesh); return mesh; };
    const p = heliParts = { body: add(m.body, mat), glass: null, fan: null, disc: null, tailFan: null, tailDisc: null, search: null };
    if (m.glass) p.glass = add(m.glass, VN.mat({ vert: HELI_VERT, frag: HELI_GLASS_FRAG, transparent: true, depthWrite: false, side: T.DoubleSide }), 3);
    const main = add(m.rotorMain, mat); main.position.fromArray(m.origin.heli_rotor_main); main.visible = false;      // the solid blades are only for a stopped rotor
    p.fan = add(blurFan(m.rotorMain, 'y', 6, 0.9, 0.42), blur, 4); p.fan.position.copy(main.position);
    p.disc = add(discGeometry('xz', m.radius), discMaterial(4), 5); p.disc.position.copy(main.position);
    const tail = add(m.rotorTail, mat); tail.position.fromArray(m.origin.heli_rotor_tail); tail.visible = false;
    p.tailFan = add(blurFan(m.rotorTail, 'x', 4, 1.1, 0.42), blur, 4); p.tailFan.position.copy(tail.position);
    p.tailDisc = add(discGeometry('yz', m.tailRadius), discMaterial(2), 5); p.tailDisc.position.copy(tail.position);
    p.search = add(m.search, mat); p.search.position.fromArray(m.origin.heli_searchlight);
    heliLights = m.lights || { red: [], blue: [], navRed: [], navGreen: [] };
    heliLens.fromArray(m.lens || [0, -0.27, 0]);
    heliUseModel = true;
    g.position.set(0, 400, 0);
    P.scene.add(g);
    // it is drawn once, far above the city, so that its shaders are compiled before it is first seen
    requestAnimationFrame(function () { requestAnimationFrame(function () { if (!P.heli.active) heliShow(false); }); });
    return true;
  };
  function heliShow(on) {
    if (heliGroup) heliGroup.visible = on && !heliUseModel;
    if (heliModel) heliModel.visible = on;
    if (!on && heliBeam) heliBeam.visible = false;
  }
  function heliOff() {
    const H = P.heli;
    H.active = false; H.state = 'off'; H.sees = false; H.crab = 0; H.face = false;
    heliShow(false);
    VN.U.uHeli.value.w = 0;
  }
  function heliStart(player, fx, fz) {
    const H = P.heli;
    H.active = true; H.state = 'hunt'; H.t = 0; H.sees = false; H.crab = 0; H.face = false; H.road = Math.abs(fz) >= Math.abs(fx) ? 0 : 1; H.dx = fx; H.dz = fz; H.dT = 0; H.blindT = 0;
    // it comes up the road behind the car, well out of shot
    const n = VN.nearestNode(player.x, player.z);
    if (Math.abs(fz) >= Math.abs(fx)) { H.x = VN.roadX(n.i); H.z = player.z - (fz >= 0 ? 1 : -1) * 230; }
    else { H.x = player.x - (fx >= 0 ? 1 : -1) * 230; H.z = VN.roadZ(n.j); }
    H.y = 60;
    H.vx = fx * 40; H.vz = fz * 40; H.sx = H.x; H.sz = H.z; H.yaw = Math.atan2(fx, fz); H.roll = 0; H.pitch = 0;
    heliShow(true); heliSpin = 0; heliBeamI = 0; H.fwd = 0;
  }
  function updateHeli(dt, time, player, night, ground, fx, fz, rx, rz) {
    const H = P.heli, U = VN.U;
    if (!H.active) { U.uHeli.value.w = 0; return; }
    H.t += dt;
    if (H.state === 'leave') {
      H.y += 26 * dt; H.vx = VN.damp(H.vx, 0, 3, dt); H.vz = VN.damp(H.vz, 0, 3, dt); H.x += H.vx * dt; H.z += H.vz * dt;      // straight up, clear of the rooftops
      U.uHeli.value.w = VN.damp(U.uHeli.value.w, 0, 4, dt);
      if (H.t > 5) { heliOff(); return; }
    } else {
      // It flies low along the streets, 65 to 80 metres ahead of the car on the road the car is on, so that it stays in
      // view and its light falls on the car from the front. It never cuts across a block: it follows its own road to the
      // crossing with the target's road and turns there. Without a fix on the car it circles the last known position.
      const n = VN.nearestNode(player.x, player.z), track = H.sees || ground;
      const ps = Math.hypot(player.vx, player.vz), sf = VN.clamp(ps / 55, 0, 1), lead = VN.lerp(72, 58, sf);
      // the way the car is travelling: it follows the velocity, but only once a new heading has been held for a moment, so
      // that a spin or a bounce does not swing the target across the car
      let ux = H.dx, uz = H.dz;
      if (ps > 12) {
        ux = player.vx / ps; uz = player.vz / ps;
        if (ux * H.dx + uz * H.dz < 0.5) {
          // heading off another way: it has to be held, and the car has to have gone somewhere, not just bounced
          if (H.dT === 0) { H.ox = player.x; H.oz = player.z; }
          H.dT += dt;
          if (H.dT > 0.5 && Math.hypot(player.x - H.ox, player.z - H.oz) > 10) { H.dx = ux; H.dz = uz; H.dT = 0; }
        } else { H.dx = ux; H.dz = uz; H.dT = 0; }
      }
      const sx = Math.abs(H.dx) > 0.3 ? H.dx : ux, sz = Math.abs(H.dz) > 0.3 ? H.dz : uz;      // which way along the road
      // the road it flies along is the one the car is travelling along, or failing that the one it is nearer to; the
      // target always sits over a carriageway, wherever the car itself has got to
      const dAve = Math.abs(player.x - VN.roadX(n.i)), dSt = Math.abs(player.z - VN.roadZ(n.j));
      if (Math.abs(uz) > Math.abs(ux) * 1.3) H.road = 0;
      else if (Math.abs(ux) > Math.abs(uz) * 1.3) H.road = 1;
      else if (H.road === 0 ? dAve > dSt + 4 : dSt > dAve + 4) H.road = 1 - H.road;
      const pAve = H.road === 0;
      let tx, tz;
      if (track && pAve) { tx = VN.roadX(n.i) + Math.sin(time * 0.45) * 2.5; tz = player.z + (sz >= 0 ? 1 : -1) * lead; }
      else if (track) { tx = player.x + (sx >= 0 ? 1 : -1) * lead; tz = VN.roadZ(n.j) + Math.sin(time * 0.45) * 2.5; }
      else { tx = P.lastKnown.x + Math.sin(time * 0.3) * 45; tz = P.lastKnown.z + Math.cos(time * 0.3) * 45; }
      const hn = VN.nearestNode(H.x, H.z), hAx = VN.roadX(hn.i), hSz = VN.roadZ(hn.j);
      const hAve = Math.abs(H.x - hAx) < C.ROAD_HW, hSt = Math.abs(H.z - hSz) < C.ROAD_HW;
      let wx = tx, wz = tz, turn = false;
      if (track && pAve) {
        const ax = VN.roadX(n.i);
        if (Math.abs(H.x - ax) < C.ROAD_HW) { }                                                                           // already over that avenue: straight down it
        else if (hSt) { wx = ax; wz = hSz; turn = true; }                                                                 // over a street: along it to the avenue
        else if (hAve) { wx = hAx; wz = VN.roadZ(VN.clamp(Math.round((tz + C.HALF) / C.BLOCK), 0, N - 1)); turn = true; }   // over another avenue: to the street the target is on
        else { wx = ax; wz = H.z; turn = true; }                                                                          // over a block or the sea: across to the avenue
      } else if (track) {
        const stZ = VN.roadZ(n.j);
        if (Math.abs(H.z - stZ) < C.ROAD_HW) { }
        else if (hAve) { wx = H.x; wz = stZ; turn = true; }                                                                // over an avenue: along it to the street
        else if (hSt) { wx = VN.roadX(VN.clamp(Math.round((tx + C.HALF) / C.BLOCK), 0, N - 1)); wz = hSz; turn = true; }   // over another street: to the avenue the target is on
        else { wx = H.x; wz = stZ; turn = true; }
      }
      // the downtown tower is the one thing it cannot fly over: swing round it
      if (W.tower && H.y < 130) {
        const ox = H.x - W.tower.x, oz = H.z - W.tower.z, od = Math.hypot(ox, oz);
        if (od < 42) { wx = W.tower.x + (od > 0.01 ? ox / od : 1) * 42; wz = W.tower.z + (od > 0.01 ? oz / od : 0) * 42; }
      }
      // it comes in fast from behind and then keeps ahead of the car, whatever its speed; it takes the crossings at full
      // speed and only eases off as it settles on its spot
      const dx = wx - H.x, dz = wz - H.z, dd = Math.hypot(dx, dz) || 1;
      const sp = Math.min(H.t < 14 && !(turn && dd < 70) ? 120 : HELI_SPEED, turn ? 1e9 : dd * 2.2 + 6);
      const ovx = H.vx, ovz = H.vz;
      H.vx = VN.damp(H.vx, dx / dd * sp, 4.5, dt); H.vz = VN.damp(H.vz, dz / dd * sp, 4.5, dt);       // turns hard enough to stay inside the junction
      H.x += H.vx * dt; H.z += H.vz * dt;
      // low while it has the car (a little lower and further out when the car is slow, to stay in the picture); up over
      // the rooftops when a building is under the rotor or it has nobody to follow
      const roof = (x, z) => W.inBuilding(x, z) || W.inBuilding(x + 5.5, z) || W.inBuilding(x - 5.5, z) || W.inBuilding(x, z + 5.5) || W.inBuilding(x, z - 5.5);
      const clear = !roof(H.x, H.z) && !roof(H.x + H.vx * 0.35, H.z + H.vz * 0.35);
      const alt = track && clear ? VN.lerp(HELI_LOW, HELI_LOW + 3, sf) : HELI_HIGH;
      H.y = VN.damp(H.y, alt, alt > H.y ? 3.5 : 2.0, dt);
      // searchlight: sweeps around the helicopter while it has no target, locks on when it is close
      const near = Math.hypot(H.x - player.x, H.z - player.z) < HELI_SIGHT, lock = near && !P.hold;
      const gx = lock ? player.x + player.vx * 0.12 + Math.sin(time * 2.3) * 0.9 : H.x + Math.sin(time * 0.7) * 30,
            gz = lock ? player.z + player.vz * 0.12 + Math.cos(time * 1.9) * 0.9 : H.z + Math.sin(time * 1.4) * 20;
      H.sx = VN.damp(H.sx, gx, lock ? 4.2 : 2.2, dt); H.sz = VN.damp(H.sz, gz, lock ? 4.2 : 2.2, dt);
      // it keeps the car in sight for a few seconds after the cars on the ground have lost it, then it has to circle
      H.blindT = ground ? 0 : H.blindT + dt;
      H.sees = near && !P.hold && H.blindT < 6 && Math.hypot(H.sx - player.x, H.sz - player.z) < 16;
      U.uHeli.value.set(H.sx, H.sz, BEAM_R + 1.0, VN.lerp(0.7, 1.15, night));        // the pool sits inside the footprint of the cone (BEAM_R), not a sheet across the street
      // nose along the flight path, swung a little towards the car so that it is seen three-quarter on rather than
      // straight from behind; when it is hardly moving it turns right round to face the car
      const spd = Math.hypot(H.vx, H.vz), S = HELI_SCALE;
      const vdir = spd > 1 ? Math.atan2(H.vx, H.vz) : H.yaw;
      const side = (player.x - H.x) * -Math.cos(vdir) + (player.z - H.z) * Math.sin(vdir);        // which side of its track the car is on
      if (side > 8) H.crab = -0.55; else if (side < -8) H.crab = 0.55;
      if (spd < 18) H.face = true; else if (spd > 28) H.face = false;
      const yawT = H.face ? Math.atan2(player.x - H.x, player.z - H.z) : vdir + H.crab;
      H.yaw += VN.angleDiff(yawT, H.yaw) * Math.min(1, dt * (H.face ? 1.6 : 2.5));
      const lat = (-(H.vx - ovx) * Math.cos(H.yaw) + (H.vz - ovz) * Math.sin(H.yaw)) / Math.max(dt, 1e-3);
      // it leans into the way it is going: nose down with forward speed and acceleration, banked into a turn
      const fwd = H.vx * Math.sin(H.yaw) + H.vz * Math.cos(H.yaw), accF = VN.clamp((fwd - H.fwd) / Math.max(dt, 1e-3), -15, 15);
      H.fwd = fwd;
      H.roll = VN.damp(H.roll, VN.clamp(lat * 0.02, -0.30, 0.30), 3, dt);
      H.pitch = VN.damp(H.pitch, VN.clamp(fwd * 0.0022 + accF * 0.004, -0.10, 0.20), 2.5, dt);
    }
    heliFl.begin();
    // ---- the model: it leans into its direction of travel and bobs gently; the rotors turn
    heliSpin += dt * ROTOR_SPEED;
    const bob = Math.sin(time * 0.9) * 0.45 + Math.sin(time * 1.7 + 1.3) * 0.18;
    const G = heliUseModel ? heliModel : heliGroup, leaving = H.state === 'leave';
    G.position.set(H.x, H.y + bob, H.z);
    G.rotation.set(H.pitch + Math.sin(time * 0.6) * 0.012, H.yaw, H.roll + Math.sin(time * 0.47 + 0.7) * 0.02);
    G.updateMatrixWorld(true);
    if (heliUseModel) {
      const p = heliParts;
      p.fan.rotation.y = heliSpin; p.tailFan.rotation.x = heliSpin * 1.7;
      p.disc.material.uniforms.uSpin.value = heliSpin; p.tailDisc.material.uniforms.uSpin.value = heliSpin * 1.7;
      // the searchlight turns on its gimbal to follow the spot on the road
      _lens.copy(heliLens).applyMatrix4(p.search.matrixWorld);
      _v.set(H.sx - _lens.x, -_lens.y, H.sz - _lens.z);
      const len = _v.length() || 1;
      _v.divideScalar(len);
      _m4.copy(G.matrixWorld).invert();
      _v.transformDirection(_m4);
      p.search.quaternion.setFromUnitVectors(_down, _v);
      p.search.updateMatrixWorld(true);
      _lens.copy(heliLens).applyMatrix4(p.search.matrixWorld);
      if (!leaving) heliFl.add(_lens.x, _lens.y, _lens.z, 0.6, 0.72, 0.9, 2.4, 2.2, 0);
      const ph = Math.floor(time * 2.4) % 2;
      for (let i = 0; i < heliLights.red.length && i < 3; i++) { _v.fromArray(heliLights.red[i]).applyMatrix4(G.matrixWorld); heliFl.add(_v.x, _v.y, _v.z, 1.0, 0.05, 0.08, ph ? 0 : 3.2, 1.9, 0); }
      for (let i = 0; i < heliLights.blue.length && i < 3; i++) { _v.fromArray(heliLights.blue[i]).applyMatrix4(G.matrixWorld); heliFl.add(_v.x, _v.y, _v.z, 0.10, 0.25, 1.0, ph ? 3.2 : 0, 1.9, 0); }
      _v.set(0, 1.62, -6.0).applyMatrix4(G.matrixWorld); heliFl.add(_v.x, _v.y, _v.z, 1, 1, 1, Math.floor(time * 1.6 + 0.5) % 2 ? 0 : 2.6, 1.4, 0);      // white strobe on the fin
      for (let i = 0; i < heliLights.navRed.length && i < 2; i++) { _v.fromArray(heliLights.navRed[i]).applyMatrix4(G.matrixWorld); heliFl.add(_v.x, _v.y, _v.z, 1.0, 0.08, 0.10, 1.0, 1.3, 0); }
      for (let i = 0; i < heliLights.navGreen.length && i < 2; i++) { _v.fromArray(heliLights.navGreen[i]).applyMatrix4(G.matrixWorld); heliFl.add(_v.x, _v.y, _v.z, 0.10, 1.0, 0.25, 1.0, 1.3, 0); }
    } else {
      heliFan.rotation.y = heliSpin; heliTail.rotation.x = heliSpin * 1.5; heliDisc.material.uniforms.uSpin.value = heliSpin;
      _lens.set(0, -1.02, 1.3).applyMatrix4(heliGroup.matrixWorld);
      if (!leaving) heliFl.add(_lens.x, _lens.y, _lens.z, 0.6, 0.72, 0.9, 2.4, 2.2, 0);
      const S = HELI_SCALE, sy = Math.sin(H.yaw), cy = Math.cos(H.yaw), ph = Math.floor(time * 2.4) % 2;
      heliFl.add(H.x, H.y - 1.2 * S, H.z, 1.0, 0.05, 0.08, ph ? 0 : 3.2, 1.8, 0);
      heliFl.add(H.x - sy * 6.5 * S, H.y + 1.2 * S, H.z - cy * 6.5 * S, 1, 1, 1, Math.floor(time * 1.6 + 0.5) % 2 ? 0 : 2.6, 1.4, 0);
      heliFl.add(H.x + cy * 1.2 * S + sy * 0.4 * S, H.y - 0.1 * S, H.z - sy * 1.2 * S + cy * 0.4 * S, 1.0, 0.08, 0.10, 1.0, 3.0, 0);      // red, port side
      heliFl.add(H.x - cy * 1.2 * S + sy * 0.4 * S, H.y - 0.1 * S, H.z + sy * 1.2 * S + cy * 0.4 * S, 0.10, 1.0, 0.25, 1.0, 3.0, 0);      // green, starboard
    }
    heliFl.end();
    // the beam: a soft cone of light from the lens down to the spot on the road
    heliBeamI = VN.damp(heliBeamI, leaving ? 0 : 1, 4, dt);
    heliBeam.visible = heliBeamI > 0.01;
    if (heliBeam.visible) {
      _v.set(H.sx - _lens.x, -_lens.y, H.sz - _lens.z);
      const len = _v.length() || 1;
      heliBeam.position.copy(_lens);
      heliBeam.quaternion.setFromUnitVectors(_down, _v.divideScalar(len));
      heliBeam.scale.set(BEAM_R, len, BEAM_R);
      heliBeam.material.uniforms.uBeam.value = heliBeamI * 0.18;      // a faint haze of light: the beam is seen through, never a solid shape
    }
  }

  // ------------------------------------------------------------------ public
  P.init = function (scene) { THREE = VN.THREE; P.scene = scene; buildHeli(); };
  P.planBlock = function (player) { return planBlock(player); };
  P.planSpike = function (player, fx, fz) { return planSpike(player, fx, fz); };
  P.trailReset = function (player) { trailReset(player); };

  P.reset = function () {
    unitSeq = 0;
    while (P.cars.length) remove(P.cars[0]);
    P.wanted = 0; P.unseen = 0; P.seen = false; P.bustT = 0; P.spawnTimer = 0; P.fresh = false; P.heat = 0;
    P.accel = 0; P.psPrev = 0; P.lastHit = -99;
    P.intro = false; P.hold = false; P.block = null; P.blockTimer = 0; P.slotTimer = 0;
    clearSpike(); P.spikeT = 0; P.spikeTimer = 14; P.spikeGrip = 0; P.nextFlank = 1;
    if (VN.player && P.spikeGrip) VN.player.grip = P.spikeGrip;
    heliOff();
    if (P.onChange) P.onChange(0, false);
  };

  // The chase opens at three stars with four units right behind the player.
  P.startChase = function (player) {
    P.reset();
    P.wanted = C.START_WANTED; P.intro = true; P.seen = true; P.heat = 0; P.blockTimer = 6;
    P.psPrev = Math.hypot(player.vx, player.vz);
    P.lastKnown.x = player.x; P.lastKnown.z = player.z;
    trailReset(player); histReset(player);
    const fx = Math.sin(player.heading), fz = Math.cos(player.heading), rx = -fz, rz = fx;
    // the opening pack: the patrol sedans nearest the car, the heavy SUV and the unmarked car at the back
    const types = [];
    const mix = MIX[VN.clamp(P.wanted, 1, 5)] || MIX[3];
    for (const k of ['police', 'police_suv', 'unmarked']) for (let i = 0; i < (mix[k] || 0); i++) types.push(k);
    for (let k = 0; k < FORM.length; k++) {
      const u = makeUnit(player.x + rx * FORM[k][0] + fx * FORM[k][1], player.z + rz * FORM[k][0] + fz * FORM[k][1], player.heading, types[k] || 'police');
      u.vx = player.vx; u.vz = player.vz; u.speed = player.speed; u.form = k; u.role = 'form';
      u.ramCd = 3 + Math.random() * 4;                         // the first ram comes a few seconds after the opening shot
    }
    if (P.onChange) P.onChange(P.wanted, true);
  };

  // After the car has been put back on the road: units right on top of it are pulled back.
  P.scatter = function (player) {
    for (let k = P.cars.length - 1; k >= 0; k--) if (Math.hypot(P.cars[k].x - player.x, P.cars[k].z - player.z) < 70) remove(P.cars[k]);
    P.lastKnown.x = player.x; P.lastKnown.z = player.z; P.unseen = 0; P.bfsTimer = 0; P.fresh = false;
    trailReset(player); histReset(player);
    releaseBlock();
  };

  P.raise = function () {
    P.unseen = 0; P.heat = 0; P.fresh = true;          // the next think() reports where the player is now
    if (P.wanted < 5) { P.wanted++; if (P.onChange) P.onChange(P.wanted, true); }
    if (!P.cars.length) P.spawnTimer = Math.min(P.spawnTimer, 0.6);
  };

  P.clear = function (escaped) {
    P.wanted = 0; P.unseen = 0; P.seen = false; P.bustT = 0; P.heat = 0;
    for (const p of P.cars) { p.leave = true; p.retireT = 0; p.sees = false; }
    releaseBlock();
    if (P.heli.active && P.heli.state !== 'leave') { P.heli.state = 'leave'; P.heli.t = 0; P.heli.sees = false; }
    if (P.onChange) P.onChange(0, false);
    if (P.onClear) P.onClear(escaped);
  };

  // Twenty seconds out of sight costs one star.
  P.drop = function () {
    P.unseen = 0; P.heat = 0;
    P.wanted--;
    if (P.wanted <= 0) { P.clear(true); return; }
    if (P.onChange) P.onChange(P.wanted, false);
    if (P.onDrop) P.onDrop(P.wanted);
    const keep = C.POLICE_COUNT[P.wanted];
    let n = 0;
    for (const p of P.cars) { if (p.leave) continue; if (n++ >= keep) { p.leave = true; p.retireT = 0; p.sees = false; } }
    if (P.wanted < 4) releaseBlock();
    if (P.wanted < 5 && P.heli.active && P.heli.state !== 'leave') { P.heli.state = 'leave'; P.heli.t = 0; P.heli.sees = false; }
  };

  // AI + wanted level bookkeeping, once per frame.
  P.think = function (dt, time, player, night) {
    const cars = P.cars, H = P.heli;
    P.time = time;
    if (P.fresh) { P.fresh = false; P.lastKnown.x = player.x; P.lastKnown.z = player.z; P.bfsTimer = 0; }
    P.bfsTimer -= dt;
    if (P.bfsTimer <= 0) {
      const g = VN.nearestNode(P.lastKnown.x, P.lastKnown.z);
      bfs(g.j * N + g.i); P.bfsTimer = 0.4;
    }
    const ps = Math.hypot(player.vx, player.vz);
    P.accel = VN.damp(P.accel, VN.clamp((ps - P.psPrev) / Math.max(dt, 1e-3), -40, 40), 14, dt);      // smoothed, for the units' braking
    P.psPrev = ps;
    let fx, fz;
    if (ps > 4) { fx = player.vx / ps; fz = player.vz / ps; } else { fx = Math.sin(player.heading); fz = Math.cos(player.heading); }
    const rx = -fz, rz = fx;
    trailPush(player);
    P.slotTimer -= dt;
    if (P.slotTimer <= 0 && !P.intro) { P.slotTimer = 0.4; assignSlots(player, fx, fz, rx, rz); }

    let ground = false, near = 0;
    const lights = VN.sky.lamp > 0.45 ? 1 : 0;
    for (let k = cars.length - 1; k >= 0; k--) {
      const p = cars[k], d = Math.hypot(p.x - player.x, p.z - player.z);
      p.retireT += dt;
      if ((P.wanted === 0 || p.leave) && (d > 230 || p.retireT > 18)) { remove(p); continue; }
      // too far to matter, or not getting any closer while well back from the car (wedged, circling, pinned): off the road once the camera is not on it, and a fresh unit is sent instead
      p.graceT -= dt;
      if (d > 45) p.farT += dt; else p.farT = 0;
      if (p.graceT > 0) p.progD = d;
      if (p.graceT <= 0 && !p.leave && p.role !== 'block' && !P.hold && !inShot(p)) {
        const outrun = p.speed > ps - 6 && p.speed > 35;                    // keeping pace with the car: it is being outrun, not stuck, and is left to fall behind
        let gone = (d > 100 && !outrun) || (p.farT > 6 && !outrun) || p.stuckN >= 3;
        p.progT += dt;
        if (p.progT >= 2) { const gain = p.progD - d; p.progT = 0; p.progD = d; if (gain < 5 && d > 50 && !outrun) gone = true; }   // well back and not closing: it is out of the chase
        if (gone) { remove(p); continue; }
      }
      p.sees = P.wanted > 0 && !p.leave && !P.hold && d < C.SIGHT_RANGE && !W.blocked(p.x, p.z, player.x, player.z);
      if (p.sees) ground = true;
      if (d < C.BUST_RADIUS && !p.leave) near++;
      // left behind: the further back, the harder it pushes to catch up, up to 70 m; beyond that the push fades out, and it is gone
      // altogether when the car is flat out, so a fast driver can shake the pack (standing-down units still need a speed to roll away at)
      p.maxSpeed = (P.wanted > 0 ? C.POLICE_TOP[P.wanted] + ((p.x - player.x) * fx + (p.z - player.z) * fz < 0 ? 10 * VN.clamp((d - 25) / 25, 0, 1) * (1 - VN.clamp((d - 70) / 30, 0, 1)) * (1 - VN.clamp((ps - 50) / 7, 0, 1)) : 0) : 14) * p.topMul;
      p.siren = P.wanted > 0 && !p.leave && p.type !== 'unmarked' ? 1 : 0;      // the unmarked car runs without a light bar
      p.lights = lights;
      if (!P.intro) p.ramCd -= dt;
      if (p.role === 'form' && !P.intro && p.slot < 0) p.role = 'chase';
      if (p.role === 'ram') { p.ramT -= dt; if (p.ramT <= 0) { p.role = 'chase'; p.ramCd = ramWait(); p.vslot = [p.ramSide * 3.4, 0.6]; p.after = true; } }
      else if (P.wanted >= 2 && !P.intro && !P.hold && p.ramCd <= 0 && p.sees && p.spinT <= 0 && p.role !== 'block' && p.role !== 'form' && p.type !== 'unmarked') {
        // alongside the player with room to turn in: ram the flank
        const dx = p.x - player.x, dz = p.z - player.z, al = dx * fx + dz * fz, sd = dx * rx + dz * rz;
        if (al > -3 && al < 5 && Math.abs(sd) > 1.8 && Math.abs(sd) < 9) { p.role = 'ram'; p.ramT = 1.1; p.ramSide = sd > 0 ? 1 : -1; p.slot = -1; p.arm = false; }
        else if (!p.arm && al > -22 && al <= -3) { p.arm = true; p.armT = 4.5; p.ramSide = sd >= 0 ? 1 : -1; }      // still behind: pull up alongside first
      }
      if (p.arm) { p.armT -= dt; if (p.armT <= 0) { p.arm = false; p.ramCd = 1.5 + Math.random() * 2; } }
      // the unmarked car: it hangs back out of sight and tries to spin the player with a PIT
      if (p.type === 'unmarked') {
        p.pitCd -= dt;
        if (p.role === 'pit') {
          p.pitT += dt;
          if (p.pitT > 7 || p.spinT > 0 || !p.sees) { p.role = 'chase'; p.slot = -1; p.pitCd = 6 + Math.random() * 5; }
        } else if (p.role !== 'block' && p.role !== 'form' && p.pitCd <= 0 && p.sees && p.spinT <= 0 && !P.intro && !P.hold && ps > 9) {
          const dpx = p.x - player.x, dpz = p.z - player.z, al2 = dpx * fx + dpz * fz, sd2 = dpx * rx + dpz * rz;
          if (al2 < -3 && al2 > -40 && Math.abs(sd2) < 14) { p.role = 'pit'; p.pitT = 0; p.pitSide = sd2 >= 0 ? 1 : -1; p.slot = -1; p.vslot = null; p.arm = false; }
        }
      }
      // a unit that cannot get going again (wedged against a wall, facing the wrong way) is taken off the road once it is out of shot
      if (p.role !== 'block' && !p.leave && !P.hold && !(p.outT > 0) && Math.abs(p.speed) < 1.5) p.lostT += dt; else p.lostT = Math.max(0, p.lostT - dt * 3);
      if (p.lostT > (d > 60 ? 2.5 : 6) && !inShot(p)) { remove(p); continue; }
      if (p.outT > 0) p.outT -= dt;
      drive(p, dt, player, d);
      p.brake = p.input.brake > 0 ? 1 : 0;
      VN.carVis.tilt(p, dt);
      if (p.spinT > 0 && Math.random() < dt * 10) {
        const sn = Math.sin(p.heading), cs = Math.cos(p.heading), s = Math.random() < 0.5 ? -0.8 : 0.8;
        VN.fx.smoke(p.x + cs * s - sn * 1.3, 0.22, p.z - sn * s - cs * 1.3, p.vx * 0.5, 0.5, p.vz * 0.5, 0.42, 0.9, 0.8, 1.0, 0.3);
      }
      // smoke from the hood while it is out of it, and a thin trail afterwards if it was badly knocked about
      const sm = p.outT > 0 ? 14 : (p.dmg && p.dmg.total > 25 ? 3 : 0);
      if (sm > 0 && Math.random() < dt * sm) {
        const sn = Math.sin(p.heading), cs = Math.cos(p.heading), s = (Math.random() - 0.5) * 0.9, hz = p.spec.len * 0.5 - 0.8;
        VN.fx.smoke(p.x + cs * s + sn * hz, 0.95, p.z - sn * s + cs * hz, p.vx * 0.3 + (Math.random() - 0.5) * 0.6, 1.4 + Math.random() * 0.8, p.vz * 0.3 + (Math.random() - 0.5) * 0.6, 0.55, 1.3, 1.5, 0.55, p.outT > 0 ? 0.5 : 0.25);
      }
    }
    if (P.wanted >= 5 && !P.intro && !H.active && !P.hold) heliStart(player, fx, fz);
    updateHeli(dt, time, player, night, ground, fx, fz, rx, rz);
    const seen = ground || H.sees;
    // where the car was over the last second and a half: shuffling back and forth on the spot is not getting away
    P.histT += dt;
    if (P.histT >= 0.5) { P.histT = 0; P.hx2 = P.hx1; P.hz2 = P.hz1; P.hx1 = P.hx0; P.hz1 = P.hz0; P.hx0 = player.x; P.hz0 = player.z; }
    // the radio: a fix on the car is logged twice a second
    P.fixT += dt;
    if (P.fixT >= 0.5) { P.fixT = 0; fixI = (fixI + 1) % FIX_N; fixX[fixI] = player.x; fixZ[fixI] = player.z; }
    if (P.wanted > 0) {
      if (seen) {
        P.unseen = 0; P.lastKnown.x = player.x; P.lastKnown.z = player.z; P.lastFix = time; P.tipT = 2;
        if (!P.intro && !P.hold) P.heat += dt;                 // the longer they keep you in sight, the more stars
      } else {
        P.unseen += dt;                                        // nobody has eyes on the car: the clock is running
        P.tipT -= dt;
        // ...and for a few seconds the units are still sent to where it was a moment ago: they close in until they see it
        // again - or until the radio goes quiet and they have to search around the last fix on their own
        if (P.tipT <= 0 && P.unseen < TIP_TIME) { P.tipT = 2; const k = (fixI + FIX_N - 3) % FIX_N; P.lastKnown.x = fixX[k]; P.lastKnown.z = fixZ[k]; P.lastFix = time; P.bfsTimer = 0; }
      }
      P.seen = seen;
      if (P.unseen >= C.EVADE_TIME) P.drop();
      if (P.heat >= HEAT_TIME && P.wanted < 5) { P.heat = 0; P.raise(); }
      let active = 0, onRoad = 0;
      for (const p of cars) { if (p.leave) continue; onRoad++; if (p.role !== 'block') active++; }   // the roadblocks are extra
      P.spawnTimer -= dt;
      if (!P.intro && active < C.POLICE_COUNT[P.wanted] && onRoad < MAX_ACTIVE && P.spawnTimer <= 0) {
        const short = C.POLICE_COUNT[P.wanted] - active;
        // seen: a fresh unit comes up the road behind the car; unseen: the units close in on the last fix from the side streets
        const ok = P.seen ? spawnBehind(player, fx, fz) : spawnUnit(player);
        P.spawnTimer = ok ? (short >= 3 ? 0.3 : short === 2 ? 0.7 : (P.wanted >= 4 ? 1.2 : 2.2)) : 0.5;      // a pack that has been lost is put back together quickly
      }
      if (P.block) {
        const B = P.block;
        B.t += dt;
        const passed = (B.axis === 0 ? player.z - B.coord : player.x - B.coord) * B.dir > 24;
        const off = B.axis === 0 ? Math.abs(player.x - VN.roadX(B.idx)) : Math.abs(player.z - VN.roadZ(B.idx));
        if (passed || B.t > 30 || P.wanted < 4) releaseBlock();
        else if (off > (B.axis === 0 ? VN.aveHW(B.idx) : C.ROAD_HW) + 5) { releaseBlock(); P.blockTimer = 5; }   // the car turned off the road: set one up on the new one
      } else if (P.wanted >= 4 && !P.intro && !P.hold) {
        P.blockTimer -= dt;
        if (P.blockTimer <= 0) P.blockTimer = planBlock(player) ? 18 + Math.random() * 8 : 4;
      }
      // the spike strip: laid across the road ahead of the car at five stars
      if (P.wanted >= 5 && !P.intro && !P.hold) {
        P.spikeTimer -= dt;
        if (!P.spike && P.spikeTimer <= 0) { P.spikeTimer = 15 + Math.random() * 10; planSpike(player, fx, fz); }
        if (P.spike) {
          P.spike.t += dt;
          if (P.spike.t > 50 || Math.hypot(player.x - P.spike.x, player.z - P.spike.z) > 240) { clearSpike(); P.spikeTimer = 8; }
        }
      }
      // the burst tyres: six seconds of a lower top speed and less grip, and sparks off the rims
      if (P.spikeT > 0) {
        P.spikeT -= dt;
        if (P.spikeT <= 0) { P.spikeT = 0; player.grip = P.spikeGrip || 7.5; }
        else if (Math.hypot(player.vx, player.vz) > 6 && Math.random() < dt * 26) {
          const sn = Math.sin(player.heading), cs = Math.cos(player.heading), vis = player.model ? player.model.vis : player.spec;
          for (const sg of [-1, 1]) {
            const lx = sg * vis.track, lz = vis.wheels[1];
            VN.fx.spark(player.x + cs * lx + sn * lz, 0.24, player.z - sn * lx + cs * lz,
              -player.vx * 0.3 + (Math.random() - 0.5) * 4, 1.4 + Math.random() * 2.2, -player.vz * 0.3 + (Math.random() - 0.5) * 4, 1.0, 0.72, 0.28, 0.32);
          }
        }
      }
      // boxed in: a unit within reach while the car is at a standstill or going nowhere
      const boxed = near > 0 && (ps < C.BUST_SPEED || Math.hypot(player.x - P.hx2, player.z - P.hz2) < 4.5);
      if (boxed && !P.intro && !P.hold) P.bustT += dt; else P.bustT = Math.max(0, P.bustT - dt * 2);
      if (P.bustT >= C.BUST_TIME) { P.bustT = 0; if (P.onBust) P.onBust(); }
    } else { P.bustT = 0; P.seen = false; }
  };

  function onUnitTraffic(c, imp, ox, oz) {
    if (imp < 3) return;
    const p = curUnit, d = Math.hypot(ox, oz) || 1;
    // only the unit that drove into the car loses it: it has to have been going fast, and closing at speed
    if (imp > 8 && curSpeed > 12 && (curVx * ox + curVz * oz) / d > 6) spin(p, P.time, 'traffic' + Math.round(imp));
  }

  // Physics + collisions, once per sub-step. Returns the hardest hit the player took from a unit.
  P.step = function (dt, time, player) {
    const cars = P.cars;
    let best = 0;
    // the spike strip: the car runs over it and the tyres go
    if (P.spike && P.spikeT <= 0) {
      const S = P.spike, dxs = player.x - S.x, dzs = player.z - S.z;
      const v = dxs * S.hx + dzs * S.hz, u = dxs * S.nx + dzs * S.nz;
      if (v > -S.len * 0.5 && v < S.len * 0.5 - S.gap && Math.abs(u) < 2.0) {
        P.spikeT = SPIKE_TIME; P.spikeGrip = player.grip;
        if (P.onSpike) P.onSpike();
        clearSpike();
      }
    }
    // burst tyres: the top speed and the grip are down for as long as they last
    if (P.spikeT > 0) {
      const sp = Math.hypot(player.vx, player.vz), cap = 66 * SPIKE_MUL;
      if (sp > cap) { const k = (cap + (sp - cap) * Math.min(1, dt * 8)) / sp; player.vx *= k; player.vz *= k; }
      player.grip = 4.0;
    }
    for (let k = 0; k < cars.length; k++) {
      const p = cars[k];
      VN.stepCar(p, p.input, dt);
      if (p.impact > 8) spin(p, time, 'wall' + Math.round(p.impact));      // ran into a wall or a pole: it spins out
      curUnit = p; curSpeed = Math.hypot(p.vx, p.vz); curVx = p.vx; curVz = p.vz;
      VN.traffic.collideWith(p, onUnitTraffic);
      VN.scenery.collideParked(p, null);
    }
    for (let a = 0; a < cars.length; a++) {
      const A = cars[a];
      for (let b = a + 1; b < cars.length; b++) {
        const B = cars[b];
        if (Math.abs(A.x - B.x) > 7 || Math.abs(A.z - B.z) > 7) continue;
        const sa = Math.hypot(A.vx, A.vz), sb = Math.hypot(B.vx, B.vz), va = A.speed, vb = B.speed, hx = Math.sin(A.heading), hz = Math.cos(A.heading), rx = B.x - A.x, rz = B.z - A.z;
        const avx = A.vx, avz = A.vz, bvx = B.vx, bvz = B.vz;                // velocities as they were before the contact
        const imp = VN.collideCars(A, B);
        if (imp < 2) continue;
        // the unit that drove into the other one loses it - but only at speed; a head-on takes both
        const ud = Math.hypot(rx, rz) || 1, ca = (avx * rx + avz * rz) / ud, cb = -(bvx * rx + bvz * rz) / ud;
        if (imp > 9) { if (sa > 9 && ca > 6) spin(A, time, 'unit' + Math.round(imp)); if (sb > 9 && cb > 6) spin(B, time, 'unit' + Math.round(imp)); }
      }
      if (Math.abs(A.x - player.x) < 12 && Math.abs(A.z - player.z) < 12) {
        // only ramming the police counts, not being rammed by them: compare the velocities with the
        // direction between the cars as it was before the contact pushed them apart
        const dx = A.x - player.x, dz = A.z - player.z, d = Math.hypot(dx, dz) || 1, pvx = player.vx, pvz = player.vz, avx = A.vx, avz = A.vz, sa = Math.hypot(avx, avz);
        const imp = VN.collideCars(player, A);
        if (imp <= 0) continue;
        if (A.role === 'ram') A.ramT = Math.min(A.ramT, 0.3);            // a ram is a shove, not a long push
        if (imp > best) { best = imp; P.contactX = (A.x + player.x) / 2; P.contactZ = (A.z + player.z) / 2; }
        // how fast each car was driving at the other before the contact pushed them apart
        const pc = (pvx * dx + pvz * dz) / d, uc = -(avx * dx + avz * dz) / d;
        // only the car that drove into the other one loses it: being rammed or rear-ended by a unit does not spin it out
        if (imp > 14 && sa > 8 && A.role !== 'ram' && pc > 3 && pc > uc * 0.5) spin(A, time, 'player' + Math.round(imp));
        // a PIT: the unmarked car catches the rear quarter, and the car is spun away from the nudge
        if (A.role === 'pit' && imp > 2 && pc > 1 && sa > 6) {
          const lat = (A.x - player.x) * -Math.cos(player.heading) + (A.z - player.z) * Math.sin(player.heading);
          player.w -= (lat > 0 ? 1 : -1) * 0.8;
        }
        if (imp > 2.5 && !P.intro && pc > 2 && time - A.lastHit > 3 && time - P.lastHit > 6) { A.lastHit = time; P.lastHit = time; P.raise(); }
      }
    }
    return best;
  };
})(window.VN = window.VN || {});
