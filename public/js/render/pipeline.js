// Phaser 4 render-node extensions for the metal look.
//
//  BatchHandlerMetal  - subclass of Phaser's BatchHandlerQuad. Keeps Phaser's
//                       lit-quad shader (normal map from the texture's data
//                       source, per-quad rotation datum, LightsManager
//                       uniforms) but swaps the final "ApplyLighting" shader
//                       addition for one that adds specular highlights, a
//                       material map and a screen-space environment
//                       reflection. Still a batch: one draw call per two
//                       atlas pages, however many sprites.
//  FilterMetalPost    - one camera filter that turns the finished frame into
//                       (a) the two blurred low-res "environment" textures the
//                       batch handler samples NEXT frame and (b) bloom.

import Phaser from 'phaser';

const WebGL = Phaser.Renderer.WebGL;
const Makers = WebGL.ShaderAdditionMakers;
const Nodes = WebGL.RenderNodes;
// Phaser's own light-uniform writer (what BatchHandlerQuad.setupUniforms calls); see BatchHandlerMetal.setupUniforms.
const stockLightUniforms = WebGL.Utils && typeof WebGL.Utils.updateLightingUniforms === 'function' ? WebGL.Utils.updateLightingUniforms : null;

export const HANDLER_NAME = 'BatchHandlerMetal';
export const FILTER_NAME = 'FilterMetalPost';

// --------------------------------------------------------------- lit shader

// Two atlas pages per draw call. The quad's texture datum normally carries
// only the normal-map rotation; we add 16 * page to it (rotation is wrapped to
// [-pi, pi) first) and split it again in the vertex shader. Each page is a
// diffuse + normal + material triple:
//   unit 0..2  page A (diffuse, normal, material)
//   unit 3..4  environment (sharp, blur)
//   unit 5..7  page B (diffuse, normal, material)
// The branch on outMetalPage is uniform per quad, so mipmapped lookups are safe.
const PAGE_STRIDE = 16;

function MakeMetalPage() {
  return {
    name: 'MetalPage',
    additions: {
      outVariables: 'varying float outMetalPage;',
      vertexProcess: 'outMetalPage = floor((inTexDatum + 8.0) / 16.0);'
    },
    tags: ['METALPAGE']
  };
}

function MakeMetalRotationDatum(disable) {
  return {
    name: 'RotDatum',
    additions: { vertexProcess: 'float rotation = inTexDatum - outMetalPage * 16.0;' },
    tags: ['LIGHTING'],
    disable: !!disable
  };
}

function MakeMetalGetTexture() {
  return {
    name: 'MetalGetTexture',
    additions: {
      fragmentHeader: [
        'uniform sampler2D uMainSampler[TEXTURE_COUNT];',
        'uniform sampler2D uPageBDiffuse;',
        'vec4 getTexture (vec2 texCoord)',
        '{',
        '    if (outMetalPage > 0.5) return texture2D(uPageBDiffuse, texCoord);',
        '    return texture2D(uMainSampler[0], texCoord);',
        '}'
      ].join('\n'),
      fragmentProcess: 'vec4 fragColor = getTexture(texCoord);'
    },
    tags: ['METALTEXTURE']
  };
}

function MakeMetalNormal(disable) {
  return {
    name: 'NormalMap',
    additions: {
      fragmentHeader: [
        'uniform sampler2D uPageBNormal;',
        'vec3 getNormalFromMap (vec2 texCoord)',
        '{',
        '    vec3 normalMap = outMetalPage > 0.5 ? texture2D(uPageBNormal, texCoord).rgb : texture2D(uNormSampler, texCoord).rgb;',
        '    return normalize(outInverseRotationMatrix * vec3(normalMap * 2.0 - 1.0));',
        '}'
      ].join('\n'),
      fragmentProcess: 'vec3 normal = getNormalFromMap(texCoord);'
    },
    tags: ['LIGHTING'],
    disable: !!disable
  };
}

