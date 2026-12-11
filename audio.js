(function (VN) {
  'use strict';
  // All sound is synthesised with WebAudio (no audio files): engine, tyre screech, siren, crash, pickup chime.
  // Nothing here makes a constant noise. The engine is two oscillators. Every noise source is gated: the tyre screech
  // is silent unless the car is sliding, the nitro roar unless the bottle burns, the rotor unless the helicopter is close.
  const A = VN.audio = { ctx: null, on: true, ready: false };
  const SKID_MIN = 3.2;        // m/s of sideways slip before the tyres start to squeal: ordinary cornering (about 2 m/s) stays silent
  const SKID_GAIN = 0.03;      // screech level per m/s of slip above SKID_MIN ...
  const SKID_MAX = 0.14;       // ... up to this
  const SIREN_GAIN = 0.02;     // was 0.05: 60 % lower
  const SIREN_REACH = 170;     // metres at which the siren has faded out completely

  A.init = function () {
    if (A.ctx) { if (A.ctx.state === 'suspended') A.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = A.ctx = new AC();
      const master = A.master = ctx.createGain();
      master.gain.value = A.on ? 0.55 : 0;
      master.connect(ctx.destination);

      const eg = ctx.createGain(); eg.gain.value = 0;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500; lp.Q.value = 3;
      const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 50;
      const o2 = ctx.createOscillator(); o2.type = 'square'; o2.frequency.value = 25;
      const g2 = ctx.createGain(); g2.gain.value = 0.6;
      o1.connect(lp); o2.connect(g2); g2.connect(lp); lp.connect(eg); eg.connect(master);
      o1.start(); o2.start();
      A.eng = { o1, o2, lp, g: eg };

      // one second of white noise for the gated loops and the short one-shot bursts; nothing plays it non-stop
      const len = ctx.sampleRate, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      A.noise = buf;
      const ns = ctx.createBufferSource(); ns.buffer = buf; ns.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 4;
      const sg = ctx.createGain(); sg.gain.value = 0;
      ns.connect(bp); bp.connect(sg); sg.connect(master); ns.start();
      A.skid = { bp, g: sg };                    // tyre screech: band-passed noise, opened by A.update only while the car slides

      // the hiss of a burst hydrant: a band of high noise, opened only while a jet is running
      const ws = ctx.createBufferSource(); ws.buffer = buf; ws.loop = true;
      const wbp = ctx.createBiquadFilter(); wbp.type = "bandpass"; wbp.frequency.value = 3200; wbp.Q.value = 0.8;
      const wg = ctx.createGain(); wg.gain.value = 0;
      ws.connect(wbp); wbp.connect(wg); wg.connect(master); ws.start();
      A.waterNode = { g: wg, bp: wbp };

      const so = ctx.createOscillator(); so.type = 'square'; so.frequency.value = 800;
      const slp = ctx.createBiquadFilter(); slp.type = 'lowpass'; slp.frequency.value = 1500;
      const sgn = ctx.createGain(); sgn.gain.value = 0;
      so.connect(slp); slp.connect(sgn); sgn.connect(master); so.start();
      A.siren = { o: so, g: sgn, lp: slp };

      // helicopter: the blade slap ("thwop") is low noise and a low thump, chopped at the blade-pass rate into a
      // sharp attack and a tail that dies away; a thin turbine hiss sits on top of it
      const hs = ctx.createBufferSource(); hs.buffer = buf; hs.loop = true;
      const hlp = ctx.createBiquadFilter(); hlp.type = 'lowpass'; hlp.frequency.value = 300; hlp.Q.value = 0.7;
      const thump = ctx.createOscillator(); thump.type = 'sine'; thump.frequency.value = 56;
      const thg = ctx.createGain(); thg.gain.value = 0.55;
      const chop = ctx.createGain(); chop.gain.value = 0;
      const lfo = ctx.createOscillator(); lfo.type = 'sawtooth'; lfo.frequency.value = 17;
      const shape = ctx.createWaveShaper(), curve = new Float32Array(512);
      for (let i = 0; i < 512; i++) curve[i] = Math.pow(1 - i / 511, 2.2);      // the sawtooth rises from -1 to 1: every pass starts at full level and dies away
      shape.curve = curve;
      lfo.connect(shape); shape.connect(chop.gain);
      hs.connect(hlp); hlp.connect(chop); thump.connect(thg); thg.connect(chop);
      const hg = ctx.createGain(); hg.gain.value = 0;
      chop.connect(hg); hg.connect(master);
      const hs2 = ctx.createBufferSource(); hs2.buffer = buf; hs2.loop = true; hs2.playbackRate.value = 1.31;
      const hbp = ctx.createBiquadFilter(); hbp.type = 'bandpass'; hbp.frequency.value = 2300; hbp.Q.value = 1.4;
      const hiss = ctx.createGain(); hiss.gain.value = 0;
      hs2.connect(hbp); hbp.connect(hiss); hiss.connect(master);
      hs.start(); thump.start(); lfo.start(); hs2.start();
      A.heli = { g: hg, lp: hlp, hiss: hiss };

      // nitro: band-passed noise for the roar plus a turbine tone that climbs with the boost
      const ns2 = ctx.createBufferSource(); ns2.buffer = buf; ns2.loop = true;
      const nbp = ctx.createBiquadFilter(); nbp.type = 'bandpass'; nbp.Q.value = 0.8; nbp.frequency.value = 700;
      const ng = ctx.createGain(); ng.gain.value = 0;
      ns2.connect(nbp); nbp.connect(ng); ng.connect(master); ns2.start();
      const to = ctx.createOscillator(); to.type = 'sawtooth'; to.frequency.value = 170;
      const tlp = ctx.createBiquadFilter(); tlp.type = 'lowpass'; tlp.frequency.value = 900; tlp.Q.value = 3;
      const tg = ctx.createGain(); tg.gain.value = 0;
      to.connect(tlp); tlp.connect(tg); tg.connect(master); to.start();
      A.nosNodes = { bp: nbp, g: ng, o: to, lg: tg, lp: tlp };
      A.ready = true;
    } catch (e) { A.ctx = null; A.ready = false; }
  };

  A.suspend = function () { if (A.ctx && A.ctx.state === 'running') { try { A.ctx.suspend(); } catch (e) { /* keep going */ } } };
  A.resume = function () { if (A.ctx && A.ctx.state === 'suspended') { try { A.ctx.resume(); } catch (e) { /* keep going */ } } };
  A.toggle = function () {
    A.on = !A.on;
    if (A.master) A.master.gain.value = A.on ? 0.55 : 0;
    return A.on;
  };

  // A crash between cars or into a wall: a low thump, the crunch of crumpling metal, a scrape when the cars
  // rubbed along each other, and glass when a lamp broke. Everything is scaled by how hard the hit was and how
  // far away it happened.
  const CRUNCH_MIN = 0.06;
  A.crunch = function (strength, slide, dist, glass) {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime;
      if (t - (A.crunchT || 0) < CRUNCH_MIN) return;
      A.crunchT = t;
      const near = Math.max(0, 1 - Math.max(0, dist || 0) / 70), vol = Math.min(1, Math.max(0, (strength - 1.5) / 20)) * near;
      if (vol <= 0.01) return;
      const off = Math.random() * 0.5;
      if (strength > 4) {                                       // the thump
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sine'; o.frequency.setValueAtTime(120, t); o.frequency.exponentialRampToValueAtTime(36, t + 0.2);
        g.gain.setValueAtTime(0.55 * vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
        o.connect(g); g.connect(A.master); o.start(t); o.stop(t + 0.3);
      }
      for (let i = 0; i < 2; i++) {                            // the crunch: two bursts of band-passed noise, the second duller
        const ns = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain(), t0 = t + i * 0.055;
        ns.buffer = A.noise; bp.type = 'bandpass'; bp.frequency.value = (i ? 520 : 1300) * (0.8 + Math.random() * 0.4); bp.Q.value = 0.7;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime((i ? 0.30 : 0.42) * vol, t0 + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t0 + (i ? 0.32 : 0.18));
        ns.connect(bp); bp.connect(g); g.connect(A.master); ns.start(t0, off + i * 0.1, 0.4);
      }
      if (slide > 4) {                                          // metal on metal
        const ns = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
        ns.buffer = A.noise; bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 3;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16 * vol * Math.min(1, slide / 14), t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
        ns.connect(bp); bp.connect(g); g.connect(A.master); ns.start(t, off, 0.3);
      }
      if (glass) for (let i = 0; i < 5; i++) {                  // glass: a few bright pings
        const o = ctx.createOscillator(), g = ctx.createGain(), t0 = t + 0.03 + Math.random() * 0.4;
        o.type = 'sine'; o.frequency.value = 3200 + Math.random() * 4200;
        g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.07 * vol, t0 + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05 + Math.random() * 0.07);
        o.connect(g); g.connect(A.master); o.start(t0); o.stop(t0 + 0.16);
      }
    } catch (e) { /* ignore */ }
  };
  A.crash = function (strength) { A.crunch(strength, 0, 0, false); };

  // A prop that is hit: one sound per material, scaled by the speed of the hit and how far away it is.
  const IMPACT_MIN = 0.07;
  A.impact = function (mat, strength, dist) {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime;
      if (t - (A.impactT || 0) < IMPACT_MIN) return;
      A.impactT = t;
      const near = Math.max(0, 1 - Math.max(0, dist || 0) / 55);
      if (near <= 0.02) return;
      const vol = Math.min(1, Math.max(0, (strength - 1.5) / 22)) * near;
      if (vol <= 0.01) return;
      let freq = 700, q = 1, dur = 0.2;
      if (mat === "metal") { freq = 2400; q = 2.4; dur = 0.26; }
      else if (mat === "plastic") { freq = 380; q = 0.9; dur = 0.14; }
      else if (mat === "glass") { freq = 5200; q = 3.2; dur = 0.3; }
      else if (mat === "wood") { freq = 700; q = 1.6; dur = 0.18; }
      const ns = ctx.createBufferSource();
      ns.buffer = A.noise;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = freq; bp.Q.value = q;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.26 * vol, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      ns.connect(bp); bp.connect(g); g.connect(A.master);
      ns.start(t, Math.random() * 0.5, dur + 0.05);
      // metal and glass ring a little on top of the noise
      if (mat === "metal" || mat === "glass") {
        const o = ctx.createOscillator(); o.type = "triangle";
        o.frequency.setValueAtTime(mat === "metal" ? 780 : 2400, t);
        o.frequency.exponentialRampToValueAtTime(mat === "metal" ? 520 : 1500, t + dur);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.0001, t);
        og.gain.exponentialRampToValueAtTime(0.10 * vol, t + 0.004);
        og.gain.exponentialRampToValueAtTime(0.0001, t + dur * 0.9);
        o.connect(og); og.connect(A.master);
        o.start(t); o.stop(t + dur);
      }
    } catch (e) { /* ignore */ }
  };

  // The hiss of the water: on while a hydrant is burst, quieter the further away it is.
  A.water = function (level, dist) {
    if (!A.ready || !A.waterNode) return;
    try {
      const t = A.ctx.currentTime;
      const near = Math.max(0, 1 - Math.max(0, dist || 0) / 70);
      const lv = (level || 0) * near * near;
      A.waterNode.g.gain.setTargetAtTime(lv * 0.09, t, lv > 0 ? 0.08 : 0.2);
      A.waterNode.bp.frequency.setTargetAtTime(2600 + near * 1400, t, 0.15);
      if (A.waterNode.g.gain.value < 1e-5) A.waterNode.g.gain.setValueAtTime(0, t);
    } catch (e) { /* ignore */ }
  };

  A.chime = function () {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime;
      [880, 1174.7, 1568].forEach((f, i) => {
        const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t + i * 0.07); g.gain.exponentialRampToValueAtTime(0.16, t + i * 0.07 + 0.02); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.07 + 0.3);
        o.connect(g); g.connect(A.master);
        o.start(t + i * 0.07); o.stop(t + i * 0.07 + 0.32);
      });
    } catch (e) { /* ignore */ }
  };

  // Short airy whoosh when slipping past a car.
  A.whoosh = function () {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime, ns = ctx.createBufferSource();
      ns.buffer = A.noise;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(500, t); bp.frequency.exponentialRampToValueAtTime(2400, t + 0.12); bp.frequency.exponentialRampToValueAtTime(700, t + 0.4);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
      ns.connect(bp); bp.connect(g); g.connect(A.master);
      ns.start(t, Math.random() * 0.5, 0.45);
    } catch (e) { /* ignore */ }
  };

  // Two-note blip for a bonus.
  A.bonus = function () {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime;
      [660, 990].forEach((f, i) => {
        const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t + i * 0.08); g.gain.exponentialRampToValueAtTime(0.07, t + i * 0.08 + 0.015); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.08 + 0.2);
        o.connect(g); g.connect(A.master);
        o.start(t + i * 0.08); o.stop(t + i * 0.08 + 0.22);
      });
    } catch (e) { /* ignore */ }
  };

  // Falling tones when the chase ends.
  A.bust = function () {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime;
      [440, 330, 220].forEach((f, i) => {
        const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t + i * 0.22); g.gain.exponentialRampToValueAtTime(0.12, t + i * 0.22 + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + i * 0.22 + 0.5);
        o.connect(lp); lp.connect(g); g.connect(A.master);
        o.start(t + i * 0.22); o.stop(t + i * 0.22 + 0.55);
      });
    } catch (e) { /* ignore */ }
  };

  // The nitro roar while the bottle burns. 'on' may be a 0..1 level or a flag.
  A.nos = function (on) {
    if (!A.ready || !A.nosNodes) return;
    try {
      const n = A.nosNodes, t = A.ctx.currentTime;
      let lv = typeof on === 'number' ? (on < 0 ? 0 : (on > 1 ? 1 : on)) : (on ? 1 : 0);
      if (lv < 0.004) lv = 0;                       // the bottle is off: the roar fades out and the gate shuts
      n.g.gain.setTargetAtTime(lv * 0.16, t, lv > 0 ? 0.05 : 0.12);
      n.bp.frequency.setTargetAtTime(700 + lv * 1600, t, 0.12);
      n.o.frequency.setTargetAtTime(170 + lv * 250, t, 0.18);
      n.lp.frequency.setTargetAtTime(900 + lv * 2500, t, 0.15);
      n.lg.gain.setTargetAtTime(lv * 0.045, t, 0.12);
    } catch (e) { /* ignore */ }
  };

  // The short ignition blast when the bottle fires.
  A.nosStart = function () {
    if (!A.ready) return;
    try {
      const ctx = A.ctx, t = ctx.currentTime, ns = ctx.createBufferSource();
      ns.buffer = A.noise;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 1.1;
      bp.frequency.setValueAtTime(600, t); bp.frequency.exponentialRampToValueAtTime(3200, t + 0.16);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.05); g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
      ns.connect(bp); bp.connect(g); g.connect(A.master);
      ns.start(t, Math.random() * 0.5, 0.4);
    } catch (e) { /* ignore */ }
  };

  // Once a fade towards silence has run its course, pin the gain to exactly zero: a closed gate is then true silence.
  function shut(param, t) { if (param.value > 0 && param.value < 1e-5) param.setValueAtTime(0, t); }

  A.update = function (time, speed, throttle, slip, sirenDist, active, heliDist) {
    if (!A.ready) return;
    try {
      const t = A.ctx.currentTime, sp = Math.abs(speed), gi = Math.min(5, Math.floor(sp / 13));
      const rpm = sp < 0.6 && throttle < 0.1 ? 0.12 : VN.clamp(0.22 + 0.78 * ((sp - gi * 13) / 13), 0.12, 1);
      const f = 46 + 132 * rpm;
      A.eng.o1.frequency.setTargetAtTime(f, t, 0.05);
      A.eng.o2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
      A.eng.lp.frequency.setTargetAtTime(300 + 1500 * rpm * (0.35 + 0.65 * throttle), t, 0.06);
      A.eng.g.gain.setTargetAtTime(active ? 0.045 + 0.06 * throttle + 0.025 * rpm : 0, t, 0.1);
      // tyre screech: only while the car slides sideways or the handbrake is held at speed, with a short fade each way
      const sk = active ? Math.min(SKID_MAX, Math.max(0, slip - SKID_MIN) * SKID_GAIN) : 0;
      A.skid.g.gain.setTargetAtTime(sk, t, sk > 0 ? 0.05 : 0.09);
      A.skid.bp.frequency.setTargetAtTime(850 + sp * 10, t, 0.1);
      shut(A.skid.g.gain, t);
      // the siren: 60 % lower than before and it falls away faster with distance, so the music stays in front
      const w = sirenDist < SIREN_REACH ? 1 - sirenDist / SIREN_REACH : 0;
      A.siren.g.gain.setTargetAtTime(w * w * w * SIREN_GAIN, t, 0.12);
      A.siren.lp.frequency.setTargetAtTime(700 + 800 * w, t, 0.12);        // and it gets duller as it gets further off
      A.siren.o.frequency.setTargetAtTime(760 + 380 * Math.sin(time * 4.4), t, 0.03);
      shut(A.siren.g.gain, t);
      // the rotor gets louder and sharper as the helicopter closes in
      const hw = heliDist < 240 ? 1 - heliDist / 240 : 0;
      A.heli.g.gain.setTargetAtTime(Math.pow(hw, 1.7) * 0.6, t, 0.2);
      A.heli.lp.frequency.setTargetAtTime(170 + 480 * hw, t, 0.2);
      A.heli.hiss.gain.setTargetAtTime(hw * hw * 0.045, t, 0.2);
      shut(A.heli.g.gain, t); shut(A.heli.hiss.gain, t);
      shut(A.nosNodes.g.gain, t); shut(A.nosNodes.lg.gain, t);
    } catch (e) { /* ignore */ }
  };
})(window.VN = window.VN || {});
