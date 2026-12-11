(function (VN) {
  'use strict';
  // The player car as a glTF model: assets/hypercar.glb, the original hypercar that tools/build_hypercar.py
  // builds in Blender (Draco compressed; the wheels are the nodes wheel_FL, wheel_FR, wheel_RL, wheel_RR).
  // The procedural car from cars.js drives until this one has been fetched, decoded, fitted to the collision
  // box and drawn once without a shader error; if any of that fails the procedural car simply stays.
  //
  // The file is already in the game's car space: X to the side, Y up, +Z forward, origin on the ground under
  // the middle of the car, with the axles where the collision box has them.
  const HEAD = 'headlight', TAIL = 'taillight';
  const WHEEL_RE = /^wheel_(FL|FR|RL|RR)/;
  const M = VN.carModel = { ready: false, failed: false, error: null, model: null, env: null, envCount: 0 };
  let THREE = null, pmrem = null, envScene = null, envRT = null, envElev = 1e9, envTime = -1e9, gameScene = null;

  // ------------------------------------------------------------------ environment map
  // A small scene of its own: the game's own sky (same uniforms, same banded sun), a ring of hotel
  // blocks with lit windows and neon bands, the street lamps and dark asphalt. PMREM turns it into the
  // reflection probe for every material of the car, so the paint mirrors sky and city.
  const ENV_VERT = `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
  const ENV_FRAG = VN.GLSL_FRAG + `
varying vec3 vDir;
float envHash(float n) { return fract(sin(n * 127.1 + 3.7) * 43758.5453); }
void main() {
  vec3 d = normalize(vDir);
  vec3 col = vnSky(vec3(d.x, max(d.y, 0.0), d.z));
  // the stylised sun of the sky dome, so the paint mirrors the same banded disc
  float ang = acos(clamp(dot(d, uSunDirTrue), -1.0, 1.0));
  float R = 0.13;
  float low = 1.0 - smoothstep(0.03, 0.45, uSunDirTrue.y);
  float yy = (d.y - uSunDirTrue.y) / R;
  vec3 sunCol = mix(vec3(1.0, 0.20, 0.44), vec3(1.0, 0.88, 0.36), smoothstep(-1.0, 0.9, yy));
  sunCol = mix(vec3(1.0, 0.96, 0.82), sunCol, low);
  float slit = yy > 0.05 ? 1.0 : step(0.20 + 0.62 * (-yy), fract(yy * 5.0 + 0.1));
  float disc = (1.0 - smoothstep(R - 0.004, R + 0.004, ang)) * mix(1.0, slit, low);
  col = mix(col, sunCol * 3.6, disc * smoothstep(-0.09, -0.03, d.y));
  // moon
  float mang = acos(clamp(dot(d, uMoonDir), -1.0, 1.0));
  float cut = acos(clamp(dot(d, normalize(uMoonDir + vec3(0.022, 0.012, 0.0))), -1.0, 1.0));
  float moon = (1.0 - smoothstep(0.040, 0.044, mang)) * smoothstep(0.030, 0.040, cut) * smoothstep(0.0, 0.1, uMoonDir.y);
  col = mix(col, vec3(0.90, 0.93, 1.0) * 2.3, moon * uNight);
  col += vec3(0.25, 0.32, 0.55) * pow(max(1.0 - mang * 5.0, 0.0), 3.0) * 0.4 * uNight;

  // the city: hotel blocks with lit windows, a neon band along some rooflines and a vertical sign on others
  float az = atan(d.x, d.z) / 6.2831853 + 0.5;
  float el = d.y / max(length(d.xz), 1e-4);
  float ci = floor(az * 48.0), cf = fract(az * 48.0);
  float hgt = mix(0.22, 1.25, pow(envHash(ci * 1.31 + 7.0), 1.7));
  if (el < hgt) {
    vec3 fac = uAmbSky * 0.12 + uAmbGround * 0.06;
    vec2 wc = vec2(cf * 5.0, el * 34.0), wi = floor(wc), wf = fract(wc);
    float lit = step(0.52, envHash(ci * 17.0 + wi.x * 3.1 + wi.y * 7.3));
    float wmask = step(0.22, wf.x) * step(wf.x, 0.78) * step(0.3, wf.y) * step(wf.y, 0.8);
    vec3 wcol = mix(vec3(1.0, 0.62, 0.28), vec3(0.40, 0.80, 1.0), step(0.72, envHash(wi.x * 5.0 + wi.y * 13.0 + ci)));
    fac += wcol * lit * wmask * 0.75 * uLamp;       // dimmer than the neon, so the paint mirrors coloured light instead of a pale wash
    float nb = envHash(ci * 5.3 + 2.0);
    vec3 ncol = nb < 0.25 ? vec3(1.0, 0.08, 0.50) : (nb < 0.5 ? vec3(0.08, 0.85, 1.0) : (nb < 0.75 ? vec3(0.62, 0.22, 1.0) : vec3(1.0, 0.76, 0.18)));
    float band = step(0.6, envHash(ci * 9.1)) * (1.0 - smoothstep(0.018, 0.034, abs(el - hgt * 0.84)));
    float sign = step(0.78, envHash(ci * 4.7 + 1.0)) * (1.0 - smoothstep(0.05, 0.09, abs(cf - 0.5))) * step(hgt * 0.22, el) * step(el, hgt * 0.7);
    fac += ncol * (band * 4.5 + sign * 4.0) * uNeon;
    col = fac;
  }
  // street lamps: warm heads on both sides of the road, each with a soft pool of light around it
  for (int i = 0; i < 6; i++) {
    float fi = float(i), k = mod(fi, 3.0);
    float la = (fi < 3.0 ? 0.0 : 3.14159265) + (k - 1.0) * 0.30 + (mod(fi, 2.0) < 0.5 ? 0.12 : -0.12);
    float lel = k < 0.5 ? 0.62 : (k < 1.5 ? 0.34 : 0.20);
    vec3 ld = normalize(vec3(sin(la) * cos(lel), sin(lel), cos(la) * cos(lel)));
    float a = acos(clamp(dot(d, ld), -1.0, 1.0));
    vec3 lc = (i == 0 || i == 3) ? vec3(1.0, 0.66, 0.34) : vec3(1.0, 0.80, 0.56);
    // small warm heads: large bright ones washed the whole body out to a pale pink
    col += lc * uLamp * ((1.0 - smoothstep(0.016, 0.026, a)) * 7.0 + pow(max(1.0 - a / 0.5, 0.0), 3.0) * 0.26);
  }
  // dark asphalt below the horizon
  vec3 gnd = uAmbGround * 0.32 + uAmbSky * 0.05 + vec3(1.0, 0.72, 0.45) * 0.16 * uLamp +
    mix(vec3(1.0, 0.08, 0.50), vec3(0.08, 0.85, 1.0), 0.5 + 0.5 * sin(az * 12.566)) * 0.07 * uNeon;
  col = mix(col, gnd, smoothstep(0.0, -0.07, d.y));
  gl_FragColor = vec4(col, 1.0);
}`;

  function installEnv(renderer, scene) {
    pmrem = new THREE.PMREMGenerator(renderer);
    envScene = new THREE.Scene();
    const dome = new THREE.Mesh(new THREE.SphereGeometry(30, 48, 24),
      VN.mat({ uniforms: { uNoise: VN.U.uNoise }, vert: ENV_VERT, frag: ENV_FRAG, side: THREE.BackSide, depthWrite: false }));
    dome.frustumCulled = false;
    envScene.add(dome);
    gameScene = scene;
    refreshEnv(0);
  }
  function refreshEnv(time) {
    const rt = pmrem.fromScene(envScene, 0, 0.1, 100);
    if (envRT) envRT.dispose();
    envRT = rt; gameScene.environment = rt.texture; M.env = rt.texture;
    envElev = VN.sky.elev; envTime = time; M.envCount++;
  }

  // ------------------------------------------------------------------ materials
  // The game's lights (street lamps, police flashers, the searchlight and the neon underglow) are added
  // to the physically based shading, so the model sits in the same light as the street around it.
  const WORLD_LIGHT = `
  {
    vec3 vnN = inverseTransformDirection(normal, viewMatrix);
    vec3 vnL = vnLamps(vWorld) + vnPolice(vWorld) * 0.9 + vnHeli(vWorld) * 0.55;
    vnL += uUnderCol * uUnder.w * (0.5 - 0.5 * vnN.y) * (1.0 - smoothstep(0.08, 0.7, vWorld.y)) * 0.9;
    reflectedLight.directDiffuse += diffuseColor.rgb * (1.0 - metalnessFactor) * vnL;
    reflectedLight.directSpecular += mix(vec3(0.04), diffuseColor.rgb, metalnessFactor) * vnL * 0.35;
  }`;
  function worldLight(m) {
    m.onBeforeCompile = function (shader) {
      Object.assign(shader.uniforms, VN.U);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\n' + VN.GLSL_FRAG)
        .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + WORLD_LIGHT);
    };
  }

  // The file's material names say what each part is: body, carbon, dark, glass, chrome, seat, tyre, rim
  // (the wheel barrel is a single-sided strip, so it is drawn double-sided) and the lamps: headlight,
  // taillight, grille (the dot matrix in the bumper) and ring (the neon ring inside each rim).
  // Scratches along the side of the body that was rubbed, down to primer and bare metal (uScr: front, left, rear,
  // right; uScrC: where each runs). vCarP is the position in the car's own space, vCarN its normal there.
  const SCRAPE = `{
    float sd = abs(vCarN.x) > 0.55 ? (vCarN.x > 0.0 ? 1.0 : 3.0) : (abs(vCarN.z) > 0.55 ? (vCarN.z > 0.0 ? 0.0 : 2.0) : -1.0);
    if (sd > -0.5) {
      float amt = sd < 0.5 ? uScr.x : (sd < 1.5 ? uScr.y : (sd < 2.5 ? uScr.z : uScr.w));
      if (amt > 0.01) {
        float ctr = sd < 0.5 ? uScrC.x : (sd < 1.5 ? uScrC.y : (sd < 2.5 ? uScrC.z : uScrC.w));
        float al = (sd < 0.5 || (sd > 1.5 && sd < 2.5)) ? vCarP.x : vCarP.z, span = 1.4 + amt * 1.8;
        float m = (1.0 - smoothstep(span * 0.5, span, abs(al - ctr))) * smoothstep(0.24, 0.34, vCarP.y) * (1.0 - smoothstep(0.62, 0.74, vCarP.y));
        float h = vCarP.y * 46.0 + sin(al * 3.1 + sd) * 0.8;
        float ln = smoothstep(0.45, 0.85, vnHashS(floor(h)) * 0.75 + 0.25 * vnHashS(floor(h * 0.37 + 3.0)));
        float brk = vnHashS(floor(al * 9.0 + floor(h) * 7.3));
        float sc = m * ln * smoothstep(0.25, 0.6, brk + amt * 0.5) * min(1.0, amt * 1.6);
        material.diffuseColor = mix(material.diffuseColor, vec3(0.36, 0.37, 0.39), sc * 0.9);
        material.specularColor = mix(material.specularColor, vec3(0.55), sc);
        material.roughness = mix(material.roughness, 0.5, sc);
        material.clearcoat *= 1.0 - 0.85 * sc;
      }
    }
  }`;
  let bodyScr = null, bodyScrC = null, bodyScrK = null;
  function makeMaterial(name, src) {
    const std = function (p) { return new THREE.MeshStandardMaterial(p); };
    const glow = function (color, base, intensity) {
      const m = std({ color: base, metalness: 0, roughness: 0.4, emissive: new THREE.Color().setRGB(color[0], color[1], color[2]), emissiveIntensity: intensity });
      m.envMapIntensity = 0.25;                  // a mirror-like lens picks up the warm city lights and reads orange instead of its own colour
      return m;
    };
    let m;
    if (name === 'body') {
      // glossy metallic hot pink under a clear coat; the base colour matches the procedural car
      const p = VN.hex('#ff2e97');
      m = new THREE.MeshPhysicalMaterial({ color: new THREE.Color().setRGB(p[0], p[1], p[2]), metalness: 0.5, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03 });
      m.emissive = new THREE.Color().setRGB(p[0], p[1], p[2]); m.emissiveIntensity = 0;      // a little of its own colour at night, so the paint stays hot pink in the dark
      m.envMapIntensity = 1.6;                 // crisp reflections of the sky and the neon in the clear coat
    } else if (name === 'glass') {
      m = std({ color: 0x06080c, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.72, depthWrite: false });
      m.envMapIntensity = 1.4;
    } else if (name === 'carbon') {
      m = std({ color: 0x0c0c0e, metalness: 0.3, roughness: 0.42 });
    } else if (name === 'dark' || name === 'seat') {
      m = std({ color: 0x070709, metalness: 0, roughness: 0.85 });
    } else if (name === 'chrome') {
      m = std({ color: 0xd8dbe0, metalness: 1, roughness: 0.14 });
    } else if (name === 'caliper') {
      m = std({ color: 0xc4141a, metalness: 0.2, roughness: 0.45 });
    } else if (name === 'tyre') {
      m = std({ color: 0x0b0b0d, metalness: 0, roughness: 0.86 });
    } else if (name === 'rim') {
      m = std({ color: 0x101013, metalness: 0.9, roughness: 0.32, side: THREE.DoubleSide });
    } else if (name === HEAD || name === HEAD + '_L' || name === HEAD + '_R') {
      m = glow([0.92, 0.96, 1.0], 0xdfe3e8, 0.12);
    } else if (name === TAIL || name === TAIL + '_L' || name === TAIL + '_R') {
      m = glow([1.0, 0.004, 0.002], 0x2a0303, 3.2);       // deep red: bright enough to bloom, with no white in it
    } else if (name === 'grille') {
      m = glow([0.1, 0.9, 1.0], 0x02080a, 2.4);
    } else if (name === 'ring') {
      m = glow([0.1, 0.9, 1.0], 0x02080a, 2.6);
    } else {
      m = std({ color: src && src.color ? src.color : 0x808080, metalness: 0.1, roughness: 0.7 });
    }
    worldLight(m);
    if (name === 'body') {
      if (!bodyScr) { bodyScr = { value: new THREE.Vector4() }; bodyScrC = { value: new THREE.Vector4() }; bodyScrK = { value: new THREE.Vector2(1, 0) }; }
      const base = m.onBeforeCompile;
      m.onBeforeCompile = function (shader) {
        base(shader);
        shader.uniforms.uScr = bodyScr; shader.uniforms.uScrC = bodyScrC; shader.uniforms.uScrK = bodyScrK;
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCarP;\nvarying vec3 vCarN;\nuniform vec2 uScrK;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarP = (position - vec3(0.0, uScrK.y, 0.0)) * uScrK.x; vCarN = normal;');
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vCarP;\nvarying vec3 vCarN;\nuniform vec4 uScr;\nuniform vec4 uScrC;\nfloat vnHashS(float x) { return fract(sin(x * 127.1) * 43758.5453); }')
          .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n' + SCRAPE);
      };
    }
    return m;
  }

  // ------------------------------------------------------------------ geometry helpers
  function matName(o) { return o.material && o.material.name ? o.material.name : ''; }

  // The wheel a mesh belongs to ('FL', 'FR', 'RL', 'RR'), or null when it is part of the body.
  function wheelKey(o) {
    for (let p = o; p; p = p.parent) {
      const m = WHEEL_RE.exec((p.userData && p.userData.name) || p.name || '');
      if (m) return m[1];
    }
    return null;
  }

  // Several geometries that are already in car space become one, so the car is drawn in a handful of draw calls.
  function merge(list) {
    let nv = 0, ni = 0;
    for (const g of list) { nv += g.attributes.position.count; ni += g.index ? g.index.count : g.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nrm = new Float32Array(nv * 3), idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let vo = 0, io = 0;
    for (const g of list) {
      const p = g.attributes.position, n = g.attributes.normal;
      for (let i = 0; i < p.count; i++) {
        const k = (vo + i) * 3;
        pos[k] = p.getX(i); pos[k + 1] = p.getY(i); pos[k + 2] = p.getZ(i);
        nrm[k] = n.getX(i); nrm[k + 1] = n.getY(i); nrm[k + 2] = n.getZ(i);
      }
      if (g.index) { const a = g.index.array; for (let i = 0; i < a.length; i++) idx[io + i] = a[i] + vo; io += a.length; }
      else { for (let i = 0; i < p.count; i++) idx[io + i] = vo + i; io += p.count; }
      vo += p.count;
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    out.setIndex(new THREE.BufferAttribute(idx, 1));
    return out;
  }

  // Centre of the part of a lamp that faces along the car (nz = 1 front, -1 rear) on one side (1 or -1).
  function lampCentre(geo, side, nz) {
    const pos = geo.attributes.position, nrm = geo.attributes.normal, bb = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      if (pos.getX(i) * side <= 0 || nrm.getZ(i) * nz < 0.7) continue;
      bb.expandByPoint(v.fromBufferAttribute(pos, i));
    }
    return bb.isEmpty() ? null : bb.getCenter(new THREE.Vector3());
  }

  // One geometry becomes two: the triangles on the left of the car (+x) and the ones on the right.
  function splitSides(g) {
    const idx = g.index.array, pos = g.attributes.position.array, out = [[], []];
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i + 1], c = idx[i + 2];
      out[pos[a * 3] + pos[b * 3] + pos[c * 3] >= 0 ? 0 : 1].push(a, b, c);
    }
    const mk = function (ia) {
      const n = new THREE.BufferGeometry();
      n.setAttribute('position', g.attributes.position); n.setAttribute('normal', g.attributes.normal); n.setIndex(ia);
      return n;
    };
    return [mk(out[0]), mk(out[1])];
  }
  // The triangles of the lower nose and of the rear valance: what a crash knocks loose. Each piece comes back
  // with its origin at the bumper's own height and length, so that a pivot can swing it.
  function splitBumpers(g, s, yOff, spec) {
    const idx = g.index.array, pos = g.attributes.position.array, nrm = g.attributes.normal;
    const zf = (spec.len * 0.5 - 0.38) / s, zr = -(spec.len * 0.5 - 0.38) / s, yf = 0.46 / s + yOff, yr = (spec.tail[1] - 0.08) / s + yOff;
    const keep = [], F = [], R = [];
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
      const z = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3, y = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3;
      (z > zf && y < yf ? F : (z < zr && y < yr ? R : keep)).push(idx[i], idx[i + 1], idx[i + 2]);
    }
    const piece = function (ia, hy, hz) {
      const n = new THREE.BufferGeometry();
      if (hy === 0 && hz === 0) n.setAttribute('position', g.attributes.position);
      else {
        const p = new Float32Array(pos.length);
        for (let i = 0; i < pos.length; i += 3) { p[i] = pos[i]; p[i + 1] = pos[i + 1] - hy; p[i + 2] = pos[i + 2] - hz; }
        n.setAttribute('position', new THREE.BufferAttribute(p, 3));
      }
      n.setAttribute('normal', nrm); n.setIndex(ia);
      return n;
    };
    return { keep: piece(keep, 0, 0), F: piece(F, yf, zf), R: piece(R, yr, zr), hyF: yf, hzF: zf, hyR: yr, hzR: zr };
  }

  // ------------------------------------------------------------------ build
  function build(src, spec) {
    src.updateMatrixWorld(true);
    const meshes = [];
    src.traverse(function (o) { if (o.isMesh) meshes.push(o); });
    if (!meshes.length) throw new Error('car model: the file has no meshes');

    // Node transforms are baked into the geometry. Everything that is not a wheel is collected per material,
    // every wheel on its own (one pivot per wheel, at its hub, so it can spin and steer).
    const body = {}, wheelGeo = {}, hubs = {};
    let tris = 0;
    for (const o of meshes) {
      const g = o.geometry, name = matName(o), key = wheelKey(o);
      g.applyMatrix4(o.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      if (key) {
        if (!hubs[key]) hubs[key] = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
        g.translate(-hubs[key].x, -hubs[key].y, -hubs[key].z);
        const parts = wheelGeo[key] || (wheelGeo[key] = {});
        (parts[name] || (parts[name] = [])).push(g);
      } else (body[name] || (body[name] = [])).push(g);
    }

    const root = new THREE.Group();
    root.rotation.order = 'YXZ';
    const fit = new THREE.Group();
    root.add(fit);

    // Fit to the collision box: one scale for the whole car (the wheels stay round), tyres on the ground.
    const box = new THREE.Box3(), merged = {}, wheels = [];
    for (const name in body) {
      merged[name] = merge(body[name]);
      merged[name].computeBoundingBox();
      box.union(merged[name].boundingBox);
    }
    for (const key of ['FL', 'FR', 'RL', 'RR']) {
      if (!wheelGeo[key]) continue;
      const hub = hubs[key], parts = {};
      for (const name in wheelGeo[key]) {
        parts[name] = merge(wheelGeo[key][name]);
        parts[name].computeBoundingBox();
        box.union(parts[name].boundingBox.clone().translate(hub));
      }
      const pivot = new THREE.Group(), tb = (parts.tyre || parts.rim).boundingBox;
      pivot.position.copy(hub);
      pivot.rotation.order = 'YXZ';
      fit.add(pivot);
      wheels.push({ key: key, front: key[0] === 'F', c: hub, r: Math.max(tb.max.y - tb.min.y, tb.max.z - tb.min.z) * 0.5, pivot: pivot, parts: parts });
    }
    if (wheels.length !== 4) throw new Error('car model: expected four wheels, found ' + wheels.length);
    const size = box.getSize(new THREE.Vector3());
    if (!(size.x > 0 && size.y > 0 && size.z > 0)) throw new Error('car model: empty bounding box');
    const s = Math.min(spec.len / size.z, spec.width / size.x);
    fit.scale.setScalar(s);
    fit.position.y = -box.min.y * s;
    const toCar = function (v) { return [v.x * s, v.y * s, v.z * s]; };

    const mats = {};
    const matFor = function (name) { return mats[name] || (mats[name] = makeMaterial(name, null)); };
    const bumpers = [];
    if (bodyScrK) bodyScrK.value.set(s, box.min.y);
    for (const name in merged) {
      if (name === HEAD || name === TAIL) {                     // one mesh and one material per side, so a lamp can go dark on its own
        const sides = splitSides(merged[name]);
        for (let k = 0; k < 2; k++) { const mesh = new THREE.Mesh(sides[k], matFor(name + (k === 0 ? '_L' : '_R'))); mesh.userData.part = name; fit.add(mesh); }
      } else if (name === 'body' || name === 'carbon') {        // the bumpers are separate pieces on a pivot at one end
        const parts = splitBumpers(merged[name], s, box.min.y, spec);
        const mesh = new THREE.Mesh(parts.keep, matFor(name)); mesh.userData.part = name; fit.add(mesh);
        for (const end of ['F', 'R']) {
          if (!parts[end].index.count) continue;
          const front = end === 'F', hy = front ? parts.hyF : parts.hyR, hz = front ? parts.hzF : parts.hzR, hw = (spec.width * 0.5 - 0.03) / s;
          const pivot = new THREE.Group(); pivot.rotation.order = 'YZX'; pivot.position.set(hw, hy, hz);
          const bm = new THREE.Mesh(parts[end], matFor(name)); bm.userData.part = 'bumper'; bm.position.x = -hw;
          pivot.add(bm); fit.add(pivot);
          bumpers.push({ pivot: pivot, mesh: bm, hw: hw, front: front, sd: 1 });
        }
      } else { const mesh = new THREE.Mesh(merged[name], matFor(name)); mesh.userData.part = name; fit.add(mesh); }
    }
    for (const w of wheels) for (const name in w.parts) w.pivot.add(new THREE.Mesh(w.parts[name], matFor(name)));

    // Where the effects go: tyre smoke and skid marks under the rear tyres, glows on the real lamps.
    const f = wheels.filter(function (w) { return w.front; }), r = wheels.filter(function (w) { return !w.front; });
    const avg = function (list, i) { return list.reduce(function (a, w) { return a + toCar(w.c)[i]; }, 0) / list.length; };
    const vis = {
      track: wheels.reduce(function (a, w) { return a + Math.abs(toCar(w.c)[0]); }, 0) / 4,
      wheels: [avg(f, 2), avg(r, 2)],
      wheelR: wheels.reduce(function (a, w) { return a + w.r * s; }, 0) / 4,
      lamps: []
    };
    const hl = merged[HEAD] ? lampCentre(merged[HEAD], 1, 1) : null, tl = merged[TAIL] ? lampCentre(merged[TAIL], 1, -1) : null;
    const hx = hl ? toCar(hl) : [spec.head[0], spec.head[1], spec.head[2]];
    const tx = tl ? toCar(tl) : [spec.tail[0], spec.tail[1], spec.tail[2]];
    vis.lamps = [
      { x: -hx[0], y: hx[1], z: hx[2], head: true }, { x: hx[0], y: hx[1], z: hx[2], head: true },
      { x: -tx[0], y: tx[1], z: tx[2], head: false }, { x: tx[0], y: tx[1], z: tx[2], head: false }
    ];
    return { root: root, fit: fit, yOff: box.min.y, wheels: wheels, mats: mats, vis: vis, tris: tris, bumpF: bumpers.filter(function (b) { return b.front; }), bumpR: bumpers.filter(function (b) { return !b.front; }), scale: [s, s, s], size: [size.x * s, size.y * s, size.z * s] };
  }

  // Draw the car once off screen: every shader is compiled before the model is shown, and a shader that
  // fails to build is caught here so that the procedural car can stay.
  function firstDraw(renderer, model) {
    const s = new THREE.Scene(), cam = new THREE.PerspectiveCamera(50, 1, 0.5, 200), rt = new THREE.WebGLRenderTarget(8, 8);
    s.environment = envRT.texture;
    s.add(model.root);
    cam.position.set(5, 2.2, 6); cam.lookAt(0, 0.6, 0);
    const dbg = renderer.debug, prev = dbg.onShaderError;
    let bad = false;
    dbg.onShaderError = function () { bad = true; };
    try { renderer.setRenderTarget(rt); renderer.clear(); renderer.render(s, cam); }
    finally { renderer.setRenderTarget(null); rt.dispose(); dbg.onShaderError = prev; s.remove(model.root); }
    if (bad) throw new Error('car model: a shader failed to compile');
  }

  // ------------------------------------------------------------------ public
  // o: { GLTFLoader, DRACOLoader, decoderPath, url, renderer, scene, player }. Resolves true when the
  // model is in place, false when the procedural car stays.
  M.load = function (o) {
    THREE = VN.THREE;
    const done = function (ok, err) { M.ready = true; M.failed = !ok; M.error = err || null; return ok; };
    const fail = function (e) {
      console.warn('Player car model not used, the procedural car stays: ' + (e && e.message ? e.message : e));
      return done(false, e);
    };
    if (!(o && o.GLTFLoader && o.DRACOLoader && o.renderer && o.scene && o.player && THREE)) return Promise.resolve(fail(new Error('car model: loader not available')));
    let loader;
    try {
      const draco = new o.DRACOLoader();
      draco.setDecoderPath(o.decoderPath);
      loader = new o.GLTFLoader();
      loader.setDRACOLoader(draco);
    } catch (e) { return Promise.resolve(fail(e)); }
    return loader.loadAsync(o.url).then(function (gltf) {
      const model = build(gltf.scene, o.player.spec);
      installEnv(o.renderer, o.scene);
      firstDraw(o.renderer, model);
      o.scene.remove(o.player.mesh);
      o.scene.add(model.root);
      // The hypercar's four tail pipes (model space, from the GLB audit): the nitro flames come out of these.
      model.vis.exhaust = [[0.43, 0.525, -2.179], [0.25, 0.525, -2.172], [-0.25, 0.525, -2.172], [-0.43, 0.525, -2.179]].map(function (p) { return p.map(function (v) { return v * model.scale[0]; }); });
      o.player.mesh = model.root;
      o.player.model = model;
      M.model = model;
      return done(true);
    }).catch(fail);
  };

  // A real dent: the vertices of the bodywork around the point of impact are pushed in and their normals bent,
  // so the panel crumples and the reflections break up. (wx, wz) is the point of impact in world space.
  const DENT_PARTS = { body: 1, carbon: 1, chrome: 1, dark: 1 };
  M.dent = function (c, wx, wz, power) {
    const m = M.model;
    if (!m || !m.fit) return;
    const sn = Math.sin(c.heading), cs = Math.cos(c.heading), dx = wx - c.x, dz = wz - c.z, s = m.scale[0], sp = c.spec;
    let lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;                    // the hit in the car's own space
    lx = VN.clamp(lx, -sp.width * 0.5, sp.width * 0.5); lz = VN.clamp(lz, -sp.len * 0.5, sp.len * 0.5);
    const r = VN.clamp(0.26 + power * 0.03, 0.3, 0.62), depth = VN.clamp(0.035 + power * 0.008, 0.045, 0.13);
    // pushed toward the middle of the car, at bumper height
    let px = -lx, pz = -lz * 0.6; const pl = Math.hypot(px, pz) || 1; px /= pl; pz /= pl;
    const gx = lx / s, gy = 0.55 / s + m.yOff, gz = lz / s, gr = r / s, gd = depth / s;       // in the geometry's own space
    for (let i = 0; i < m.fit.children.length; i++) {
      const mesh = m.fit.children[i];
      if (!mesh.isMesh || !DENT_PARTS[mesh.userData.part]) continue;
      const P = mesh.geometry.attributes.position, Nn = mesh.geometry.attributes.normal;
      if (!P || !Nn) continue;
      if (!mesh.userData.orig) mesh.userData.orig = { p: P.array.slice(), n: Nn.array.slice() };
      for (let v = 0; v < P.count; v++) {
        const ex = P.getX(v) - gx, ey = (P.getY(v) - gy) * 1.4, ez = P.getZ(v) - gz, d = Math.hypot(ex, ey, ez);
        if (d >= gr) continue;
        const u = d / gr, k = (1 - u * u) * (1 - u * u);
        P.setXYZ(v, P.getX(v) + px * gd * k, P.getY(v), P.getZ(v) + pz * gd * k);
        const t = 1.3 * u * (1 - u * u), nx = Nn.getX(v) + px * t, ny = Nn.getY(v), nz = Nn.getZ(v) + pz * t, nl = Math.hypot(nx, ny, nz) || 1;
        Nn.setXYZ(v, nx / nl, ny / nl, nz / nl);
      }
      P.needsUpdate = true; Nn.needsUpdate = true;
    }
  };

  // The bodywork back the way it was (the car has been reset). The lamps and the bumpers follow VN.damage on the car.
  M.repair = function () {
    const m = M.model;
    if (!m || !m.fit) return;
    for (let i = 0; i < m.fit.children.length; i++) {
      const mesh = m.fit.children[i], o = mesh.userData && mesh.userData.orig;
      if (!mesh.isMesh || !o) continue;
      const P = mesh.geometry.attributes.position, Nn = mesh.geometry.attributes.normal;
      P.array.set(o.p); Nn.array.set(o.n); P.needsUpdate = true; Nn.needsUpdate = true;
    }
  };

  // Per frame, from VN.carVis.draw: wheels, lamps and the reflection probe. (The grille dots and the rim rings glow all the time.)
  M.draw = function (c, time) {
    const m = c.model, spin = (c.wheelSpin || 0) % (Math.PI * 2), st = VN.clamp(c.steerVis || 0, -0.45, 0.45);
    for (let i = 0; i < m.wheels.length; i++) {
      const w = m.wheels[i];
      w.pivot.rotation.set(spin, w.front ? st : 0, 0);
    }
    const d = c.dmg, L = d ? d.lamps : null;
    for (let i = 0; i < 4; i++) {
      const lm = m.mats[(i < 2 ? HEAD : TAIL) + (i % 2 === 0 ? '_L' : '_R')];
      if (!lm) continue;
      const dead = !!L && L[i] >= 0.5;
      lm.emissiveIntensity = dead ? 0 : (i < 2 ? (c.lights > 0.5 ? 3.4 : 0.12) : 3.2 + (c.brake || 0) * 4.0);
      if (lm.userData.dead !== dead) {                          // a broken lamp is dark and dull
        if (lm.userData.col === undefined) lm.userData.col = lm.color.getHex();
        lm.userData.dead = dead; lm.color.setHex(dead ? 0x15171b : lm.userData.col); lm.roughness = dead ? 0.55 : 0.4;
      }
    }
    const b = d ? d.bump : null;
    for (const list of [m.bumpF, m.bumpR]) for (const pv of list) {
      const k = pv.front ? 0 : 2, ang = b ? b[k] : 0, sd = b && ang > 0 ? b[k + 1] : 1;
      if (pv.sd !== sd) { pv.sd = sd; pv.pivot.position.x = sd * pv.hw; pv.mesh.position.x = -sd * pv.hw; }      // the end that was hit hangs, the other one holds
      pv.pivot.rotation.set(0, ang > 0 ? sd * (pv.front ? 1 : -1) * ang * 0.7 : 0, ang > 0 ? -sd * Math.min(ang, 0.15) : 0);
    }
    if (bodyScr) { if (d) { bodyScr.value.fromArray(d.scr); bodyScrC.value.fromArray(d.scrc); } else bodyScr.value.set(0, 0, 0, 0); }
    if (m.mats.body) m.mats.body.emissiveIntensity = 0.45 * VN.sky.night;
    // the sky moves slowly: refresh the probe when the sun has moved a degree, at most every 1.2 s
    if (time - envTime > 1.2 && Math.abs(VN.sky.elev - envElev) > 0.8) refreshEnv(time);
  };
})(window.VN = window.VN || {});