const METAL_SHADE_GLSL = [
  'uniform sampler2D uMatSampler;',
  'uniform sampler2D uPageBMaterial;',
  'uniform vec4 uMetalParams; // env strength, specular strength, emissive gain, diffuse scale',
  'uniform vec3 uHemiHigh;    // what metal facing up reflects (the hall ceiling)',
  'uniform vec3 uHemiLow;     // what metal facing down reflects (the floor)',
  'uniform vec2 uHemiParams;  // hemisphere reflection strength, ambient up/down bias',
  '#ifdef FEATURE_METALENV',
  'uniform sampler2D uEnvSharp;',
  'uniform sampler2D uEnvBlur;',
  'uniform vec2 uEnvOffset;',
  '#endif',
  'vec4 metalShade (vec4 fragColor, vec3 normal, vec2 texCoord)',
  '{',
  '    float alpha = fragColor.a;',
  '    if (alpha < 0.003) { return vec4(0.0); }',
  '    vec3 mat = outMetalPage > 0.5 ? texture2D(uPageBMaterial, texCoord).rgb : texture2D(uMatSampler, texCoord).rgb;',
  '    vec3 albedo = fragColor.rgb / alpha;',
  '    // Tint mode FILL (setTintFill) = hit flash: mostly unlit fill colour.',
  '    float flash = 1.0 - step(0.5, abs(outTintEffect.a - 1.0));',
  '    float metal = mat.r;',
  '    float rough = mat.g;',
  '    float gloss = 1.0 - rough;',
  '    float shininess = 6.0 + gloss * gloss * 150.0;',
  '    float up = normal.y; // screen space, +y up',
  '    vec3 diffuse = uAmbientLightColor * (1.0 + uHemiParams.y * up);',
  '    vec3 specular = vec3(0.0);',
  '    for (int index = 0; index < kMaxLights; ++index)',
  '    {',
  '        if (index < uLightCount)',
  '        {',
  '            Light light = uLights[index];',
  '            vec3 toLight = vec3(light.position.xy - gl_FragCoord.xy, light.position.z);',
  '            float radius = light.radius * uCamera.w;',
  '            float dist2 = dot(toLight, toLight);',
  '            float attenuation = clamp(1.0 - dist2 / (radius * radius), 0.0, 1.0);',
  '            if (attenuation > 0.0)',
  '            {',
  '                if (light.cone.z > 0.5)',
  '                {',
  '                    vec2 coneVector = -toLight.xy;',
  '                    float coneLength = length(coneVector);',
  '                    vec2 lightToFrag = coneLength > 0.0 ? coneVector / coneLength : light.direction;',
  '                    float coneDot = dot(lightToFrag, light.direction);',
  '                    attenuation *= abs(light.cone.y - light.cone.x) < 0.0001 ? step(light.cone.y, coneDot) : smoothstep(light.cone.x, light.cone.y, coneDot);',
  '                }',
  '                attenuation *= attenuation;',
  '                vec3 l = toLight * inversesqrt(dist2);',
  '                float ndl = max(dot(normal, l), 0.0);',
  '                vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));',
  '                float ndh = max(dot(normal, h), 0.0);',
  '                vec3 lightColor = light.color * (light.intensity * attenuation);',
  '                diffuse += lightColor * ndl;',
  '                specular += lightColor * (pow(ndh, shininess) * step(0.0001, ndl));',
  '            }',
  '        }',
  '    }',
  '    // Metals: coloured specular, weak diffuse. Rust / rubber: the reverse.',
  '    vec3 f0 = mix(vec3(0.04), albedo, metal);',
  '    vec3 color = albedo * diffuse * (1.0 - 0.6 * metal) * uMetalParams.w;',
  '    color += specular * f0 * (0.25 + gloss * gloss * 2.2) * uMetalParams.y;',
  '    float tilt = clamp(length(normal.xy), 0.0, 1.0);',
  '    // Fixed hall environment: up-facing bevels catch the ceiling, down-facing',
  '    // ones the dark floor; rough metal sees a blurrier (flatter) version.',
  '    float hemiK = smoothstep(-0.5, 0.5, (up * 0.9 - normal.x * 0.3) * (0.4 + 0.6 * gloss));',
  '    vec3 env = mix(uHemiLow, uHemiHigh, hemiK) * uHemiParams.x;',
  '    #ifdef FEATURE_METALENV',
  '    // Live screen-space environment: last frame, blurred, looked up where',
  '    // this pixel is and pushed along the surface normal, so bevels pick up',
  '    // what is next to them. Flat faces would only mirror themselves, so',
  '    // they take the wide blur (the colour of the neighbourhood) instead.',
  '    vec2 screenUv = gl_FragCoord.xy / uResolution;',
  '    vec2 envUv = clamp(screenUv + normal.xy * uEnvOffset, 0.002, 0.998);',
  '    vec2 envUvWide = clamp(screenUv + normal.xy * uEnvOffset * 2.2, 0.002, 0.998);',
  '    vec3 envSharp = texture2D(uEnvSharp, envUv).rgb;',
  '    vec3 envBlur = texture2D(uEnvBlur, envUvWide).rgb;',
  '    vec3 scr = mix(envBlur, envSharp, gloss * smoothstep(0.08, 0.5, tilt));',
  '    scr *= 1.0 + 1.6 * min(max(scr.r, max(scr.g, scr.b)), 1.0);',
  '    // (a flat face mostly sees itself: without the tilt term a bright plate fed its own glare back, frame on frame)',
  '    env += scr * uMetalParams.x * (0.7 + 0.3 * smoothstep(0.04, 0.4, tilt));',
  '    #endif',
  '    float fresnel = 0.5 + 0.5 * smoothstep(0.05, 0.7, tilt);',
  '    color += env * f0 * (metal * fresnel);',
  '    // Soft shoulder: highlights compress instead of clipping. By the brightest channel, not channel by channel',
  '    // (so a hot plate keeps its colour), over a long run (so its seams and dents still show at several times',
  '    // full brightness), and to a ceiling short of white: a pale plate close under a strong lamp, lit, reflecting',
  '    // the lamp and mirroring its own glare from the last frame, adds up to well over 1, and used to go flat white.',
  '    float peak = max(color.r, max(color.g, color.b));',
  '    if (peak > 0.72) { color *= (0.72 + 0.24 * (1.0 - exp(-(peak - 0.72) / 0.4))) / peak; }',
  '    color = mix(color, albedo * uMetalParams.z, mat.b);',
  '    color = mix(color, albedo * (0.9 + 0.3 * diffuse), flash * 0.85);',
  '    return vec4(color * alpha, alpha);',
  '}'
].join('\n');

