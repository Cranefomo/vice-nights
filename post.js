(function (VN) {
  'use strict';
  // Render pipeline: scene into an HDR target (optional MSAA) -> bloom chain
  // -> ACES tone map + vignette + grain to the canvas.
  let THREE;
  const P = VN.post = {
    renderer: null, w: 2, h: 2, scale: 1, samples: 4, bloom: true, sceneRT: null, chain: [], float: true,
    flash: 0, sat: 1, grain: 0.012, reflections: true, nos: 0,
    // Ambient occlusion: ULTRA and HIGH only, half resolution, read from the depth of the picture.
    aoStrength: 0.55, aoRadius: 1.7, aoBias: 0.07, aoRT: null, aoRT2: null
  };

  const VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const PRE = `
uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uThreshold; uniform float uKnee;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c = min(c * 0.25, vec3(6.0));      // no single light feeds the glow more than this, however bright its sprite is
  #if __VERSION__ >= 300
    if (isnan(c.r + c.g + c.b) || isinf(c.r + c.g + c.b)) c = vec3(0.0);
  #endif
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - uThreshold + uKnee, 0.0, 2.0 * uKnee);
  soft = soft * soft / (4.0 * uKnee + 1e-4);
  gl_FragColor = vec4(c * max(soft, br - uThreshold) / max(br, 1e-4), 1.0);
}
`;
  const DOWN = `
uniform sampler2D tSrc; uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb * 4.0;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  s += texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(s * 0.125, 1.0);
}
`;
  const UP = `
uniform sampler2D tSrc; uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv + uTexel * vec2(-2.0, 0.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(2.0, 0.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(0.0, -2.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(0.0, 2.0)).rgb;
  s += 2.0 * (texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb + texture2D(tSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb);
  gl_FragColor = vec4(s / 12.0, 1.0);
}
`;
  // Ambient occlusion, read from the depth of the picture: the normal of every point is rebuilt from the
  // depth around it, a few points are tried in the hemisphere above it, and what stands in front of them
  // darkens the pixel. Half resolution, then a blur, then the result goes into the final picture.
  const AO = `
uniform sampler2D tDepth;
uniform sampler2D tScene;
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform vec2 uTexel;      // one texel of the depth texture (the picture is twice as big as this pass)
uniform float uRadius;
uniform float uBias;
uniform float uStrength;
varying vec2 vUv;
vec3 aoView(vec2 uv, float d) {
  vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
// the depth of a neighbour, but never the far plane and never a jump over an edge: the normal would
// point anywhere and the pixel would flicker
float aoNear(vec2 uv, float d0) {
  float s = texture2D(tDepth, uv).x;
  return (s >= 0.999999 || abs(s - d0) > 0.08) ? d0 : s;
}
void main() {
  float d = texture2D(tDepth, vUv).x;
  if (d >= 0.999999) { gl_FragColor = vec4(1.0); return; }        // the sky: nothing stands in front of it
  vec3 P = aoView(vUv, d);
  float dist = -P.z;
  if (dist > 45.0) { gl_FragColor = vec4(1.0); return; }          // far away: left as it is
  vec3 dx = aoView(vUv + vec2(uTexel.x, 0.0), aoNear(vUv + vec2(uTexel.x, 0.0), d)) - aoView(vUv - vec2(uTexel.x, 0.0), aoNear(vUv - vec2(uTexel.x, 0.0), d));
  vec3 dy = aoView(vUv + vec2(0.0, uTexel.y), aoNear(vUv + vec2(0.0, uTexel.y), d)) - aoView(vUv - vec2(0.0, uTexel.y), aoNear(vUv - vec2(0.0, uTexel.y), d));
  vec3 cr = cross(dx, dy);
  vec3 n = length(cr) > 1e-8 ? normalize(cr) : vec3(0.0, 0.0, 1.0);
  if (n.z < 0.0) n = -n;
  vec3 up = abs(n.z) < 0.9 ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
  vec3 tx = normalize(cross(up, n));
  vec3 ty = cross(n, tx);
  float ang = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.28318;
  float occ = 0.0;
  const int N = 8;
  for (int i = 0; i < N; i++) {
    float fi = float(i);
    float t = (fi + 0.5) / float(N);
    float a = ang + fi * 2.39996323;                         // the golden angle: the points never line up
    float rr = sqrt(t);
    float h = sqrt(max(0.0, 1.0 - rr * rr));
    vec3 dir = tx * (rr * cos(a)) + ty * (rr * sin(a)) + n * h;
    vec3 sp = P + dir * uRadius * (0.35 + 0.65 * t);
    vec4 cp = uProj * vec4(sp, 1.0);
    if (cp.w <= 0.0) continue;
    vec2 suv = cp.xy / cp.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float sd = texture2D(tDepth, suv).x;
    if (sd >= 0.999999) continue;
    float sampleDist = -sp.z;
    float sceneDist = -aoView(suv, sd).z;
    float range = clamp(uRadius / max(abs(sceneDist - sampleDist), 1e-4), 0.0, 1.0);
    occ += (sceneDist < sampleDist - uBias ? 1.0 : 0.0) * range;
  }
  float ao = clamp(1.0 - uStrength * occ / float(N), 0.0, 1.0);
  // what glows is not darkened: neon, lamps, signs, the headlights
  vec3 sc = texture2D(tScene, vUv).rgb;
  float lum = dot(sc, vec3(0.2126, 0.7152, 0.0722));
  ao = mix(ao, 1.0, smoothstep(0.40, 1.05, lum));
  gl_FragColor = vec4(ao, ao, ao, 1.0);
}
`;
  const AOBLUR = `
uniform sampler2D tSrc;
uniform vec2 uTexel;
uniform vec2 uDir;
varying vec2 vUv;
void main() {
  float s = texture2D(tSrc, vUv).r * 0.2270270;
  s += (texture2D(tSrc, vUv + uDir * uTexel * 1.3846153).r + texture2D(tSrc, vUv - uDir * uTexel * 1.3846153).r) * 0.3162162;
  s += (texture2D(tSrc, vUv + uDir * uTexel * 3.2307692).r + texture2D(tSrc, vUv - uDir * uTexel * 3.2307692).r) * 0.0702702;
  gl_FragColor = vec4(s, s, s, 1.0);
}
`;
  const FINAL = `
uniform sampler2D tScene; uniform sampler2D tBloom; uniform sampler2D tSmoke; uniform sampler2D tAO;
uniform float uAO;
uniform float uBloom; uniform float uExposure; uniform float uVignette; uniform float uFlash; uniform float uSat; uniform float uGrain;
uniform float uNos; uniform float uTime;
varying vec2 vUv;
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  float jitter = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  // The picture is taken as it is: the old radial blur smeared every bright light into rays across the frame.
  vec3 c = texture2D(tScene, vUv).rgb;
  #if __VERSION__ >= 300
    // A stray NaN/Inf pixel would otherwise be smeared across the screen by the bloom chain.
    if (isnan(c.r + c.g + c.b) || isinf(c.r + c.g + c.b)) c = vec3(0.0);
  #endif
  // Ambient occlusion: what the depth says is tucked into a corner is darkened. It goes in before the glow
  // and before the tyre smoke, so neither of them is touched by it.
  if (uAO > 0.0) c = mix(c, c * texture2D(tAO, vUv).r, uAO);
  // The glow is soft-limited: an ordinary halo passes unchanged, but a light right in front of the camera can no
  // longer wash the frame out, because what it adds to a pixel stops growing.
  vec3 bl = texture2D(tBloom, vUv).rgb * uBloom;
  float bm = max(bl.r, max(bl.g, bl.b));
  if (bm > 0.35) bl *= (0.35 + (bm - 0.35) / (1.0 + (bm - 0.35) / 0.30)) / bm;
  c += bl;
  // Tyre smoke is laid over the picture after the glow has been taken from it, so a puff can never glow itself.
  vec4 sm = texture2D(tSmoke, vUv);
  c = c * (1.0 - sm.a) + sm.rgb;
  c = aces(c * uExposure);
  c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSat);
  c = pow(c, vec3(1.0 / 2.2));
  c += uFlash;
  vec2 vq = vUv - 0.5;
  c *= 1.0 - uVignette * smoothstep(0.12, 0.95, dot(vq, vq) * 2.0);
  // Nitro speed lines: radial streaks at the edges of the frame, driven by their own amount (uNos).
  if (uNos > 0.002) {
    vec2 sd = vUv - 0.5;
    float sr = length(sd) * 2.0;
    float edge = smoothstep(0.30, 0.92, sr);
    float ang = atan(sd.y, sd.x);
    float lines = 0.0;
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float w = sin(ang * (33.0 + fi * 21.0) + uTime * (2.1 + fi * 1.3) + fi * 2.4);
      lines += pow(max(w, 0.0), 9.0) * (0.55 - 0.14 * fi);
    }
    c += vec3(0.42, 0.70, 1.0) * lines * edge * uNos * 0.192;      // 40% of the old opacity
  }
  c += (jitter - 0.5) * uGrain;
  gl_FragColor = vec4(c, 1.0);
}
`;

  P.init = function (renderer) {
    THREE = VN.THREE;
    P.renderer = renderer;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([0, 0, 2, 0, 0, 2]), 2));
    P.quad = new THREE.Mesh(geo, null);
    P.quad.frustumCulled = false;
    P.scene = new THREE.Scene();
    P.scene.add(P.quad);
    P.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const ext = renderer.extensions;
    P.float = ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float');
    const mk = (frag, uniforms, additive) => new THREE.ShaderMaterial({
      uniforms, vertexShader: VS, fragmentShader: frag, depthTest: false, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NoBlending
    });
    P.mPre = mk(PRE, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 1.25 }, uKnee: { value: 0.6 } });
    P.mDown = mk(DOWN, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } });
    P.mUp = mk(UP, { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } }, true);
    P.mFinal = mk(FINAL, {
      tScene: { value: null }, tBloom: { value: null }, tSmoke: { value: null }, uBloom: { value: 0.6 }, uExposure: { value: 1 }, uVignette: { value: 0.42 },
      uFlash: { value: 0 }, uSat: { value: 1 }, uGrain: { value: 0.012 },
      uNos: { value: 0 }, uTime: { value: 0 },
      tAO: { value: null }, uAO: { value: 0 }
    });
    // the occlusion: it reads the depth of the picture, so it can only run where there is a picture
    P.mAO = new THREE.ShaderMaterial({ uniforms: { tDepth: { value: null }, tScene: { value: null }, uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1.7 }, uBias: { value: 0.07 }, uStrength: { value: 1.0 } }, vertexShader: VS, fragmentShader: AO, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    P.mAOB = new THREE.ShaderMaterial({ uniforms: { tSrc: { value: null }, uTexel: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(1, 0) } }, vertexShader: VS, fragmentShader: AOBLUR, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    P.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    P.black.needsUpdate = true;
    P.empty = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);      // nothing to lay over the picture
    P.empty.needsUpdate = true;
  };

  P.resize = function (w, h) { P.w = w; P.h = h; P.rebuild(); };

  P.rebuild = function () {
    if (P.sceneRT) { if (P.sceneRT.depthTexture) P.sceneRT.depthTexture.dispose(); P.sceneRT.dispose(); }
    if (P.smokeRT) P.smokeRT.dispose();
    if (P.aoRT) { P.aoRT.dispose(); P.aoRT = null; }
    if (P.aoRT2) { P.aoRT2.dispose(); P.aoRT2 = null; }
    for (const t of P.chain) t.dispose();
    P.chain = [];
    const sw = Math.max(2, Math.round(P.w * P.scale)), sh = Math.max(2, Math.round(P.h * P.scale));
    const type = P.float ? THREE.HalfFloatType : THREE.UnsignedByteType;
    const o = { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, stencilBuffer: false };
    // The depth of the picture is kept as a texture: the tyre smoke is drawn later, into a target of its own,
    // and hides behind whatever stands in front of it.
    P.sceneRT = new THREE.WebGLRenderTarget(sw, sh, Object.assign({ samples: P.samples, depthBuffer: true, depthTexture: new THREE.DepthTexture(sw, sh) }, o));
    P.smokeRT = new THREE.WebGLRenderTarget(sw, sh, Object.assign({ depthBuffer: false }, o));
    if (P.bloom) {
      let cw = sw, ch = sh;
      for (let i = 0; i < 5; i++) {
        cw = Math.max(2, cw >> 1); ch = Math.max(2, ch >> 1);
        P.chain.push(new THREE.WebGLRenderTarget(cw, ch, Object.assign({ depthBuffer: false }, o)));
      }
    }
    P.mPre.uniforms.uThreshold.value = P.float ? 1.25 : 0.75;
  };

  function pass(mat, target, src, noClear) {
    const r = P.renderer;
    mat.uniforms.tSrc.value = src;
    mat.uniforms.uTexel.value.set(1 / src.image.width, 1 / src.image.height);
    P.quad.material = mat;
    r.setRenderTarget(target);
    if (!noClear) r.clear();
    r.render(P.scene, P.cam);
  }

  P.render = function (scene, camera, bloomStrength, exposure) {
    const r = P.renderer;
    r.info.reset();
    camera.updateMatrixWorld();
    if (VN.puddles) VN.puddles.renderReflection(r, scene, camera, P.reflections);     // only when a puddle is in view
    r.setRenderTarget(P.sceneRT);
    r.clear();
    r.render(scene, camera);
    // Ambient occlusion: ULTRA and HIGH only, never on a phone. It reads the depth of the picture, so it
    // can only run once the picture is in the target.
    const useAO = P.aoStrength > 0 && !VN.isPhone && !!(VN.quality && VN.quality.level <= 1) && !!P.sceneRT.depthTexture;
    if (useAO) {
      const sw = P.sceneRT.width, sh = P.sceneRT.height;
      const aw = Math.max(2, sw >> 1), ah = Math.max(2, sh >> 1);
      if (!P.aoRT || P.aoRT.width !== aw || P.aoRT.height !== ah) {
        if (P.aoRT) P.aoRT.dispose();
        if (P.aoRT2) P.aoRT2.dispose();
        const o = { type: P.float ? THREE.HalfFloatType : THREE.UnsignedByteType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, stencilBuffer: false, depthBuffer: false };
        P.aoRT = new THREE.WebGLRenderTarget(aw, ah, o);
        P.aoRT2 = new THREE.WebGLRenderTarget(aw, ah, o);
      }
      const au = P.mAO.uniforms;
      au.tDepth.value = P.sceneRT.depthTexture;
      au.tScene.value = P.sceneRT.texture;
      au.uProj.value.copy(camera.projectionMatrix);
      au.uInvProj.value.copy(camera.projectionMatrixInverse);
      au.uTexel.value.set(1 / sw, 1 / sh);
      au.uRadius.value = P.aoRadius;
      au.uBias.value = P.aoBias;
      au.uStrength.value = P.aoStrength;
      P.quad.material = P.mAO;
      r.setRenderTarget(P.aoRT);
      r.clear();
      r.render(P.scene, P.cam);
      // the blur, in two steps: across and then down
      P.mAOB.uniforms.uDir.value.set(1, 0);
      pass(P.mAOB, P.aoRT2, P.aoRT.texture);
      P.mAOB.uniforms.uDir.value.set(0, 1);
      pass(P.mAOB, P.aoRT, P.aoRT2.texture);
      P.mFinal.uniforms.tAO.value = P.aoRT.texture;
      P.mFinal.uniforms.uAO.value = 1;
    } else {
      P.mFinal.uniforms.uAO.value = 0;
      P.mFinal.uniforms.tAO.value = P.aoRT ? P.aoRT.texture : P.black;
    }
    if (P.bloom && P.chain.length) {
      pass(P.mPre, P.chain[0], P.sceneRT.texture);
      for (let i = 1; i < P.chain.length; i++) pass(P.mDown, P.chain[i], P.chain[i - 1].texture);
      for (let i = P.chain.length - 2; i >= 0; i--) pass(P.mUp, P.chain[i], P.chain[i + 1].texture, true);
      P.mFinal.uniforms.tBloom.value = P.chain[0].texture;
    } else {
      P.mFinal.uniforms.tBloom.value = P.black;
    }
    // Tyre smoke: drawn into a target of its own once the glow has been read from the picture, so a puff is in the
    // final image but never in the bloom and never in the mirror image under the road.
    let smokeTex = P.empty;
    const smk = VN.fx && VN.fx.smokeMesh;
    if (smk && smk.visible) {
      smk.material.uniforms.uSceneDepth.value = P.sceneRT.depthTexture;
      smk.material.uniforms.uInvRes.value.set(1 / P.sceneRT.width, 1 / P.sceneRT.height);
      r.setRenderTarget(P.smokeRT);
      r.setClearColor(0x000000, 0);
      r.clear();
      r.render(VN.fx.scene, camera);
      r.setClearColor(0x000000, 1);
      smokeTex = P.smokeRT.texture;
    }
    const u = P.mFinal.uniforms;
    u.tScene.value = P.sceneRT.texture;
    u.tSmoke.value = smokeTex;
    u.uBloom.value = bloomStrength;
    u.uExposure.value = exposure;
    u.uFlash.value = P.flash;
    u.uSat.value = P.sat;
    u.uGrain.value = P.grain;
    u.uNos.value = P.nos || 0;
    u.uTime.value = (VN.U && VN.U.uTime) ? VN.U.uTime.value : 0;
    P.quad.material = P.mFinal;
    r.setRenderTarget(null);
    r.render(P.scene, P.cam);
  };
})(window.VN = window.VN || {});
