(function (VN) {
  'use strict';

  // ------------------------------------------------------------------ config
  const CFG = {
    BURN_RATE: 0.20,        // tank per second: a full bottle burns for 5 s
    REFILL_RATE: 0.025,     // tank per second: an empty bottle refills in 40 s
    MIN_START: 0.15,        // an empty tank has to refill to this before it can fire again
    RAMP_UP: 0.30,          // s from nothing to full power
    RAMP_DOWN: 0.22,        // s from full power back to nothing
    SPEED_MUL: 1.36,        // player.maxSpeed at full boost
    ACCEL_MUL: 2.25,        // player.accel at full boost: one full bottle carries the car from 58.7 to 82 m/s
    BASE_MAX_SPEED: 66,     // the car's normal limits, restored when the boost is over
    BASE_ACCEL: 15,
    FOV_MAX: 9,             // degrees of extra camera FOV at a full kick
    SHAKE_MAX: 0.18,        // the biggest camera shake the boost asks for
    TRAIL_MAX: 12,          // trail samples
    TRAIL_STEP: 0.62,       // metres between trail samples -> about 7 m of trail, it ends before the chase camera
    TRAIL_WIDTH: 0.34,      // half width of the ribbon, in metres
    STALE_MS: 400           // ms without an update before the game counts as paused
  };

  const clamp = VN.clamp || function (v, a, b) { return v < a ? a : (v > b ? b : v); };

  // Public state, read by main.js every frame.
  const N = VN.nos = {
    charge: 1,          // 0..1, how much is left in the bottle
    active: false,      // true while the boost is burning
    fov: 0,             // extra camera FOV in degrees (0 when idle, 9 at a full kick)
    shake: 0,           // camera shake amount, 0..0.2
    level: 0,           // 0..1 power ramp
    locked: false,      // the bottle ran dry: it must refill to MIN_START before it fires again
    ready: false        // the scene objects are in place
  };

  let THREE = null, scene = null;
  let flameGroup = null, flameMat = null, flamePivots = [], glowMat = null;
  let trailMesh = null, trailMat = null, trailGeo = null, trailPos = null, trailAlpha = null;
  let trailPts = [], trailCount = 0, trailDirX = 0, trailDirZ = -1;
  let exhaustOverride = null;
  let domWrap = null, domFill = null, domPct = null;
  let lastPct = -1, lastFlags = '', btnWired = false, lastSound = 0;
  let lastWall = 0, haveWall = false, lastPlayer = null, watchdog = 0;

  // ------------------------------------------------------------------ small helpers
  function wallNow() {
    if (typeof performance !== 'undefined' && performance && performance.now) return performance.now();
    return Date.now();
  }
  function hasDom() { return typeof document !== 'undefined' && !!document.getElementById; }

  // ------------------------------------------------------------------ exhausts
  // Two pipes at the back of the car, unless the loaded model says where they are.
  function exhaustList(player) {
    if (exhaustOverride && exhaustOverride.length) return exhaustOverride;
    const vis = player && player.model && player.model.vis ? player.model.vis : null;
    if (vis && Array.isArray(vis.exhaust) && vis.exhaust.length) return vis.exhaust;
    const spec = (player && player.spec) || vis || null;
    const len = spec && spec.len ? spec.len : 4.5;
    return [[-0.42, 0.33, -len * 0.5 + 0.02], [0.42, 0.33, -len * 0.5 + 0.02]];
  }
  N.setExhaust = function (list) { exhaustOverride = (list && list.length) ? list : null; };

  // ------------------------------------------------------------------ shaders
  const FLAME_VERT = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }\n';

  const FLAME_FRAG = `
uniform float uTime; uniform float uLevel; uniform vec3 uColor;
varying vec2 vUv;
float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  float t = clamp(vUv.y, 0.0, 1.0);                       // 0 at the pipe, 1 at the tip
  float seed = h21(floor(vUv * vec2(9.0, 17.0)));
  float flick = 0.70 + 0.30 * sin(uTime * (37.0 + seed * 26.0) + seed * 6.2831);
  float body = pow(1.0 - t, 1.7);                        // bright at the pipe, gone at the tip
  float core = smoothstep(0.62, 0.0, t);                 // the white hot heart of the jet
  vec3 c = mix(uColor, vec3(1.0), core * 0.9);
  float a = body * flick * uLevel;
  if (a < 0.004) discard;
  gl_FragColor = vec4(c * (1.0 + core * 1.8), a);
}
`;

  const TRAIL_VERT = `
attribute float aAlpha;
varying float vAlpha;
void main() { vAlpha = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;

  const TRAIL_FRAG = `
uniform float uLevel; uniform vec3 uColor;
varying float vAlpha;
void main() {
  float a = vAlpha * uLevel;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor * (0.55 + a * 1.2), a);
}
`;

  // ------------------------------------------------------------------ scene objects
  function glowTexture() {
    const S = 64, d = new Uint8Array(S * S * 4);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = (x + 0.5) / S * 2 - 1, v = (y + 0.5) / S * 2 - 1;
      const a = Math.max(0, 1 - Math.sqrt(u * u + v * v));
      const i = (y * S + x) * 4;
      d[i] = 255; d[i + 1] = 255; d[i + 2] = 255; d[i + 3] = Math.round(Math.pow(a, 2.3) * 255);
    }
    const t = new THREE.DataTexture(d, S, S);
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  }

  function buildFlames() {
    const geo = new THREE.ConeGeometry(0.15, 0.95, 12, 1, true);
    geo.rotateX(-Math.PI / 2);         // the tip points backwards
    geo.translate(0, 0, -0.475);        // the mouth of the cone sits on the pipe
    flameMat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uLevel: { value: 0 }, uColor: { value: new THREE.Color(0.30, 0.62, 1.0) } },
      vertexShader: FLAME_VERT, fragmentShader: FLAME_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    glowMat = new THREE.SpriteMaterial({
      map: glowTexture(), color: 0x9fd4ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false
    });
    flameGroup = new THREE.Group();
    flameGroup.visible = false;
    for (let i = 0; i < 4; i++) {            // up to four pipes; unused ones stay hidden
      const pivot = new THREE.Object3D();
      const cone = new THREE.Mesh(geo, flameMat);
      cone.frustumCulled = false;
      cone.renderOrder = 16;
      const glow = new THREE.Sprite(glowMat);
      glow.position.set(0, 0, -0.04);
      glow.scale.set(0.1, 0.1, 1);
      glow.renderOrder = 17;
      pivot.add(cone); pivot.add(glow);
      flameGroup.add(pivot);
      flamePivots.push({ pivot: pivot, cone: cone, glow: glow });
    }
    scene.add(flameGroup);
  }

  function buildTrail() {
    const max = CFG.TRAIL_MAX, verts = max * 4;
    trailPos = new Float32Array(verts * 3);
    trailAlpha = new Float32Array(verts);
    const idx = new Uint16Array((max - 1) * 12);
    let k = 0;
    for (let i = 0; i < max - 1; i++) {
      const a = i * 4, b = (i + 1) * 4;
      idx[k++] = a; idx[k++] = a + 1; idx[k++] = b + 1;
      idx[k++] = a; idx[k++] = b + 1; idx[k++] = b;
      idx[k++] = a + 1; idx[k++] = a + 2; idx[k++] = b + 2;
      idx[k++] = a + 1; idx[k++] = b + 2; idx[k++] = b + 1;
    }
    trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    trailGeo.setAttribute('aAlpha', new THREE.BufferAttribute(trailAlpha, 1).setUsage(THREE.DynamicDrawUsage));
    trailGeo.setIndex(new THREE.BufferAttribute(idx, 1));
    trailGeo.setDrawRange(0, 0);
    trailMat = new THREE.ShaderMaterial({
      uniforms: { uLevel: { value: 0 }, uColor: { value: new THREE.Color(0.26, 0.66, 1.0) } },
      vertexShader: TRAIL_VERT, fragmentShader: TRAIL_FRAG,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
    });
    trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.frustumCulled = false;
    trailMesh.renderOrder = 14;
    trailMesh.visible = false;
    scene.add(trailMesh);
    for (let i = 0; i < max; i++) trailPts.push({ x: 0, z: 0 });
  }

  // ------------------------------------------------------------------ init
  N.init = function (sc) {
    scene = sc;
    THREE = VN.THREE;
    if (!THREE || !scene) return;
    try {
      buildFlames();
      buildTrail();
      N.ready = true;
    } catch (e) { N.ready = false; }
    grabDom();
    wireButton();
    if (!watchdog && typeof setInterval === 'function') watchdog = setInterval(tick, 200);
  };

  // ------------------------------------------------------------------ HUD
  function grabDom() {
    if (domWrap || !hasDom()) return !!domWrap;
    domWrap = document.getElementById('nosWrap');
    if (!domWrap) return false;
    domFill = document.getElementById('nosFill');
    domPct = document.getElementById('nosPct');
    return true;
  }

  function updateHud() {
    if (!domWrap && !grabDom()) return;
    const pct = Math.round(N.charge * 100);
    if (pct !== lastPct) {
      lastPct = pct;
      if (domFill) domFill.style.height = pct + '%';
      if (domPct) domPct.textContent = pct + '%';
    }
    const flags = (N.active ? ' burn' : '') + (N.charge <= 0.001 ? ' empty' : (N.charge < CFG.MIN_START ? ' low' : ''));
    if (flags !== lastFlags) {
      lastFlags = flags;
      domWrap.className = 'nos' + flags;
    }
  }

  // The mobile button drives the very same key as Shift.
  function wireButton() {
    if (btnWired || !hasDom() || VN.isPhone) return;       // on a phone touch.js holds the button down instead
    const b = document.getElementById('nosBtn');
    if (!b) return;
    btnWired = true;
    const down = function (e) { if (e && e.preventDefault) e.preventDefault(); if (VN.setKey) VN.setKey('nos', true); b.classList.add('on'); };
    const up = function () { if (VN.setKey) VN.setKey('nos', false); b.classList.remove('on'); };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('pointerleave', up);
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('pointerup', up);
      window.addEventListener('blur', up);
    }
  }

  // ------------------------------------------------------------------ flames and trail
  function updateFlames(time, player, lv) {
    if (!flameGroup) return;
    const on = lv > 0.002;
    flameGroup.visible = on;
    if (!on) return;
    flameMat.uniforms.uTime.value = time;
    flameMat.uniforms.uLevel.value = lv;
    glowMat.opacity = Math.min(1, lv * 0.95);
    const ex = exhaustList(player);
    const sn = Math.sin(player.heading), cs = Math.cos(player.heading);
    for (let i = 0; i < flamePivots.length; i++) {
      const f = flamePivots[i], e = ex[i];
      f.pivot.visible = !!e;
      if (!e) continue;
      f.pivot.position.set(player.x + cs * e[0] + sn * e[2], e[1], player.z - sn * e[0] + cs * e[2]);
      f.pivot.rotation.y = player.heading;
      const flick = 0.82 + 0.18 * Math.sin(time * 43.0 + i * 2.7);
      const w = (0.85 + 0.3 * lv) * flick;
      f.cone.scale.set(w, w, (0.8 + 0.55 * lv) * flick);
      const g = 0.26 + 0.5 * lv * flick;
      f.glow.scale.set(g, g, 1);
    }
  }

  // The newest sample sits at the front of the list, the oldest at the back.
  function trailPush(x, z) {
    const n = CFG.TRAIL_MAX;
    for (let i = Math.min(trailCount, n - 1); i > 0; i--) { trailPts[i].x = trailPts[i - 1].x; trailPts[i].z = trailPts[i - 1].z; }
    trailPts[0].x = x; trailPts[0].z = z;
    if (trailCount < n) trailCount++;
  }

  function updateTrail(player, lv) {
    if (!trailMesh) return;
    if (lv <= 0.002) { trailMesh.visible = false; trailCount = 0; return; }
    const ex = exhaustList(player);
    const sn = Math.sin(player.heading), cs = Math.cos(player.heading);
    let ax = 0, az = 0;
    for (let i = 0; i < ex.length; i++) { ax += player.x + cs * ex[i][0] + sn * ex[i][2]; az += player.z - sn * ex[i][0] + cs * ex[i][2]; }
    ax /= ex.length; az /= ex.length;
    const last = trailCount > 0 ? trailPts[0] : null;
    if (!last) { trailPush(ax, az); trailDirX = sn; trailDirZ = cs; }
    else {
      const dx = ax - last.x, dz = az - last.z, d = Math.hypot(dx, dz);
      if (d > CFG.TRAIL_STEP) {
        trailDirX = dx / d; trailDirZ = dz / d;
        trailPush(ax, az);
      }
    }
    const n = trailCount;
    if (n < 2) { trailMesh.visible = false; return; }
    let v = 0;
    for (let i = 0; i < n; i++) {
      const p = trailPts[i], q = (i + 1 < n) ? trailPts[i + 1] : null;
      let dx, dz;
      if (q) { dx = q.x - p.x; dz = q.z - p.z; } else { dx = trailDirX; dz = trailDirZ; }
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len, uz = dz / len;
      const t = i / (n - 1);
      const w = CFG.TRAIL_WIDTH * (1 - t * 0.6);
      const a = Math.pow(1 - t, 1.7) * 0.62;
      const px = -uz * w, pz = ux * w;
      const ox = p.x, oz = p.z, oy = 0.10;
      trailPos[v * 3] = ox - px; trailPos[v * 3 + 1] = oy; trailPos[v * 3 + 2] = oz - pz; trailAlpha[v] = 0; v++;
      trailPos[v * 3] = ox - px * 0.42; trailPos[v * 3 + 1] = oy; trailPos[v * 3 + 2] = oz - pz * 0.42; trailAlpha[v] = a; v++;
      trailPos[v * 3] = ox + px * 0.42; trailPos[v * 3 + 1] = oy; trailPos[v * 3 + 2] = oz + pz * 0.42; trailAlpha[v] = a; v++;
      trailPos[v * 3] = ox + px; trailPos[v * 3 + 1] = oy; trailPos[v * 3 + 2] = oz + pz; trailAlpha[v] = 0; v++;
    }
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.aAlpha.needsUpdate = true;
    trailGeo.setDrawRange(0, (n - 1) * 12);
    trailMat.uniforms.uLevel.value = lv;
    trailMesh.visible = true;
  }

  // ------------------------------------------------------------------ pause watchdog
  // The game stops calling update() while it is paused, so the boost is cut from the outside.
  function tick() {
    if (!haveWall) return;
    if (wallNow() - lastWall > CFG.STALE_MS) forceOff();
  }

  function forceOff() {
    lastWall = wallNow();
    N.active = false; N.level = 0; N.fov = 0; N.shake = 0;
    if (flameGroup) flameGroup.visible = false;
    if (trailMesh) { trailMesh.visible = false; trailCount = 0; }
    if (VN.post) VN.post.nos = 0;
    if (lastPlayer) { lastPlayer.maxSpeed = CFG.BASE_MAX_SPEED; lastPlayer.accel = CFG.BASE_ACCEL; }
    if (VN.audio && VN.audio.nos) { try { VN.audio.nos(0); } catch (e) { /* ignore */ } }
    lastSound = 0;
  }

  // ------------------------------------------------------------------ gauge warm-up
  // The browser takes about 150 ms the first time the gauge is repainted with a new fill and a new percentage, and
  // that would land on the frame of the first boost. So the gauge is shown in a changed state for a moment while the
  // HUD is still fading in at the start of the first chase, where a slow frame is not seen.
  let warmDone = false;
  function warmGauge() {
    if (warmDone || !domWrap || !hasDom()) return;
    const fill = document.getElementById('nosFill'), pct = document.getElementById('nosPct'), fade = document.getElementById('fade');
    if (!fill || !pct) return;
    if (fade && fade.classList.contains('on')) { setTimeout(warmGauge, 60); return; }      // the black start overlay still covers the screen
    warmDone = true;
    let step = 0;
    const run = function () {
      step++;
      if (step === 1) { fill.style.height = '97%'; pct.textContent = '97%'; domWrap.className = 'nos burn'; }
      else if (step === 2) { fill.style.height = '94%'; pct.textContent = '94%'; domWrap.className = 'nos'; }
      else { fill.style.height = ''; pct.textContent = ''; domWrap.className = 'nos'; lastPct = -1; lastFlags = '?'; return; }
      setTimeout(run, 120);
    };
    run();
  }

  // ------------------------------------------------------------------ public API
  // Adds a fraction of the bottle (a drift, a near miss, a cash pickup).
  N.add = function (amount) {
    if (!amount || amount <= 0) return 0;
    const before = N.charge;
    N.charge = Math.min(1, N.charge + amount);
    const gained = N.charge - before;
    if (gained > 0.001 && VN.hud && VN.hud.popup) {
      try { VN.hud.popup('+NOS'); } catch (e) { /* ignore */ }
    }
    if (N.charge >= CFG.MIN_START) N.locked = false;
    return gained;
  };

  N.reset = function () {
    N.charge = 1; N.active = false; N.level = 0; N.fov = 0; N.shake = 0; N.locked = false;
    trailCount = 0;
    if (flameGroup) flameGroup.visible = false;
    if (trailMesh) trailMesh.visible = false;
    if (VN.post) VN.post.nos = 0;
    warmGauge();
  };

  N.stats = function () {
    return {
      charge: N.charge,
      active: N.active ? 1 : 0,
      level: N.level,
      topSpeedBase: CFG.BASE_MAX_SPEED,
      topSpeedNos: CFG.BASE_MAX_SPEED * CFG.SPEED_MUL,
      burnSeconds: 1 / CFG.BURN_RATE,
      refillSeconds: 1 / CFG.REFILL_RATE,
      accelBase: CFG.BASE_ACCEL,
      accelNos: CFG.BASE_ACCEL * CFG.ACCEL_MUL,
      minStart: CFG.MIN_START
    };
  };

  // Called once per frame from main.js, before the physics sub-steps.
  N.update = function (dt, time, player, inp) {
    if (!player) return;
    dt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;      // a long stall must not empty the bottle
    time = time || 0;
    lastPlayer = player;
    lastWall = wallNow(); haveWall = true;

    // --- the bottle
    const want = !!(inp && inp.nos);
    if (want) {
      if (!N.active && !N.locked && N.charge >= CFG.MIN_START) {
        N.active = true;
        if (VN.audio && VN.audio.nosStart) { try { VN.audio.nosStart(); } catch (e) { /* ignore */ } }
      }
    } else {
      N.active = false;
    }
    if (N.active) {
      N.charge -= CFG.BURN_RATE * dt;
      if (N.charge <= 0) { N.charge = 0; N.active = false; N.locked = true; }
    } else {
      if (N.charge < 1) N.charge = Math.min(1, N.charge + CFG.REFILL_RATE * dt);
      if (N.locked && N.charge >= CFG.MIN_START) N.locked = false;
    }

    // --- power ramp
    N.level = clamp(N.level + (N.active ? dt / CFG.RAMP_UP : -dt / CFG.RAMP_DOWN), 0, 1);
    const lv = N.level;

    // --- the car: more speed and more push while the bottle burns
    player.maxSpeed = CFG.BASE_MAX_SPEED * (1 + (CFG.SPEED_MUL - 1) * lv);
    player.accel = CFG.BASE_ACCEL * (1 + (CFG.ACCEL_MUL - 1) * lv);

    // --- what the camera is told
    N.fov = CFG.FOV_MAX * lv;
    N.shake = lv > 0 ? clamp((0.09 + 0.05 * Math.sin(time * 37.3) + 0.04 * Math.sin(time * 61.7 + 1.3)) * lv, 0, CFG.SHAKE_MAX) : 0;

    // --- the show
    if (N.ready) { updateFlames(time, player, lv); updateTrail(player, lv); }
    if (VN.post) { VN.post.nos = lv; }
    if (VN.audio && VN.audio.nos && (lv > 0.002 || lastSound > 0.002)) {
      try { VN.audio.nos(lv); } catch (e) { /* ignore */ }
    }
    lastSound = lv;
    updateHud();
  };
})(window.VN = window.VN || {});
