(function (VN) {
  'use strict';
  const C = VN.CFG, W = VN.world;
  const H = VN.hud = {};
  const $ = (id) => document.getElementById(id);
  const MX0 = -700, MZ0 = -650, MS = 1300;
  let el = {}, stars = [], mapCtx = null, mapStatic = null, mapSize = 190;
  let bmCtx = null, bmStatic = null, bmSize = 0, bmDpr = 1, mapOn = false;
  let speedShown = -1, gearShown = '', wantedShown = -1, msgT = 0, arcShown = -1, needleShown = -1, driftOn = false, mapSkip = 0, timerShown = '', boxedOn = false;
  const fmt = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1); };

  H.init = function () {
    el.hud = $('hud'); el.stars = $('stars'); el.evade = $('evade'); el.evadeBar = el.evade.firstElementChild; el.cash = $('cash');
    el.msg = $('msg'); el.popups = $('popups'); el.fps = $('fps'); el.hint = $('hint'); el.toast = $('toast');
    el.timer = $('timerVal'); el.boxed = $('boxed'); el.boxedBar = el.boxed.querySelector('i'); el.bust = $('bust'); el.bustTime = $('bustTime'); el.bustBest = $('bustBest');
    el.spdArc = $('spdArc'); el.spdNeedle = $('spdNeedle'); el.spdNum = $('spdNum'); el.spdGear = $('spdGear'); el.spdDrift = $('spdDrift');
    stars = Array.prototype.slice.call(el.stars.children);
    let s = '';
    for (let k = 0; k <= 20; k++) {
      const a = (150 - 240 * k / 20) * Math.PI / 180, r0 = k % 5 === 0 ? 65 : 70, r1 = 75;
      s += '<line x1="' + (115 + Math.cos(a) * r0).toFixed(1) + '" y1="' + (107 - Math.sin(a) * r0).toFixed(1) + '" x2="' + (115 + Math.cos(a) * r1).toFixed(1) + '" y2="' + (107 - Math.sin(a) * r1).toFixed(1) +
        '" stroke="rgba(255,255,255,' + (k % 5 === 0 ? 0.9 : 0.4) + ')" stroke-width="' + (k % 5 === 0 ? 2.5 : 1.5) + '"/>';
    }
    $('spdTicks').innerHTML = s;
    const cv = $('minimap'), dpr = Math.min(2, window.devicePixelRatio || 1);
    mapSize = Math.round(190 * dpr);
    cv.width = cv.height = mapSize;
    mapCtx = cv.getContext('2d');
    mapStatic = document.createElement('canvas');
    mapStatic.width = mapStatic.height = Math.round(MS * 0.62 * dpr * 1.25);
    const mc = mapStatic.getContext('2d'), ms = mapStatic.width / MS;
    mc.setTransform(ms, 0, 0, ms, -MX0 * ms, -MZ0 * ms);
    drawCityMini(mc);
    // the legend of the full map, drawn with the same icon functions as the maps
    let lg = '<div class="lt">LEGEND</div>';
    for (const l of LEGEND) lg += '<div class="row' + (l[0] === 'hwy' || l[0] === 'ave' || l[0] === 'st' ? ' key' : '') + '"><canvas width="48" height="48" data-g="' + l[0] + '"></canvas><span>' + l[1] + '</span></div>';
    $('legend').innerHTML = lg;
    for (const g of $('legend').querySelectorAll('canvas')) drawGlyph(g.getContext('2d'), g.getAttribute('data-g'), 24, 24, 13);
    const idx = (title, names) => '<h4>' + title + '</h4><ol>' + names.map((n, k) => '<li><i>' + (k + 1) + '</i>' + n + '</li>').join(' ') + '</ol>';
    $('bmIndex').innerHTML = '<div class="lt">STREET NAMES</div><div class="cols"><div>' + idx('Avenues, west to east:', AVE) + '</div><div>' + idx('Streets, north to south:', ST) + '</div></div>';
    window.addEventListener('resize', function () { if (mapOn) layoutMap(); });
  };

  // ------------------------------------------------------------------ maps
  // The corner minimap and the full map on TAB share one city drawing and one set of icons. The minimap
  // turns with the player (heading up, 0.62 px per metre); the full map is north up and names every street.
  const TAU = Math.PI * 2;
  const PINK = '#ff2e97', CYAN = '#21e6ff', YELLOW = '#ffd23f', RED = '#ff3b55', GREEN = '#6dff9c', PURPLE = '#b14cff';
  const FONT = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';
  const AVE = ['NEON COAST HWY', 'CORAL AVE', 'FLAMINGO AVE', 'LAGOON AVE', 'MIRAGE AVE', 'STARDUST BLVD', 'AURORA AVE', 'VELVET AVE', 'SOLARIS BLVD', 'ELECTRA AVE', 'PARADISO AVE'];
  const ST = ['OCEANA ST', 'MOONLIGHT ST', 'TROPIC ST', 'CABANA ST', 'PALMS ST', 'NEON ST', 'SUNSET ST', 'HOTEL ST', 'DINER ST', 'ARCADE ST', 'SURF ST'];
  // Where each name sits: block midpoints, staggered so that no avenue name meets a street name.
  const AVE_Z = [-450, 250, -50, -350, 350, 450, -250, 450, 150, -150, -450];
  const ST_X = [-350, -50, 250, -450, -150, 150, 450, -250, 50, 350, -350];
  const PIER = { x0: -517, x1: -612, z: -50, hw: 7 }, WHEEL = { x: -588, z: -50, r: 19 };      // mirrors scenery.js
  const DOWNTOWN = { x: -50, z: -150 };
  const LEGEND = [['you', 'YOU'], ['police', 'POLICE'], ['heli', 'HELICOPTER'], ['block', 'ROADBLOCK'], ['cash', 'CASH'], ['traffic', 'TRAFFIC'],
    ['pier', 'PIER'], ['tower', 'HOTEL TOWER'], ['down', 'DOWNTOWN'], ['hwy', 'HIGHWAY'], ['ave', 'AVENUE'], ['st', 'STREET']];

  // ---- icons: screen pixels around (x, y), u is roughly the radius
  function glyphPlayer(c, x, y, u, ang) {
    c.save(); c.translate(x, y); c.rotate(ang);
    c.shadowColor = PINK; c.shadowBlur = u * 1.5;
    c.beginPath(); c.moveTo(0, -u); c.lineTo(u * 0.74, u * 0.82); c.lineTo(0, u * 0.38); c.lineTo(-u * 0.74, u * 0.82); c.closePath();
    c.fillStyle = '#ff4fae'; c.fill();
    c.shadowBlur = 0; c.lineWidth = Math.max(1, u * 0.14); c.lineJoin = 'round'; c.strokeStyle = '#ffffff'; c.stroke();
    c.restore();
  }
  function glyphPolice(c, x, y, u, ph) {
    const red = ph < 0.5;
    c.fillStyle = red ? 'rgba(255,46,79,.3)' : 'rgba(46,110,255,.36)';
    c.beginPath(); c.arc(x, y, u * 2.1, 0, TAU); c.fill();
    c.fillStyle = red ? RED : '#3f86ff';
    c.beginPath(); c.arc(x, y, u, 0, TAU); c.fill();
    c.fillStyle = '#ffffff';
    c.beginPath(); c.arc(x, y, u * 0.36, 0, TAU); c.fill();
  }
  function glyphHeli(c, x, y, u, t) {
    c.save(); c.translate(x, y);
    c.globalAlpha *= Math.sin(t * TAU * 1.5) > -0.25 ? 1 : 0.25;                 // blinking
    const a = t * 9;
    c.strokeStyle = 'rgba(33,230,255,.95)'; c.lineWidth = Math.max(1, u * 0.13);
    c.beginPath(); c.arc(0, 0, u, 0, TAU); c.stroke();
    c.beginPath();
    c.moveTo(Math.cos(a) * u, Math.sin(a) * u); c.lineTo(-Math.cos(a) * u, -Math.sin(a) * u);
    c.moveTo(-Math.sin(a) * u, Math.cos(a) * u); c.lineTo(Math.sin(a) * u, -Math.cos(a) * u);
    c.stroke();
    c.fillStyle = '#ffffff';
    c.beginPath(); c.ellipse(0, u * 0.12, u * 0.3, u * 0.42, 0, 0, TAU); c.fill();
    c.fillRect(-u * 0.08, -u * 0.98, u * 0.16, u * 0.62);
    c.fillRect(-u * 0.3, -u * 1.04, u * 0.6, u * 0.13);
    c.restore();
  }
  function glyphBlock(c, x0, y0, x1, y1, u, pulse) {
    c.save(); c.lineCap = 'round';
    c.strokeStyle = 'rgba(255,46,79,' + (0.3 + 0.25 * pulse).toFixed(2) + ')'; c.lineWidth = u * 2.6;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.strokeStyle = '#2a0410'; c.lineWidth = u * 1.5;                 // dark edge, so the bar stands out from the units parked on it
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.strokeStyle = RED; c.lineWidth = u;
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.strokeStyle = 'rgba(255,214,214,.9)'; c.lineWidth = Math.max(0.8, u * 0.22);
    c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    c.restore();
  }
  function glyphCash(c, x, y, u) {
    c.fillStyle = 'rgba(109,255,156,.24)'; c.beginPath(); c.arc(x, y, u * 1.9, 0, TAU); c.fill();
    c.fillStyle = GREEN; c.beginPath(); c.arc(x, y, u, 0, TAU); c.fill();
  }
  function glyphTraffic(c, x, y, u) { c.fillStyle = 'rgba(200,208,240,.5)'; c.beginPath(); c.arc(x, y, u, 0, TAU); c.fill(); }
  function glyphPier(c, x, y, u) {                 // the wheel
    c.save(); c.translate(x, y);
    c.lineWidth = Math.max(1.2, u * 0.2); c.strokeStyle = CYAN;
    c.beginPath(); c.arc(0, 0, u, 0, TAU); c.stroke();
    c.lineWidth = Math.max(1, u * 0.12); c.strokeStyle = PINK;
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 4; c.beginPath(); c.moveTo(Math.cos(a) * u, Math.sin(a) * u); c.lineTo(-Math.cos(a) * u, -Math.sin(a) * u); c.stroke(); }
    c.fillStyle = '#ffffff'; c.beginPath(); c.arc(0, 0, u * 0.24, 0, TAU); c.fill();
    c.restore();
  }
  function glyphTower(c, x, y, u) {                // a diamond
    c.save(); c.translate(x, y);
    c.shadowColor = YELLOW; c.shadowBlur = u * 0.9;
    c.beginPath(); c.moveTo(0, -u); c.lineTo(u * 0.72, 0); c.lineTo(0, u); c.lineTo(-u * 0.72, 0); c.closePath();
    c.fillStyle = YELLOW; c.fill();
    c.shadowBlur = 0; c.lineWidth = Math.max(1, u * 0.14); c.lineJoin = 'round'; c.strokeStyle = '#ffffff'; c.stroke();
    c.restore();
  }
  function glyphDown(c, x, y, u) {                 // a skyline
    c.save(); c.translate(x, y);
    c.fillStyle = PURPLE; c.strokeStyle = '#ffffff'; c.lineWidth = Math.max(1, u * 0.11); c.lineJoin = 'round';
    for (const b of [[-0.8, 0.62, 1.1], [-0.22, 0.56, 1.75], [0.3, 0.62, 0.9]]) { c.beginPath(); c.rect(b[0] * u, u * (0.85 - b[2]), b[1] * u, b[2] * u); c.fill(); c.stroke(); }
    c.restore();
  }
  // The legend of the full map is drawn with the same functions, so its symbols match the map.
  function drawGlyph(c, id, x, y, u) {
    if (id === 'you') glyphPlayer(c, x, y, u * 0.8, 0);
    else if (id === 'police') {
      c.save(); c.beginPath(); c.rect(x - 3 * u, y - 3 * u, 3 * u, 6 * u); c.clip(); glyphPolice(c, x, y, u * 0.8, 0); c.restore();
      c.save(); c.beginPath(); c.rect(x, y - 3 * u, 3 * u, 6 * u); c.clip(); glyphPolice(c, x, y, u * 0.8, 0.6); c.restore();
    }
    else if (id === 'heli') glyphHeli(c, x, y, u * 0.9, 0.35);
    else if (id === 'block') glyphBlock(c, x - u * 0.85, y, x + u * 0.85, y, u * 0.5, 1);
    else if (id === 'cash') glyphCash(c, x, y, u * 0.6);
    else if (id === 'traffic') glyphTraffic(c, x, y, u * 0.5);
    else if (id === 'pier') glyphPier(c, x, y, u * 0.85);
    else if (id === 'tower') glyphTower(c, x, y, u * 0.9);
    else if (id === 'down') glyphDown(c, x, y, u * 0.9);
    else {
      c.strokeStyle = id === 'hwy' ? YELLOW : (id === 'ave' ? PINK : CYAN); c.lineWidth = u * 0.2; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x - u * 0.85, y); c.lineTo(x + u * 0.85, y); c.stroke();
    }
  }

  // The minimap's city layer: streets, blocks, the beach and the highway, in world metres (no buildings, no text).
  function drawCityMini(c) {
    c.fillStyle = '#0b2238'; c.fillRect(MX0, MZ0, MS, MS);
    c.fillStyle = '#b3945f';
    c.beginPath(); c.moveTo(-600, -545); c.lineTo(-517, -522); c.lineTo(-517, 522); c.lineTo(-600, 545); c.closePath(); c.fill();
    c.fillStyle = '#251b45'; c.fillRect(-517, -522, 1039, 1044);
    for (let j = 0; j < 10; j++) {
      for (let i = 0; i < 10; i++) {
        const t = W.blocks[j * 10 + i], R = W.blockRect(i, j);
        c.fillStyle = t === 1 ? '#17492f' : (t === 2 ? '#2e2848' : '#33275c');
        c.fillRect(R.x0, R.z0, R.x1 - R.x0, R.z1 - R.z0);
      }
    }
    c.fillStyle = '#8f89ad';
    for (let i = 0; i < C.N; i++) c.fillRect(VN.roadX(i) - VN.aveHW(i), -507, VN.aveHW(i) * 2, 1014);
    for (let j = 0; j < C.N; j++) c.fillRect(-507, VN.roadZ(j) - C.ROAD_HW, 1014, C.ROAD_HW * 2);
    c.fillStyle = '#d9bd74'; c.fillRect(-511, -507, 22, 1014);                 // the coastal highway
    c.fillStyle = '#251b45'; c.fillRect(-501.4, -490, 2, 980);                 // its median
    c.fillStyle = '#8a786c'; c.fillRect(PIER.x1, PIER.z - PIER.hw, PIER.x0 - PIER.x1, PIER.hw * 2);
  }

  // Every label of the full map. css is the map's size in CSS pixels; below 520 px the street names do not fit
  // along the roads, so those are left out and the roads are numbered at the edge instead.
  function fullLabels(css) {
    const out = [], fs = VN.clamp(css * 0.0105, 8, 14), df = VN.clamp(css * 0.024, 12, 26), small = css < 520;
    if (!small) {
      for (let i = 0; i < C.N; i++) out.push({ t: AVE[i], x: VN.roadX(i), z: AVE_Z[i], rot: -Math.PI / 2, px: fs, ls: 0.5, col: i === 0 ? '#ffe9a8' : '#ffc4e4', kind: 'street' });
      for (let j = 0; j < C.N; j++) out.push({ t: ST[j], x: ST_X[j], z: VN.roadZ(j), rot: 0, px: fs, ls: 0.5, col: '#c9f7ff', kind: 'street' });
    }
    out.push({ t: 'NEON STRIP', x: -449, z: -40, rot: -Math.PI / 2, px: df, ls: df * 0.14, col: PINK, kind: 'district' });
    out.push({ t: 'PALM\nBEACH', x: -558.5, z: 410, rot: 0, px: Math.max(9, df * 0.7), ls: df * 0.07, col: '#ffd98a', kind: 'district' });
    out.push({ t: 'DOWNTOWN', x: DOWNTOWN.x, z: DOWNTOWN.z, rot: 0, px: df, ls: df * 0.14, col: CYAN, kind: 'district' });
    out.push({ t: 'HARBOR', x: 350, z: 250, rot: 0, px: df, ls: df * 0.14, col: PURPLE, kind: 'district' });
    // the two named landmarks sit a fixed number of pixels from their symbols, clear of them at every map size
    out.push({ t: 'PIER', x: WHEEL.x, z: WHEEL.z, dx: 0, dy: -18, rot: 0, px: fs + 1, ls: 1, col: '#ffffff', kind: 'mark' });
    if (W.tower) out.push({ t: 'HOTEL TOWER', x: W.tower.x, z: W.tower.z, dx: 0, dy: 17, rot: 0, px: fs + 1, ls: 1, col: '#ffffff', kind: 'mark' });
    return out;
  }

  // The full map's city layer: s canvas pixels per metre, u device pixels per CSS pixel.
  function drawCityFull(c, s, u) {
    c.setTransform(s, 0, 0, s, -MX0 * s, -MZ0 * s);
    c.fillStyle = '#060a1c'; c.fillRect(MX0, MZ0, MS, MS);
    // land with a neon shoreline
    c.save();
    c.shadowColor = 'rgba(33,230,255,.75)'; c.shadowBlur = 14 * u;
    c.fillStyle = '#161033';
    c.beginPath(); c.moveTo(-600, -545); c.lineTo(-517, -522); c.lineTo(522, -522); c.lineTo(522, 522); c.lineTo(-517, 522); c.lineTo(-600, 545); c.closePath(); c.fill();
    c.restore();
    c.fillStyle = '#4a3d55';
    c.beginPath(); c.moveTo(-600, -545); c.lineTo(-517, -522); c.lineTo(-517, 522); c.lineTo(-600, 545); c.closePath(); c.fill();
    for (let j = 0; j < 10; j++) {
      for (let i = 0; i < 10; i++) {
        const t = W.blocks[j * 10 + i], R = W.blockRect(i, j);
        c.fillStyle = t === 1 ? '#0f3a2e' : (t === 2 ? '#1d1a3a' : '#1c1545');
        c.fillRect(R.x0, R.z0, R.x1 - R.x0, R.z1 - R.z0);
      }
    }
    c.fillStyle = '#261d57';
    for (const b of W.buildings) if (b.kind !== 3) c.fillRect(b.x - b.w / 2, b.z - b.d / 2, b.w, b.d);
    c.fillStyle = '#1b6b45';
    for (const p of W.palms) { c.beginPath(); c.arc(p.x, p.z, 2.6 * p.s, 0, TAU); c.fill(); }
    // roads: dark surface, neon kerbs between the crossings, a faint dashed centre line
    c.fillStyle = '#0b0920';
    for (let i = 0; i < C.N; i++) c.fillRect(VN.roadX(i) - VN.aveHW(i), -507, VN.aveHW(i) * 2, 1014);
    for (let j = 0; j < C.N; j++) c.fillRect(-507, VN.roadZ(j) - C.ROAD_HW, 1014, C.ROAD_HW * 2);
    c.lineWidth = 1.5 * u / s; c.shadowBlur = 5 * u;
    for (let i = 0; i < C.N; i++) {
      const x = VN.roadX(i), hw = VN.aveHW(i), col = i === 0 ? YELLOW : PINK;
      c.strokeStyle = c.shadowColor = col;
      c.beginPath();
      for (let j = 0; j < C.N - 1; j++) {
        const z0 = VN.roadZ(j) + C.ROAD_HW, z1 = VN.roadZ(j + 1) - C.ROAD_HW;
        c.moveTo(x - hw, z0); c.lineTo(x - hw, z1); c.moveTo(x + hw, z0); c.lineTo(x + hw, z1);
      }
      c.stroke();
    }
    c.strokeStyle = c.shadowColor = CYAN;
    for (let j = 0; j < C.N; j++) {
      const z = VN.roadZ(j), hw = C.ROAD_HW;
      c.beginPath();
      for (let i = 0; i < C.N - 1; i++) {
        const x0 = VN.roadX(i) + VN.aveHW(i), x1 = VN.roadX(i + 1) - VN.aveHW(i + 1);
        c.moveTo(x0, z - hw); c.lineTo(x1, z - hw); c.moveTo(x0, z + hw); c.lineTo(x1, z + hw);
      }
      c.stroke();
    }
    c.shadowBlur = 0; c.shadowColor = 'transparent';
    c.lineWidth = 1 * u / s; c.strokeStyle = 'rgba(255,255,255,.17)'; c.setLineDash([7, 7]);
    c.beginPath();
    for (let i = 1; i < C.N; i++) { c.moveTo(VN.roadX(i), -491); c.lineTo(VN.roadX(i), 491); }
    for (let j = 0; j < C.N; j++) { c.moveTo(-491, VN.roadZ(j)); c.lineTo(491, VN.roadZ(j)); }
    c.stroke();
    c.setLineDash([]);
    c.strokeStyle = 'rgba(255,210,63,.55)'; c.lineWidth = 1.6 * u / s;
    c.beginPath(); c.moveTo(-500.6, -490); c.lineTo(-500.6, 490); c.stroke();
    // the pier
    c.fillStyle = '#5b4a52'; c.fillRect(PIER.x1, PIER.z - PIER.hw, PIER.x0 - PIER.x1, PIER.hw * 2);
    c.strokeStyle = 'rgba(255,210,63,.6)'; c.lineWidth = 1 * u / s; c.strokeRect(PIER.x1, PIER.z - PIER.hw, PIER.x0 - PIER.x1, PIER.hw * 2);

    // ---- names, in canvas pixels
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
    const css = MS * s / u;
    if (css < 520) {
      c.font = '700 ' + (9 * u).toFixed(1) + 'px ' + FONT; c.lineWidth = 3 * u; c.strokeStyle = 'rgba(8,6,24,.9)';
      const num = (n, x, z, col) => { c.strokeText(n, (x - MX0) * s, (z - MZ0) * s); c.fillStyle = col; c.fillText(n, (x - MX0) * s, (z - MZ0) * s); };
      for (let i = 0; i < C.N; i++) num(String(i + 1), VN.roadX(i), -588, i === 0 ? YELLOW : PINK);
      for (let j = 0; j < C.N; j++) num(String(j + 1), 556, VN.roadZ(j), CYAN);
    }
    for (const l of fullLabels(css)) {
      c.save();
      c.translate((l.x - MX0) * s + (l.dx || 0) * u, (l.z - MZ0) * s + (l.dy || 0) * u);
      if (l.rot) c.rotate(l.rot);
      c.font = (l.kind === 'district' ? 'italic 900 ' : '700 ') + (l.px * u).toFixed(1) + 'px ' + FONT;
      if ('letterSpacing' in c) c.letterSpacing = (l.ls * u).toFixed(1) + 'px';
      const lines = l.t.split('\n'), lh = l.px * u * 1.1;
      let w = 0;
      for (const ln of lines) w = Math.max(w, c.measureText(ln).width);
      if (l.kind === 'district') {
        const hh = lines.length * lh + 4 * u;
        c.fillStyle = 'rgba(8,6,24,.62)';
        c.beginPath();
        if (c.roundRect) c.roundRect(-w / 2 - 9 * u, -hh / 2, w + 18 * u, hh, 6 * u); else c.rect(-w / 2 - 9 * u, -hh / 2, w + 18 * u, hh);
        c.fill();
      }
      c.lineWidth = 3 * u; c.strokeStyle = 'rgba(8,6,24,.85)';
      lines.forEach((ln, k) => c.strokeText(ln, 0, (k - (lines.length - 1) / 2) * lh));
      if (l.kind === 'district') { c.shadowColor = l.col; c.shadowBlur = 8 * u; }
      c.fillStyle = l.kind === 'district' ? '#ffffff' : l.col;
      lines.forEach((ln, k) => c.fillText(ln, 0, (k - (lines.length - 1) / 2) * lh));
      c.restore();
    }
    // north mark in the open water of the top-left corner
    c.font = '700 ' + (11 * u).toFixed(1) + 'px ' + FONT; c.fillStyle = 'rgba(255,255,255,.8)';
    c.fillText('N', 16 * u, 14 * u);
    c.beginPath(); c.moveTo(16 * u, 23 * u); c.lineTo(20 * u, 31 * u); c.lineTo(12 * u, 31 * u); c.closePath(); c.fill();
  }

  function landmarks() {
    const out = [['pier', WHEEL.x, WHEEL.z], ['down', DOWNTOWN.x, DOWNTOWN.z - 40]];
    if (W.tower) out.push(['tower', W.tower.x, W.tower.z]);
    return out;
  }
  // A landmark or the helicopter: on the round minimap it waits on the rim when it is out of range.
  function place(c, id, x, y, u, t, o) {
    let a = 1;
    if (o.mini) {
      const dx = x - o.R, dy = y - o.R, d = Math.hypot(dx, dy), lim = o.R - 25 * o.k;
      if (d > lim) { x = o.R + dx / d * lim; y = o.R + dy / d * lim; u *= 0.8; a = 0.8; }
    }
    c.save(); c.globalAlpha = a;
    if (id === 'heli') glyphHeli(c, x, y, u * 8, t);
    else if (id === 'pier') glyphPier(c, x, y, u * 7.5);
    else if (id === 'tower') glyphTower(c, x, y, u * 7);
    else glyphDown(c, x, y, u * 7);
    c.restore();
  }
  // Everything that moves, on either map: X turns world metres into canvas pixels, u is the icon scale.
  function drawLive(c, X, t, u, o) {
    const P = VN.police;
    for (const car of VN.traffic.cars) { const p = X(car.x, car.z); glyphTraffic(c, p[0], p[1], 1.7 * u); }
    for (const k of W.pickups) if (k.active) { const p = X(k.x, k.z); glyphCash(c, p[0], p[1], 2.2 * u); }
    for (const l of landmarks()) { const p = X(l[1], l[2]); place(c, l[0], p[0], p[1], u, t, o); }
    for (let k = 0; k < P.cars.length; k++) { const car = P.cars[k], p = X(car.x, car.z); glyphPolice(c, p[0], p[1], 4.2 * u, (t * 2.4 + k * 0.37) % 1); }
    // the roadblock: a bar across the whole road, drawn over the units parked on it and a little longer than the road
    const B = P.block;
    if (B) {
      const hw = (B.axis === 0 ? VN.aveHW(B.idx) : C.ROAD_HW) + 3;
      const a = B.axis === 0 ? X(VN.roadX(B.idx) - hw, B.coord) : X(B.coord, VN.roadZ(B.idx) - hw);
      const b = B.axis === 0 ? X(VN.roadX(B.idx) + hw, B.coord) : X(B.coord, VN.roadZ(B.idx) + hw);
      glyphBlock(c, a[0], a[1], b[0], b[1], 3 * u, 0.5 + 0.5 * Math.sin(t * TAU * 2));
    }
    if (P.heli.active) { const p = X(P.heli.x, P.heli.z); place(c, 'heli', p[0], p[1], u, t, o); }
  }

  function layoutMap() {
    const big = $('bigmap'), wrap = $('bmWrap'), cv = $('bmCanvas');
    big.classList.remove('small');
    let size = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight));
    if (size < 520) { big.classList.add('small'); size = Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight)); }
    size = Math.max(160, size);
    const dpr = Math.min(2, window.devicePixelRatio || 1), px = Math.round(size * dpr);
    cv.style.width = cv.style.height = size + 'px';
    if (px === bmSize && dpr === bmDpr && bmStatic) return;
    bmSize = px; bmDpr = dpr;
    cv.width = cv.height = px;
    bmCtx = cv.getContext('2d');
    bmStatic = document.createElement('canvas');
    bmStatic.width = bmStatic.height = px;
    drawCityFull(bmStatic.getContext('2d'), px / MS, dpr);
  }
  H.showMap = function (on) {
    mapOn = on;
    $('bigmap').classList.toggle('on', on);
    if (on) layoutMap();
  };  // Label boxes in CSS pixels for a map of the given CSS size, to check that no two names overlap.
  H.labelRects = function (css) {
    const out = [], c = document.createElement('canvas').getContext('2d');
    css = css || bmSize / bmDpr;
    const s = css / MS;
    for (const l of fullLabels(css)) {
      c.font = (l.kind === 'district' ? 'italic 900 ' : '700 ') + l.px.toFixed(1) + 'px ' + FONT;
      if ('letterSpacing' in c) c.letterSpacing = l.ls.toFixed(1) + 'px';
      const lines = l.t.split('\n'), lh = l.px * 1.1;
      let w = 0;
      for (const ln of lines) w = Math.max(w, c.measureText(ln).width);
      const h = lines.length * lh, cx = (l.x - MX0) * s + (l.dx || 0), cy = (l.z - MZ0) * s + (l.dy || 0);
      out.push({ t: l.t.replace('\n', ' '), kind: l.kind, x: cx - (l.rot ? h : w) / 2, y: cy - (l.rot ? w : h) / 2, w: l.rot ? h : w, h: l.rot ? w : h });
    }
    return out;
  };

  // The browser needs a long moment the first time some parts of the HUD are drawn: about 0.15 s for the nitro
  // gauge when its fill and percentage change, and about 0.3 s for the evade bar and the blinking stars. Left alone,
  // that freezes the frame of the first boost and of the moment the police first see the player. So those parts are
  // drawn once in their active state during the first quarter of a second of the HUD fade-in, at the start of the
  // first chase, and then put right.
  let warmOn = false, warmDone = false;
  function warmHud() {
    const fade = $('fade');
    if (fade && fade.classList.contains('on')) { setTimeout(warmHud, 60); return; }      // the black start overlay still covers the screen
    warmDone = true; warmOn = true;
    for (let i = 0; i < 5; i++) stars[i].classList.add('on');
    el.stars.classList.add('evading');
    el.evade.classList.add('on');
    el.evadeBar.style.transform = 'scaleX(0.98)';
    el.spdDrift.setAttribute('opacity', '1');
    setTimeout(warmEnd, 260);
  }
  function warmEnd() {
    if (!warmOn) return;
    warmOn = false;
    wantedShown = -1;
    el.stars.classList.remove('evading');
    el.evade.classList.remove('on');
    el.spdDrift.setAttribute('opacity', '0');
  }

  H.show = function (on) {
    el.hud.classList.toggle('on', on);
    if (on) { el.hint.classList.add('on'); setTimeout(() => el.hint.classList.remove('on'), 9000); if (!warmDone) warmHud(); }
  };

  H.setWanted = function (n, bump) {
    for (let i = 0; i < 5; i++) {
      const on = i < n;
      if (on && !stars[i].classList.contains('on') && bump) {
        stars[i].classList.add('bump');
        setTimeout(() => stars[i].classList.remove('bump'), 220);
      }
      stars[i].classList.toggle('on', on);
    }
    wantedShown = n;
  };

  H.setCash = function (n, pop) {
    el.cash.textContent = '$' + n.toLocaleString('en-US');
    if (pop) { el.cash.classList.remove('pop'); void el.cash.offsetWidth; el.cash.classList.add('pop'); }
  };

  H.message = function (text, sub, seconds) {
    el.msg.innerHTML = text + (sub ? '<small>' + sub + '</small>' : '');
    el.msg.classList.add('on');
    msgT = seconds || 2;
  };

  // A small notice that does not interrupt the drive (used when AUTO lowers the graphics preset).
  let toastTimer = 0;
  H.toast = function (text, seconds) {
    el.toast.textContent = text;
    el.toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.classList.remove('on'); }, (seconds || 2.6) * 1000);
  };

  H.popup = function (text) {
    const s = document.createElement('span');
    s.textContent = text;
    el.popups.appendChild(s);
    setTimeout(() => { if (s.parentNode) s.parentNode.removeChild(s); }, 1150);
  };

  // Bigger popups for the near-miss and drift bonuses.
  H.bonus = function (text) {
    const s = document.createElement('span');
    s.className = 'bonus';
    s.textContent = text;
    el.popups.appendChild(s);
    setTimeout(() => { if (s.parentNode) s.parentNode.removeChild(s); }, 1550);
  };

  H.setTimer = function (sec) { const t = fmt(sec); if (t !== timerShown) { timerShown = t; el.timer.textContent = t; } };

  // Progress of the pull-over while the car is boxed in (0..1).
  H.setBoxed = function (f) {
    const on = f > 0.03;
    if (on !== boxedOn) { boxedOn = on; el.boxed.classList.toggle('on', on); }
    if (on) el.boxedBar.style.transform = 'scaleX(' + Math.min(1, f).toFixed(3) + ')';
  };

  H.showBust = function (sec, best, isBest) {
    el.bustTime.textContent = fmt(sec);
    el.bustBest.textContent = isBest ? 'NEW BEST TIME' : 'BEST ' + fmt(best);
    el.bust.classList.add('on');
  };
  H.hideBust = function () { el.bust.classList.remove('on'); };

  H.setFps = function (text) { el.fps.textContent = text; };

  H.drawMap = function (player, time) {
    const c = mapCtx, S = mapSize, R = S / 2, k = S / 190, scale = k * 0.62, th = player.heading + Math.PI;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.fillStyle = '#0b2238'; c.fillRect(0, 0, S, S);
    c.save();
    c.translate(R, R); c.rotate(th); c.scale(scale, scale); c.translate(-(player.x - MX0), -(player.z - MZ0));
    c.drawImage(mapStatic, 0, 0);
    c.restore();
    const cs = Math.cos(th) * scale, sn = Math.sin(th) * scale;
    const X = (x, z) => [R + (x - player.x) * cs - (z - player.z) * sn, R + (x - player.x) * sn + (z - player.z) * cs];
    drawLive(c, X, time, k, { mini: true, R, k });
    glyphPlayer(c, R, R, 9 * k, 0);
    c.fillStyle = CYAN; c.font = 'bold ' + Math.round(13 * k) + 'px ' + FONT; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('N', R + Math.sin(th) * (R - 11 * k), R - Math.cos(th) * (R - 11 * k));
  };

  // The full map is redrawn every frame while it is open, so its icons keep flashing although the game is paused.
  H.drawFullMap = function (player, time) {
    if (!bmCtx || !bmStatic) return;
    const c = bmCtx, s = bmSize / MS, u = bmDpr * 1.3;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(bmStatic, 0, 0);
    const X = (x, z) => [(x - MX0) * s, (z - MZ0) * s];
    drawLive(c, X, time, u, { mini: false });
    glyphPlayer(c, (player.x - MX0) * s, (player.z - MZ0) * s, 9 * bmDpr, Math.PI - player.heading);
  };

  H.update = function (dt, time, player) {
    if (warmOn) return;
    const mph = Math.round(Math.abs(player.speed) * 2.23694);
    if (mph !== speedShown) { speedShown = mph; el.spdNum.textContent = mph; }
    const f = VN.clamp(Math.abs(player.speed) / 62, 0, 1), arc = Math.round(351.9 * (1 - f)), nd = Math.round(-150 + 240 * f);
    if (arc !== arcShown) { arcShown = arc; el.spdArc.setAttribute('stroke-dashoffset', arc); }
    if (nd !== needleShown) { needleShown = nd; el.spdNeedle.setAttribute('transform', 'rotate(' + nd + ' 115 107)'); }
    const sp = player.speed;
    const gear = sp < -0.5 ? 'R' : (Math.abs(sp) < 0.5 ? 'N' : String(Math.min(5, 1 + Math.floor(Math.abs(sp) / 13))));
    if (gear !== gearShown) { gearShown = gear; el.spdGear.textContent = gear; }
    const drift = player.slipping && Math.abs(sp) > 6;
    if (drift !== driftOn) { driftOn = drift; el.spdDrift.setAttribute('opacity', drift ? '1' : '0'); }

    const P = VN.police, evading = P.wanted > 0 && P.unseen > 0.4;
    if (P.wanted !== wantedShown) H.setWanted(P.wanted, false);
    if (el.stars.classList.contains('evading') !== evading) el.stars.classList.toggle('evading', evading);
    if (el.evade.classList.contains('on') !== evading) el.evade.classList.toggle('on', evading);
    if (evading) el.evadeBar.style.transform = 'scaleX(' + (1 - P.unseen / C.EVADE_TIME).toFixed(3) + ')';

    if (msgT > 0) { msgT -= dt; if (msgT <= 0) el.msg.classList.remove('on'); }
    if ((mapSkip++ & 1) === 0) H.drawMap(player, time);
  };
})(window.VN = window.VN || {});