function MakeMetalShade(disable) {
  return {
    name: 'MetalShade',
    additions: {
      fragmentHeader: METAL_SHADE_GLSL,
      fragmentProcess: 'fragColor = metalShade(fragColor, normal, texCoord);'
    },
    tags: ['LIGHTING'],
    disable: !!disable
  };
}

export class BatchHandlerMetal extends Nodes.BatchHandlerQuad {
  constructor(manager) {
    super(manager, {
      name: HANDLER_NAME,
      shaderName: 'METAL',
      // Phaser's own quad additions (MakeApplyAlphaDiscard is not exported, so
      // copy the stock list) with lighting swapped for MetalShade and the
      // texture / normal / rotation lookups made two-page aware.
      shaderAdditions: [MakeMetalPage()].concat(Nodes.BatchHandlerQuad.prototype.defaultConfig.shaderAdditions.map((a) => {
        if (a.name === 'ApplyLighting') return MakeMetalShade(true);
        if (a.name === 'RotDatum') return MakeMetalRotationDatum(true);
        if (a.name === 'NormalMap') return MakeMetalNormal(true);
        if (a.tags && a.tags.indexOf('TEXTURE') !== -1) return MakeMetalGetTexture();
        return Object.assign({}, a, { additions: Object.assign({}, a.additions), tags: a.tags ? a.tags.slice() : a.tags });
      }))
    });

    const renderer = manager.renderer;
    /** Tunables + the environment textures, owned by MetalRenderer. */
    this.metal = {
      env: false,
      sharp: null,        // DrawingContext
      blur: null,         // DrawingContext
      envReach: 80,       // world px a fully tilted normal looks away
      envStrength: 0.9,
      specStrength: 1.0,
      emissiveGain: 1.15,
      diffuseScale: 1.0,
      hemiHigh: [0.8, 0.84, 0.9],   // reflected "ceiling" colour (linear 0..1)
      hemiLow: [0.05, 0.045, 0.04], // reflected "floor" colour
      hemiStrength: 0.85,
      ambientBias: 0.35             // ambient is brighter on up-facing slopes
    };
    this._hemiParams = [0, 0];
    this._defaultMat = renderer.createUint8ArrayTexture(new Uint8Array([110, 140, 0, 255]), 1, 1);
    this._black = renderer.createUint8ArrayTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this._envFeature = false;
    this._metalParams = [0, 0, 0, 0];
    this._envOffset = [0, 0];
    this._res = [0, 0];
    // Which light uniforms the program manager holds now (setupUniforms): written once per camera per rendered
    // frame, not once per draw call. `epoch` moves on at every render (the renderer's 'prerender', and
    // invalidateLights() from MetalRenderer before each scene is drawn).
    this._lightEpoch = 0;
    this._lit = { epoch: -1, frame: -1, camera: null, w: 0, h: 0, shadow: false, threshold: 0, penumbra: 0 };
    renderer.on('prerender', this.invalidateLights, this);
    /** Draw calls issued by this handler since the counter was last reset. */
    this.drawCalls = 0;
    this.quadCount = 0;
  }

