(function (VN) {
  'use strict';
  // The wet road. A planar mirror pass renders the scene from under the road into a target the size of the
  // picture (ULTRA) or half of it (HIGH), and the ground shader reads it (VN.U.uRefl / uStreak / uReflMat /
  // uReflOn); it runs every frame on the quality levels that allow it. Every light in the mirror image
  // becomes a streak that starts at the foot of its source and runs toward the camera. The old individual
  // puddles are still here, but only as smoother, wetter patches of the same road: no ripples, no dark rim,
  // no flooded look, just a sharper mirror image. A car that drives through one still splashes.
  const C = VN.CFG, W = VN.world, F = VN.GLSL_FRAG, V = VN.GLSL_VERT;
  let THREE;
  const PD = VN.puddles = { list: [], hide: [], rt: null, cam: null, passes: 0, lastSplash: -99, scale: 0.5 };
  const WATER_Y = 0.015;
  const KINDS = ['gutter', 'intersection', 'pothole', 'parking'];

  // ---- the streak kernel ---------------------------------------------------------------------------
  // The mirror image is turned into wet-road streaks in four steps:
  //   A       keeps what is small and bright in the picture (neon tubes, signs, lamps, tail lamps) by taking
  //           the local average of the mirror image off it: a big lit surface such as a window or a shop front
  //           is left with next to nothing, so it shows as its own mirror image instead of a wash of light.
  //           Its alpha says how far above the texel the foot of whatever it shows sits (in screen heights,
  //           0.5 = the foot is at the texel, 0 = nothing that stands on the road is seen there)
  //   foot    every lit texel is moved to that foot: a light is drawn on the road straight below it, so that
  //           no mirror image of a tube or a sign hangs in the road away from its base. Where several texels
  //           share a foot (a vertical tube, a tall sign) the brightest one wins.
  //   streak  from each foot a streak runs toward the camera and fades out: a one-sided exponential, summed
  //           in a few passes that each add the row 2^k rows above, scaled.
  //   cone    widens the rows of each streak by more the farther they are from the foot: a streak is sharp where
  //           it starts and fans out toward the viewer, like a reflection on a rough wet surface.
  const CONE_BINS = 16, TAIL_IN_MIRROR = 0.4;
  // A streak: lambda = its length in screen heights (the brightness falls by e over that distance), spread = how
  // fast it widens toward the viewer (standard deviations per row of the half-size streak picture), gain.
  PD.streak = { lambda: 0.11, spread: 0.10, gain: 0.7 };
  const QUAD_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const PASS_A = `
uniform sampler2D tSrc; uniform sampler2D tDepth;
uniform vec4 uCam;       // tan(half fov), aspect, near, far
uniform vec4 uCamY;      // up axis of the mirror camera (xyz), camera height (w)
uniform vec3 uCamX; uniform vec3 uCamZ; uniform float uFocal;
varying vec2 vUv;
void main() {
  vec3 s = min(texture2D(tSrc, vUv).rgb, vec3(4.0));
  float pk = max(s.r, max(s.g, s.b));
  vec3 a = min(texture2D(tSrc, vUv, 4.0).rgb, vec3(4.0));      // the same spot averaged over about 16 pixels (mip level 4)
  float thin = 1.0 - smoothstep(0.35, 0.75, max(a.r, max(a.g, a.b)) / max(pk, 1e-3));
  s = max(s - a, vec3(0.0)) * (0.25 + 2.8 * thin * smoothstep(1.2, 3.0, pk));      // a thin bright thing streaks hard, a wide or dim one hardly at all
  float d = texture2D(tDepth, vUv).r;
  float dr = -1.0;                                  // -1: nothing that stands on the road is seen here (the sky)
  if (d < 0.99999) {
    vec2 ndc = vUv * 2.0 - 1.0;
    vec3 dir = uCamX * (ndc.x * uCam.x * uCam.y) + uCamY.xyz * (ndc.y * uCam.x) - uCamZ;
    if (dir.y > 1e-3) {
      float z = uCam.z * uCam.w / max(uCam.w - d * (uCam.w - uCam.z), 1e-4);        // distance along the view axis
      float h = clamp(-uCamY.w + z * dir.y, 0.0, 40.0);                             // height above the road of what is seen here
      float ny = ndc.y * uCam.x, zf = z + h * uCamZ.y;                               // its foot is straight below it: the road at the same distance, seen from under the road
      dr = zf > 0.05 ? clamp(uFocal * ((z * ny - h * uCamY.y) / zf - ny), 0.0, 1.0) : 1.0;   // screen heights from here up to that foot
    }
  }
  gl_FragColor = vec4(s, 0.5 + 0.5 * dr);
}`;
  // One point per texel of the light pass: each one is drawn at the foot of what its texel shows.
  const FOOT_VERT = `
uniform sampler2D tSrc;
varying vec3 vCol;
void main() {
  vec4 s = texture2D(tSrc, position.xy);
  float dr = s.a * 2.0 - 1.0;                 // screen heights from this texel up to the foot of what it shows; -1: the sky
  vCol = s.rgb;
  if (dr < -0.5 || max(s.r, max(s.g, s.b)) < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }      // outside the picture: clipped
  gl_Position = vec4(position.x * 2.0 - 1.0, (position.y + dr) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
}`;
  const FOOT_FRAG = `
varying vec3 vCol;
void main() { gl_FragColor = vec4(vCol, 1.0); }`;
  // One pass of the sum that makes a streak: the texel itself plus the row 2^k rows above it, scaled. After k
  // passes a texel holds its own row and the 2^k - 1 rows above it, each one dimmed by exp(-rows / lambda).
  const PASS_SCAN = `
uniform sampler2D tSrc; uniform float uC; uniform float uStep;
varying vec2 vUv;
void main() {
  vec3 a = texture2D(tSrc, vUv).rgb;
  float vy = vUv.y + uStep;
  vec3 b = vy < 1.0 ? texture2D(tSrc, vec2(vUv.x, vy)).rgb : vec3(0.0);
  gl_FragColor = vec4(a + uC * b, 1.0);
}`;
  // The cone: the rows of each streak are grouped into bins that grow with the distance from the foot, and each
  // bin is widened by its own amount (a mip level of the streak picture), so a streak is sharp at the foot and
  // fans out toward the viewer. A bin holds the rows a..b of a streak: the streak that starts at row a, less the
  // same streak started at row b, both read from the picture the scan wrote.
  const PASS_CONE = `
uniform sampler2D tSrc; uniform float uRows; uniform float uLam; uniform float uGain;
uniform vec3 uBin[${CONE_BINS}];     // first row, last row + 1, mip level of the widening
uniform float uW[${CONE_BINS}];
varying vec2 vUv;
void main() {
  vec3 acc = vec3(0.0);
  for (int i = 0; i < ${CONE_BINS}; i++) {
    vec3 b = uBin[i];
    if (b.y <= 0.0) break;
    float y0 = vUv.y + b.x / uRows, y1 = vUv.y + b.y / uRows;
    if (y0 >= 1.0) break;                       // the foot is above the picture: no streak here
    vec3 s0 = texture2D(tSrc, vec2(vUv.x, y0), b.z).rgb;
    vec3 s1 = y1 < 1.0 ? texture2D(tSrc, vec2(vUv.x, y1), b.z).rgb : vec3(0.0);
    acc += (s0 - exp(-(b.y - b.x) / uLam) * s1) * uW[i];
  }
  gl_FragColor = vec4(max(acc, vec3(0.0)) * uGain, 1.0);
}`;
  const PUDDLE_VERT = V + `
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz; vNormal = vec3(0.0, 1.0, 0.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
  const PUDDLE_FRAG = F + `
uniform sampler2D uNoise;
uniform sampler2D uRefl;
uniform mat4 uReflMat;
uniform float uReflOn;
uniform float uWet;
uniform vec4 uShape;     // half length, half width, seed, kind (0 gutter, 1 intersection, 2 pothole, 3 parking)
uniform vec4 uFrame;     // centre x, centre z, cos and sin of the long axis
void main() {
  vec2 q = vWorld.xz - uFrame.xy;
  vec2 l = vec2(q.x * uFrame.z + q.y * uFrame.w, -q.x * uFrame.w + q.y * uFrame.z);
  vec2 s = l / uShape.xy;
  float rr = length(s) + 1e-5;
  float ang = atan(s.y, s.x);
  float sd = uShape.z;
  float nz = texture2D(uNoise, vWorld.xz * 0.21 + sd).r;
  // irregular rounded outline: a few low harmonics plus a little noise, all continuous around the circle
  float wob = 0.085 * sin(ang * 2.0 + sd) + 0.06 * sin(ang * 3.0 + sd * 1.7) + 0.04 * sin(ang * 5.0 + sd * 2.3)
            + 0.09 * (texture2D(uNoise, vec2(cos(ang), sin(ang)) * 0.31 + sd * 0.37).g - 0.5);
  float f = rr - (1.0 + wob);
  float g = length(vec2(s.x / (uShape.x * rr), s.y / (uShape.y * rr)));
  float d = f / max(g, 1e-3) + (nz - 0.5) * 0.05;          // metres from the water edge, negative inside
  float aw = fwidth(d) + 0.01;
  // a soft edge only: the patch is a smoother, wetter bit of the road, without a rim or a dark pool
  float water = 1.0 - smoothstep(-0.12 - aw, 0.02 + aw, d);
  vec3 v = normalize(cameraPosition - vWorld);
  float fres = 0.06 + 0.94 * pow(1.0 - clamp(v.y, 0.0, 1.0), 3.2);
  vec4 rc = uReflMat * vec4(vWorld.x, 0.0, vWorld.z, 1.0);
  vec3 refl = texture2D(uRefl, clamp(rc.xy / max(rc.w, 1e-3), 0.002, 0.998), 1.0).rgb;      // a little softened: no hard lines in the pools
  refl = mix(vnSky(normalize(vec3(-v.x, v.y + 0.02, -v.z))), refl, uReflOn);       // sky only when the mirror pass is off
  float far = 1.0 - smoothstep(105.0, 150.0, distance(cameraPosition, vWorld));
  float a = water * far * uWet;
  gl_FragColor = vec4(refl * a * (0.30 + 0.70 * fres) * 0.22, a * 0.22);   // premultiplied: a sharper mirror image over the streaky road
}
`;

  // ------------------------------------------------------------------ where the puddles are
  // Sizes are the nominal length and width; the outline wobbles by at most +-23 %, so every pool stays
  // between 1 m and 4 m across and none of them comes near a full lane (3.4 m).
  function makeSites() {
    const rng = VN.rng(90210), out = [];
    const R = (a, b) => a + rng() * (b - a);
    const slots = (VN.scenery && VN.scenery.parkedSlots) || [];
    // A pool may not touch a parked car (half length 2.6 m, half width 1.05 m) or another pool.
    const blocked = (x, z, al, la, vert) => {
      for (const p of out) if (Math.hypot(p.x - x, p.z - z) < 6 + al) return true;
      for (const s of slots) {
        if (vert ? (Math.abs(s.x - x) < al + 1.3 && Math.abs(s.z - z) < la + 3.0) : (Math.abs(s.z - z) < al + 1.3 && Math.abs(s.x - x) < la + 3.0)) return true;
      }
      return false;
    };
    // Places one pool on a road. axis 0: avenue idx (runs along z), axis 1: street idx (runs along x).
    // at = position along the road, off = distance from the centre line, L and S = nominal length and width.
    const put = (axis, idx, at, off, L, S, kind) => {
      // a little larger than the nominal size, inside the limits: at most 4.0 m long and 2.5 m wide with the outline wobble
      L = Math.min(3.25, L * 1.12); S = Math.min(2.0, S * 1.15);
      const vert = axis === 0, la = L / 2 * 1.23, al = S / 2 * 1.23;
      const ang = (vert ? Math.PI / 2 : 0) + R(-0.1, 0.1);
      for (const d of [0, 3, -3, 6, -6, 9, -9, 12, -12]) {
        const x = vert ? VN.roadX(idx) + off : at + d, z = vert ? at + d : VN.roadZ(idx) + off;
        if (blocked(x, z, al, la, vert)) continue;
        out.push({ x, z, a: L / 2, b: S / 2, ang, kind, seed: R(0, 60) });
        return true;
      }
      return false;
    };
    // along the curb, just inside it
    const gutter = (axis, idx, at, side, L, S) => put(axis, idx, at, side * ((axis === 0 ? VN.aveHW(idx) : C.ROAD_HW) - 0.25 - S / 2 * 1.23), L, S, 0);
    // in a traffic lane
    const lane = (axis, idx, at, off, L, S) => put(axis, idx, at, off, L, S, 2);
    // just inside a corner of an intersection box
    const corner = (i, j, sx, sz, D) => {
      const x = VN.roadX(i) + sx * (VN.aveHW(i) - 0.25 - D / 2 * 1.23), z = VN.roadZ(j) + sz * (C.ROAD_HW - 0.25 - D / 2 * 1.23);
      if (blocked(x, z, D / 2, D / 2, true)) return false;
      out.push({ x, z, a: D / 2, b: D / 2, ang: R(0, 3.14), kind: 1, seed: R(0, 60) });
      return true;
    };

    // The pools sit on the roads a chase actually uses: the coastal highway the drive opens on, the central
    // boulevard and the streets around the centre, plus three parking stalls. Every site is checked against
    // the parked cars and slides along the road when one is in the way.
    // coastal highway (avenue 0), south to north: the opening drive runs down the east half at x = -494.4
    lane(0, 0, 172, 6.0, 2.5, 1.5);      // 0.4 m off the lane centre: a car in the middle of the lane puts one pair of wheels in the water
    gutter(0, 0, 150, 1, 3.1, 1.6);
    lane(0, 0, 118, 2.4, 2.0, 1.4);
    corner(0, 5, 1, 1, 2.0);
    gutter(0, 0, -38, 1, 3.1, 1.6);
    lane(0, 0, -82, 5.2, 2.2, 1.5);
    gutter(0, 0, -128, -1, 3.0, 1.6);
    lane(0, 0, -196, 5.8, 2.6, 1.5);
    gutter(0, 0, -262, 1, 3.1, 1.5);
    // central boulevard (avenue 5)
    lane(0, 5, 236, 3.3, 2.4, 1.5);
    gutter(0, 5, 152, 1, 3.0, 1.5);
    lane(0, 5, 64, -3.2, 2.2, 1.5);
    gutter(0, 5, -48, 1, 3.1, 1.5);
    lane(0, 5, -146, 3.0, 2.6, 1.6);
    gutter(0, 5, -232, -1, 3.0, 1.5);
    // streets and avenues around the centre, one toward the harbor
    gutter(0, 4, 128, 1, 3.0, 1.5);
    lane(0, 6, 62, -1.9, 2.0, 1.4);
    gutter(1, 6, -42, 1, 3.1, 1.5);
    gutter(1, 4, 48, -1, 3.0, 1.5);
    corner(6, 3, 1, 1, 2.0);
    lane(0, 3, -58, 1.9, 2.2, 1.5);
    gutter(1, 7, 222, 1, 3.0, 1.5);

    // parking stalls: inside one stall of a parking lot
    const lots = [];
    for (let j = 0; j < 10; j++) for (let i = 1; i < 10; i++) if (W.blocks[j * 10 + i] === 2) lots.push([i, j]);
    for (let n = 0, tries = 0; n < 3 && lots.length && tries < 600; tries++) {
      const lot = lots[Math.floor(rng() * lots.length)], B = W.blockRect(lot[0], lot[1]);
      const cx = (B.x0 + B.x1) / 2, cz = (B.z0 + B.z1) / 2;
      const x = cx + Math.floor(R(-8, 8)) * 3 + 1.5, z = cz + (rng() < 0.5 ? -1 : 1) * R(25, 33);
      if (blocked(x, z, 1.2, 1.0, true)) continue;
      out.push({ x, z, a: R(1.5, 2.1) / 2, b: R(1.3, 1.6) / 2, ang: Math.PI / 2 + R(-0.12, 0.12), kind: 3, seed: R(0, 60) }); n++;
    }

    // top up to twenty-four near the centre if a search above came up short
    for (let tries = 0; out.length < 24 && tries < 2000; tries++) {
      const i = 2 + Math.floor(rng() * 7), j = 2 + Math.floor(rng() * 7), D = R(1.3, 1.8), off = R(-5, 5);
      if (rng() < 0.5) put(0, i, VN.roadZ(j) + R(22, 78), off, D, D, 2); else put(1, j, VN.roadX(i) + R(22, 78), off, D, D, 2);
    }
    return out;
  }

  // Largest extent of a puddle's outline in metres. The shader adds a noise term of at most +-4.5 % to the
  // radius on top of the three harmonics, so that worst case is included here.
  PD.extent = function (p) {
    let ex = 0, ey = 0;
    for (let k = 0; k < 360; k++) {
      const a = k / 360 * 6.2832, r = 1.045 + 0.085 * Math.sin(a * 2 + p.seed) + 0.06 * Math.sin(a * 3 + p.seed * 1.7) + 0.04 * Math.sin(a * 5 + p.seed * 2.3);
      ex = Math.max(ex, Math.abs(p.a * r * Math.cos(a))); ey = Math.max(ey, Math.abs(p.b * r * Math.sin(a)));
    }
    return { long: ex * 2, short: ey * 2, width: Math.max(ex, ey) * 2 };
  };
  PD.stats = function () {
    const w = PD.list.map((p) => PD.extent(p).width), kinds = {};
    for (const p of PD.list) kinds[KINDS[p.kind]] = (kinds[KINDS[p.kind]] || 0) + 1;
    return { count: PD.list.length, minWidth: Math.min.apply(null, w), maxWidth: Math.max.apply(null, w), kinds, passes: PD.passes, lastSplash: PD.lastSplash };
  };

  // ------------------------------------------------------------------ build
  PD.init = function (scene) {
    THREE = VN.THREE;
    VN.U.uReflMat.value = new THREE.Matrix4();
    for (const p of makeSites()) {
      const c = Math.cos(p.ang), s = Math.sin(p.ang);
      p.c = c; p.s = s; p.rad = Math.hypot(p.a, p.b) * 1.23 + 0.5;
      const hx = p.a * 1.23 + 0.5, hz = p.b * 1.23 + 0.5, pos = new Float32Array(12);
      [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].forEach((l, k) => {
        pos[k * 3] = p.x + l[0] * c - l[1] * s; pos[k * 3 + 1] = WATER_Y; pos[k * 3 + 2] = p.z + l[0] * s + l[1] * c;
      });
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setIndex([0, 2, 1, 0, 3, 2]);
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(p.x, WATER_Y, p.z), p.rad);
      const mat = VN.mat({
        uniforms: {
          uShape: { value: new THREE.Vector4(p.a, p.b, p.seed, p.kind) },
          uFrame: { value: new THREE.Vector4(p.x, p.z, c, s) }
        },
        vert: PUDDLE_VERT, frag: PUDDLE_FRAG, transparent: true, depthWrite: false, polygonOffset: 2
      });
      mat.premultipliedAlpha = true;
      const mesh = new THREE.Mesh(g, mat);
      mesh.renderOrder = 0.5;
      scene.add(mesh);
      p.mesh = mesh; p.mat = mat;
      PD.list.push(p); PD.hide.push(mesh);
    }
    PD.cam = new THREE.PerspectiveCamera();
    PD.cam.layers.mask = 3;
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    tri.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    const mkPass = (frag, uniforms) => new THREE.ShaderMaterial({ uniforms: uniforms, vertexShader: QUAD_VERT, fragmentShader: frag, depthTest: false, depthWrite: false });
    PD.mA = mkPass(PASS_A, {
      tSrc: { value: null }, tDepth: { value: null }, uFocal: { value: 1.8 },
      uCam: { value: new THREE.Vector4() }, uCamX: { value: new THREE.Vector3() }, uCamY: { value: new THREE.Vector4() }, uCamZ: { value: new THREE.Vector3() }
    });
    // the lights at their feet: every point keeps the brightest colour that lands on it (max blending)
    PD.mF = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null } }, vertexShader: FOOT_VERT, fragmentShader: FOOT_FRAG, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor
    });
    PD.mN = mkPass(PASS_SCAN, { tSrc: { value: null }, uC: { value: 0.5 }, uStep: { value: 0 } });
    PD.mO = mkPass(PASS_CONE, {
      tSrc: { value: null }, uRows: { value: 360 }, uLam: { value: 43 }, uGain: { value: 1 },
      uBin: { value: Array.from({ length: CONE_BINS }, () => new THREE.Vector3()) }, uW: { value: new Float32Array(CONE_BINS) }
    });
    PD.fscene = new THREE.Scene();
    PD.quad = new THREE.Mesh(tri, PD.mA); PD.quad.frustumCulled = false;
    PD.qscene = new THREE.Scene(); PD.qscene.add(PD.quad);
    PD.qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    _cp = new THREE.Vector3(); _look = new THREE.Vector3(); _rot = new THREE.Matrix4(); _fr = new THREE.Frustum(); _pm = new THREE.Matrix4(); _sph = new THREE.Sphere();
    // the ground itself and everything flat on it: the mirror pass must not draw the meshes that read the
    // reflection texture, and decals would only smear the mirror image
    if (VN.scenery && VN.scenery.groundMeshes) for (const o of VN.scenery.groundMeshes) PD.hide.push(o);
    if (VN.isPhone && VN.scenery && VN.scenery.cullGroups) for (const g of VN.scenery.cullGroups) for (const m of g.meshes) PD.hide.push(m.mesh);
    // the street lamps are drawn as streaks by the ground shader itself (their mirror image hangs far below the post)
    if (VN.scenery && VN.scenery.lampFlares) PD.hide.push(VN.scenery.lampFlares);
    if (VN.scenery && VN.scenery.lampHeads) for (const o of VN.scenery.lampHeads) PD.hide.push(o);
    const CV = VN.carVis;
    if (CV) { if (CV.shadows) PD.hide.push(CV.shadows); if (CV.glows) PD.hide.push(CV.glows); }
    if (VN.fx && VN.fx.skidMesh) PD.hide.push(VN.fx.skidMesh);
  };

  // ------------------------------------------------------------------ mirror pass
  let _cp = null, _look = null, _rot = null, _fr = null, _pm = null, _sph = null;      // scratch objects, created in init

  // Renders the scene from the camera's mirror image under the road into a target the size of the picture (ULTRA)
  // or half of it (HIGH). It runs on every frame while the quality level allows it, at night and by day alike.
  PD.renderReflection = function (r, scene, camera, allowed) {
    const U = VN.U;
    U.uReflOn.value = 0;
    U.uReflF.value = 0.5 * camera.projectionMatrix.elements[5];      // focal length in screen heights: the ground shader measures streak lengths with it
    if (!allowed || !PD.list.length || !VN.post || !VN.post.sceneRT) return;
    camera.updateMatrixWorld();
    const cp = _cp.setFromMatrixPosition(camera.matrixWorld);
    if (cp.y < 0.05) return;
    const vc = PD.cam;
    _rot.extractRotation(camera.matrixWorld);
    _look.set(0, 0, -1).applyMatrix4(_rot).add(cp);
    vc.position.set(cp.x, -cp.y, cp.z);
    vc.up.set(0, 1, 0).applyMatrix4(_rot); vc.up.y = -vc.up.y;
    vc.lookAt(_look.x, -_look.y, _look.z);
    vc.near = camera.near; vc.far = camera.far;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    vc.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    U.uReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    const sw = Math.max(2, Math.round(VN.post.sceneRT.width * PD.scale)), sh = Math.max(2, Math.round(VN.post.sceneRT.height * PD.scale));
    if (!PD.rt || PD.rt.width !== sw || PD.rt.height !== sh) {
      for (const k of ['rt', 'rtA', 'rtF', 'rtS', 'rtS2', 'rtS3', 'rtS4']) if (PD[k]) { if (PD[k].depthTexture) PD[k].depthTexture.dispose(); PD[k].dispose(); }
      const mkRT = (w, h, depth, nearest) => new THREE.WebGLRenderTarget(w, h, {
        type: VN.post.float ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: nearest ? THREE.NearestFilter : THREE.LinearFilter, magFilter: nearest ? THREE.NearestFilter : THREE.LinearFilter,
        generateMipmaps: false, depthBuffer: depth, stencilBuffer: false
      });
      // the mirror image itself: multisampled like the picture and with mipmaps, the light pass reads its local average from them
      PD.rt = new THREE.WebGLRenderTarget(sw, sh, {
        type: VN.post.float ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
        generateMipmaps: true, depthBuffer: true, stencilBuffer: false, samples: VN.post.samples || 0
      });
      PD.rtA = mkRT(sw, sh, false, true);                        // read one texel at a time by the foot pass
      PD.rtF = mkRT(sw, sh, false);                              // the lights, each at the foot of what it shows
      const hw = Math.max(2, sw >> 1), hh = Math.max(2, sh >> 1);
      PD.rtS = mkRT(hw, hh, false); PD.rtS2 = mkRT(hw, hh, false); PD.rtS4 = mkRT(hw, hh, false);
      // the finished scan, with mipmaps: the cone pass widens the rows of a streak by reading it at a coarse mip level
      PD.rtS3 = new THREE.WebGLRenderTarget(hw, hh, {
        type: VN.post.float ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
        generateMipmaps: true, depthBuffer: false, stencilBuffer: false
      });
      PD.rt.depthTexture = new THREE.DepthTexture(sw, sh);      // the light pass reads it to learn how high each thing sits
      // one point per texel of the mirror image, at the centre of the texel
      const pa = new Uint16Array(sw * sh * 2);
      for (let j = 0, k = 0; j < sh; j++) for (let i = 0; i < sw; i++, k += 2) { pa[k] = Math.round((i + 0.5) / sw * 65535); pa[k + 1] = Math.round((j + 0.5) / sh * 65535); }
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.BufferAttribute(pa, 2, true));
      pg.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 1);      // the attribute has no z: give the sorter a sphere instead of letting it compute a NaN one
      if (PD.footPts) { PD.fscene.remove(PD.footPts); PD.footPts.geometry.dispose(); }
      PD.footPts = new THREE.Points(pg, PD.mF); PD.footPts.frustumCulled = false; PD.fscene.add(PD.footPts);
      // the number of passes that covers six streak lengths: 2^K rows, at least 6 * lambda
      PD.scanN = 9;
    }
    const hid = [];
    for (const o of PD.hide) if (o.visible) { o.visible = false; hid.push(o); }
    // Glow sprites do not write depth in the picture, but in the mirror image they must: the streak kernel
    // reads the depth to find the foot of each light, and a sprite drawn over the sky would hide it.
    if (!PD.flares) {
      PD.flares = [];
      scene.traverse(function (o) { const fu = o.material && o.material.uniforms; if (fu && fu.uFlareDepth) PD.flares.push(o.material); });
    }
    for (const m of PD.flares) { m.depthWrite = true; m.uniforms.uFlareDepth.value = 1; if (m.uniforms.uMirror) { m.uniforms.uMirror.value = 1; m.uniforms.uViewK.value = 2 / camera.projectionMatrix.elements[5]; } }
    // The player's own tail lamps fill the road right under the camera: a fraction of their light in the
    // mirror image keeps that reflection a soft red glow instead of a solid block.
    const tail = VN.carModel && VN.carModel.model && VN.carModel.model.mats ? VN.carModel.model.mats.taillight : null, tailI = tail ? tail.emissiveIntensity : 0;
    if (tail) tail.emissiveIntensity = tailI * TAIL_IN_MIRROR;
    VN.U.uClipY.value = 0;
    if (VN.sky && VN.sky.mat) VN.sky.mat.uniforms.uMoonShow.value = 0;      // no white blob of a moon under the car
    r.setRenderTarget(PD.rt);
    r.clear();
    r.render(scene, vc);
    if (VN.sky && VN.sky.mat) VN.sky.mat.uniforms.uMoonShow.value = 1;
    VN.U.uClipY.value = -1e6;
    for (const o of hid) o.visible = true;
    for (const m of PD.flares) { m.depthWrite = false; m.uniforms.uFlareDepth.value = 0; if (m.uniforms.uMirror) m.uniforms.uMirror.value = 0; }
    if (tail) tail.emissiveIntensity = tailI;
    // A: the lights, and how far up the foot of each one is
    const ce = vc.matrixWorld.elements, ua = PD.mA.uniforms;
    ua.tSrc.value = PD.rt.texture; ua.tDepth.value = PD.rt.depthTexture;
    ua.uCam.value.set(1 / vc.projectionMatrix.elements[5], vc.projectionMatrix.elements[5] / vc.projectionMatrix.elements[0], vc.near, vc.far);
    ua.uCamX.value.set(ce[0], ce[1], ce[2]); ua.uCamY.value.set(ce[4], ce[5], ce[6], cp.y); ua.uCamZ.value.set(ce[8], ce[9], ce[10]);
    ua.uFocal.value = U.uReflF.value;
    PD.quad.material = PD.mA; r.setRenderTarget(PD.rtA); r.render(PD.qscene, PD.qcam);
    // every light at the foot of what it shows: the point of the road straight below it
    PD.mF.uniforms.tSrc.value = PD.rtA.texture;
    r.setRenderTarget(PD.rtF); r.clear(); r.render(PD.fscene, PD.qcam);
    // the streaks: each pass adds the row 2^k rows above, scaled, so the sum falls off as exp(-rows / lambda)
    const ST = PD.streak, un = PD.mN.uniforms, rows = PD.rtS.height, lam = Math.max(1, ST.lambda * rows);
    const scanN = PD.scanN = VN.clamp(Math.ceil(Math.log2(6 * lam)), 4, 10);      // the number of passes that covers six streak lengths
    let src = PD.rtF;
    for (let k = 0; k < scanN; k++) {
      const dst = k === scanN - 1 ? PD.rtS3 : (k % 2 === 0 ? PD.rtS : PD.rtS2);
      un.tSrc.value = src.texture; un.uStep.value = Math.pow(2, k) / rows; un.uC.value = Math.exp(-Math.pow(2, k) / lam);
      PD.quad.material = PD.mN; r.setRenderTarget(dst); r.render(PD.qscene, PD.qcam);
      src = dst;
    }
    // the cone: every bin of rows is widened by its own amount
    const uo = PD.mO.uniforms, ub = uo.uBin.value, uw = uo.uW.value, reach = Math.min(Math.pow(2, scanN), rows);
    let a = 0, nb = 0;
    for (; nb < CONE_BINS; nb++) {
      const b = Math.min(reach, Math.max(a + 1, Math.round(a * 1.42 + 1))), mid = Math.sqrt(Math.max(a, 0.5) * b);
      ub[nb].set(a, b, Math.max(0, Math.log2(Math.max(2.355 * ST.spread * mid, 1))));
      uw[nb] = Math.exp(-a / lam);
      if (b >= reach) { nb++; break; }
      a = b;
    }
    for (; nb < CONE_BINS; nb++) ub[nb].set(0, 0, 0);
    uo.tSrc.value = src.texture; uo.uRows.value = rows; uo.uLam.value = lam; uo.uGain.value = ST.gain;
    PD.quad.material = PD.mO; r.setRenderTarget(PD.rtS4); r.render(PD.qscene, PD.qcam);
    U.uRefl.value = PD.rt.texture;       // the mirror image itself: the puddles and a little of the road
    U.uStreak.value = PD.rtS4.texture;   // the streaks: each one starts at the foot of its light and runs toward the camera
    U.uReflOn.value = 1;
    PD.passes++;
  };

  // ------------------------------------------------------------------ cars driving through
  function splash(c, wx, wz, sp) {
    const sn = Math.sin(c.heading), cs = Math.cos(c.heading), vx = c.vx || 0, vz = c.vz || 0;
    const k = VN.clamp(sp / 30, 0.25, 1.6), n = Math.round(5 + 9 * k);
    const amb = VN.U.uAmbSky.value, b = VN.clamp(0.10 + (amb.r + amb.g + amb.b) * 0.22 + VN.U.uLamp.value * 0.22, 0.12, 0.9);
    for (let i = 0; i < n; i++) {
      const side = (Math.random() - 0.5) * 2, f = 0.15 + Math.random() * 0.35;
      VN.fx.spark(wx, 0.08, wz, vx * f + cs * side * 2.4 * k, 1.6 + Math.random() * 3.2 * k, vz * f - sn * side * 2.4 * k, 0.62 * b, 0.74 * b, 0.95 * b, 0.35 + Math.random() * 0.4);
    }
    VN.fx.smoke(wx, 0.22, wz, vx * 0.22, 1.0 + Math.random() * 0.8, vz * 0.22, 0.35, 0.9 + 0.5 * k, 0.5 + Math.random() * 0.25, 0.9, 0.18 + 0.06 * k, 0);
  }

  PD.update = function (dt, time, player, police, traffic) {
    for (let ci = 0; ci < 3; ci++) {
      const cars = ci === 0 ? [player] : (ci === 1 ? police : traffic);
      for (let k = 0; k < cars.length; k++) {
        const c = cars[k];
        if (!c || !c.spec) continue;
        const sp = Math.hypot(c.vx || 0, c.vz || 0);
        if (sp < 2.5) continue;
        for (let pi = 0; pi < PD.list.length; pi++) {
          const p = PD.list[pi], dx = c.x - p.x, dz = c.z - p.z;
          if (dx * dx + dz * dz > (p.rad + 2.6) * (p.rad + 2.6)) continue;
          const fresh = c.pdP !== p || Math.hypot(c.x - (c.pdX === undefined ? 1e9 : c.pdX), c.z - (c.pdZ === undefined ? 1e9 : c.pdZ)) > 0.9;
          const sn = Math.sin(c.heading), cs = Math.cos(c.heading), spec = c.spec;
          let hit = false;
          for (let w = 0; w < 4; w++) {
            const lx = (w % 2 === 0 ? -1 : 1) * spec.track, lz = w < 2 ? spec.wheels[0] : spec.wheels[1];
            const wx = c.x + cs * lx + sn * lz, wz = c.z - sn * lx + cs * lz;
            const qx = wx - p.x, qz = wz - p.z, ux = (qx * p.c + qz * p.s) / p.a, uz = (-qx * p.s + qz * p.c) / p.b;
            if (ux * ux + uz * uz > 0.92) continue;                 // this wheel is not in the water
            if (!fresh) continue;
            hit = true;
            splash(c, wx, wz, sp);
          }
          if (hit) { c.pdP = p; c.pdX = c.x; c.pdZ = c.z; PD.lastSplash = time; }
        }
      }
    }
  };
})(window.VN = window.VN || {});
