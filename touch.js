(function (VN) {
  'use strict';
  // Phones and tablets: the steering joystick and the driving buttons (every finger is followed on its own, so the
  // left thumb can steer while the right one holds the gas), the hint to turn the phone, full screen, and the
  // iPhone hint for adding the game to the home screen.
  const T = VN.touch = { isTouch: false, blocked: false, fullscreen: false, onBlock: null };
  const $ = (id) => document.getElementById(id);
  const UA = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(UA) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => !!navigator.standalone || (!!window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches));
  const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const fsRequest = () => { const el = document.documentElement; return el.requestFullscreen || el.webkitRequestFullscreen || null; };

  // ------------------------------------------------------------------ full screen
  function lockLandscape() {
    try {
      const o = window.screen && window.screen.orientation;
      if (o && o.lock) { const p = o.lock('landscape'); if (p && p.catch) p.catch(function () { /* this browser does not lock: the hint to turn the phone covers it */ }); }
    } catch (e) { /* not supported */ }
  }
  T.toggleFullscreen = function () {
    const req = fsRequest();
    if (!req) return false;
    if (fsElement()) {
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if (ex) { try { ex.call(document); } catch (e) { /* already out */ } }
      return true;
    }
    try { const p = req.call(document.documentElement, { navigationUI: 'hide' }); if (p && p.catch) p.catch(function () {}); }
    catch (e) { try { req.call(document.documentElement); } catch (e2) { return false; } }
    lockLandscape();
    return true;
  };

  // ------------------------------------------------------------------ joystick and buttons
  let stickId = null, stickEl = null, knobEl = null, stickX = 0;
  const held = new Map(), count = new Map();          // touch identifier -> button, button -> fingers on it
  // The ring stays where it is drawn. The thumb may land anywhere in its zone and steers by how far it has moved
  // sideways since it landed (one ring radius is full lock), so nothing jumps when the thumb lands off-centre.
  function stickTo(t) {
    const r = stickEl.getBoundingClientRect(), R = r.width / 2;
    let dx = (t.clientX - stickX) / R;
    dx = Math.max(-1, Math.min(1, dx));
    const a = Math.abs(dx);
    VN.steerAxis = a < 0.14 ? 0 : Math.sign(dx) * Math.min(1, (a - 0.14) / 0.62);      // a small dead zone, then a straight ramp to full lock
    const tr = Math.max(0, R - knobEl.offsetWidth / 2 - 2);                 // the knob stops at the rim of the ring
    knobEl.style.transform = 'translate(' + (dx * tr).toFixed(1) + 'px,0)';
    stickEl.classList.toggle('on', a > 0.14);
  }
  function releaseStick() {
    stickId = null; VN.steerAxis = null;
    if (knobEl) knobEl.style.transform = 'translate(0,0)';
    if (stickEl) stickEl.classList.remove('on');
  }
  function press(el) {
    const n = (count.get(el) || 0) + 1; count.set(el, n);
    if (n === 1) { el.classList.add('on'); VN.setKey(el.getAttribute('data-key'), true); }
  }
  function lift(el) {
    const n = Math.max(0, (count.get(el) || 0) - 1); count.set(el, n);
    if (n === 0) { el.classList.remove('on'); VN.setKey(el.getAttribute('data-key'), false); }
  }
  T.releaseAll = function () {
    releaseStick();
    for (const el of count.keys()) { el.classList.remove('on'); VN.setKey(el.getAttribute('data-key'), false); }
    count.clear(); held.clear();
  };
  const control = (t) => (t.target && t.target.closest ? t.target.closest('[data-key], #stickZone') : null);
  function onStart(e) {
    let used = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i], el = control(t);
      if (!el) continue;
      used = true;
      if (el.id === 'stickZone') { if (stickId === null) { stickId = t.identifier; stickX = t.clientX; stickTo(t); } }
      else if (!held.has(t.identifier)) { held.set(t.identifier, el); press(el); }
    }
    if (used) e.preventDefault();
  }
  function onMove(e) {
    let used = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === stickId) { stickTo(t); used = true; } else if (held.has(t.identifier)) used = true;
    }
    if (used) e.preventDefault();
  }
  function onEnd(e) {
    let used = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === stickId) { releaseStick(); used = true; }
      else if (held.has(t.identifier)) { lift(held.get(t.identifier)); held.delete(t.identifier); used = true; }
    }
    if (used) e.preventDefault();
  }

  // ------------------------------------------------------------------ portrait: the hint to turn the phone
  T.check = function () {
    const portrait = T.isTouch && window.innerHeight > window.innerWidth;
    if (portrait === T.blocked) return;
    T.blocked = portrait;
    $('rotate').classList.toggle('on', portrait);
    if (portrait) T.releaseAll();
    if (T.onBlock) T.onBlock(portrait);
  };

  // ------------------------------------------------------------------ the iPhone hint
  function iosHint() {
    const el = $('iosHint');
    if (!el) return;
    let seen = false;
    try { seen = window.localStorage.getItem('vice.iosHint') === '1'; } catch (e) { seen = false; }
    if (!isIOS || standalone() || seen) { el.style.display = 'none'; return; }
    el.style.display = 'flex';
    el.addEventListener('click', function (e) { e.stopPropagation(); });
    $('iosHintClose').addEventListener('click', function (e) {
      e.stopPropagation(); el.style.display = 'none';
      try { window.localStorage.setItem('vice.iosHint', '1'); } catch (err) { /* shown again on the next visit */ }
    });
  }

  // ------------------------------------------------------------------ start
  T.init = function () {
    T.isTouch = !!VN.isPhone;
    if (T.isTouch) {
      document.body.classList.add('touch');
      stickEl = $('stick'); knobEl = $('stickKnob');
      document.addEventListener('touchstart', onStart, { passive: false });
      document.addEventListener('touchmove', onMove, { passive: false });
      document.addEventListener('touchend', onEnd, { passive: false });
      document.addEventListener('touchcancel', onEnd, { passive: false });
      // the page never scrolls, bounces or zooms under a finger (the settings card and the map still scroll)
      document.addEventListener('touchmove', function (e) { if (!(e.target.closest && e.target.closest('#settings .card, #bigmap'))) e.preventDefault(); }, { passive: false });
      document.addEventListener('gesturestart', function (e) { e.preventDefault(); });
      window.addEventListener('blur', T.releaseAll);
      document.addEventListener('visibilitychange', function () { if (document.hidden) T.releaseAll(); });
      const press = $('press'); if (press) press.textContent = 'TAP TO DRIVE';
      const keys = $('keys'); if (keys) keys.innerHTML = '<b>LEFT THUMB</b> steer &nbsp;&middot;&nbsp; <b>RIGHT THUMB</b> gas &middot; brake &middot; handbrake &middot; nitro';
      const hint = $('hint'); if (hint) hint.innerHTML = '<b>LEFT THUMB</b> steer &nbsp;&middot;&nbsp; <b>RIGHT THUMB</b> gas &middot; brake &middot; handbrake &middot; nitro';
    }
    // Full screen: on the start screen and in the pause menu. Hidden where the browser has no Fullscreen API
    // (iPhone Safari) or the game already runs as a home-screen app.
    const canFs = !!fsRequest() && !standalone();
    for (const id of ['fsTitle', 'fsPause']) {
      const b = $(id);
      if (!b) continue;
      if (!canFs) { b.style.display = 'none'; continue; }
      b.addEventListener('click', function (e) { e.stopPropagation(); T.toggleFullscreen(); this.blur(); });
    }
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, function () { T.fullscreen = !!fsElement(); if (T.fullscreen) lockLandscape(); });
    for (const ev of ['resize', 'orientationchange']) window.addEventListener(ev, T.check);
    if (window.screen && window.screen.orientation && window.screen.orientation.addEventListener) window.screen.orientation.addEventListener('change', T.check);
    T.check();
    iosHint();
  };
})(window.VN = window.VN || {});
