import { NOISE, SHADING, SHADOW, HATCH } from './glsl';

// ---------------------------------------------------------------------------
// G-buffer pass (MRT)
//   g0: albedo.rgb, objectId/255
//   g1: view-space normal.xyz, linear view depth (0 = background)
//   g2: N·L (raw), shadow, object-space hatch ink, tone
// ---------------------------------------------------------------------------
export const gbufferVert = /* glsl */ `
out vec3 vWorldPos;
out vec3 vWorldNormal;
out vec3 vViewNormal;
out vec2 vUv;
out float vViewZ;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vViewNormal = normalize(normalMatrix * normal);
  vUv = uv;
  vec4 mv = viewMatrix * wp;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

export const gbufferFrag = /* glsl */ `
precision highp float;
layout(location = 0) out vec4 gAlbedo;
layout(location = 1) out vec4 gNormalDepth;
layout(location = 2) out vec4 gLight;
in vec3 vWorldPos;
in vec3 vWorldNormal;
in vec3 vViewNormal;
in vec2 vUv;
in float vViewZ;

uniform vec3 uAlbedo, uAlbedo2;
uniform float uObjectId, uPattern, uUvScale;
uniform vec3 uLightDir;
uniform float uOHatch, uOhDensity, uOhMapping, uOhMip, uSeed, uPxScale;

${NOISE}
${SHADING}
${SHADOW}
${HATCH}

// Tonal-art-map style lookup with optional "mip" density compensation:
// pick a pattern scale so that rows stay ~N pixels apart on screen, blend two octaves.
float hatchMip(vec2 p, float tone){
  vec2 fw = fwidth(p);
  float rowsPerPx = max(length(fw), 1e-5);
  float aa0 = rowsPerPx * .8;
  if (uOhMip < .5) return hatchInk(p, tone, uSeed, aa0, .7);
  float lvl = log2(rowsPerPx * 6. * uPxScale);
  float l0 = floor(lvl);
  float t = lvl - l0;
  float s0 = exp2(-l0), s1 = exp2(-(l0 + 1.));
  float a = hatchInk(p * s0, tone, uSeed, aa0 * s0, .7);
  float b = hatchInk(p * s1, tone, uSeed + 5., aa0 * s1, .7);
  return mix(a, b, t);
}

