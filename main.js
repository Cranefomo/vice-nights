(function (VN) {
  'use strict';
  const C = VN.CFG, W = VN.world;
  let THREE, renderer, scene, camera, time = 0, last = 0, state = 'loading', cash = 0, pending = null, fpsOn = true;
  let mapOpen = false, mapWasPaused = false;
  const IDLE = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const INTRO_INP = { throttle: 1, brake: 0, steer: 0, handbrake: false };      // the opening shot runs on rails
  const $ = (id) => document.getElementById(id);
  // The chase opens on the coastal highway: three stars, four units behind, 46 m/s toward the sunset glow.
  const START = C.START;

  const player = VN.player = {
    spec: null, mesh: null, mat: null,
    x: START.x, z: START.z, heading: START.heading, vx: 0, vz: 0, w: 0, steer: 0, speed: 0, vl: 0,
    maxSpeed: 66, accel: 15, brakeDecel: 26, grip: 7.5, slip: 4.2, latAcc: 15, mass: 1.35,
    wheelSpin: 0, roll: 0, pitch: 0, steerVis: 0, lights: 0, brake: 0, siren: 0, hazard: 0,
    slipping: false, impact: 0, accelLong: 0, accelLat: 0, surface: 0
  };
  const cam = { yaw: 0, blend: 1, x: 0, y: 3, z: 0, fov: 55, shake: 0, heat: 0, side: 0, dodgeId: -1, dodgeSide: 0, bustA: 0, bustR: 0, bustS: 0.5, sx: 0, sy: 0, sz: 0, lx: 0, ly: 1, lz: 0 };
  VN.view = { x: 0, z: 0, fx: 0, fz: -1 };
  const skidL = { on: false, x: 0, z: 0 }, skidR = { on: false, x: 0, z: 0 };
  let frameErrors = 0;
  const intro = { t: C.INTRO_TIME, ax: 0, az: 0 };
  let survive = 0, best = 0, slowT = 0, slowCool = 0, driftT = 0, driftBad = false, bustT = 0, crash = 0, hitX = 0, hitZ = 0, hitWall = false;

  // Quality ladder. Desktop starts on ULTRA and phones on MEDIUM; in AUTO the game steps down one level whenever
  // the frame rate stays below 45 FPS for 5 seconds, and says so in a small toast. ULTRA renders the mirror image
  // for the wet road at full resolution with the widest streak kernel, HIGH at half resolution; the lower levels
  // shrink the picture, and from MINIMUM down the road only shows the lamp streaks, no mirror pass.
  const LEVELS = [
    { scale: 1.0, samples: 4, bloom: true, refl: true, reflScale: 1.0, taps: 8 },
    { scale: 1.0, samples: 4, bloom: true, refl: true, reflScale: 0.5, taps: 5 },
    { scale: 1.0, samples: 0, bloom: true, refl: true, reflScale: 0.4, taps: 4 },
    { scale: 0.8, samples: 0, bloom: true, refl: true, reflScale: 0.33, taps: 3 },
    { scale: 0.64, samples: 0, bloom: true, refl: false, reflScale: 0.33, taps: 1 },
    { scale: 0.5, samples: 0, bloom: false, refl: false, reflScale: 0.33, taps: 1 }
  ];
  const QNAMES = ['ULTRA', 'HIGH', 'MEDIUM', 'LOW', 'MINIMUM', 'LOWEST'];
  // A phone or tablet (decided in core.js, the first script, because the scenery reads it while it loads).
  const isPhone = VN.isPhone;
  const DEFAULT_LEVEL = isPhone ? 2 : 0;
  // Phones: fewer traffic and police cars, the small props drawn closer in, the mirror image without them.
  if (isPhone) { VN.CFG.MAX_TRAFFIC = 12; VN.CFG.POLICE_COUNT = [0, 2, 3, 3, 4, 6]; }
  const SLOW_FPS = 45, SLOW_SECONDS = 5;
  const perf = { acc: 0, frames: 0, fps: 60, slowT: 0, level: DEFAULT_LEVEL, auto: true, warm: 0, lock: false };
  // Lock quality: the preset never steps down on its own. It is remembered between visits where the browser allows it.
  try { perf.lock = window.localStorage.getItem('vice.lock') === '1'; } catch (e) { /* private mode: the lock lasts for this visit only */ }
  function setLock(on) {
    perf.lock = !!on; perf.slowT = 0;
    try { window.localStorage.setItem('vice.lock', perf.lock ? '1' : '0'); } catch (e) { /* the lock lasts for this visit only */ }
    if (VN.quality && VN.quality.onChange) VN.quality.onChange();
  }

  function applyQuality() {
    const L = LEVELS[perf.level];
    VN.post.scale = L.scale; VN.post.samples = L.samples; VN.post.bloom = L.bloom; VN.post.reflections = L.refl;
    if (VN.puddles) VN.puddles.scale = L.reflScale;
    VN.U.uTaps.value = L.taps;
    VN.post.rebuild();
    if (VN.quality && VN.quality.onChange) VN.quality.onChange();
  }
  function resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const pr = Math.min(window.devicePixelRatio || 1, 1.5);
    const bw = Math.round(w * pr), bh = Math.round(h * pr);
    renderer.setSize(bw, bh, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    VN.post.resize(bw, bh);
  }
  function perfTick(dt) {
    if (dt > 0.25) return;                      // the tab was away: not a measurement
    perf.acc += dt; perf.frames++;
    if (perf.acc < 0.5) return;
    perf.fps = perf.frames / perf.acc; perf.acc = 0; perf.frames = 0; perf.warm += 0.5;
    if (perf.auto && !perf.lock && state === 'playing' && perf.warm > 3) {
      if (perf.fps < SLOW_FPS) {
        perf.slowT += 0.5;
        if (perf.slowT >= SLOW_SECONDS && perf.level < LEVELS.length - 1) {
          perf.level++; perf.slowT = 0; perf.warm = 0; applyQuality();
          VN.hud.toast('Graphics: ' + QNAMES[perf.level] + '  \u00b7  FPS BELOW ' + SLOW_FPS, 2);
        }
      } else perf.slowT = 0;
    }
    if (fpsOn) VN.hud.setFps(Math.round(perf.fps) + ' FPS  ' + (perf.auto ? 'AUTO ' : '') + QNAMES[perf.level] + (perf.lock ? '  LOCKED' : ''));
  }
  // The current preset as it is shown when G is pressed and in the menus.
  function presetLabel() { return 'Graphics: ' + QNAMES[perf.level] + (perf.auto ? ' (AUTO)' : ''); }
  function cycleQuality() {
    if (perf.auto) { perf.auto = false; perf.level = 0; }
    else if (perf.level < LEVELS.length - 1) perf.level++;
    else { perf.auto = true; perf.level = DEFAULT_LEVEL; perf.slowT = 0; }
    applyQuality();
    VN.hud.toast(presetLabel(), 2);
  }

  // ------------------------------------------------------------------ game flow
  // Drops the player straight into the chase: rolling at speed on the highway, three stars, units on the tail.
  function startChase() {
    state = 'playing';
    VN.audio.init();
    $('title').classList.add('off'); $('bars').classList.add('on');
    VN.hud.hideBust(); VN.hud.show(true); VN.hud.setBoxed(0); $('pause').classList.remove('on');
    VN.sky.t = C.START_TIME; VN.sky.apply();
    const fx = Math.sin(START.heading), fz = Math.cos(START.heading);
    player.x = START.x; player.z = START.z; player.heading = START.heading; player.w = 0; player.steer = 0;
    player.vx = fx * START.speed; player.vz = fz * START.speed; player.speed = START.speed; player.roll = 0; player.pitch = 0; player.slideT = 0;
    if (VN.damage) VN.damage.reset(player);
    if (VN.carModel.repair) VN.carModel.repair();
    for (let z = START.z + 20; z > START.z - 260; z -= 40) VN.traffic.clearNear(START.x, z, 40);      // an empty road for the opening shot
    VN.police.startChase(player);
    VN.nos.reset();
    VN.music.setScene('chase'); VN.music.setIntensity(VN.police.wanted);
    intro.t = 0; survive = 0; slowT = 0; slowCool = 0; driftT = 0; driftBad = false; pending = null;
    skidL.on = skidR.on = false;
    $('fade').classList.remove('on');
    // opening shot: a low camera at the roadside, ahead of the car
    intro.ax = player.x - fz * START.camSide + fx * START.camAhead; intro.az = player.z + fx * START.camSide + fz * START.camAhead;
    cam.yaw = player.heading; cam.blend = 1; cam.shake = 0;
    VN.hud.message('ESCAPE THE POLICE', '3 STARS &middot; SURVIVE THE CHASE', 3.6);
    $('game').focus();
  }
  function start() { if (state === 'title') startChase(); }
  // The pause panel: RESUME and FULL SCREEN (the full-screen button is hidden where the browser has no Fullscreen API).
  function togglePause() {
    if (state === 'playing') { state = 'paused'; $('pause').classList.add('on'); }
    else if (state === 'paused') { state = 'playing'; $('pause').classList.remove('on'); last = performance.now(); }
  }
  // The full-screen map: the game stands still while it is open and carries on (or stays paused) when it closes.
  function setMap(on) {
    if (on === mapOpen) return;
    if (on && state !== 'playing' && state !== 'paused') return;
    mapOpen = on;
    if (on) { mapWasPaused = state === 'paused'; state = 'paused'; }
    else if (!mapWasPaused) { state = 'playing'; last = performance.now(); }
    VN.hud.showMap(on);
  }
  function relocate(reason) {
    if (reason === 'water') {
      player.x = START.x; player.z = VN.clamp(player.z, -440, 440); player.heading = Math.PI;
      VN.hud.message('SPLASH!', 'Fished out of the ocean', 2.2);
    } else {
      const n = VN.nearestNode(player.x, player.z);
      player.x = VN.roadX(n.i); player.z = VN.roadZ(n.j) + 1.9; player.heading = Math.PI / 2;
    }
    player.vx = player.vz = 0; player.w = 0; player.speed = 0; player.steer = 0; player.slideT = 0;
    if (VN.damage) VN.damage.reset(player);
    if (VN.carModel.repair) VN.carModel.repair();
    VN.police.scatter(player);
    VN.traffic.clearNear(player.x, player.z, 32);
    cam.yaw = player.heading; cam.blend = 1;
    skidL.on = skidR.on = false;
  }
  function beginFade(reason, delay) {
    if (state !== 'playing') return;
    state = 'fade';
    $('fade').classList.add('on');
    pending = { t: delay || 0.55, fn: function () { relocate(reason); $('fade').classList.remove('on'); state = 'playing'; } };
  }
  // Boxed in for three seconds: the chase is over.
  function onBust() {
    if (state !== 'playing') return;
    state = 'busted'; bustT = 0; cam.bustA = 0; cam.bustR = 0;
    VN.police.hold = true;
    const isBest = survive > best;
    if (isBest) best = survive;
    VN.hud.setBoxed(0);
    VN.hud.message('', '', 0.01);                 // nothing left showing behind the PULLED OVER screen
    $('popups').textContent = '';
    VN.hud.showBust(survive, best, isBest);
    VN.audio.bust();
    VN.music.setScene('off');
    $('bars').classList.remove('on');
  }
  function bonus(amount, label) {
    cash += amount;
    VN.hud.setCash(cash, true);
    VN.hud.bonus('+' + amount + ' ' + label);
    VN.audio.bonus();
  }
  // ------------------------------------------------------------------ settings menu
  let settingsOpen = false, settingsWasPlaying = false;
  function refreshSettings() {
    const box = $('setQ');
    if (!box) return;
    if (!box.children.length) {
      ['AUTO'].concat(QNAMES).forEach(function (name, i) {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'qbtn'; b.textContent = name; b.setAttribute('data-q', i === 0 ? 'auto' : String(i - 1));
        box.appendChild(b);
      });
    }
    for (const b of box.children) b.classList.toggle('on', b.getAttribute('data-q') === (perf.auto ? 'auto' : String(perf.level)));
    const cur = presetLabel(), sc = $('setCur'), pq = $('pauseQ');
    if (sc) sc.textContent = cur;
    if (pq) pq.textContent = cur;
    for (const b of document.querySelectorAll('#settings [data-s]')) b.classList.toggle('on', (b.getAttribute('data-s') === '1') === !!VN.audio.on);
    for (const b of document.querySelectorAll('#settings [data-f]')) b.classList.toggle('on', (b.getAttribute('data-f') === '1') === fpsOn);
    for (const b of document.querySelectorAll('#settings [data-l]')) b.classList.toggle('on', (b.getAttribute('data-l') === '1') === perf.lock);
  }
  function openSettings() {
    if (settingsOpen) return;
    if (mapOpen) setMap(false);
    settingsOpen = true; settingsWasPlaying = state === 'playing';
    if (settingsWasPlaying) { state = 'paused'; VN.hud.message('', '', 0.01); }
    $('settings').classList.add('on');
    refreshSettings();
  }
  function closeSettings() {
    if (!settingsOpen) return;
    settingsOpen = false;
    $('settings').classList.remove('on');
    if (settingsWasPlaying && state === 'paused') { state = 'playing'; last = performance.now(); }
    settingsWasPlaying = false;
    $('game').focus();
  }

  function onKey(k) {
    if (settingsOpen) { if (k === 'Escape' || k === 'enter') closeSettings(); else if (k === 'KeyG') cycleQuality(); return; }
    if (mapOpen) { if (k === 'Tab' || k === 'enter' || k === 'Escape' || k === 'KeyP') setMap(false); return; }
    if (k === 'enter') {
      if (state === 'title' || (state === 'busted' && bustT > 0.9)) startChase();
      else if (state === 'paused') togglePause();
      return;
    }
    if (k === 'KeyM') { const on = VN.audio.toggle(); VN.hud.message(on ? 'SOUND ON' : 'SOUND OFF', '', 1.2); return; }      // also on the title screen, where it mutes the menu music
    if (state === 'title' || state === 'busted') return;
    if (k === 'KeyP' || k === 'Escape') togglePause();
    else if (k === 'Tab') setMap(true);
    else if (k === 'KeyF') { fpsOn = !fpsOn; if (!fpsOn) VN.hud.setFps(''); }
    else if (k === 'KeyG') cycleQuality();
    else if (k === 'KeyR' && state === 'playing') beginFade('reset', 0.35);
  }

  // ------------------------------------------------------------------ collisions with the player
  function hit(imp, x, z, wall) { if (imp > crash) { crash = imp; hitX = x; hitZ = z; hitWall = !!wall; } }
  // Only contacts the player drove into count: being rear-ended while parked does not.
  const pre = { vx: 0, vz: 0 };
  function onTrafficHit(car, imp, ox, oz) {
    if (imp <= 1.5) return;
    const l = Math.hypot(ox, oz) || 1;
    hit(imp, player.x + ox / l * 1.9, player.z + oz / l * 1.9);
    if (time - car.lastHit <= 4) return;
    if ((pre.vx * ox + pre.vz * oz) / l < 2) return;
    car.lastHit = time; VN.police.raise();
  }
  function onParkedHit(car, imp, ox, oz) {
    if (imp <= 1.5) return;
    const l = Math.hypot(ox, oz) || 1;
    hit(imp, player.x + ox / l * 1.9, player.z + oz / l * 1.9);
  }

  // ------------------------------------------------------------------ camera
  function setFov(f) {
    if (Math.abs(f - cam.fov) > 0.05) { cam.fov = f; camera.fov = f; camera.updateProjectionMatrix(); }
  }
  function camClear(dx, dz, len) {
    const n = Math.ceil(len / 0.5);
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      if (W.inBuilding(player.x + dx * t, player.z + dz * t)) return Math.max(0.12, (s - 1.3) / n);
    }
    return 1;
  }
  // Tall, thin things the chase camera must not sit behind: lamp posts, signal poles, palm trunks, phone booths and planters.
  let blockers = null;
  function camBlockers() {
    if (!blockers) {
      blockers = [];
      for (const q of W.poles) blockers.push({ x: q.x, z: q.z, r: 0.14 });
      for (const q of W.palms) blockers.push({ x: q.x, z: q.z, r: 0.3 * q.s });
      for (const q of W.circles) if (q.r >= 0.6) blockers.push({ x: q.x, z: q.z, r: q.r * 0.7 });
    }
    return blockers;
  }
  // One of them on the line between the camera and the car: slide sideways so that it does not fill the screen.
  // (Only when slow: at speed they are gone in a frame.) (bx, bz) points from the car to the camera, dist is how far back the camera sits.
  const dodge = { x: 0, z: 0 };
  function camDodge(px, pz, bx, bz, dist, sp, dt) {
    const ux = -bz, uz = bx, thr = 1 - VN.smoothstep(8, 20, sp), reach = dist + 0.6;
    let want = 0, id = -1, side = 0;
    if (thr > 0.01) {
      const list = camBlockers();
      for (let i = 0; i < list.length; i++) {
        const q = list[i], ox = q.x - player.x, oz = q.z - player.z, back = ox * bx + oz * bz, lat = ox * ux + oz * uz;
        if (back < 0.4 || back > reach || Math.abs(lat) > q.r + 0.25) continue;
        // far enough round that the sight line to the near corner of the tail clears it: the nearer the tail, the further round it has to go
        const k = VN.clamp((dist - back) / Math.max(0.5, dist - 2.3), 0, 0.92);      // 0 at the camera, 1 at the tail of the car
        const need = Math.min(3.5, (Math.abs(lat) + q.r + 0.2 + 0.95 * k) / (1 - k)) * thr;
        if (need > Math.abs(want)) { want = need; id = i; side = i === cam.dodgeId ? cam.dodgeSide : (lat >= 0 ? 1 : -1); }      // once round one, stay on that side while it is in the way
      }
    }
    cam.dodgeId = id; cam.dodgeSide = side;
    want *= side;
    if (want !== 0 && W.inBuilding(px + ux * want, pz + uz * want)) want = -want;
    if (want !== 0 && W.inBuilding(px + ux * want, pz + uz * want)) want = 0;
    cam.side = VN.damp(cam.side, want, 5, dt);
    if (cam.side !== 0 && !W.inBuilding(px + ux * cam.side, pz + uz * cam.side)) { px += ux * cam.side; pz += uz * cam.side; }
    dodge.x = px; dodge.z = pz;
    return dodge;
  }
  function updateCamera(dt) {
    let px, py, pz, lx, ly, lz;
    const sp = Math.hypot(player.vx, player.vz), sf = VN.clamp(sp / 60, 0, 1);
    if (state === 'title') {
      // slow pendulum around the parked car, always looking toward the sunset
      const a = 1.79 + 0.55 * Math.sin(time * 0.13);
      px = player.x + Math.sin(a) * 8.6; pz = player.z + Math.cos(a) * 8.6; py = 1.9 + 0.35 * Math.sin(time * 0.21);
      lx = player.x; ly = 0.9; lz = player.z;
      cam.yaw = a + Math.PI; cam.blend = 0;
      setFov(50);
    } else if (state === 'busted') {
      // slow drift around the stopped car, kept on the side with the most room: a full orbit would carry the camera through the buildings
      if (!cam.bustR) {
        const base = cam.yaw + Math.PI;
        let best = base, bestK = 1, bestS = 0.5, bestScore = -1;
        for (let i = 0; i < 24; i++) {
          const b = base + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / 12);      // out from the current direction, alternating sides
          for (const sw of [0.5, 0.25, 0.1]) {                                       // how far it may drift either way before it meets a wall
            let k = 1;
            for (let s = -2; s <= 2; s++) k = Math.min(k, camClear(Math.sin(b + s * sw * 0.5) * 9.5, Math.cos(b + s * sw * 0.5) * 9.5, 9.5));
            const score = k + sw * 0.2;
            if (score > bestScore + 1e-6) { bestScore = score; best = b; bestK = k; bestS = sw; }
          }
        }
        cam.bustA = best; cam.bustR = 9.5 * bestK; cam.bustS = bestS;
      }
      const a = cam.bustA + cam.bustS * Math.sin(bustT * 0.3), R = cam.bustR;
      px = player.x + Math.sin(a) * R; pz = player.z + Math.cos(a) * R; py = 2.4 + Math.min(bustT, 3) * 0.5;
      lx = player.x; ly = 0.9; lz = player.z;
      setFov(50);
      const dd = camDodge(px, pz, Math.sin(a), Math.cos(a), R, 0, dt);      // nothing between the lens and the car
      px = dd.x; pz = dd.z;
    } else if (intro.t < C.INTRO_TIME) {
      // Opening shot: the camera sits low at the roadside, the car roars past with the police on its tail,
      // then the camera sweeps in behind it and settles into the chase view.
      const u = intro.t / C.INTRO_TIME, dist = 6.3 + sf * 2.3, height = 2.3 + sf * 0.4;
      const sn = Math.sin(player.heading), cs = Math.cos(player.heading), pass = START.camAhead / START.speed;
      if (intro.t < pass) { px = intro.ax; py = 0.42; pz = intro.az; }
      else {
        const v = (intro.t - pass) / (C.INTRO_TIME - pass), e = v * v * v * (v * (v * 6 - 15) + 10);
        // the sweep rises over the pursuing pack before settling behind the car
        px = VN.lerp(intro.ax, player.x - sn * dist, e); py = VN.lerp(0.42, height, e) + Math.sin(Math.PI * e) * 2.2; pz = VN.lerp(intro.az, player.z - cs * dist, e);
      }
      const w = VN.smoothstep(0.45, 1, u);
      lx = VN.lerp(player.x + sn * 0.8, player.x + sn * 2.4, w); ly = VN.lerp(0.7, 1.1, w); lz = VN.lerp(player.z + cs * 0.8, player.z + cs * 2.4, w);
      setFov(VN.lerp(38, 58 + sf * 16, VN.smoothstep(0.25, 1, u)));
      cam.yaw = player.heading; cam.blend = 1;
    } else {
      let target = player.heading;
      if (sp > 5 && player.speed > 0) target = player.heading + VN.angleDiff(Math.atan2(player.vx, player.vz), player.heading) * 0.5;
      cam.yaw += VN.angleDiff(target, cam.yaw) * (1 - Math.exp(-dt * (3.0 + 3.5 * sf)));
      // with the police on the tail the camera pulls back and up, so the units behind the car stay in view
      const dist = 5.9 + sf * 1.9 + cam.heat * 2.7, height = 2.05 + sf * 0.35 + cam.heat * 1.1;
      const dx = -Math.sin(cam.yaw) * dist, dz = -Math.cos(cam.yaw) * dist;
      const k = camClear(dx, dz, dist);
      px = player.x + dx * k; pz = player.z + dz * k; py = height;
      const dd = camDodge(px, pz, -Math.sin(cam.yaw), -Math.cos(cam.yaw), dist * k, sp, dt);
      px = dd.x; pz = dd.z;
      lx = player.x + Math.sin(player.heading) * 2.4; ly = 1.1; lz = player.z + Math.cos(player.heading) * 2.4;
      setFov(58 + sf * 16 + VN.nos.fov);
      if (cam.blend < 1) {
        cam.blend = Math.min(1, cam.blend + dt / 1.6);
        const e = cam.blend * cam.blend * (3 - 2 * cam.blend);
        px = cam.sx + (px - cam.sx) * e; py = cam.sy + (py - cam.sy) * e; pz = cam.sz + (pz - cam.sz) * e;
      }
    }
    cam.shake *= Math.exp(-dt * 9);
    // camera shake: from impacts, and a fine vibration at top speed
    const sh = Math.max(cam.shake, state === 'playing' ? VN.smoothstep(44, 66, sp) * 0.09 : 0, VN.nos.shake);
    camera.position.set(px + Math.sin(time * 71) * sh * 0.12, py + Math.sin(time * 53) * sh * 0.18, pz + Math.cos(time * 67) * sh * 0.12);
    camera.lookAt(lx, ly, lz);
    cam.x = px; cam.y = py; cam.z = pz;
    const v = VN.view;
    v.x = px; v.z = pz;
    v.fx = lx - px; v.fz = lz - pz;
    const l = Math.hypot(v.fx, v.fz) || 1;
    v.fx /= l; v.fz /= l;
  }
  // True when the camera sits inside a vehicle's footprint and below its roof.
  function cameraInside(c) {
    if (cam.y > c.top + 0.05) return false;
    const sn = Math.sin(c.heading), cs = Math.cos(c.heading), dx = cam.x - c.x, dz = cam.z - c.z;
    return Math.abs(dx * cs - dz * sn) < c.spec.width * 0.5 + 0.35 && Math.abs(dx * sn + dz * cs) < c.spec.len * 0.5 + 0.35;
  }

  // ------------------------------------------------------------------ frame
  function update(dt) {
    const P = VN.police, U = VN.U;
    if (state !== 'title') VN.sky.update(dt);          // the sky waits at sunset until the drive starts
    const night = VN.sky.night;
    const inp = state !== 'playing' ? IDLE : (intro.t < C.INTRO_TIME ? INTRO_INP : VN.readInput());
    VN.nos.update(dt, time, player, inp);          // nitro: the bottle, the flames, the trail and the speed lines
    if (state === 'playing') {
      if (intro.t < C.INTRO_TIME) {
        intro.t += dt;
        if (intro.t >= C.INTRO_TIME) { P.intro = false; $('bars').classList.remove('on'); }
      }
      if (P.wanted > 0) survive += dt;
    } else if (state === 'busted') bustT += dt;

    // physics in sub-steps so low frame rates stay stable
    const steps = Math.max(1, Math.min(4, Math.ceil(dt / 0.0125))), h = dt / steps;
    crash = 0;
    for (let s = 0; s < steps; s++) {
      VN.stepCar(player, inp, h);
      if (player.impact > 1.5) hit(player.impact, player.wallX, player.wallZ, true);
      pre.vx = player.vx; pre.vz = player.vz;
      VN.traffic.collideWith(player, onTrafficHit);
      VN.scenery.collideParked(player, onParkedHit);
      const imp3 = P.step(h, time, player);
      if (imp3 > 1.5) hit(imp3, P.contactX, P.contactZ);
    }
    P.think(dt, time, player, night);
    VN.traffic.update(dt, time, player, P.cars, night);
    VN.puddles.update(dt, time, player, P.cars, VN.traffic.cars);

    const sn = Math.sin(player.heading), cs = Math.cos(player.heading), spec = player.spec;
    if (crash > 2.5) {
      // sparks fly from the point of impact
      if (hitWall && VN.crash) VN.crash.wall(player, hitX, hitZ, player.wallNx, player.wallNz, crash);      // two cars throw their own sparks and debris (VN.collideCars)
      cam.shake = Math.min(0.75, cam.shake + crash * 0.025);
      VN.post.flash = Math.min(0.2, crash * 0.007);
      if (crash > 6 && driftT > 0) driftBad = true;
      if (crash > 12 && slowCool <= 0 && state === 'playing') { slowT = 0.5; slowCool = 1.8; }     // big crash: half a second of slow motion
    }

    // body lean, tyre smoke, skid marks
    VN.carVis.tilt(player, dt);
    const sliding = player.slipping && Math.abs(player.speed) > 2.5, dust = player.surface === 2 ? 1 : 0;
    if (player.slipping && Math.abs(player.speed) > 11 && !dust && state === 'playing') driftT += dt;
    else if (driftT > 0) { if (driftT > 1.1 && !driftBad) { bonus(100, 'DRIFT'); VN.nos.add(0.12); } driftT = 0; driftBad = false; }
    const vis = player.model ? player.model.vis : spec;          // rear tyres of whatever car is drawn
    for (let w = 0; w < 2; w++) {
      const lx = (w === 0 ? -1 : 1) * vis.track, lz = vis.wheels[1];
      const wx = player.x + cs * lx + sn * lz, wz = player.z - sn * lx + cs * lz;
      VN.fx.skid(w === 0 ? skidL : skidR, wx, wz, sliding && !dust, 0.42, 0.26);
      // a short, thin puff at the wheel, gone in about a second
      if (sliding && Math.random() < dt * 10) {
        // The puff is carried along with the car and slips back only a little, so it stays a short wisp behind the
        // wheel instead of flying into the camera, which is a few metres behind.
        const sp = Math.hypot(player.vx, player.vz), back = 2.0 + Math.random() * 1.5;
        const dx = sp > 1 ? player.vx / sp : -sn, dz = sp > 1 ? player.vz / sp : -cs, k = Math.max(0, sp - back);
        VN.fx.smoke(wx - sn * 0.35, 0.3, wz - cs * 0.35, dx * k + (Math.random() - 0.5) * 0.8, 0.9 + Math.random() * 0.6, dz * k + (Math.random() - 0.5) * 0.8,
          0.5, 1.1, 0.75 + Math.random() * 0.3, dust ? 1.1 : 1.0, 0.45, dust);
      }
    }
    player.lights = VN.sky.lamp > 0.45 ? 1 : 0;
    player.brake = (inp.brake > 0 && player.speed > 0.5) || inp.handbrake ? 1 : 0;

    // near miss: slipping past a moving car with centimetres to spare
    const psp = Math.hypot(player.vx, player.vz);
    if (psp > 14 && state === 'playing') {
      const fx = player.vx / psp, fz = player.vz / psp;
      for (const c of VN.traffic.cars) {
        if (c.mode === 'wreck' || time - c.lastHit < 1.2 || time - (c.nmT || -99) < 4) continue;
        const dx = c.x - player.x, dz = c.z - player.z;
        if (Math.abs(dx) > 9 || Math.abs(dz) > 9) continue;
        if (Math.abs(dx * fx + dz * fz) < 2.2 && Math.abs(-dx * fz + dz * fx) < 3.0 && Math.hypot(c.vx - player.vx, c.vz - player.vz) > 10) {
          c.nmT = time;
          bonus(50, 'NEAR MISS');
          VN.nos.add(0.10);
          VN.audio.whoosh();
          cam.shake = Math.min(0.75, cam.shake + 0.12);
        }
      }
    }

    // pickups
    W.updatePickups(time, player.x, player.z, function (p) {
      cash += p.value;
      VN.hud.setCash(cash, true);
      VN.hud.popup('+$' + p.value);
      VN.nos.add(0.15);
      VN.audio.chime();
      VN.fx.burst(p.x, 1.2, p.z, 12, 5, 0.4, 1, 0.55);
    });
    VN.scenery.refreshPickups();
    VN.scenery.update(dt, time, player);
    VN.props.update(dt);
    if (VN.people && VN.people.update) VN.people.update(dt, time, player, P.cars, VN.traffic.cars);

    // headlights, underglow, police lights on the ground
    U.uHeadPos.value.set(player.x + sn * 1.6, 0.6, player.z + cs * 1.6);
    U.uHeadDir.value.set(sn, -0.03, cs).normalize();
    U.uHeadOn.value = player.lights * (VN.damage ? VN.damage.lampsOk(player, true) : 1);
    U.uUnder.value.set(player.x, player.z, 2.3, 1.0);
    const pol = U.uPol.value;
    for (let k = 0; k < 8; k++) pol[k].w = 0;
    const nears = [null, null, null, null, null, null, null, null], nd = [1e12, 1e12, 1e12, 1e12, 1e12, 1e12, 1e12, 1e12];
    for (const p of P.cars) {
      const d = (p.x - cam.x) * (p.x - cam.x) + (p.z - cam.z) * (p.z - cam.z);
      for (let k = 0; k < 8; k++) if (d < nd[k]) { for (let q = 7; q > k; q--) { nd[q] = nd[q - 1]; nears[q] = nears[q - 1]; } nd[k] = d; nears[k] = p; break; }
    }
    for (let k = 0; k < 8; k++) if (nears[k] && nears[k].siren) pol[k].set(nears[k].x, nears[k].z, nears[k].phase, 1.9);
    player.mat.uniforms.uGlow.value.set(0.05, 0.75, 1.0, 1.0);

    if (state === 'playing' && W.waterDepth(player.x, player.z, time) > 0.55) beginFade('water');
    if (pending) { pending.t -= dt; if (pending.t <= 0) { const fn = pending.fn; pending = null; fn(); } }

    let close = false;
    for (const p of P.cars) if (!p.leave && Math.abs(p.x - player.x) < 16 && Math.abs(p.z - player.z) < 16) { close = true; break; }
    cam.heat = VN.damp(cam.heat, close && state === 'playing' && intro.t >= C.INTRO_TIME ? 1 : 0, 2.2, dt);
    updateCamera(dt);

    if (VN.people && VN.people.draw) VN.people.draw();
    VN.carVis.begin();
    VN.scenery.drawParked();
    VN.carVis.draw(player, time);
    // A vehicle that swallows the camera (a bus queued right behind the player) would fill the screen
    // with its own inside, so it is not drawn while the camera is inside its footprint.
    for (const c of VN.traffic.cars) { const hide = cameraInside(c); c.mesh.visible = !hide; if (!hide) VN.carVis.draw(c, time); }
    for (const c of P.cars) { const hide = cameraInside(c); c.mesh.visible = !hide; if (!hide) VN.carVis.draw(c, time); }
    VN.carVis.end();
    VN.fx.update(dt);
    if (VN.crash) VN.crash.update(dt);
    VN.hud.update(dt, time, player);
    VN.hud.setTimer(survive);
    VN.hud.setBoxed(P.bustT / C.BUST_TIME);

    let sd = 1e9;
    for (const p of P.cars) { const d = Math.hypot(p.x - player.x, p.z - player.z); if (d < sd) sd = d; }
    const H = P.heli;
    VN.audio.update(time, player.speed, inp.throttle, Math.abs(player.vl) + (inp.handbrake && Math.abs(player.speed) > 4 ? 6 : 0), sd, state === 'playing', H.active ? Math.hypot(H.x - player.x, H.z - player.z) : 1e9);
  }

  let uiState = '', rotResume = false;
  function frame(now) {
    requestAnimationFrame(frame);
    let dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0) || dt > 0.25) dt = 1 / 60;
    // A phone held upright shows the hint to turn it: the game stands still and nothing is drawn behind the hint.
    const blocked = !!(VN.touch && VN.touch.blocked);
    if (blocked && state === 'playing') { state = 'paused'; rotResume = true; }
    if (!blocked && rotResume) { rotResume = false; if (state === 'paused') state = 'playing'; }
    if (uiState !== state) { uiState = state; document.body.classList.toggle('playing', state === 'playing'); }
    if (blocked) return;                        // nothing is drawn behind the hint to turn the phone
    perfTick(dt);
    if (dt > 0.05) dt = 0.05;
    if (state !== 'paused' && frameErrors < 3) {
      // big crashes run in slow motion for half a second
      let ts = 1;
      if (slowT > 0) { slowT -= dt; ts = VN.lerp(1, 0.25, VN.clamp(slowT / 0.12, 0, 1)); }
      if (slowCool > 0) slowCool -= dt;
      const sdt = dt * ts;
      time += sdt; VN.U.uTime.value = time;
      try { update(sdt); } catch (e) { frameErrors++; if (frameErrors === 1) console.error('frame error', e); }
    }
    // an impact flash, a flatter picture in slow motion
    VN.post.flash *= Math.exp(-dt * 9);
    VN.post.sat = VN.damp(VN.post.sat, slowT > 0 ? 0.72 : 1 + 0.10 * VN.sky.night, 10, dt);
    VN.post.render(scene, camera, VN.lerp(0.35, 0.50, VN.sky.night), VN.lerp(0.95, 1.3, VN.sky.night));
    VN.music.update(dt);
    if (mapOpen) VN.hud.drawFullMap(player, now / 1000);
  }

  // ------------------------------------------------------------------ boot
  VN.boot = function () {
    THREE = VN.THREE;
    VN.initCore();
    const q = new URLSearchParams(location.search);
    renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    renderer.autoClear = false;
    renderer.setPixelRatio(1);
    renderer.info.autoReset = false;
    scene = new THREE.Scene();
    VN.scene = scene;                        // for tests and tools
    camera = new THREE.PerspectiveCamera(55, 1, 0.5, 6000);
    camera.layers.enable(1);

    W.generate();
    VN.scenery.build(scene);
    VN.props.build(scene);
    if (VN.people && VN.people.init) VN.people.init(scene);
    VN.sky.init(scene);
    VN.carVis.init(scene);
    VN.fx.init(scene);
    if (VN.crash) VN.crash.init(scene);
    VN.nos.init(scene);
    VN.puddles.init(scene);
    VN.traffic.init(scene);
    VN.police.init(scene);
    VN.hud.init();
    VN.post.init(renderer);
    if (VN.touch) {
      VN.touch.onBlock = function (blocked) {
        if (blocked) { VN.setKeys({}); VN.steerAxis = null; VN.audio.suspend(); }
        else { VN.audio.resume(); last = performance.now(); }
      };
      VN.touch.init();
    }
    if (q.has('q')) { perf.auto = false; perf.level = VN.clamp(parseInt(q.get('q'), 10) || 0, 0, LEVELS.length - 1); }
    VN.quality = {
      set: function (n) { perf.auto = false; perf.level = VN.clamp(n | 0, 0, LEVELS.length - 1); perf.slowT = 0; applyQuality(); return QNAMES[perf.level]; },
      auto: function () { perf.auto = true; perf.level = DEFAULT_LEVEL; perf.slowT = 0; applyQuality(); return QNAMES[perf.level]; },
      lock: setLock, get locked() { return perf.lock; }, names: QNAMES, get level() { return perf.level; }, get isAuto() { return perf.auto; }, onChange: null
    };
    resize();
    applyQuality();
    window.addEventListener('resize', resize);

    const pc = VN.carVis.make('sports', VN.hex('#ff2e97'));
    player.spec = pc.spec; player.mesh = pc.mesh; player.mat = pc.mat; player.type = pc.type;
    scene.add(pc.mesh);
    VN.U.uUnderCol.value.setRGB(0.05, 0.75, 1.0);
    VN.traffic.populate(player);

    // Draw one frame with every hidden mesh switched on, so all shaders are compiled and linked
    // before the drive starts instead of hitching the first time night lights or smoke appear.
    {
      const hidden = [];
      const warm = function (o) { if (!o.visible) { hidden.push(o); o.visible = true; } };
      scene.traverse(warm);
      if (VN.fx.scene) VN.fx.scene.traverse(warm);
      VN.post.render(scene, camera, 0.5, 1.0);
      for (const o of hidden) o.visible = false;
    }

    VN.police.onChange = function (n, bump) { VN.hud.setWanted(n, bump); VN.music.setIntensity(n); };
    VN.police.onClear = function (escaped) { VN.music.setIntensity(VN.police.wanted); if (escaped) VN.hud.message('LOST THEM', 'You escaped the chase', 2.6); };
    VN.police.onDrop = function (n) { VN.music.setIntensity(n); VN.hud.message('HEAT DOWN', n + (n === 1 ? ' STAR' : ' STARS') + ' LEFT', 1.8); };
    VN.police.onRoadblock = function () { VN.hud.message('ROADBLOCK AHEAD', 'Find the gap', 3.6); };
    VN.police.onStrip = function () { VN.hud.message('SPIKE STRIP AHEAD', 'Mind the road', 3.2); };
    VN.police.onSpike = function () { VN.hud.message('TYRES BURST', 'Slow down', 2.4); };
    VN.police.onBust = onBust;
    VN.onKey = onKey;
    // Sound can only start after a tap or a key press. The first one switches the menu music on. A phone may refuse
    // to start sound on the first touch (iOS wants the finger lifted), so every tap and key press is tried until the
    // audio is really running, and the audio is woken again when the page comes back to the front.
    let musicOn = false;
    const gesture = function () {
      if (VN.touch && VN.touch.blocked) return;
      VN.audio.init();
      if (VN.audio.ctx && VN.audio.ctx.state !== 'running') { try { VN.audio.ctx.resume(); } catch (e) { /* tried again on the next tap */ } }
      if (!musicOn) { musicOn = true; VN.music.setScene(state === 'title' ? 'menu' : 'chase'); VN.music.start(); }
    };
    for (const ev of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(ev, gesture, true);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !(VN.touch && VN.touch.blocked)) VN.audio.resume(); });
    $('title').addEventListener('click', function () { if (state === 'title') startChase(); });
    $('again').addEventListener('click', function () { if (state === 'busted') startChase(); });
    $('mapBtn').addEventListener('click', function () { setMap(true); this.blur(); });
    $('bmClose').addEventListener('click', function () { setMap(false); this.blur(); });
    $('badge').addEventListener('click', function (e) { e.stopPropagation(); });       // the badge opens the sponsor's site, it does not start the chase
    $('gearBtn').addEventListener('click', function () { if (settingsOpen) closeSettings(); else openSettings(); this.blur(); });
    $('setClose').addEventListener('click', function () { closeSettings(); this.blur(); });
    $('pauseBtn').addEventListener('click', function () { togglePause(); this.blur(); });
    $('resumeBtn').addEventListener('click', function () { if (state === 'paused') togglePause(); this.blur(); });
    $('settings').addEventListener('click', function (e) {
      if (e.target === this) { closeSettings(); return; }
      const b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      const q = b.getAttribute('data-q');
      if (q === 'auto') VN.quality.auto();
      else if (q !== null) VN.quality.set(parseInt(q, 10));
      else if (b.hasAttribute('data-s')) { if (!!VN.audio.on !== (b.getAttribute('data-s') === '1')) VN.audio.toggle(); }
      else if (b.hasAttribute('data-f')) { fpsOn = b.getAttribute('data-f') === '1'; if (!fpsOn) VN.hud.setFps(''); }
      else if (b.hasAttribute('data-l')) { setLock(b.getAttribute('data-l') === '1'); VN.hud.toast(perf.lock ? 'QUALITY LOCKED' : 'QUALITY UNLOCKED', 2); }
      b.blur();
      refreshSettings();
    });
    VN.quality.onChange = refreshSettings;
    if (q.has('t')) VN.sky.t = VN.clamp(parseFloat(q.get('t')) || 0, 0, 0.999);
    if (q.has('cash')) cash = parseInt(q.get('cash'), 10) || 0;
    VN.hud.setCash(cash, false);

    state = 'title';
    $('fade').classList.add('on');              // the scene fades in once the car model has loaded, or could not be
    last = performance.now();
    requestAnimationFrame(frame);
    if (q.has('autostart')) startChase();
  };

})(window.VN = window.VN || {});
