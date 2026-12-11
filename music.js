(function (VN) {
  'use strict';

  // ------------------------------------------------------------------ VICE NIGHTS soundtrack
  // The whole score is written from scratch in code: oscillators, filters, envelopes and noise.
  // No audio files and nothing lifted from any existing song.
  //
  // Two pieces share one graph:
  //   menu  - a slow F major / D minor lullaby for the title screen: pad plus a sparse arpeggio, no drums.
  //   chase - a 116 BPM night-drive loop in D minor, 16 bars long, in two sections
  //           (A: Dm - Bbmaj7 - F - C,  B: Dm - Gm - Bbmaj7 - A7).
  //           Layers come and go with the wanted level.
  // Everything is routed through VN.music.bus -> VN.audio.master, so the M key mutes the music with the rest.

  const M = VN.music = {};

  const clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

  const CHASE_BPM = 116;        // the brief asked for 110-120
  const MENU_BPM = 72;
  const LOOKAHEAD = 0.22;       // seconds of music queued ahead of the clock
  const MAX_VOICES = 56;       // ceiling on live note voices
  const BUS_GAIN = 0.22;       // the music sits well under the engine, the siren and the effects
  const FADE = 0.45;            // layer fade time constant: roughly 1.5 s to settle
  const SWITCH = 0.35;          // scene cross-fade time constant
  const TICK_MS = 250;          // heartbeat for hidden tabs, where animation frames stop
  const STEP = 16;              // sixteenth notes to a bar

  // ------------------------------------------------------------------ the score
  // D minor. bass = the note the bass sits on, pad = the four voices of the pad chord.
  const CHASE_CHORDS = [
    { bass: 38, pad: [50, 53, 57, 62] },   //  0  Dm
    { bass: 46, pad: [46, 50, 53, 57] },   //  1  Bbmaj7
    { bass: 41, pad: [53, 57, 60, 65] },   //  2  F
    { bass: 36, pad: [48, 52, 55, 60] },   //  3  C
    { bass: 38, pad: [50, 53, 57, 62] },   //  4  Dm
    { bass: 46, pad: [46, 50, 53, 57] },   //  5  Bbmaj7
    { bass: 41, pad: [53, 57, 60, 65] },   //  6  F
    { bass: 36, pad: [48, 52, 55, 60] },   //  7  C
    { bass: 38, pad: [50, 53, 57, 62] },   //  8  Dm      -- section B
    { bass: 43, pad: [43, 46, 50, 55] },   //  9  Gm
    { bass: 46, pad: [46, 50, 53, 57] },   // 10  Bbmaj7
    { bass: 45, pad: [45, 49, 52, 55] },   // 11  A7
    { bass: 38, pad: [50, 53, 57, 62] },   // 12  Dm
    { bass: 43, pad: [43, 46, 50, 55] },   // 13  Gm
    { bass: 41, pad: [53, 57, 60, 65] },   // 14  F
    { bass: 45, pad: [45, 49, 52, 55] }    // 15  A7      -- straight back into the Dm
  ];
  // Bass figure: a sixteenth-note pulse on the root with the octave and the fifth thrown in.
  const BASS_A = [0, 12, 0, 12, 0, 7, 0, 12, 0, 12, 0, 7, 0, 12, 0, 12];
  const BASS_B = [0, 12, 0, 12, 0, 12, 0, 12, 7, 12, 0, 12, 0, 12, 0, 12];

  // The lead: one bar each, [sixteenth step, midi note, length in sixteenths].
  const LEAD = [
    [[0, 62, 3], [4, 65, 2], [6, 69, 4], [12, 67, 4]],                                   // Dm
    [[0, 65, 2], [2, 69, 4], [8, 72, 4], [12, 70, 2], [14, 69, 2]],                      // Bbmaj7
    [[0, 69, 2], [2, 72, 4], [8, 77, 3], [12, 74, 4]],                                   // F
    [[0, 72, 4], [4, 71, 4], [8, 69, 6], [14, 65, 2]],                                   // C
    [[0, 69, 2], [3, 65, 2], [6, 62, 6], [12, 64, 4]],                                   // Dm
    [[0, 65, 4], [8, 67, 4], [12, 69, 4]],                                                // Bbmaj7
    [[0, 72, 2], [2, 69, 2], [4, 65, 4], [10, 69, 2], [12, 72, 4]],                       // F
    [[0, 67, 4], [4, 69, 4], [8, 72, 8]],                                                // C
    [[0, 74, 2], [3, 69, 1], [4, 65, 4], [8, 64, 2], [10, 65, 2], [12, 67, 4]],          // Dm
    [[0, 70, 4], [4, 74, 2], [6, 67, 2], [8, 70, 8]],                                   // Gm
    [[0, 77, 3], [4, 74, 2], [6, 72, 2], [8, 69, 8]],                                   // Bbmaj7
    [[0, 76, 2], [2, 73, 2], [4, 76, 4], [8, 67, 4], [12, 76, 4]],                       // A7
    [[0, 74, 2], [2, 77, 2], [4, 81, 6], [12, 79, 4]],                                   // Dm
    [[0, 74, 2], [2, 79, 2], [4, 82, 6], [12, 81, 4]],                                   // Gm
    [[0, 72, 2], [2, 77, 2], [4, 81, 6], [12, 79, 4]],                                   // F
    [[0, 76, 2], [2, 81, 2], [4, 85, 6], [12, 83, 4]]                                    // A7
  ];

  // The menu piece: a soft modal loop, pad chord by pad chord, with three gentle notes a bar.
  const MENU_CHORDS = [
    { pad: [53, 57, 60, 64] },   // Fmaj7
    { pad: [48, 52, 55, 59] },   // Cmaj7
    { pad: [50, 53, 57, 60] },   // Dm7
    { pad: [45, 48, 52, 55] },   // Am7
    { pad: [53, 57, 60, 64] },   // Fmaj7
    { pad: [50, 53, 57, 60] },   // Dm7
    { pad: [48, 52, 55, 59] },   // Cmaj7
    { pad: [45, 48, 52, 55] }    // Am7
  ];
  const MENU_STEPS = [0, 6, 10];

  // ------------------------------------------------------------------ state
  const S = {
    started: false, ctx: null, master: null, bus: null, comp: null,
    scene: 'menu', sceneTarget: 'menu',
    intensity: 0, intensityTarget: 0,
    level: { chase: 0, menu: 0 },
    layers: {}, groups: {}, tracks: {}, pads: {},
    noise: null, voices: [], counts: { total: 0, chase: 0, menu: 0, steps: 0 }, skipped: 0,
    timer: null, lastPump: 0, cur: null
  };

  function ctxNow() { return S.ctx ? S.ctx.currentTime : 0; }

  // ------------------------------------------------------------------ small audio helpers
  function gainNode(v) { const g = S.ctx.createGain(); g.gain.value = v; return g; }

  // Move a gain to a new value over about a second and a half; the same value twice is ignored.
  function setTarget(param, v, tc) {
    if (!param || param._vn === v) return;
    param._vn = v;
    try { param.setTargetAtTime(v, ctxNow(), tc); } catch (e) { /* ignore */ }
  }

  function noiseSource(t, dur) {
    const ns = S.ctx.createBufferSource();
    ns.buffer = S.noise;
    try { ns.start(t, Math.random() * 2, dur); } catch (e) { /* ignore */ }
    try { ns.stop(t + dur + 0.02); } catch (e) { /* ignore */ }
    return ns;
  }

  // A note voice: counted so the number of sounding voices stays bounded and visible.
  function claimVoice(end) {
    if (S.voices.length >= MAX_VOICES) return false;
    S.voices.push(end);
    S.counts.total++;
    if (S.cur) S.counts[S.cur]++;
    return true;
  }
  function pruneVoices(now) {
    let w = 0;
    for (let i = 0; i < S.voices.length; i++) if (S.voices[i] > now) S.voices[w++] = S.voices[i];
    S.voices.length = w;
  }

  // ------------------------------------------------------------------ the pad
  // Four detuned voices through one slow filter: one continuous chord, retuned when the chord changes.
  function buildPad(dest, detunes, cut, wobble) {
    const ctx = S.ctx;
    const filt = ctx.createBiquadFilter();
    filt.type = 'lowpass'; filt.frequency.value = cut; filt.Q.value = 1.1;
    const g = gainNode(1);
    filt.connect(g); g.connect(dest);
    const types = ['sawtooth', 'triangle', 'sawtooth', 'triangle'];
    const oscs = [];
    for (let i = 0; i < 4; i++) {
      const o = ctx.createOscillator();
      o.type = types[i];
      o.detune.value = detunes[i];
      const og = gainNode(0.22);
      o.connect(og); og.connect(filt);
      o.start();
      oscs.push(o);
    }
    const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = wobble;
    const lg = gainNode(180);
    lfo.connect(lg); lg.connect(filt.frequency); lfo.start();
    return { oscs: oscs, filt: filt, gain: g, lfo: lfo };
  }
  function setChord(pad, notes, t) {
    for (let i = 0; i < pad.oscs.length; i++) {
      const o = pad.oscs[i], n = notes[i % notes.length];
      try { o.frequency.setTargetAtTime(mtof(n), t, 0.14); } catch (e) { /* ignore */ }
    }
  }

  // ------------------------------------------------------------------ instruments
  // A deep, slightly resonant bass note with a fast filter sweep.
  function bassNote(t, midi, dur, level) {
    if (!claimVoice(t + dur)) return;
    const ctx = S.ctx, f = mtof(midi);
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f;
    const sub = ctx.createOscillator(); sub.type = 'sine'; sub.frequency.value = f;
    const sg = gainNode(0.55);
    const flt = ctx.createBiquadFilter(); flt.type = 'lowpass'; flt.Q.value = 4;
    try {
      flt.frequency.setValueAtTime(Math.min(4200, f * 9 + 260), t);
      flt.frequency.exponentialRampToValueAtTime(Math.max(90, f * 1.7), t + 0.09);
    } catch (e) { /* ignore */ }
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } catch (e) { /* ignore */ }
    o.connect(flt); sub.connect(sg); sg.connect(flt);
    flt.connect(g); g.connect(S.layers.bass);
    try { o.start(t); o.stop(t + dur + 0.03); sub.start(t); sub.stop(t + dur + 0.03); } catch (e) { /* ignore */ }
  }

  // Kick: a pitch drop plus a short click.
  function kick(t, level) {
    if (!claimVoice(t + 0.34)) return;
    const ctx = S.ctx;
    const o = ctx.createOscillator(); o.type = 'sine';
    try {
      o.frequency.setValueAtTime(145, t);
      o.frequency.exponentialRampToValueAtTime(44, t + 0.085);
    } catch (e) { /* ignore */ }
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    } catch (e) { /* ignore */ }
    o.connect(g); g.connect(S.layers.drums);
    try { o.start(t); o.stop(t + 0.32); } catch (e) { /* ignore */ }
    const ns = noiseSource(t, 0.02);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1400;
    const cg = ctx.createGain();
    try {
      cg.gain.setValueAtTime(level * 0.3, t);
      cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    } catch (e) { /* ignore */ }
    ns.connect(hp); hp.connect(cg); cg.connect(S.layers.drums);
  }

  // Snare: a tight noise crack, a little tone, and a noise tail through a gated reverb.
  function snare(t, level) {
    if (!claimVoice(t + 0.42)) return;
    const ctx = S.ctx;
    const ns = noiseSource(t, 0.3);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 1500;
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    } catch (e) { /* ignore */ }
    ns.connect(hp); hp.connect(g); g.connect(S.layers.drums);
    const send = gainNode(level * 1.1);
    g.connect(send); send.connect(S.layers.gateIn);
    // the gate: the reverb is cut dead a third of a second after the hit
    try {
      S.layers.gate.gain.cancelScheduledValues(t);
      S.layers.gate.gain.setValueAtTime(1, t);
      S.layers.gate.gain.setValueAtTime(1, t + 0.3);
      S.layers.gate.gain.linearRampToValueAtTime(0, t + 0.38);
    } catch (e) { /* ignore */ }
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = 186;
    const og = ctx.createGain();
    try {
      og.gain.setValueAtTime(0.0001, t);
      og.gain.exponentialRampToValueAtTime(level * 0.5, t + 0.003);
      og.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    } catch (e) { /* ignore */ }
    o.connect(og); og.connect(S.layers.drums);
    try { o.start(t); o.stop(t + 0.12); } catch (e) { /* ignore */ }
  }

  // Hats: closed and open, both short bursts of bright noise.
  function hat(t, level, open) {
    const dur = open ? 0.26 : 0.05;
    if (!claimVoice(t + dur + 0.05)) return;
    const ctx = S.ctx;
    const ns = noiseSource(t, dur);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = open ? 6200 : 7600;
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } catch (e) { /* ignore */ }
    ns.connect(hp); hp.connect(g); g.connect(S.layers.drums);
  }

  // Toms for the fills at high heat.
  function tom(t, midi, level) {
    if (!claimVoice(t + 0.3)) return;
    const ctx = S.ctx, f = mtof(midi);
    const o = ctx.createOscillator(); o.type = 'sine';
    try {
      o.frequency.setValueAtTime(f, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.12);
    } catch (e) { /* ignore */ }
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    } catch (e) { /* ignore */ }
    o.connect(g); g.connect(S.layers.drums);
    try { o.start(t); o.stop(t + 0.28); } catch (e) { /* ignore */ }
  }

  // A cymbal swell to open the second section.
  function cymbal(t, level) {
    if (!claimVoice(t + 1.6)) return;
    const ctx = S.ctx;
    const ns = noiseSource(t, 1.5);
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 5200;
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
    } catch (e) { /* ignore */ }
    ns.connect(hp); hp.connect(g); g.connect(S.layers.drums);
  }

  // The lead: two detuned saws and a square under them, through a filter that opens with the heat.
  function leadNote(t, midi, dur, level, up) {
    if (!claimVoice(t + dur + 0.08)) return;
    const ctx = S.ctx, f = mtof(midi);
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.02);
      g.gain.setValueAtTime(level, t + dur * 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } catch (e) { /* ignore */ }
    g.connect(S.layers.leadFilter);
    const o1 = ctx.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = f; o1.detune.value = -7;
    const o2 = ctx.createOscillator(); o2.type = 'sawtooth'; o2.frequency.value = f; o2.detune.value = 8;
    const o3 = ctx.createOscillator(); o3.type = 'square'; o3.frequency.value = f * 0.5;
    const g3 = gainNode(0.3);
    o1.connect(g); o2.connect(g); o3.connect(g3); g3.connect(g);
    try { o1.start(t); o2.start(t); o3.start(t); } catch (e) { /* ignore */ }
    const end = t + dur + 0.06;
    try { o1.stop(end); o2.stop(end); o3.stop(end); } catch (e) { /* ignore */ }
    if (up) {                                    // the octave double at five stars
      const o4 = ctx.createOscillator(); o4.type = 'square'; o4.frequency.value = f * 2;
      const g4 = gainNode(0.32);
      o4.connect(g4); g4.connect(g);
      try { o4.start(t); o4.stop(end); } catch (e) { /* ignore */ }
    }
  }

  // A soft triangle note for the menu arpeggio.
  function softNote(t, midi, dur, level) {
    if (!claimVoice(t + dur + 0.1)) return;
    const ctx = S.ctx, f = mtof(midi);
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const g = ctx.createGain();
    try {
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    } catch (e) { /* ignore */ }
    o.connect(g); g.connect(S.layers.mArp);
    try { o.start(t); o.stop(t + dur + 0.05); } catch (e) { /* ignore */ }
  }

  // ------------------------------------------------------------------ the graph
  function build(ctx, master) {
    S.ctx = ctx; S.master = master;
    S.voices = []; S.counts = { total: 0, chase: 0, menu: 0, steps: 0 }; S.skipped = 0;

    // one noise table for the drums: hats, snare, kick click and cymbal. No layer of noise plays between the hits.
    const len = Math.floor(ctx.sampleRate * 2.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    S.noise = buf;

    // the bus is the only way out of the music, and it only goes to the game's master gain
    const comp = ctx.createDynamicsCompressor();
    try {
      comp.threshold.value = -14; comp.knee.value = 14; comp.ratio.value = 3;
      comp.attack.value = 0.005; comp.release.value = 0.2;
    } catch (e) { /* ignore */ }
    const bus = ctx.createGain();
    bus.gain.value = BUS_GAIN;
    comp.connect(bus);
    bus.connect(master);
    S.comp = comp; S.bus = bus;

    const chaseGroup = gainNode(0);
    const menuGroup = gainNode(0);
    chaseGroup.connect(comp); menuGroup.connect(comp);
    S.groups = { chase: chaseGroup, menu: menuGroup };

    const pad = gainNode(0.5); pad.connect(chaseGroup);
    const bass = gainNode(0); bass.connect(chaseGroup);
    const drums = gainNode(0); drums.connect(chaseGroup);
    const lead = gainNode(0); lead.connect(chaseGroup);
    const leadFilter = ctx.createBiquadFilter();
    leadFilter.type = 'lowpass'; leadFilter.frequency.value = 1500; leadFilter.Q.value = 1.4;
    leadFilter.connect(lead);
    // a short echo keeps the melody off the dry centre
    const echo = gainNode(0); echo.connect(comp);
    const delay = ctx.createDelay(1.5);
    delay.delayTime.value = 0.26;
    const fbFilter = ctx.createBiquadFilter(); fbFilter.type = 'lowpass'; fbFilter.frequency.value = 2400;
    const fb = gainNode(0.3);
    lead.connect(delay); delay.connect(fbFilter); fbFilter.connect(fb); fb.connect(delay);
    delay.connect(echo);
    // the snare's gated reverb
    const gateIn = gainNode(1);
    const convolver = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 0.9);
    const ir = ctx.createBuffer(1, irLen, ctx.sampleRate);
    const ird = ir.getChannelData(0);
    for (let i = 0; i < irLen; i++) {
      const x = i / ctx.sampleRate;
      ird[i] = (Math.random() * 2 - 1) * Math.exp(-x * 7.5) * (x > 0.008 ? 1 : 0);
    }
    try { convolver.buffer = ir; } catch (e) { /* ignore */ }
    const gate = ctx.createGain(); gate.gain.value = 0;
    gateIn.connect(convolver); convolver.connect(gate); gate.connect(drums);
    const mPad = gainNode(0.4); mPad.connect(menuGroup);
    const mArp = gainNode(0.25); mArp.connect(menuGroup);

    S.layers = {
      pad: pad, bass: bass, drums: drums, lead: lead, leadFilter: leadFilter, echo: echo,
      gateIn: gateIn, gate: gate, mPad: mPad, mArp: mArp
    };

    S.pads.chase = buildPad(pad, [-8, 6, -5, 9], 900, 0.06);
    S.pads.menu = buildPad(mPad, [-11, 8, -6, 12], 720, 0.035);

    S.tracks.chase = { key: 'chase', bpm: CHASE_BPM, step: 0, nextTime: 0, started: false, pad: S.pads.chase };
    S.tracks.menu = { key: 'menu', bpm: MENU_BPM, step: 0, nextTime: 0, started: false, pad: S.pads.menu };
    S.lastPump = ctx.currentTime;
  }

  // ------------------------------------------------------------------ scheduling
  function chaseStep(tr, t) {
    const bar = Math.floor(tr.step / STEP) % CHASE_CHORDS.length;
    const s16 = tr.step % STEP;
    const ch = CHASE_CHORDS[bar];
    const dur = 60 / tr.bpm / 4;
    const I = S.intensity;

    if (s16 === 0) setChord(tr.pad, ch.pad, t);

    // bass: sparse when calm, a full sixteenth pulse once the chase is on
    if (I < 1) {
      if (s16 === 0 || s16 === 8) bassNote(t, ch.bass, dur * 1.5, 0.4);
    } else if (I < 2) {
      if (s16 % 2 === 0) bassNote(t, ch.bass + (s16 % 4 === 2 ? 7 : 0), dur * 0.9, 0.33);
    } else {
      const cell = bar < 8 ? BASS_A : BASS_B;
      bassNote(t, ch.bass + cell[s16], dur * 0.82, 0.36);
    }

    // kick
    if (I >= 1) {
      const lvl = 0.3 + 0.35 * smooth(0.8, 3.2, I);
      if (s16 % 4 === 0) kick(t, lvl);
      if (I >= 4 && bar >= 8 && s16 === 14) kick(t, lvl * 0.7);
    }
    // snare on two and four
    if (I >= 3) {
      const lvl = 0.22 + 0.2 * smooth(2.8, 4.6, I);
      if (s16 === 4 || s16 === 12) snare(t, lvl);
    }
    // hats
    if (I >= 2) {
      const lvl = 0.07 + 0.06 * smooth(2, 4.6, I);
      if (I >= 4) {
        hat(t, lvl * (s16 % 4 === 2 ? 1.15 : 0.75), false);
        if (s16 === 14) hat(t, lvl * 0.9, true);
      } else {
        if (s16 % 2 === 0) hat(t, lvl * (s16 % 4 === 2 ? 1.1 : 0.7), false);
        if (I >= 3 && s16 === 14) hat(t, lvl * 0.6, true);
      }
    }
    // fills and the swell into the second section
    if (I >= 4) {
      const fill = I >= 5 ? (bar % 2 === 1) : (bar % 4 === 3);
      if (fill && s16 >= 12) tom(t, [50, 45, 41, 38][s16 - 12], 0.22);
      if (bar === 8 && s16 === 0) cymbal(t, 0.12);
    }
    // the lead
    if (I >= 3) {
      const notes = LEAD[bar];
      for (let i = 0; i < notes.length; i++) {
        if (notes[i][0] === s16) leadNote(t, notes[i][1], notes[i][2] * dur, 0.2, I >= 4.85);
      }
    }
  }

  function menuStep(tr, t) {
    const bar = Math.floor(tr.step / STEP) % MENU_CHORDS.length;
    const s16 = tr.step % STEP;
    const ch = MENU_CHORDS[bar];
    const dur = 60 / tr.bpm / 4;
    if (s16 === 0) setChord(tr.pad, ch.pad, t);
    for (let i = 0; i < MENU_STEPS.length; i++) {
      if (MENU_STEPS[i] === s16) softNote(t, ch.pad[i % ch.pad.length], dur * 4.2, 0.16);
    }
    if (s16 === 14 && bar % 2 === 0) softNote(t, ch.pad[3] + 12, dur * 2.2, 0.07);
  }

  // The clock: queue the next little while of music ahead of the audio hardware.
  function tick() {
    if (!S.started || !S.ctx) return;
    const ctx = S.ctx, now = ctx.currentTime;
    for (let k = 0; k < 2; k++) {
      const key = k === 0 ? 'chase' : 'menu';
      const tr = S.tracks[key];
      if (!tr) continue;
      if (S.level[key] <= 0.012) continue;          // silent: nothing to queue
      const stepDur = 60 / tr.bpm / 4;
      if (!tr.started) {
        tr.started = true; tr.step = 0; tr.nextTime = now + 0.06;
      }
      // if the clock ran away (a hidden tab) jump to where we are now instead of firing a burst
      if (tr.nextTime < now - 0.05) {
        const miss = Math.ceil((now - 0.05 - tr.nextTime) / stepDur);
        tr.step += miss; tr.nextTime += miss * stepDur; S.skipped += miss;
      }
      let guard = 0;
      while (tr.nextTime < now + LOOKAHEAD && guard++ < 48) {
        try {
          S.cur = key;
          if (key === 'chase') chaseStep(tr, tr.nextTime); else menuStep(tr, tr.nextTime);
          S.counts.steps++;
        } catch (e) { /* one bad step must not stop the music */ }
        S.cur = null;
        tr.nextTime += stepDur;
        tr.step++;
      }
    }
  }

  // One pump of the engine: smooth the heat, fade the layers, queue the next notes.
  function pump(dt) {
    if (!S.started || !S.ctx) return;
    const now = ctxNow();
    let d = now - S.lastPump;
    if (!(d > 0)) d = clamp(Number(dt) || 0, 0, 0.5);
    if (d > 0.5) d = 0.5;
    S.lastPump = now;
    // the heat comes and goes over a second or two, it never jumps
    S.intensity += (S.intensityTarget - S.intensity) * (1 - Math.exp(-d / 0.85));
    if (Math.abs(S.intensityTarget - S.intensity) < 0.003) S.intensity = S.intensityTarget;
    // the cross-fade between the two pieces
    const k = 1 - Math.exp(-d / SWITCH);
    S.level.chase += ((S.sceneTarget === 'chase' ? 1 : 0) - S.level.chase) * k;
    S.level.menu += ((S.sceneTarget === 'menu' ? 1 : 0) - S.level.menu) * k;
    applyGains(false);
    pruneVoices(now);
    tick();
  }

  // ------------------------------------------------------------------ public API
  M.start = function () {
    try {
      const A = VN.audio;
      if (!A || !A.ctx || !A.master || typeof A.ctx.createGain !== 'function') return false;
      if (S.started && S.ctx === A.ctx) return true;
      build(A.ctx, A.master);
      S.started = true;
      S.scene = S.sceneTarget;
      S.level.chase = S.sceneTarget === 'chase' ? 1 : 0;
      S.level.menu = S.sceneTarget === 'menu' ? 1 : 0;
      applyGains(true);
      if (S.timer === null) {
        S.timer = setInterval(function () {
          try { pump(0.25); } catch (e) { /* ignore */ }
        }, TICK_MS);
        if (S.timer && typeof S.timer.unref === 'function') S.timer.unref();
      }
      return true;
    } catch (e) {
      S.started = false;
      return false;
    }
  };

  M.setScene = function (name) {
    const n = (name === 'chase' || name === 'off') ? name : 'menu';
    S.scene = n; S.sceneTarget = n;
    try {
      if (S.started) {
        setTarget(S.groups.chase.gain, n === 'chase' ? 1 : 0, SWITCH);
        setTarget(S.groups.menu.gain, n === 'menu' ? 1 : 0, SWITCH);
      }
    } catch (e) { /* ignore */ }
    return n;
  };

  M.setIntensity = function (x) {
    const v = clamp(Number(x) || 0, 0, 5);
    S.intensityTarget = v;
    return v;
  };

  // Called every frame by the game; a slow interval keeps it going when frames stop.
  M.update = function (dt) {
    try { pump(dt); } catch (e) { /* never break the game */ }
  };

  M.stats = function () {
    const key = S.scene === 'menu' ? 'menu' : 'chase';
    const tr = S.tracks[key];
    const bars = key === 'menu' ? MENU_CHORDS.length : CHASE_CHORDS.length;
    const pad = (S.level.chase > 0.012 ? 4 : 0) + (S.level.menu > 0.012 ? 4 : 0);
    return {
      scene: S.scene,
      intensity: Math.round(S.intensity * 1000) / 1000,
      bpm: tr ? tr.bpm : (key === 'menu' ? MENU_BPM : CHASE_BPM),
      bar: tr ? Math.floor(tr.step / STEP) % bars : 0,
      step: tr ? tr.step % STEP : 0,
      scheduled: S.counts.total,
      voices: S.voices.length + pad
    };
  };

  // Extra counters, for checking from the browser that the music really runs.
  M.counts = function () {
    return { total: S.counts.total, chase: S.counts.chase, menu: S.counts.menu, steps: S.counts.steps, skipped: S.skipped, pending: S.voices.length };
  };

  // ------------------------------------------------------------------ mixing
  function applyGains(immediate) {
    if (!S.started || !S.ctx) return;
    const I = S.intensity, L = S.layers;
    const padT = lerp(0.55, 0.34, smooth(0, 4.2, I));
    const bassT = 0.3 + 0.55 * smooth(0.4, 2.4, I);
    const drumT = smooth(0.7, 3.2, I);
    const leadT = smooth(2.7, 4.1, I);
    if (immediate) {
      L.pad.gain.value = padT; L.bass.gain.value = bassT; L.drums.gain.value = drumT;
      L.lead.gain.value = leadT; L.echo.gain.value = leadT * 0.4;
      L.mPad.gain.value = 0.4; L.mArp.gain.value = 0.25;
    } else {
      setTarget(L.pad.gain, padT, FADE);
      setTarget(L.bass.gain, bassT, FADE);
      setTarget(L.drums.gain, drumT, FADE);
      setTarget(L.lead.gain, leadT, FADE);
      setTarget(L.echo.gain, leadT * 0.4, FADE);
    }
    // the filters open as the heat rises
    try {
      L.leadFilter.frequency.setTargetAtTime(1300 + 3600 * smooth(2.4, 5, I), ctxNow(), FADE);
      S.pads.chase.filt.frequency.setTargetAtTime(700 + 1500 * smooth(0, 5, I), ctxNow(), FADE);
    } catch (e) { /* ignore */ }
  }

  // The bus is the only output of the music; it goes straight to the game's master gain.
  Object.defineProperty(M, 'bus', {
    get: function () { return S.bus; },
    configurable: true
  });

})(window.VN = window.VN || {});