void main(){
  vec3 n = normalize(vWorldNormal);
  vec3 vn = normalize(vViewNormal);
  if (!gl_FrontFacing){ n = -n; vn = -vn; }

  vec3 albedo = uAlbedo;
  if (uPattern > .5 && uPattern < 1.5){
    // woven stripes (napkin)
    float s = max(step(.82, fract(vUv.x * 7.)), step(.82, fract(vUv.y * 7.)));
    albedo = mix(uAlbedo, uAlbedo2, s);
  } else if (uPattern > 1.5){
    // apple-style streaks
    float s = smoothstep(.35, .8, fbm(vec2(atan(vWorldPos.z - 0., vWorldPos.x) * 3., vWorldPos.y * 12.)));
    albedo = mix(uAlbedo, uAlbedo2, s * .7);
  }

  float ndl = dot(n, uLightDir);
  float sh = sampleShadow(vWorldPos, ndl);
  float light = lightTerm(ndl, sh);
  float tone = 1. - light;

  float ink = 0.;
  if (uOHatch > .5){
    if (uOhMapping < .5){
      // triplanar projection in world space
      vec3 w = pow(abs(n), vec3(4.));
      w /= dot(w, vec3(1.));
      vec3 P = vWorldPos * uOhDensity;
      ink = w.x * hatchMip(P.zy, tone) + w.y * hatchMip(P.xz, tone) + w.z * hatchMip(P.xy, tone);
    } else {
      // the mesh's own UV parameterisation
      ink = hatchMip(vUv * uUvScale * uOhDensity, tone);
    }
  }

  gAlbedo = vec4(albedo, uObjectId / 255.);
  gNormalDepth = vec4(vn, vViewZ);
  gLight = vec4(ndl, sh, ink, tone);
}
`;

// ---------------------------------------------------------------------------
// Shadow pass (depth only)
// ---------------------------------------------------------------------------
export const depthVert = /* glsl */ `
void main(){ gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }
`;
export const depthFrag = /* glsl */ `
out vec4 fragColor;
void main(){ fragColor = vec4(1.); }
`;

// Manual depth test against the G-buffer: the line/stroke passes render into their
// own targets, so they can't use the hardware depth buffer.
const DEPTH_TEST = /* glsl */ `
uniform sampler2D uG1;
uniform vec2 uRes;
bool occluded(float depth, float bias){
  float gd = texture(uG1, gl_FragCoord.xy / uRes).a;
  return gd > 0. && depth > gd * (1. + bias) + .004;
}
`;

// ---------------------------------------------------------------------------
// Inverted hull (back faces extruded along the normal)
// ---------------------------------------------------------------------------
export const hullVert = /* glsl */ `
in vec3 smoothNormal;
uniform float uHullWidth, uHullScreen, uHullSmooth;
out float vDepth;
void main(){
  vec3 n = normalize(uHullSmooth > .5 ? smoothNormal : normal);
  vec4 wp0 = modelMatrix * vec4(position, 1.);
  float d0 = -(viewMatrix * wp0).z;
  float w = uHullWidth;
  if (uHullScreen > .5) w *= d0 * .22;   // constant-ish screen width
  vec4 wp = vec4(wp0.xyz + n * w, 1.);
  vec4 mv = viewMatrix * wp;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;
export const hullFrag = /* glsl */ `
precision highp float;
out vec4 fragColor;
in float vDepth;
${DEPTH_TEST}
void main(){
  if (occluded(vDepth, .004)) discard;
  fragColor = vec4(1., 0., 0., 0.);
}
`;

// ---------------------------------------------------------------------------
// Geometric feature lines: one instanced quad per mesh edge. The vertex shader decides
// per frame whether the edge is a silhouette (its two faces disagree on facing), a
// crease (dihedral angle over the threshold) or a border, and collapses it otherwise.
// That's the "edge buffer" approach (Card & Mitchell 2002).
// ---------------------------------------------------------------------------
export const edgeVert = /* glsl */ `
in vec3 iA;
in vec3 iB;
in vec3 iN1;
in vec3 iN2;
in vec2 iInfo;         // x: border flag, y: random
uniform vec2 uRes;
uniform float uPxScale, uGeomWidth, uCreaseCos, uGeomSil, uOvershoot, uJitter, uTaper, uSeed;
out float vDepth;
out float vSide;
out float vAlong;

${NOISE}

void main(){
  vec3 a = iA, b = iB;
  vec3 mid = (a + b) * .5;
  vec3 V = cameraPosition - mid;
  float f1 = dot(iN1, V), f2 = dot(iN2, V);
  bool border = iInfo.x > .5;
  bool sil = (f1 * f2 < 0.) && uGeomSil > .5;
  bool crease = dot(iN1, iN2) < uCreaseCos && (f1 > 0. || f2 > 0.);
  if (border) sil = (f1 > 0. || uGeomSil > .5);
  if (!(sil || crease || border)){ gl_Position = vec4(2., 2., 2., 1.); return; }

  mat4 vp = projectionMatrix * viewMatrix;
  vec4 ca = vp * vec4(a, 1.);
  vec4 cb = vp * vec4(b, 1.);
  vec2 half_ = uRes * .5;
  vec2 pa = ca.xy / ca.w * half_;
  vec2 pb = cb.xy / cb.w * half_;
  vec2 dir = pb - pa;
  float L = length(dir);
  dir = L > 1e-4 ? dir / L : vec2(1., 0.);
  vec2 perp = vec2(-dir.y, dir.x);

  float r = iInfo.y + uSeed * .618;
  float e0 = uOvershoot * (4. * uPxScale + L * .6) * hash11(r * 17.1);
  float e1 = uOvershoot * (4. * uPxScale + L * .6) * hash11(r * 29.3);
  float t = position.x;
  vec2 p = mix(pa - dir * e0, pb + dir * e1, t);
  float jit = uJitter * 2.5 * uPxScale;
  p += perp * (mix(hash11(r * 3.7), hash11(r * 5.3), t) - .5) * 2. * jit;

  float taper = mix(1., pow(max(sin(PI * t), 0.), .6), uTaper);
  float w = uGeomWidth * uPxScale * taper * mix(.75, 1.15, hash11(r * 9.1));
  p += perp * position.y * (w * .5 + 1.);

  float W = mix(ca.w, cb.w, t);
  float z = mix(ca.z / ca.w, cb.z / cb.w, t);
  vDepth = W;
  vSide = position.y * (w * .5 + 1.) / max(w * .5, .5);
  vAlong = t;
  gl_Position = vec4(p / half_ * W, z * W, W);
}
`;
export const edgeFrag = /* glsl */ `
precision highp float;
out vec4 fragColor;
in float vDepth;
in float vSide;
in float vAlong;
${DEPTH_TEST}
void main(){
  if (occluded(vDepth, .012)) discard;
  float a = 1. - smoothstep(.7, 1.2, abs(vSide));
  fragColor = vec4(0., a, 0., 0.);
}
`;

// ---------------------------------------------------------------------------
// Stroke particles (Meier 1996): instanced brush quads seeded on the surface.
// ---------------------------------------------------------------------------
export const particleVert = /* glsl */ `
in vec3 iPos;
in vec3 iNormal;
in vec3 iAlbedo;
in float iRand;
uniform vec2 uRes;
uniform float uPxScale, uPtSize, uPtScreen, uPtOrient, uPtCount, uSeed, uShadingOn;
uniform vec3 uLightDir;
out vec3 vColor;
out float vAlpha;
out vec2 vUv;
out float vDepth;
out float vRand;

${NOISE}
${SHADING}
${SHADOW}

void main(){
  vec3 n = normalize(iNormal);
  vec3 V = normalize(cameraPosition - iPos);
  if (float(gl_InstanceID) >= uPtCount || dot(n, V) < .02){ gl_Position = vec4(2., 2., 2., 1.); return; }

  float ndl = dot(n, uLightDir);
  float sh = sampleShadow(iPos, ndl);
  float light = lightTerm(ndl, sh);
  float tone = 1. - light;
  if (uShadingOn > .5){
    vColor = shadeColor(iAlbedo, light);
    vAlpha = .8;
  } else {
    vColor = vec3(.22, .22, .25);
    vAlpha = smoothstep(.08, .95, tone) * .9;
  }

  mat4 vp = projectionMatrix * viewMatrix;
  vec4 c = vp * vec4(iPos, 1.);
  vec2 half_ = uRes * .5;
  float r = iRand + floor(uSeed) * .37;
  vec2 sd;
  if (uPtOrient < .5){
    vec3 t3 = cross(n, vec3(0., 1., 0.));
    if (length(t3) < .2) t3 = cross(n, vec3(1., 0., 0.));
    t3 = normalize(t3);
    vec4 c2 = vp * vec4(iPos + t3 * .02, 1.);
    sd = c2.xy / c2.w * half_ - c.xy / c.w * half_;
    sd = length(sd) > 1e-5 ? normalize(sd) : vec2(1., 0.);
  } else {
    float a = .85 + (hash11(r * 7.) - .5) * .35;
    sd = vec2(cos(a), sin(a));
  }
  vec2 perp = vec2(-sd.y, sd.x);
  float lenPx;
  if (uPtScreen > .5) lenPx = uPtSize * 16. * uPxScale;
  else lenPx = uPtSize * .09 * projectionMatrix[1][1] * half_.y / c.w;
  lenPx *= mix(.7, 1.3, hash11(r * 13.));
  float widPx = lenPx * .3;
  vec2 jitter = (hash22(vec2(r, r * 1.7)) - .5) * lenPx * .25;
  vec2 off = sd * position.x * lenPx + perp * position.y * widPx + jitter;
  gl_Position = c + vec4(off / half_ * c.w, 0., 0.);
  vDepth = c.w;
  vUv = position.xy + .5;
  vRand = r;
}
`;
export const particleFrag = /* glsl */ `
precision highp float;
out vec4 fragColor;
in vec3 vColor;
in float vAlpha;
in vec2 vUv;
in float vDepth;
in float vRand;
${NOISE}
${DEPTH_TEST}
void main(){
  if (occluded(vDepth, .02)) discard;
  float along = vUv.x;
  float across = (vUv.y - .5) * 2.;
  float edge = 1. - smoothstep(.45, 1., abs(across) + (vnoise(vec2(along * 7., vRand * 50.)) - .5) * .5);
  float ends = smoothstep(0., .18, along) * smoothstep(1., .65, along);
  float streak = mix(.45, 1., vnoise(vec2(along * 2.5, across * 7. + vRand * 20.)));
  float a = clamp(edge * ends * streak * vAlpha, 0., 1.);
  fragColor = vec4(vColor * a, a);
}
`;

// ---------------------------------------------------------------------------
// Fullscreen
// ---------------------------------------------------------------------------
export const quadVert = /* glsl */ `
out vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

// Gradient pass for the image-space pencil method (Lu et al. 2012):
// computes the luminance image I of a plain lit render and its gradient magnitude.
export const gradFrag = /* glsl */ `
precision highp float;
out vec4 fragColor;
in vec2 vUv;
uniform sampler2D uG0, uG1, uG2;
uniform vec2 uRes;
uniform float uPxScale, uShadingOn;
${NOISE}
${SHADING}
float lum(vec2 uv){
  vec4 g1 = texture(uG1, uv);
  if (g1.a <= 0.) return .96;
  vec4 g2 = texture(uG2, uv);
  float light = lightTerm(g2.r, g2.g);
  vec3 c = uShadingOn > .5 ? shadeColor(texture(uG0, uv).rgb, light) : texture(uG0, uv).rgb * light;
  return dot(c, vec3(.299, .587, .114));
}
void main(){
  vec2 o = uPxScale / uRes;
  float tl = lum(vUv + o * vec2(-1, 1)), t = lum(vUv + o * vec2(0, 1)), tr = lum(vUv + o * vec2(1, 1));
  float l = lum(vUv + o * vec2(-1, 0)), c = lum(vUv), r = lum(vUv + o * vec2(1, 0));
  float bl = lum(vUv + o * vec2(-1, -1)), b = lum(vUv + o * vec2(0, -1)), br = lum(vUv + o * vec2(1, -1));
  float gx = (tr + 2. * r + br) - (tl + 2. * l + bl);
  float gy = (tl + 2. * t + tr) - (bl + 2. * b + br);
  fragColor = vec4(length(vec2(gx, gy)), c, 0., 1.);
}
`;

// ---------------------------------------------------------------------------
// Composite: every screen-space technique, gated by uniforms. Output goes to the canvas.
// ---------------------------------------------------------------------------
export const compositeFrag = /* glsl */ `
precision highp float;
out vec4 fragColor;
in vec2 vUv;
uniform sampler2D uG0, uG1, uG2, uLines, uStrokes, uGrad;
uniform vec2 uRes;
uniform float uPxScale, uTime, uSeed;
uniform vec3 uPaper, uGraphite, uLineColor;
uniform float uShadingOn;
uniform float uHull, uSobel, uGeom, uSHatch, uOHatch, uLu, uParticles, uGrain, uWobble, uVignette;
uniform float uSobelWidth, uSobelDepth, uSobelNormal, uSobelId;
uniform float uShSpacing, uShAngle, uShAnchor;
uniform mat3 uAnchor;
uniform float uLuLen, uLuStrength, uLuTone;
uniform float uGrainScale, uGrainStrength;
uniform float uWobbleAmp, uWobbleFreq;
uniform float uVigRadius, uVigRough;
uniform float uUnderFill, uLineOpacity, uHatchOpacity;
uniform int uDebug;

${NOISE}
${SHADING}
${HATCH}

vec2 wobbleOffset(vec2 px){
  vec2 p = px / (uPxScale * 55. / uWobbleFreq) + uSeed * vec2(17.31, 9.17);
  vec2 w = vec2(vnoise(p), vnoise(p + 31.7)) - .5;
  w += (vec2(vnoise(p * 3.1 + 5.), vnoise(p * 3.1 + 11.)) - .5) * .45;
  return w * 2. * uWobbleAmp * uPxScale;
}

float paperGrain(vec2 px){
  vec2 p = px / (uPxScale * uGrainScale);
  float g = vnoise(p * .85) * .45 + vnoise(p * 2.3 + 3.) * .3 + vnoise(p * .22 + 9.) * .25;
  float fiber = vnoise(vec2(p.x * .07, p.y * 1.3) + 5.);
  return clamp((g * .85 + fiber * .15 - .5) * 1.6 + .5, 0., 1.);
}

// Pigment only lands on the peaks of the paper tooth; more pressure reaches the valleys.
float deposit(float h, float pressure){
  return smoothstep(1. - pressure - .16, 1. - pressure + .16, h);
}

float depthAt(vec2 uv){ float d = texture(uG1, uv).a; return d <= 0. ? 1e3 : d; }

float sobelEdge(vec2 uv){
  vec2 o = uSobelWidth * uPxScale / uRes;
  float dc = depthAt(uv);
  float d[9]; vec3 n[9]; float id[9];
  int k = 0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec2 suv = uv + vec2(float(x), float(y)) * o;
    vec4 g1 = texture(uG1, suv);
    d[k] = (g1.a <= 0. ? 1e3 : g1.a) / dc;
    n[k] = g1.a <= 0. ? vec3(0.) : g1.xyz;
    id[k] = texture(uG0, suv).a;
    k++;
  }
  float gx = (d[2] + 2. * d[5] + d[8]) - (d[0] + 2. * d[3] + d[6]);
  float gy = (d[6] + 2. * d[7] + d[8]) - (d[0] + 2. * d[1] + d[2]);
  float ed = smoothstep(uSobelDepth, uSobelDepth * 1.8, length(vec2(gx, gy)));
  vec3 nx = (n[2] + 2. * n[5] + n[8]) - (n[0] + 2. * n[3] + n[6]);
  vec3 ny = (n[6] + 2. * n[7] + n[8]) - (n[0] + 2. * n[1] + n[2]);
  float en = smoothstep(uSobelNormal, uSobelNormal * 1.6, sqrt(dot(nx, nx) + dot(ny, ny)) * .25);
  float ei = 0.;
  if (uSobelId > .5){
    for (int i = 0; i < 9; i++) ei = max(ei, step(.5 / 255., abs(id[i] - id[4])));
  }
  return max(ed, max(en, ei));
}

