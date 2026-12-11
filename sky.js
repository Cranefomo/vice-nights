(function (VN) {
  'use strict';
  const C = VN.CFG, F = VN.GLSL_FRAG, DEG = Math.PI / 180;
  let THREE;

  // Sky key frames by sun elevation (degrees). Hex colours are sRGB and converted to linear.
  const K = [
    { e: -30, zen: '#020617', mid: '#06102e', hor: '#0e1f4a', glow: '#000000', sun: '#000000', si: 0, amb: '#4a5cb4', ai: 0.92, gnd: '#1a2040' },
    { e: -10, zen: '#050a28', mid: '#0c1642', hor: '#1c2a5e', glow: '#200a14', sun: '#ff6a3a', si: 0, amb: '#4c54a0', ai: 0.86, gnd: '#1c1e3a' },
    { e: -4, zen: '#101a56', mid: '#40307c', hor: '#b0507a', glow: '#ff6a3a', sun: '#ff7a40', si: 0, amb: '#6a4888', ai: 0.8, gnd: '#2a1c30' },
    { e: 1, zen: '#22348c', mid: '#c85490', hor: '#ffa050', glow: '#ffb060', sun: '#ff8a48', si: 1.3, amb: '#9a6494', ai: 0.8, gnd: '#402a34' },
    { e: 7, zen: '#2b50ac', mid: '#e68ca2', hor: '#ffc272', glow: '#ffd080', sun: '#ffb878', si: 1.8, amb: '#b08cac', ai: 0.82, gnd: '#4c3838' },
    { e: 20, zen: '#2f70d8', mid: '#80b6f2', hor: '#c8e4ff', glow: '#fff0c8', sun: '#fff0dc', si: 1.9, amb: '#a8c4ee', ai: 0.8, gnd: '#5a5248' },
    { e: 60, zen: '#2a68d2', mid: '#70aaee', hor: '#c0dcff', glow: '#fff4d8', sun: '#fffaf0', si: 2.0, amb: '#a4c2f0', ai: 0.85, gnd: '#5e564c' }
  ].map((k) => {
    const o = { e: k.e, si: k.si, ai: k.ai };
    for (const n of ['zen', 'mid', 'hor', 'glow', 'sun', 'amb', 'gnd']) o[n] = VN.hex(k[n]);
    return o;
  });

  const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * viewMatrix * vec4(position + cameraPosition, 1.0);
  gl_Position = p.xyww;
}
`;
  const SKY_FRAG = F + `
uniform sampler2D uNoise;
uniform float uStars;
uniform float uMoonShow;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  vec3 col = vnSky(d);
  // stylised sun: a big banded disc near the horizon, with a wide halo
  float sd = dot(d, uSunDirTrue);
  float ang = acos(clamp(sd, -1.0, 1.0));
  float R = 0.13;
  float low = 1.0 - smoothstep(0.03, 0.45, uSunDirTrue.y);
  float yy = (d.y - uSunDirTrue.y) / R;
  vec3 sunCol = mix(vec3(1.0, 0.20, 0.44), vec3(1.0, 0.88, 0.36), smoothstep(-1.0, 0.9, yy));
  sunCol = mix(vec3(1.0, 0.96, 0.82), sunCol, low);
  float slit = yy > 0.05 ? 1.0 : step(0.20 + 0.62 * (-yy), fract(yy * 5.0 + 0.1));
  float disc = (1.0 - smoothstep(R - 0.004, R + 0.004, ang)) * mix(1.0, slit, low);
  float above = smoothstep(-0.09, -0.03, d.y);
  col += uSunGlow * pow(max(1.0 - ang / 0.55, 0.0), 3.0) * 0.55 * smoothstep(-0.25, 0.05, uSunDirTrue.y);
  col = mix(col, sunCol * 3.6, disc * above);
  // moon: a big full moon with dark seas, craters and a soft rim glow
  float mang = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
  const float MR = 0.085;                                   // angular radius: a showpiece moon, about 4.9 degrees
  vec3 mx = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir)), my = cross(uMoonDir, mx);
  vec2 mp = vec2(dot(d, mx), dot(d, my)) / MR;              // -1 .. 1 across the disc
  float mrr = length(mp);
  float maa = fwidth(mrr) * 1.2 + 1e-4;
  float moon = (1.0 - smoothstep(1.0 - maa, 1.0 + maa, mrr)) * smoothstep(0.0, 0.1, uMoonDir.y) * uMoonShow;
  float limb = sqrt(max(1.0 - mrr * mrr, 0.0));
  float seas = smoothstep(0.47, 0.64, texture2D(uNoise, mp * 0.21 + vec2(0.37, 0.11)).b * 0.7 + texture2D(uNoise, mp * 0.42 + 0.5).r * 0.3);
  vec2 cg = mp * 5.5, ci = floor(cg), cf = fract(cg) - 0.5;
  float ch = vnHash(ci + 3.7);
  float cd = length(cf - (vec2(vnHash(ci + 9.1), vnHash(ci + 5.3)) - 0.5) * 0.5);
  float crater = step(0.42, ch) * (smoothstep(0.27, 0.21, cd) * 0.55 - smoothstep(0.20, 0.13, cd) * 0.80 + smoothstep(0.31, 0.26, cd) * smoothstep(0.20, 0.26, cd) * 0.55);
  float mgrain = texture2D(uNoise, mp * 1.7).g - 0.5;
  vec3 mc = vec3(0.80, 0.87, 1.0) * (0.70 + 0.30 * limb) * (1.0 - 0.55 * seas) + mgrain * 0.10 + crater * 0.16;
  col = mix(col, mc * 0.62, moon * uNight);          // kept under the bloom threshold so the craters stay readable
  float mglow = max(mrr - 1.0, 0.0);
  col += vec3(0.30, 0.42, 0.80) * (exp(-mglow * 9.0) * 0.50 + exp(-mglow * 2.2) * 0.15) * uNight * (1.0 - moon);
  // stars: two layers, twinkling, fading out toward the horizon
  if (uStars > 0.01 && d.y > 0.0) {
    for (int k = 0; k < 2; k++) {
      float sc = k == 0 ? 46.0 : 90.0;
      vec2 sp = d.xz / (d.y + 0.35) * sc;
      vec2 cell = floor(sp), f = fract(sp) - 0.5;
      float h = vnHash(cell + float(k) * 17.0);
      vec2 off = (vec2(vnHash(cell + 7.3), vnHash(cell + 19.1)) - 0.5) * 0.7;
      float star = step(k == 0 ? 0.80 : 0.70, h) * smoothstep(k == 0 ? 0.11 : 0.09, 0.0, length(f - off));
      star *= (0.55 + 0.45 * sin(uTime * 2.5 + h * 60.0)) * (1.0 - moon);
      col += mix(vec3(0.75, 0.84, 1.0), vec3(1.0, 0.86, 0.78), vnHash(cell + 3.1)) * star * uStars * smoothstep(0.02, 0.3, d.y) * (k == 0 ? 1.7 : 0.8);
    }
  }
  // soft layered clouds: their underside is lit faintly from below, by the city at night and by the sun at dusk
  vec2 cp = d.xz / (max(d.y, 0.0) + 0.12);
  float c = texture2D(uNoise, cp * 0.045 + vec2(uTime * 0.0012, 0.0)).b * 0.62 + texture2D(uNoise, cp * 0.15 + vec2(0.0, uTime * 0.001)).a * 0.38;
  float cloud = smoothstep(0.52, 0.86, c) * smoothstep(0.0, 0.07, d.y) * (1.0 - smoothstep(0.30, 0.85, d.y));
  vec3 cloudCol = mix(uHorizon * 1.10 + vec3(0.016, 0.024, 0.055) * uNight, uSunGlow * 1.3 + uMid * 0.5, pow(max(sd, 0.0), 3.0));
  col = mix(col, cloudCol, cloud * mix(0.5, 0.50, uNight));
  gl_FragColor = vec4(col, 1.0);
}
`;

  const S = VN.sky = { t: C.START_TIME, night: 0, lamp: 0, elev: 0, mat: null };

  S.init = function (scene) {
    THREE = VN.THREE;
    // uMoonShow: the mirror pass switches the moon's disc off, so the wet road does not carry a white blob under it
    const mat = VN.mat({ uniforms: { uNoise: VN.U.uNoise, uStars: { value: 0 }, uMoonShow: { value: 1 } }, vert: SKY_VERT, frag: SKY_FRAG, side: THREE.BackSide, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), mat);
    mesh.frustumCulled = false; mesh.renderOrder = 10;
    scene.add(mesh);
    S.mat = mat;
    S.apply();
  };

  // The loop is DAY_LENGTH seconds long: t = 0 is sunset, night runs from ~0.08 to ~0.55, day from ~0.66 to ~0.94.
  S.update = function (dt) { S.t = (S.t + dt / C.DAY_LENGTH) % 1; S.apply(); };

  S.apply = function () {
    const t = S.t, U = VN.U;
    // The sun follows a tilted arc from east (sunrise) to west over the ocean (sunset). Its height is
    // the cube of the arc sine, so it lingers near the horizon: sunset and dusk last about 33 s.
    const f = t >= 0.62 ? (t - 0.62) / 0.38 : t / 0.62, s = Math.sin(Math.PI * f), s3 = s * s * s, c = Math.cos(Math.PI * f);
    const day = t >= 0.62;
    const sun = U.uSunDirTrue.value.set(day ? c : -c, (day ? 0.848 : -0.707) * s3, (day ? 0.53 : -0.53) * s3).normalize();
    const elev = Math.asin(sun.y) / DEG;
    // The moon keeps one place in the sky all night: low ahead of the coastal highway's northbound carriageway,
    // to the left above the hotel roofs and the palms.
    U.uMoonDir.value.set(0.36, 0.32, 1.0).normalize();

    let a = K[0], b = K[K.length - 1], k = 0;
    if (elev <= a.e) b = a;
    else if (elev >= b.e) a = b;
    else for (let i = 0; i < K.length - 1; i++) if (elev <= K[i + 1].e) { a = K[i]; b = K[i + 1]; k = (elev - a.e) / (b.e - a.e); break; }
    const mix = (n, out) => out.setRGB(a[n][0] + (b[n][0] - a[n][0]) * k, a[n][1] + (b[n][1] - a[n][1]) * k, a[n][2] + (b[n][2] - a[n][2]) * k);

    mix('zen', U.uZenith.value); mix('mid', U.uMid.value); mix('hor', U.uHorizon.value); mix('glow', U.uSunGlow.value);
    // The sun's direct light fades out just below the horizon; the moon takes over as key light later.
    const si = (a.si + (b.si - a.si) * k) * VN.smoothstep(-3, 2, elev);
    const night = VN.smoothstep(4, -12, elev);
    const moonI = 0.55 * night * VN.smoothstep(0, 14, -elev);
    if (si > moonI) { U.uSunDir.value.copy(U.uSunDirTrue.value); mix('sun', U.uSunColor.value).multiplyScalar(si); }
    else { U.uSunDir.value.copy(U.uMoonDir.value); U.uSunColor.value.setRGB(0.40, 0.50, 0.95).multiplyScalar(moonI); }
    mix('amb', U.uAmbSky.value).multiplyScalar(a.ai + (b.ai - a.ai) * k);
    mix('gnd', U.uAmbGround.value);
    U.uFogColor.value.copy(U.uHorizon.value).lerp(U.uMid.value, 0.3);
    U.uFogDensity.value = VN.lerp(0.0010, 0.0007, night);          // clear night air: the city stays sharp into the distance
    // Street lamps, windows and headlights come on from golden hour, long before the sky is dark,
    // so the road never falls into a black hole between sunset and night.
    const lamp = VN.smoothstep(8, -1, elev);
    U.uLamp.value = lamp;
    U.uNight.value = night;
    U.uNeon.value = VN.smoothstep(7, -5, elev);
    U.uWet.value = VN.lerp(0.55, 1.0, VN.smoothstep(14, 2, elev));      // the road stays wet after the rain: soaked at night and at sunset, glossy but softer in full daylight
    S.mat.uniforms.uStars.value = VN.smoothstep(-4, -15, elev);
    S.night = night; S.lamp = lamp; S.elev = elev;
  };
})(window.VN = window.VN || {});
