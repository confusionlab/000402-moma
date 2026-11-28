// Shared GLSL chunks. Everything is written as GLSL ES 3.00 (three.js GLSL3 mode).
// Colors are treated as display-referred sRGB values throughout — this is a
// stylization demo, not a physically based renderer.

export const NOISE = /* glsl */ `
#define PI 3.14159265359
float hash11(float p){ p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x),
             mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s / .9375; }
`;

// Light term + shading. Shared by the G-buffer, composite and particle shaders so that
// every technique sees the same tone.
export const SHADING = /* glsl */ `
uniform float uToon, uToonBands, uToonSoft, uAmbient;
uniform float uGooch, uGoochA, uGoochB, uGoochK;
uniform vec3 uCool, uWarm;
uniform float uPalette;
uniform int uPaletteSize;
uniform vec3 uPaletteRGB[36];
uniform vec3 uPaletteLab[36];

float lightTerm(float ndl, float shadow){
  float lit = max(ndl, 0.) * shadow;
  if (uToon > .5) {
    float b = max(uToonBands - 1., 1.);
    float x = lit * b;
    float s = max(uToonSoft * b, 1e-3);
    lit = (floor(x) + smoothstep(.5 - s, .5 + s, fract(x))) / b;
  }
  return uAmbient + (1. - uAmbient) * lit;
}

vec3 srgbToLinear(vec3 c){ return pow(max(c, 0.), vec3(2.2)); }
vec3 toOklab(vec3 c){
  c = srgbToLinear(c);
  float l = .4122214708 * c.r + .5363325363 * c.g + .0514459929 * c.b;
  float m = .2119034982 * c.r + .6806995451 * c.g + .1073969566 * c.b;
  float s = .0883024619 * c.r + .2817188376 * c.g + .6299787005 * c.b;
  l = pow(l, 1. / 3.); m = pow(m, 1. / 3.); s = pow(s, 1. / 3.);
  return vec3(.2104542553 * l + .7936177850 * m - .0040720468 * s,
              1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
              .0259040371 * l + .7827717662 * m - .8086757660 * s);
}
vec3 paletteQ(vec3 c){
  if (uPalette < .5) return c;
  vec3 lab = toOklab(c);
  float best = 1e9; vec3 bc = c;
  for (int i = 0; i < 36; i++){
    if (i >= uPaletteSize) break;
    vec3 d = lab - uPaletteLab[i];
    float dd = dot(d, d);
    if (dd < best){ best = dd; bc = uPaletteRGB[i]; }
  }
  return bc;
}

// Final lit colour for a surface. Gooch replaces the lambert multiply with a
// warm-to-cool ramp.
vec3 shadeColor(vec3 albedo, float light){
  vec3 c;
  if (uGooch > .5){
    vec3 kc = uCool * uGoochK + albedo * uGoochA;
    vec3 kw = uWarm * uGoochK + albedo * uGoochB;
    c = mix(kc, kw, light);
  } else {
    c = albedo * light;
  }
  return paletteQ(clamp(c, 0., 1.));
}
`;

export const SHADOW = /* glsl */ `
uniform sampler2D uShadowMap;
uniform mat4 uShadowMatrix;
uniform vec2 uShadowTexel;
float sampleShadow(vec3 wp, float ndl){
  vec4 sc = uShadowMatrix * vec4(wp, 1.);
  vec3 p = sc.xyz / sc.w * .5 + .5;
  if (p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1. || p.z > 1.) return 1.;
  float bias = .0015 + .004 * (1. - clamp(ndl, 0., 1.));
  float s = 0.;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++){
    float d = texture(uShadowMap, p.xy + vec2(float(x), float(y)) * uShadowTexel * 1.5).r;
    s += (p.z - bias > d) ? 0. : 1.;
  }
  return s / 9.;
}
`;

// Threshold-based tonal art map. The pattern lives in "row units": one hatching row
// per unit. More layers (different angles) switch on as tone darkens, and stroke width grows
// inside each layer. That's the "fine tone control" variant of TAMs (Webb et al. 2002).
export const HATCH = /* glsl */ `
float strokeLayer(vec2 p, float ang, float tone, float t0, float seed, float aa){
  vec2 d = vec2(cos(ang), sin(ang));
  vec2 nrm = vec2(-d.y, d.x);
  float v = dot(p, nrm);
  float u = dot(p, d);
  float row = floor(v);
  float rh = hash11(row * 1.731 + seed * 13.17);
  float segLen = 5. + 5. * rh;
  float su = u / segLen + rh * 11.;
  float seg = floor(su);
  float fu = fract(su);
  float sh = hash21(vec2(row, seg) + seed * 7.3);
  float fv = fract(v) - .5 + (sh - .5) * .3 + (fu - .5) * (hash11(sh * 91.) - .5) * .35;
  float k = clamp((tone - t0) / (1. - t0), 0., 1.);
  float w = mix(.07, .44, k);
  float present = step(sh, .35 + 1.3 * k);
  float ends = smoothstep(0., .08, fu) * smoothstep(1., .82, fu);
  float pressure = mix(.6, 1., hash11(sh * 37. + 3.));
  float line = 1. - smoothstep(w - aa, w + aa, abs(fv));
  return line * ends * present * pressure * smoothstep(t0, t0 + .06, tone);
}
float hatchInk(vec2 p, float tone, float seed, float aa, float ang){
  float a = strokeLayer(p, ang, tone, .10, seed, aa);
  float b = strokeLayer(p, ang - 1.05, tone, .40, seed + 1., aa);
  float c = strokeLayer(p * 1.3, ang + .5, tone, .68, seed + 2., aa * 1.3);
  return max(a, max(b, c));
}
`;