  /** Compile the environment lookup in or out. Call between frames. */
  setEnv(enabled) {
    enabled = !!enabled;
    this.metal.env = enabled;
    if (enabled === this._envFeature) return;
    if (this.manager.currentBatchNode === this) this.manager.finishBatch();
    this._envFeature = enabled;
    if (enabled) this.programManager.addFeature('METALENV');
    else this.programManager.removeFeature('METALENV');
  }

  /** The lights (or a camera) have changed since the last draw: write the light uniforms again at the next one. */
  invalidateLights() { this._lightEpoch++; }

  // BatchHandlerQuad.setupUniforms, but the light uniforms are written once per camera per rendered frame. Stock,
  // every draw call culls and sorts every scene light again and builds some 150 uniforms for them (a string key
  // and a fresh array each). They stay in the program manager between draw calls (applyUniforms sends them all
  // each time), and nothing moves a light or a camera in the middle of a render, so the later draw calls of a
  // frame can keep what the first one wrote.
  _setupStockUniforms(drawingContext) {
    if (!stockLightUniforms) { super.setupUniforms(drawingContext); return; }
    const pm = this.programManager;
    const ro = this.renderOptions;
    const res = this._res;
    res[0] = drawingContext.width; res[1] = drawingContext.height;
    pm.setUniform('uResolution', res);
    drawingContext.renderer.setProjectionMatrixFromDrawingContext(drawingContext);
    pm.setUniform('uProjectionMatrix', drawingContext.renderer.projectionMatrix.val);
    if (!ro.lighting) return;
    const lit = this._lit;
    const camera = drawingContext.camera;
    const game = this.manager.renderer.game;
    const frame = game && game.loop ? game.loop.frame : -1;
    if (lit.epoch === this._lightEpoch && lit.frame === frame && frame !== -1 && lit.camera === camera &&
        lit.w === res[0] && lit.h === res[1] &&
        lit.shadow === ro.selfShadow && lit.threshold === ro.selfShadowThreshold && lit.penumbra === ro.selfShadowPenumbra) return;
    stockLightUniforms(ro.lighting, drawingContext, pm, 1, this._lightVector, ro.selfShadow, ro.selfShadowThreshold, ro.selfShadowPenumbra);
    lit.epoch = this._lightEpoch; lit.frame = frame; lit.camera = camera; lit.w = res[0]; lit.h = res[1];
    lit.shadow = ro.selfShadow; lit.threshold = ro.selfShadowThreshold; lit.penumbra = ro.selfShadowPenumbra;
  }

  setupUniforms(drawingContext) {
    this._setupStockUniforms(drawingContext);
    const pm = this.programManager;
    const m = this.metal;
    pm.setUniform('uMatSampler', 2);
    pm.setUniform('uPageBDiffuse', 5);
    pm.setUniform('uPageBNormal', 6);
    pm.setUniform('uPageBMaterial', 7);
    const p = this._metalParams;
    p[0] = m.envStrength; p[1] = m.specStrength; p[2] = m.emissiveGain; p[3] = m.diffuseScale;
    pm.setUniform('uMetalParams', p);
    pm.setUniform('uHemiHigh', m.hemiHigh);
    pm.setUniform('uHemiLow', m.hemiLow);
    const hp = this._hemiParams;
    hp[0] = m.hemiStrength; hp[1] = m.ambientBias;
    pm.setUniform('uHemiParams', hp);
    if (this._envFeature) {
      const zoom = drawingContext.camera ? drawingContext.camera.zoom : 1;
      const o = this._envOffset;
      o[0] = (m.envReach * zoom) / drawingContext.width;
      o[1] = (m.envReach * zoom) / drawingContext.height;
      pm.setUniform('uEnvSharp', 3);
      pm.setUniform('uEnvBlur', 4);
      pm.setUniform('uEnvOffset', o);
    }
    this.drawCalls++;
  }