// Simplified Lu et al. 2012: convolve the gradient map with line kernels in 8 directions
// and keep the strongest response, so lines extend along their own direction.
float luStroke(vec2 uv){
  float best = 0.;
  for (int k = 0; k < 8; k++){
    float a = float(k) * PI / 8.;
    vec2 dir = vec2(cos(a), sin(a)) * uPxScale * (uLuLen / 8.) / uRes;
    float s = 0.;
    for (int t = -8; t <= 8; t++) s += texture(uGrad, uv + dir * float(t)).r;
    best = max(best, s / 17.);
  }
  return best;
}
float pencilTexture(vec2 px){
  vec2 p = px / uPxScale;
  float c = cos(.75), s = sin(.75);
  vec2 r = mat2(c, -s, s, c) * p;
  float h = vnoise(r * vec2(.035, .9)) * .55 + vnoise(r * vec2(.08, 1.9) + 4.) * .3 + vnoise(p * .6) * .15;
  return clamp(.35 + .85 * h, .05, 1.);
}

vec3 rgb2yuv(vec3 c){ return vec3(dot(c, vec3(.299, .587, .114)), dot(c, vec3(-.14713, -.28886, .436)), dot(c, vec3(.615, -.51499, -.10001))); }
vec3 yuv2rgb(vec3 c){ return vec3(c.x + 1.13983 * c.z, c.x - .39465 * c.y - .58060 * c.z, c.x + 2.03211 * c.y); }

