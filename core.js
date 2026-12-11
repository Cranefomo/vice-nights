(function (VN) {
  'use strict';

  // ------------------------------------------------------------------ config
  const CFG = VN.CFG = {
    BLOCK: 100,            // grid spacing between road centre lines
    N: 11,                 // roads per axis
    HALF: 500,             // road centres span -500 .. 500
    ROAD_HW: 9,            // street half width: 2 lanes each way + a parking lane
    HWY_HW: 11,            // coastal highway half width
    SIDEWALK: 4,
    LANES_STREET: [1.75, 5.0],   // lane centres from the centre line
    LANES_HWY: [2.1, 5.6, 9.0],
    LANES_BLVD: [3.1, 5.6],      // avenue 5 has a planted median
    PARK_OFF: 7.85,              // centre of the parking lane
    BLVD: 5,
    ISLAND: { x0: -517, x1: 522, z0: -522, z1: 522 },
    BEACH_X: -517,         // sand starts west of this
    BEACH_SLOPE: 0.0123,
    WATER_Y: -0.6,
    DAY_LENGTH: 180,       // seconds for a full day -> night -> day loop
    START_TIME: 0.937,     // start of the loop: golden hour, sun about to set
    FLOOR_H: 3.3,
    MAX_TRAFFIC: 22,
    EVADE_TIME: 20,        // seconds unseen before a star drops
    SIGHT_RANGE: 130,
    CYCLE: 16,             // traffic signal cycle (s)
    START_WANTED: 3,
    POLICE_COUNT: [0, 2, 3, 4, 6, 8],
    POLICE_TOP: [0, 54, 59.5, 63.3, 64.5, 66.2],   // engine limit: on the road about 49 / 55 / 57.7 / 58.6 / 59.9 m/s against the player's 58.6, so from three stars the pack can stay on the tail at full throttle
    BUST_TIME: 3, BUST_RADIUS: 8.5, BUST_SPEED: 2.5,
    INTRO_TIME: 2.7,
    START: { x: -494.4, z: 330, heading: Math.PI, speed: 46, camSide: -3.6, camAhead: 24 }   // where the chase opens; camSide < 0: the opening camera stands in the inner lane, left of the car
  };

  // A phone or tablet: touch only, no mouse to hover with (a touch laptop keeps its desktop preset). Decided here, in the
  // first script, because the scenery reads it while it is still loading.
  VN.isPhone = (/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)) ||
    (!!window.matchMedia && window.matchMedia('(pointer: coarse)').matches && window.matchMedia('(hover: none)').matches);

  // ------------------------------------------------------------------ math
  VN.clamp = (v, a, b) => (v < a ? a : (v > b ? b : v));
  VN.lerp = (a, b, t) => a + (b - a) * t;
  VN.damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
  VN.wrapAngle = (a) => { a = (a + Math.PI) % (2 * Math.PI); if (a < 0) a += 2 * Math.PI; return a - Math.PI; };
  VN.angleDiff = (a, b) => VN.wrapAngle(a - b);
  VN.smoothstep = (a, b, x) => { const t = VN.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  VN.rng = function (seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6D2B79F5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };

  // ------------------------------------------------------------------ road helpers
  VN.roadX = (i) => -CFG.HALF + i * CFG.BLOCK;          // avenue i (runs north-south)
  VN.roadZ = (j) => -CFG.HALF + j * CFG.BLOCK;          // street j (runs east-west)
  VN.aveHW = (i) => (i === 0 ? CFG.HWY_HW : CFG.ROAD_HW);
  VN.nearestNode = function (x, z) {
    return {
      i: VN.clamp(Math.round((x + CFG.HALF) / CFG.BLOCK), 0, CFG.N - 1),
      j: VN.clamp(Math.round((z + CFG.HALF) / CFG.BLOCK), 0, CFG.N - 1)
    };
  };
  // Traffic signals: 0 = red, 1 = yellow, 2 = green. axis 0 = avenue (N-S), 1 = street (E-W).
  VN.nodePhase = (i, j) => (i * 7 + j * 13) % CFG.CYCLE;
  VN.signal = function (axis, phase, time) {
    const c = (time + phase) % CFG.CYCLE;
    if (axis === 0) return c < 6.5 ? 2 : (c < 8 ? 1 : 0);
    return c < 8 ? 0 : (c < 14.5 ? 2 : 1);
  };
  // Street lamp colour per road (mirrors vnLampColor in GLSL).
  VN.lampColor = function (idx, axis) {
    if (axis === 0 && idx === 0) return [1.0, 0.62, 0.30];          // the coastal highway: warm orange
    const k = axis === 0 ? (idx + 3) % 4 : (idx + 1) % 4;
    return k === 0 ? [1.0, 0.66, 0.34] : k === 1 ? [1.0, 0.40, 0.68] : k === 2 ? [0.38, 0.86, 1.0] : [1.0, 0.90, 0.74];
  };
  // Lamp positions (mirrors vnLamps in GLSL): every 50 m, alternating sides.
  VN.lampSpots = function () {
    const out = [], off = CFG.ROAD_HW + 1.2;
    for (let i = 0; i < CFG.N; i++) {
      const x = VN.roadX(i), hw = VN.aveHW(i);
      for (let k = 0; k < 20; k++) {
        const z = -CFG.HALF + 25 + 50 * k, side = k % 2 === 0 ? -1 : 1;
        out.push({ x: x + side * (hw + 1.2), z, y: 7.4, axis: 0, idx: i, dir: -side, col: VN.lampColor(i, 0) });
      }
    }
    for (let j = 0; j < CFG.N; j++) {
      const z = VN.roadZ(j);
      for (let k = 0; k < 20; k++) {
        const x = -CFG.HALF + 25 + 50 * k, side = k % 2 === 0 ? -1 : 1;
        out.push({ x, z: z + side * off, y: 7.4, axis: 1, idx: j, dir: -side, col: VN.lampColor(j, 1) });
      }
    }
    return out;
  };

  // ------------------------------------------------------------------ input
  const keys = Object.create(null);
  const KEYMAP = {
    KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
    KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right', Space: 'hand'
  };
  // Shift on either side of the keyboard fires the nitro boost.
  const NOSKEYS = { ShiftLeft: true, ShiftRight: true };
  const input = VN.input = { throttle: 0, brake: 0, steer: 0, handbrake: false, nos: false };
  VN.steerAxis = null;                     // -1..1 while a touch joystick is held, null when the keys decide
  VN.onKey = null;
  window.addEventListener('keydown', (e) => {
    if (KEYMAP[e.code]) { keys[KEYMAP[e.code]] = true; e.preventDefault(); }
    else if (NOSKEYS[e.code]) { keys.nos = true; if (!e.repeat && VN.onKey) VN.onKey(e.code); }
    else if (e.code === 'Enter' || e.code === 'NumpadEnter') { if (VN.onKey) VN.onKey('enter'); e.preventDefault(); }
    else if (e.code === 'Tab') { if (!e.repeat && VN.onKey) VN.onKey('Tab'); e.preventDefault(); }      // the map key, never a focus change
    else if (!e.repeat && VN.onKey) VN.onKey(e.code);
  });
  window.addEventListener('keyup', (e) => { if (KEYMAP[e.code]) keys[KEYMAP[e.code]] = false; else if (NOSKEYS[e.code]) keys.nos = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
  VN.readInput = function () {
    input.throttle = keys.up ? 1 : 0;
    input.brake = keys.down ? 1 : 0;
    input.steer = VN.steerAxis === null || VN.steerAxis === undefined ? (keys.right ? 1 : 0) - (keys.left ? 1 : 0) : VN.steerAxis;      // a touch joystick steers by an amount
    input.handbrake = !!keys.hand;
    input.nos = !!keys.nos;
    return input;
  };
  VN.setKeys = function (map) { for (const k in keys) keys[k] = false; for (const k in map) keys[k] = !!map[k]; };
  // The touch button holds the same key down as Shift.
  VN.setKey = function (name, down) { keys[name] = !!down; };

  // ------------------------------------------------------------------ fatal error overlay
  VN.fatal = function (html) {
    const el = document.getElementById('err');
    if (el) { el.innerHTML = html; el.classList.add('on'); }
    const t = document.getElementById('title');
    if (t) t.classList.add('off');
  };

  // ------------------------------------------------------------------ shared uniforms + GLSL
  VN.initCore = function () {
    const THREE = VN.THREE;
    VN.U = {
      uTime: { value: 0 }, uLamp: { value: 0 }, uNight: { value: 0 }, uNeon: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color(1, 1, 1) },
      uAmbSky: { value: new THREE.Color(0.5, 0.5, 0.5) }, uAmbGround: { value: new THREE.Color(0.2, 0.2, 0.2) },
      uFogColor: { value: new THREE.Color(0.5, 0.5, 0.5) }, uFogDensity: { value: 0.0011 },
      uZenith: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
      uSunDirTrue: { value: new THREE.Vector3(0, 1, 0) }, uSunGlow: { value: new THREE.Color() },
      uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
      uHeadPos: { value: new THREE.Vector3() }, uHeadDir: { value: new THREE.Vector3(0, 0, 1) }, uHeadOn: { value: 0 },
      uPol: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
      uHeli: { value: new THREE.Vector4(0, 0, 12, 0) },
      uUnder: { value: new THREE.Vector4(0, 0, 2.3, 0) }, uUnderCol: { value: new THREE.Color(0, 0, 0) },
      uNoise: { value: null }, uBlockTex: { value: null }, uClipY: { value: -1e6 },
      // wet road: the mirror pass (puddles.js) writes the reflection texture, the matrix and the on/off flag
      uRefl: { value: null }, uReflMat: { value: null }, uReflOn: { value: 0 }, uWet: { value: 0 }, uTaps: { value: 5 },
      // uStreak: the streak of every light in the mirror image, cut at the foot of its source; uReflF: focal length in screen heights
      uStreak: { value: null }, uReflF: { value: 1.8 }, uReflDir: { value: 0.17 }
    };
  };

  // World constants baked into every shader, so the street layout has a single source of truth.
  const f1 = (v) => v.toFixed(2);
  VN.GLSL_DEFS = '#define RHW ' + f1(CFG.ROAD_HW) + '\n#define HHW ' + f1(CFG.HWY_HW) + '\n#define SWK ' + f1(CFG.SIDEWALK) +
    '\n#define BLK ' + f1(CFG.BLOCK) + '\n#define HLF ' + f1(CFG.HALF) + '\n#define NR ' + CFG.N + '.0\n#define LAMPO ' + f1(CFG.ROAD_HW + 1.2) + '\n';

  VN.GLSL_VERT = VN.GLSL_DEFS + `
varying vec3 vWorld;
varying vec3 vNormal;
vec4 vnWP(vec3 p) {
  #ifdef USE_INSTANCING
    return modelMatrix * instanceMatrix * vec4(p, 1.0);
  #else
    return modelMatrix * vec4(p, 1.0);
  #endif
}
vec3 vnWN(vec3 n) {
  #ifdef USE_INSTANCING
    return normalize(mat3(modelMatrix) * mat3(instanceMatrix) * n);
  #else
    return normalize(mat3(modelMatrix) * n);
  #endif
}
`;

  // Shared lighting model: every material in the game uses these functions, so the whole
  // scene is lit by the same handful of uniforms (no per-light shader cost).
  VN.GLSL_FRAG = VN.GLSL_DEFS + `
varying vec3 vWorld;
uniform float uTime;
uniform float uLamp;
uniform float uNight;
uniform float uNeon;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunDirTrue;
uniform vec3 uSunGlow;
uniform vec3 uMoonDir;
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform float uHeadOn;
uniform vec4 uPol[8];
uniform vec4 uHeli;
uniform vec4 uUnder;
uniform vec3 uUnderCol;

float vnHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float vnHash3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123); }

vec3 vnHemi(vec3 n) { return mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5); }

// Analytic sky colour for a direction (used by the sky dome, water, wet roads and car paint reflections).
vec3 vnSky(vec3 d) {
  float h = d.y;
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
  c = mix(c, uZenith, smoothstep(0.10, 0.72, h));
  float sd = max(dot(d, uSunDirTrue), 0.0);
  vec2 a = normalize(d.xz + vec2(1e-5));
  vec2 b = normalize(uSunDirTrue.xz + vec2(1e-5));
  float az = max(dot(a, b), 0.0);
  float hz = exp(-abs(h) * 6.0);
  c += uSunGlow * (pow(sd, 8.0) * 0.55 + pow(az, 3.0) * hz * 0.45 + pow(sd, 90.0) * 1.1);
  return c;
}

vec3 vnLampColor(float idx, float axis) {
  if (axis < 0.5 && idx < 0.5) return vec3(1.0, 0.62, 0.30);
  float k = axis < 0.5 ? mod(idx + 3.0, 4.0) : mod(idx + 1.0, 4.0);
  if (k < 0.5) return vec3(1.0, 0.66, 0.34);
  if (k < 1.5) return vec3(1.0, 0.40, 0.68);
  if (k < 2.5) return vec3(0.38, 0.86, 1.0);
  return vec3(1.0, 0.90, 0.74);
}

// Street lighting is evaluated analytically: lamps sit at fixed offsets along every road.
vec3 vnLamps(vec3 p) {
  if (uLamp < 0.02) return vec3(0.0);
  vec3 sum = vec3(0.0);
  float dy = 7.4 - p.y;
  float hk = 1.0 / (1.0 + dy * dy / 90.0);
  float ia = floor((p.x + 550.0) / 100.0);
  if (ia >= 0.0 && ia <= 10.0) {
    float ax = ia * 100.0 - 500.0;
    float hw = ia < 0.5 ? HHW : RHW;
    float k = floor(p.z / 50.0);
    float side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    vec2 d = vec2(p.x - (ax + side * (hw + 1.2)), p.z - (k * 50.0 + 25.0));
    float att = 1.0 / (1.0 + dot(d, d) / 40.0);
    sum += vnLampColor(ia, 0.0) * att * att * hk;
  }
  float js = floor((p.z + 550.0) / 100.0);
  if (js >= 0.0 && js <= 10.0) {
    float sz = js * 100.0 - 500.0;
    float k = floor(p.x / 50.0);
    float side = mod(k, 2.0) < 0.5 ? -1.0 : 1.0;
    vec2 d = vec2(p.x - (k * 50.0 + 25.0), p.z - (sz + side * LAMPO));
    float att = 1.0 / (1.0 + dot(d, d) / 40.0);
    sum += vnLampColor(js, 1.0) * att * att * hk;
  }
  return sum * uLamp * 1.7;
}

// Flashing red/blue light from the police cars nearest the camera.
vec3 vnPolice(vec3 p) {
  vec3 s = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 q = uPol[i];
    if (q.w > 0.0) {
      vec2 d = p.xz - q.xy;
      float att = 1.0 / (1.0 + dot(d, d) / 120.0);
      float ph = fract(uTime * 2.6 + q.z);
      vec3 c = ph < 0.5 ? vec3(1.0, 0.04, 0.07) : vec3(0.06, 0.22, 1.0);
      float q4 = fract(ph * 4.0);              // the same double flash as the lenses, with a little light left between the flashes
      float on = 0.35 + 0.65 * smoothstep(0.0, 0.12, q4) * (1.0 - smoothstep(0.55, 0.72, q4));
      s += c * att * att * q.w * on;
    }
  }
  return s;
}
// The same flashing light on pale surfaces: several units parked side by side would otherwise burn a wall out to white.
vec3 vnPoliceSoft(vec3 p) { vec3 s = vnPolice(p); return s / (1.0 + 0.8 * max(s.r, max(s.g, s.b))); }
// How strongly the searchlight shows on a surface of this colour: full strength on dark asphalt and paint, a fraction on pale ones.
float vnHeliK(vec3 albedo, float pale, float dark) { return mix(dark, pale, smoothstep(0.15, 0.45, dot(albedo, vec3(0.3333)))); }

// Helicopter searchlight: a bright disc on the ground that also washes over walls and cars.
vec3 vnHeli(vec3 p) {
  if (uHeli.w <= 0.0) return vec3(0.0);
  float d = length(p.xz - uHeli.xy);
  // brightest where the axis of the cone lands, and gone a little outside the footprint of the cone (uHeli.z is its radius)
  float spot = exp(-d * d / (uHeli.z * uHeli.z * 0.20)) * (1.0 - smoothstep(uHeli.z * 0.85, uHeli.z * 1.2, d)) * uHeli.w / (1.0 + p.y * 0.015);
  return vec3(0.82, 0.90, 1.0) * spot;
}

// Player headlight cone.
float vnHead(vec3 p) {
  if (uHeadOn <= 0.0) return 0.0;
  vec3 v = p - uHeadPos;
  float along = dot(v, uHeadDir);
  float side = dot(v, vec3(uHeadDir.z, 0.0, -uHeadDir.x));
  float w = max(1.1 + along * 0.28, 0.3);
  float cone = exp(-side * side / (w * w)) * smoothstep(0.8, 5.0, along) * exp(-along / 34.0) * step(along, 130.0);
  return cone * uHeadOn;
}

// Distance haze: thicker near the ground, glowing toward the sun.
vec3 vnFog(vec3 col, vec3 wp) {
  vec3 dv = wp - cameraPosition;
  float len = length(dv);
  float d = len * uFogDensity;
  float f = (1.0 - exp(-d * d)) * mix(0.5, 1.0, exp(-max(wp.y, 0.0) * 0.014));
  float sd = max(dot(dv / max(len, 1e-3), uSunDirTrue), 0.0);
  vec3 fc = uFogColor + uSunGlow * (pow(sd, 5.0) * 0.35 + pow(sd, 30.0) * 0.5);
  return mix(col, fc, f);
}
`;

  VN.mat = function (o) {
    const THREE = VN.THREE;
    // Every material that knows its world position can be cut off below a height: the mirror pass for the
    // puddles renders the scene from under the road and must not see what lies below it (uClipY stays far
    // below the world in normal frames, so the test never fires).
    let frag = o.frag;
    if (o.vert.indexOf('vWorld') >= 0 && frag.indexOf('varying vec3 vWorld;') >= 0 && frag.indexOf('void main() {') >= 0) {
      frag = 'uniform float uClipY;\n' + frag.replace('void main() {', 'void main() { if (vWorld.y < uClipY) discard;');
    }
    const m = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, VN.U, o.uniforms || {}),
      defines: o.defines || {},
      vertexShader: o.vert,
      fragmentShader: frag,
      transparent: !!o.transparent,
      depthWrite: o.depthWrite !== false,
      depthTest: o.depthTest !== false,
      blending: o.blending !== undefined ? o.blending : THREE.NormalBlending,
      side: o.side !== undefined ? o.side : THREE.FrontSide,
      extensions: Object.assign({ derivatives: true }, o.extensions || {})
    });
    if (o.polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = -o.polygonOffset; m.polygonOffsetUnits = -o.polygonOffset; }
    return m;
  };
})(window.VN = window.VN || {});