  _setPage(tex, slot, glTexture, normalGL) {
    const mat = glTexture.metalMat;
    tex[slot] = glTexture;
    tex[slot + 1] = normalGL;
    tex[slot + 2] = (mat && mat.glTexture) || this._defaultMat;
  }

  batchTextures(glTexture, renderOptions) {
    if (!this.renderOptions.lighting) return super.batchTextures(glTexture, renderOptions);
    this.quadCount++;
    const lighting = renderOptions.lighting;
    const normalGL = lighting.normalGLTexture;
    let entry = this.currentBatchEntry;
    let tex = entry.texture;
    let page;
    if (tex[0] === glTexture && tex[1] === normalGL) page = 0;
    else if (tex[5] === glTexture && tex[6] === normalGL) page = 1;
    else if (entry.count > 0 && tex[5] === this._black) {
      // Second page joins the running sub-batch.
      this._setPage(tex, 5, glTexture, normalGL);
      page = 1;
    } else {
      this.pushCurrentBatchEntry();
      entry = this.currentBatchEntry;
      tex = entry.texture;
      tex.length = 0;
      this._setPage(tex, 0, glTexture, normalGL);
      const m = this.metal;
      tex[3] = (this._envFeature && m.sharp && m.sharp.texture) || this._black;
      tex[4] = (this._envFeature && m.blur && m.blur.texture) || this._black;
      tex[5] = tex[6] = tex[7] = this._black;
      entry.unit = 8;
      page = 0;
    }
    // Wrap the rotation to [-pi, pi) and pack the page on top.
    let r = lighting.normalMapRotation || 0;
    if (r < -Math.PI || r >= Math.PI) r -= Math.PI * 2 * Math.floor((r + Math.PI) / (Math.PI * 2));
    return r + page * PAGE_STRIDE;
  }
}

// ------------------------------------------------------------- post filter

const FRAG_HEAD = [
  '#pragma phaserTemplate(shaderName)',
  '#ifdef GL_FRAGMENT_PRECISION_HIGH',
  'precision highp float;',
  '#else',
  'precision mediump float;',
  '#endif',
  'uniform sampler2D uMainSampler;',
  'varying vec2 outTexCoord;',
  '#pragma phaserTemplate(fragmentHeader)'
].join('\n');

// 4x downsample (16 texels per output via 4 bilinear taps). When uBright.z is
// set, alpha receives the thresholded brightness: the blur chain then carries
// "how much bloom" in A alongside the plain colour the reflections need.
const FRAG_DOWN = [
  FRAG_HEAD,
  'uniform vec2 uTexel;',
  'uniform vec3 uBright;',
  'float bright (vec4 c) { return smoothstep(uBright.x, uBright.y, max(c.r, max(c.g, c.b))); }',
  'void main ()',
  '{',
  '    vec4 a = texture2D(uMainSampler, outTexCoord + uTexel * vec2(-1.0, -1.0));',
  '    vec4 b = texture2D(uMainSampler, outTexCoord + uTexel * vec2(1.0, -1.0));',
  '    vec4 c = texture2D(uMainSampler, outTexCoord + uTexel * vec2(-1.0, 1.0));',
  '    vec4 d = texture2D(uMainSampler, outTexCoord + uTexel * vec2(1.0, 1.0));',
  '    vec4 sum = (a + b + c + d) * 0.25;',
  '    if (uBright.z > 0.5) { sum.a = (bright(a) + bright(b) + bright(c) + bright(d)) * 0.25; }',
  '    gl_FragColor = sum;',
  '}'
].join('\n');