void main(){
  vec2 px = vUv * uRes;
  vec2 wob = uWobble > .5 ? wobbleOffset(px) : vec2(0.);
  vec2 uv = (px + wob) / uRes;

  vec4 g0 = texture(uG0, uv);
  vec4 g1 = texture(uG1, uv);
  vec4 g2 = texture(uG2, uv);
  bool bg = g1.a <= 0.;

  float grain = uGrain > .5 ? paperGrain(px) : .5;
  vec3 paper = uPaper;
  if (uGrain > .5) paper *= mix(1., .9 + .1 * grain, uGrainStrength);

  float light = lightTerm(g2.r, g2.g);
  float tone = bg ? 0. : 1. - light;
  vec3 albedo = g0.rgb;
  vec3 shade = shadeColor(albedo, light);
  vec3 pigment = paletteQ(clamp(albedo * .62, 0., 1.));

  bool hatching = uSHatch > .5 || uOHatch > .5;
  bool strokes = uParticles > .5;
  float grainK = uGrain > .5 ? uGrainStrength : 0.;

  vec3 col = paper;

  // ---- fill layer ----
  float fillCov = 0.;
  if (!bg && uShadingOn > .5 && uLu < .5){
    fillCov = (hatching || strokes) ? uUnderFill : 1.;
    if (grainK > 0.) fillCov *= mix(1., deposit(grain, .45 + .55 * fillCov * (.35 + .65 * tone)), grainK);
    col *= mix(vec3(1.), shade, fillCov);
  }

  // ---- image-space pencil (Lu et al.) ----
  float luS = 0., luT = 1.;
  if (uLu > .5){
    luS = clamp(luStroke(uv) * uLuStrength * 1.6, 0., 1.);
    float I = texture(uGrad, uv).g;
    if (uLuTone > .5){
      float J = clamp(.22 + .78 * I, .02, 1.);
      float H = pencilTexture(px);
      float beta = log(J) / log(.62);
      luT = pow(H, beta);
    } else {
      luT = 1.;
    }
    float R = (1. - luS) * luT;
    if (grainK > 0.) R = mix(R, 1. - (1. - R) * deposit(grain, .5 + .5 * (1. - R)), grainK);
    if (uShadingOn > .5 && !bg){
      vec3 yuv = rgb2yuv(shade);
      col = paper * clamp(yuv2rgb(vec3(R * mix(1., yuv.x / max(I, .05), .35) * .98, yuv.yz * 1.1)), 0., 1.);
    } else {
      col = paper * R;
    }
  }

  // ---- hatching (screen-space and/or object-space TAM) ----
  float hInk = 0.;
  if (!bg && hatching){
    if (uSHatch > .5){
      vec2 q = px;
      if (uShAnchor > .5){
        vec2 h = uRes * .5;
        vec2 nq = (px - h) / h.y;
        q = (uAnchor * vec3(nq, 1.)).xy * h.y + h;
      }
      float aa = .9 / uShSpacing;
      hInk = max(hInk, hatchInk(q / (uShSpacing * uPxScale), tone, floor(uSeed), aa, radians(uShAngle)));
    }
    if (uOHatch > .5) hInk = max(hInk, g2.b);
    if (grainK > 0.) hInk *= mix(1., deposit(grain, .35 + .65 * hInk), grainK);
    vec3 hc = uShadingOn > .5 ? pigment : uGraphite;
    col *= mix(vec3(1.), hc, clamp(hInk * uHatchOpacity, 0., 1.));
  }

  // ---- stroke particles ----
  vec4 st = texture(uStrokes, uv);
  if (strokes && st.a > 0.){
    vec3 sc = st.rgb / max(st.a, 1e-4);
    float a = st.a;
    if (grainK > 0.) a *= mix(1., deposit(grain, .3 + .7 * a), grainK);
    col *= mix(vec3(1.), sc, a);
  }

  // ---- lines ----
  vec4 ln = texture(uLines, uv);
  float sob = uSobel > .5 ? sobelEdge(uv) : 0.;
  float ink = max(max(ln.r * uHull, ln.g * uGeom), sob);
  if (grainK > 0.) ink *= mix(1., deposit(grain, .35 + .6 * ink), grainK * .85);
  col = mix(col, uLineColor, clamp(ink * uLineOpacity, 0., 1.));

  // ---- unfinished vignette ----
  float vmask = 1.;
  if (uVignette > .5){
    vec2 h = uRes * .5;
    vec2 q = (px - h) / h.y;
    float r = length(q * vec2(.72, 1.));
    float nz = fbm(px / (uPxScale * 70.)) - .5;
    vmask = 1. - smoothstep(uVigRadius - .22, uVigRadius + .02, r + nz * uVigRough);
    if (uGrain > .5) vmask = smoothstep(grain - .25, grain + .25, vmask);
    col = mix(paper, col, vmask);
  }

  // ---- debug views ----
  if (uDebug == 1) col = bg ? vec3(.1) : albedo;
  else if (uDebug == 2) col = bg ? vec3(.1) : g1.xyz * .5 + .5;
  else if (uDebug == 3) col = bg ? vec3(1.) : vec3(clamp(g1.a / 12., 0., 1.));
  else if (uDebug == 4) col = bg ? vec3(.1) : vec3(g2.r * .5 + .5);
  else if (uDebug == 5) col = bg ? vec3(.1) : vec3(g2.g);
  else if (uDebug == 6) col = vec3(1. - tone);
  else if (uDebug == 7) col = bg ? vec3(0.) : vec3(hash11(g0.a * 255. + 1.), hash11(g0.a * 255. + 7.), hash11(g0.a * 255. + 13.));
  else if (uDebug == 8) col = vec3(1. - sobelEdge(uv));
  else if (uDebug == 9) col = vec3(1.) - vec3(0., ln.r, ln.r) - vec3(ln.g, 0., ln.g) * .9;
  else if (uDebug == 10) col = mix(vec3(1.), st.rgb / max(st.a, 1e-4), st.a);
  else if (uDebug == 11) col = vec3(1. - clamp(texture(uGrad, uv).r * 2., 0., 1.));
  else if (uDebug == 12) col = vec3(1. - luS);
  else if (uDebug == 13) col = vec3(luT);
  else if (uDebug == 14) col = vec3(uGrain > .5 ? grain : paperGrain(px));
  else if (uDebug == 15) { vec2 w = wobbleOffset(px) / (uWobbleAmp * uPxScale + 1e-4); col = vec3(.5 + .5 * w, .6); }
  else if (uDebug == 16) col = vec3(1. - hInk);
  else if (uDebug == 17) col = vec3(vmask);

  fragColor = vec4(col, 1.);
}
`;