const FRAG_BLUR = [
  FRAG_HEAD,
  'uniform vec2 uDir;',
  'void main ()',
  '{',
  '    vec4 sum = texture2D(uMainSampler, outTexCoord) * 0.2270270270;',
  '    sum += (texture2D(uMainSampler, outTexCoord + uDir * 1.3846153846) + texture2D(uMainSampler, outTexCoord - uDir * 1.3846153846)) * 0.3162162162;',
  '    sum += (texture2D(uMainSampler, outTexCoord + uDir * 3.2307692308) + texture2D(uMainSampler, outTexCoord - uDir * 3.2307692308)) * 0.0702702703;',
  '    gl_FragColor = sum;',
  '}'
].join('\n');

const FRAG_COMPOSITE = [
  FRAG_HEAD,
  'uniform sampler2D uEnvSharp;',
  'uniform sampler2D uEnvBlur;',
  'uniform vec4 uBloom; // tight strength, wide strength, vignette, dither',
  'uniform float uKeepAlpha; // 0: an opaque frame (the arena); 1: keep what was drawn, see-through elsewhere (ui/rankforge.js)',
  'vec3 hue (vec3 c) { return c / max(max(c.r, max(c.g, c.b)), 0.03); }',
  'void main ()',
  '{',
  '    vec4 src = texture2D(uMainSampler, outTexCoord);',
  '    vec3 color = src.rgb;',
  '    vec4 s = texture2D(uEnvSharp, outTexCoord);',
  '    vec4 b = texture2D(uEnvBlur, outTexCoord);',
  '    // What is already bright takes little more: bloom is for what lies round a light, and a broad lit surface',
  '    // would otherwise be pushed to white by its own.',
  '    float room = 1.0 - 0.8 * smoothstep(0.5, 0.95, max(color.r, max(color.g, color.b)));',
  '    color += (hue(s.rgb) * s.a * uBloom.x + hue(b.rgb) * b.a * uBloom.y) * room;',
  '    vec2 q = outTexCoord - 0.5;',
  '    color *= 1.0 - uBloom.z * dot(q, q) * 2.0;',
  '    float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);',
  '    color += (n - 0.5) * uBloom.w / 255.0;',
  '    color = mix(color, max(color - 0.05 * (1.0 - src.a), 0.0), uKeepAlpha);',   // (the faint wash of the bloom over empty space would show as a box)
  '    float cover = clamp(max(src.a, max(color.r, max(color.g, color.b)) * 1.4), 0.0, 1.0);',
  '    gl_FragColor = vec4(color, mix(1.0, cover, uKeepAlpha));',
  '}'
].join('\n');

class MetalPass extends Nodes.BaseFilterShader {
  constructor(name, manager, frag) {
    super(name, manager, null, frag);
  }

  setupTextures(controller, textures) {
    const extra = controller.textures;
    if (extra) for (let i = 0; i < extra.length; i++) textures[i + 1] = extra[i];
  }

  setupUniforms(controller) {
    const pm = this.programManager;
    const u = controller.uniforms;
    for (const k in u) pm.setUniform(k, u[k]);
  }
}

class MetalPassDown extends MetalPass { constructor(manager) { super('MetalPassDown', manager, FRAG_DOWN); } }
class MetalPassBlur extends MetalPass { constructor(manager) { super('MetalPassBlur', manager, FRAG_BLUR); } }
class MetalPassComposite extends MetalPass { constructor(manager) { super('MetalPassComposite', manager, FRAG_COMPOSITE); } }

const NO_PAD = { left: 0, right: 0, top: 0, bottom: 0, x: 0, y: 0, width: 0, height: 0 };

export class FilterMetalPost extends Nodes.BaseFilter {
  constructor(manager) {
    super(FILTER_NAME, manager);
    this._pass = { getPaddingCeil: () => NO_PAD, uniforms: {}, textures: null };
    // Each pass's uniforms, made once and refilled every frame (a pass reads them before the next one runs).
    this._u = {
      down4: { uTexel: [0, 0], uBright: [0, 0, 1] },
      blur4x: { uDir: [0, 0] },
      blur4y: { uDir: [0, 0] },
      down16: { uTexel: [0, 0], uBright: [0, 1, 0] },
      blur16x: { uDir: [0, 0] },
      blur16y: { uDir: [0, 0] },
      composite: { uEnvSharp: 1, uEnvBlur: 2, uBloom: [0, 0, 0, 0], uKeepAlpha: 0 }
    };
    this._envTextures = [null, null];
  }

  _runPass(nodeName, input, output, uniforms, textures) {
    const p = this._pass;
    p.uniforms = uniforms;
    p.textures = textures || null;
    return this.manager.getNode(nodeName).run(p, input, output, NO_PAD);
  }

  run(controller, input, output) {
    const manager = this.manager;
    const renderer = manager.renderer;
    const pool = renderer.drawingContextPool;
    const st = controller.metal;
    this.onRunBegin(input);

    const W = input.width, H = input.height;
    const w4 = Math.max(2, Math.ceil(W / 4)), h4 = Math.max(2, Math.ceil(H / 4));
    const w16 = Math.max(2, Math.ceil(w4 / 4)), h16 = Math.max(2, Math.ceil(h4 / 4));
    if (!st.sharp) {
      st.sharp = new WebGL.DrawingContext(renderer, { width: w4, height: h4, autoClear: true });
      st.blur = new WebGL.DrawingContext(renderer, { width: w16, height: h16, autoClear: true });
    }
    if (st.sharp.width !== w4 || st.sharp.height !== h4) st.sharp.resize(w4, h4);
    if (st.blur.width !== w16 || st.blur.height !== h16) st.blur.resize(w16, h16);

    // The camera's frame is needed again for the final composite, so stop the
    // intermediate passes from handing it back to the pool.
    input.lock(this);

    const u = this._u;
    const a = pool.get(w4, h4);
    u.down4.uTexel[0] = 1 / W; u.down4.uTexel[1] = 1 / H;
    u.down4.uBright[0] = st.threshold; u.down4.uBright[1] = st.threshold + st.knee;
    this._runPass('MetalPassDown', input, a, u.down4);
    const b = pool.get(w4, h4);
    u.blur4x.uDir[0] = st.sharpSpread / w4;
    this._runPass('MetalPassBlur', a, b, u.blur4x);
    u.blur4y.uDir[1] = st.sharpSpread / h4;
    this._runPass('MetalPassBlur', b, st.sharp, u.blur4y);

    const c = pool.get(w16, h16);
    u.down16.uTexel[0] = 1 / w4; u.down16.uTexel[1] = 1 / h4;
    this._runPass('MetalPassDown', st.sharp, c, u.down16);
    const d = pool.get(w16, h16);
    u.blur16x.uDir[0] = st.blurSpread / w16;
    this._runPass('MetalPassBlur', c, d, u.blur16x);
    u.blur16y.uDir[1] = st.blurSpread / h16;
    this._runPass('MetalPassBlur', d, st.blur, u.blur16y);

    input.unlock(this);

    if (!output) output = pool.get(W, H);
    const k = st.bloom;
    const uc = u.composite, bloom = uc.uBloom;
    bloom[0] = st.bloomTight * k; bloom[1] = st.bloomWide * k; bloom[2] = st.vignette; bloom[3] = st.dither;
    uc.uKeepAlpha = st.keepAlpha ? 1 : 0;
    const env = this._envTextures;
    env[0] = st.sharp.texture; env[1] = st.blur.texture;
    this._runPass('MetalPassComposite', input, output, uc, env);

    this.onRunEnd(input);
    return output;
  }
}

/** Register the custom nodes with the game's renderer (idempotent). */
export function installMetalNodes(renderer) {
  const manager = renderer.renderNodes;
  const add = (name, ctor) => {
    if (!manager.hasNode(name)) manager.addNodeConstructor(name, ctor);
  };
  add(HANDLER_NAME, BatchHandlerMetal);
  add(FILTER_NAME, FilterMetalPost);
  add('MetalPassDown', MetalPassDown);
  add('MetalPassBlur', MetalPassBlur);
  add('MetalPassComposite', MetalPassComposite);
  return manager.getNode(HANDLER_NAME);
}

export function createPostController(camera) {
  const controller = new Phaser.Filters.Controller(camera, FILTER_NAME);
  controller.ignoreDestroy = true;
  controller.metal = {
    sharp: null,
    blur: null,
    threshold: 0.62,
    knee: 0.38,
    sharpSpread: 1.0,
    blurSpread: 1.25,
    bloom: 1,
    bloomTight: 0.5,
    bloomWide: 0.75,
    vignette: 0.28,
    dither: 1.0,
    keepAlpha: false   // true: the frame keeps its transparency (a game with a see-through canvas)
  };
  return controller;
}
