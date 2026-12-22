// The projects as planets around the Moon. Everything about a planet comes from its project's data
// (id, colour, featured, order): nothing here is written for one project in particular.
//
// The system lives in a group that sits on the Moon and is scaled by its radius, so orbits are
// measured in Moon radii. Planets share their geometry and one shader program; each has its own
// uniforms. Their light is the same as the Moon's: the sun of the eclipse, plus the fixed key light
// that models the Moon's relief, and the Moon casts its shadow on them.
import {
  AdditiveBlending,
  BackSide,
  ClampToEdgeWrapping,
  Color,
  DataTexture,
  DoubleSide,
  Group,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  NoColorSpace,
  Mesh,
  Object3D,
  Ray,
  RepeatWrapping,
  RingGeometry,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Texture,
  Sphere,
  Vector2,
  Vector3,
  Vector4,
  type PerspectiveCamera,
} from 'three';
import gsap from 'gsap';

export interface PlanetDef {
  id: string;
  accent: string;
  featured: boolean;
  /** Position in the list of projects: 0 is the most important. */
  rank: number;
  /** The planet's designed look, from the project's data. Without one, a surface is picked by rank. */
  look?: Look;
  /** Second colour of the look (cracks, gold, aurora…). */
  accent2?: string;
  size?: 'medium' | 'medium-large';
  /** The project has a texture set in /textures/planets/<id>_<map>.png. */
  textures?: boolean;
}

export type Look = 'tech' | 'organic' | 'network' | 'celestial' | 'loop';

/** Everything that makes one planet look like itself. Each part is optional where it says so. */
interface LookConfig {
  /** Drawn surface used when there is no texture set (and while it loads), and the look's own features. */
  type: number;
  /** Second colour: light in the cracks, gold, aurora… */
  second: string;
  /** Halo outside the disc: strength, and how much it takes the second colour. */
  air: number;
  airMix: number;
  /** With a texture set. relief: large-scale slopes from the height map; fine: the normal map's detail;
   *  displace: how far the height map lifts the ground (in planet radii); emit: how much the
   *  emissive mask does (its role differs per planet); albedo: the share of the albedo map in the
   *  colour; saturation: of that map's colour; polish: how shiny the smoothest ground gets. */
  surface: { relief: number; fine: number; displace: number; emit: number; albedo: number; saturation: number; polish: number };
  /** A ring: inner and outer radius (planet radii), how bright its thread of light is (0: a banded
   *  ring) and how much of that thread is lit, 0..1. */
  ring?: { inner: number; outer: number; glow: number; arc?: number };
  /** Small moons evenly spread along the ring. */
  moons?: number;
  /** A cloud layer just above the ground, drawn from the colour map's alpha. */
  clouds?: { color: string };
  /** The light of the surface beats like a pulse: how much of it, 0..1. */
  pulse?: number;
  /** What happens on the planet when the visitor comes close. storm: lightning. beat: a wave with every
   *  heartbeat. align: its moons line up. dawn: night, then day breaks. votes: its lights go on one by one. */
  event?: 'storm' | 'beat' | 'align' | 'dawn' | 'votes';
  /** Where the look centres its main feature (Cielith's vortex), in the planet's own space. */
  pole?: [number, number, number];
}

const LOOKS: Record<Look, LookConfig> = {
  // Booost: ice plates over a bright sea, its light beating at a resting heart rate. The ring is an
  // activity ring, most of the way round.
  tech: {
    type: 3, second: '#8fd4ff', air: 0.75, airMix: 0.6,
    surface: { relief: 5, fine: 0.9, displace: 0.025, emit: 0.9, albedo: 0.3, saturation: 0.12, polish: 0.6 },
    ring: { inner: 1.42, outer: 1.62, glow: 1, arc: 0.78 },
    pulse: 0.45,
    event: 'beat',
  },
  // Mercadito (slug aceituna): olive country, fields and ochre ranges, a green sea and real weather.
  organic: {
    type: 4, second: '#c9a23a', air: 0.7, airMix: 0.0,
    surface: { relief: 8, fine: 0.8, displace: 0.04, emit: 0.18, albedo: 0.4, saturation: 0.9, polish: 0.12 },
    clouds: { color: '#f6f4ee' },
    event: 'dawn',
  },
  // Votify: a violet world at night, every light a vote, gathered in cities.
  network: {
    type: 5, second: '#ff4fd0', air: 1.1, airMix: 0.25,
    surface: { relief: 3, fine: 0.4, displace: 0.015, emit: 1, albedo: 0.25, saturation: 0.9, polish: 0.7 },
    event: 'votes',
  },
  // Cielith: a night-blue giant with a great storm, an aurora round its pole and wide rings.
  celestial: {
    type: 6, second: '#b9a6ff', air: 0.8, airMix: 0.6,
    surface: { relief: 2, fine: 0.3, displace: 0.01, emit: 0.3, albedo: 0.3, saturation: 1, polish: 0.25 },
    ring: { inner: 1.38, outer: 2.15, glow: 0 },
    pole: [0.3, 0.9, 0.3],
    event: 'storm',
  },
  // Ciclo: a world built level on level, with six moons on one loop: the six agents of /ciclo.
  loop: {
    type: 5, second: '#b8ffe6', air: 0.8, airMix: 0.2,
    surface: { relief: 3, fine: 0.4, displace: 0.015, emit: 1, albedo: 0.25, saturation: 0.9, polish: 0.7 },
    ring: { inner: 1.46, outer: 1.62, glow: 0.6 },
    moons: 6,
    clouds: { color: '#dffbef' },
    event: 'align',
  },
};

/** Where a planet is on screen, in CSS pixels. */
export interface PlanetSpot {
  id: string;
  x: number;
  y: number;
  /** Radius on screen. */
  r: number;
  /** 0 hidden … 1 fully there (entrance). */
  presence: number;
  /** Hidden behind the Moon. */
  behind: boolean;
}

const BODY_VERT = /* glsl */ `
uniform float uMaps;
uniform sampler2D uDataMap;
uniform vec4 uSurface2;
varying vec3 vP;
varying vec3 vView;
varying vec3 vX;
varying vec3 vY;
varying vec3 vZ;
varying vec2 vUv;
void main() {
  vP = position;
  vUv = uv;
  vec3 pos = position;
  if (uMaps > 0.5 && uSurface2.z > 0.0) {
    // The height map lifts the ground a little, so the edge of the planet is not a perfect circle.
    // Both sides of the 180th meridian get the same height (the maps do not tile), and the poles,
    // where many vertices meet at one point, stay put.
    float h = 0.5 * (textureLod(uDataMap, uv, 1.0).r + textureLod(uDataMap, vec2(1.0 - uv.x, uv.y), 1.0).r);
    float d = min(uv.x, 1.0 - uv.x);
    float hs = mix(h, textureLod(uDataMap, uv, 1.0).r, smoothstep(0.0, 0.03, d));
    pos *= 1.0 + uSurface2.z * (hs - 0.5) * smoothstep(0.95, 0.78, abs(normalize(position).y));
  }
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  vView = mv.xyz;
  // The body's axes in view space, to turn the bumped normal into view space in the fragment shader.
  vX = normalMatrix * vec3(1.0, 0.0, 0.0);
  vY = normalMatrix * vec3(0.0, 1.0, 0.0);
  vZ = normalMatrix * vec3(0.0, 0.0, 1.0);
  gl_Position = projectionMatrix * mv;
}`;

// Surfaces. Four are designed looks a project can ask for (tech, organic, network, celestial);
// three generic ones (cratered rock, banded gas, ice with clouds) serve any other project.
const BODY_FRAG = /* glsl */ `
uniform vec3 uDark;
uniform vec3 uBase;
uniform vec3 uLight;
uniform float uType;
uniform float uSeed;
uniform float uHover;
uniform float uDim;
uniform float uLit;     // 0 a world in the dark, 1 all its light
uniform float uOctaves;
uniform vec3 uSun;
uniform vec3 uKey;
uniform vec4 uMoon;
uniform vec3 uSecond;
uniform vec3 uAir;
uniform vec3 uNodes[10];
uniform vec3 uPole;
uniform float uTime;
// The project's own texture set (equirectangular): colour, normal, height, roughness, light.
uniform float uMaps;
uniform sampler2D uAlbedoMap;  // colour, sRGB (decoded to linear by the GPU)
uniform sampler2D uNormalMap;  // tangent-space normal, data
uniform sampler2D uDataMap;    // R height, G roughness, B emissive mask, data
uniform vec4 uSurface;  // relief, fine, emit, -
uniform vec4 uSurface2; // saturation, polish, displace, albedo share
uniform float uPulse;      // how much the surface's light beats
uniform float uStorm;      // lightning, 0..1
uniform float uWave;       // a wave across the ground with every beat, 0..1
uniform float uVotes;      // the share of its lights that are on, 0..1
uniform float uCloudTurn;  // how far the clouds have turned against the ground, in turns
uniform float uCloudy;     // 1 when the colour map's alpha holds clouds
uniform vec4 uCentre;      // the planet in view space: centre, radius
uniform vec4 uRingPlane;   // the ring in view space: its normal; w: 1 when it casts a shadow
uniform vec2 uRingSpan;    // its inner and outer radius, in planet radii
varying vec3 vP;
varying vec3 vView;
varying vec3 vX;
varying vec3 vY;
varying vec3 vZ;
varying vec2 vUv;

// Map coordinates, worked out per pixel from the point on the sphere. The mesh's own UVs are
// interpolated across the triangles that meet at the poles, which shows as wedges there.
// Derivatives come from whichever of two longitude cuts is smooth here, so the 180th meridian
// gets no seam line.
vec2 suv;
vec2 sdx;
vec2 sdy;
void mapCoords(vec3 p) {
  float u = atan(p.z, -p.x) / 6.2832;
  suv = vec2(fract(u), 1.0 - acos(clamp(p.y, -1.0, 1.0)) / 3.1416);
  float u2 = fract(u + 0.5);
  bool wrap = fwidth(suv.x) > fwidth(u2);
  sdx = vec2(wrap ? dFdx(u2) : dFdx(suv.x), dFdx(suv.y));
  sdy = vec2(wrap ? dFdy(u2) : dFdy(suv.x), dFdy(suv.y));
}
// The maps do not tile across the 180th meridian: close to it, both sides are blended.
vec4 texAt(sampler2D m, vec2 uv) {
  vec4 c = textureGrad(m, uv, sdx, sdy);
  float d = min(uv.x, 1.0 - uv.x);
  if (d < 0.03) c = mix(textureGrad(m, vec2(1.0 - uv.x, uv.y), sdx, sdy), c, 0.5 + 0.5 * smoothstep(0.0, 0.03, d));
  return c;
}
vec4 tex(sampler2D m) { return texAt(m, suv); }

void main() {
  // Only the project's own maps, no procedural surface: the drawn worlds that used to sit under the
  // maps (noise, cells, vortex, network) were far too heavy for modest GPUs.
  vec3 p = normalize(vP);
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), p) + 1e-4);
  vec3 B = cross(p, T);
  vec3 nObj = p;
  // Until the maps are in: a plain shading in the planet's colours.
  vec3 albedo = mix(uDark, uBase, 0.55 + 0.35 * p.y);
  vec3 emit = vec3(0.0);
  float gloss = 0.25 * uSurface2.y;
  float shine = 36.0;

  if (uMaps > 0.5) {
    // The maps hold the whole look, baked offline from the planet's former live surface
    // (tools/bake_planets.cjs): colour; normal (x east, y south) with roughness in alpha; the light
    // the surface gives off (encoded: half, gamma 2.2) with gloss in alpha.
    mapCoords(p);
    // Near the poles an equirectangular map fans out into rays: there the maps give their average.
    float poleFade = smoothstep(0.93, 0.995, abs(p.y));
    vec4 nr = tex(uNormalMap);
    vec3 nm = nr.xyz * 2.0 - 1.0;
    nObj = normalize(mix(T * nm.x - B * nm.y + p * nm.z, p, poleFade));
    albedo = mix(tex(uAlbedoMap).rgb, textureLod(uAlbedoMap, suv, 10.0).rgb, poleFade);
    vec4 ed = tex(uDataMap);
    emit = pow(ed.rgb, vec3(2.2)) * 2.0 * (1.0 - poleFade);
    gloss = ed.a;
    shine = mix(90.0, 10.0, nr.a);
    if (uPulse > 0.0) {
      // Two beats close together, then a rest.
      float t = fract(uTime * 0.95);
      float beat = exp(-pow((t - 0.12) / 0.06, 2.0)) + 0.6 * exp(-pow((t - 0.36) / 0.08, 2.0));
      emit *= 1.0 - uPulse * 0.5 + uPulse * beat;
    }
    if (uCloudy > 0.5) {
      // The clouds' shadow: what stands between this point and the key light, a little towards it.
      float du = dot(uKey, vX * T.x + vY * T.y + vZ * T.z) / max(length(p.xz), 0.2) / 6.2832;
      float dv = dot(uKey, vX * B.x + vY * B.y + vZ * B.z) / 3.1416;
      vec2 at = vec2(fract(suv.x - uCloudTurn + du * 0.05), clamp(suv.y + dv * 0.05, 0.0, 1.0));
      albedo *= 1.0 - 0.55 * textureLod(uAlbedoMap, at, 1.5).a * (1.0 - poleFade);
    }
  }
  vec3 n = normalize(vX * nObj.x + vY * nObj.y + vZ * nObj.z);
  vec3 n0 = normalize(vX * p.x + vY * p.y + vZ * p.z);
  if (uVotes < 1.0) {
    // Every small patch of ground has its turn; its light flares as it goes on.
    float turn = fract(sin(dot(floor(suv * vec2(110.0, 55.0)), vec2(12.9898, 78.233))) * 43758.5453);
    float since = uVotes * 1.05 - turn;
    emit *= smoothstep(0.0, 0.02, since) * (1.0 + 3.0 * exp(-max(since, 0.0) * 22.0));
  }
  if (uStorm > 0.0) {
    // Lightning on the side in view: two strikes at a time, each in its own place, gone at once.
    // Keep them under three flashes a second in all: more can harm people with photosensitive epilepsy.
    for (int i = 0; i < 2; i++) {
      float clock = uTime * 0.9 + float(i) * 0.47;
      float f = fract(clock);
      vec3 h = fract(sin(floor(clock) * vec3(12.9, 78.2, 37.7) + float(i) * 5.3) * 43758.5);
      vec3 q = n0 - normalize(vec3((h.x - 0.5) * 1.5, (h.y - 0.5) * 1.3, 0.8));
      float glow = exp(-dot(q, q) * 9.0) * (0.35 + 3.2 * albedo.b);
      float s = q.y + 0.35 * q.x;
      float bolt = exp(-abs(q.x + 0.05 * sin(s * 31.0 + h.z * 9.0) + 0.022 * sin(s * 83.0 + h.x * 9.0)) * 60.0) * smoothstep(0.5, 0.05, abs(s));
      emit += vec3(0.62, 0.72, 1.3) * (glow + 4.0 * bolt) * exp(-f * 5.0) * step(0.2, h.z) * uStorm;
    }
    // Under the storm the clouds are darker, so every flash tells.
    albedo *= 1.0 - 0.5 * uStorm;
  }
  if (uWave > 0.0) {
    float t = fract(uTime * 0.95) - 0.1;
    float front = (acos(clamp(dot(n0, normalize(vec3(-0.25, 0.15, 1.0))), -1.0, 1.0)) - t * 2.3) / 0.075;
    if (t > 0.0) emit += vec3(0.3, 0.68, 1.25) * exp(-front * front) * (1.0 - t) * uWave;
  }

  // The sun of the eclipse, hidden where the Moon stands between it and this point.
  vec3 oc = uMoon.xyz - vView;
  float tca = dot(oc, uSun);
  float miss = dot(oc, oc) - tca * tca;
  float r2 = uMoon.w * uMoon.w;
  float shadow = tca > 0.0 ? smoothstep(r2 * 0.75, r2 * 1.3, miss) : 1.0;
  float sun = max(dot(n, uSun), 0.0) * shadow;
  // The key light that also models the Moon's relief keeps every planet readable during the eclipse.
  float key = max(dot(n, uKey), 0.0);
  if (uRingPlane.w > 0.5) {
    // The ring's shadow across the globe.
    vec3 q = (vView - uCentre.xyz) / uCentre.w;
    float t = -dot(q, uRingPlane.xyz) / dot(uKey, uRingPlane.xyz);
    float across = (length(q + uKey * t) - uRingSpan.x) / (uRingSpan.y - uRingSpan.x);
    if (t > 0.0) key *= 1.0 - 0.6 * smoothstep(0.0, 0.08, across) * smoothstep(1.0, 0.9, across);
  }
  vec3 col = albedo * (0.045 + 0.95 * key + 0.85 * sun);
  vec3 V = normalize(-vView);
  // Polished faces catch the key light: sharp and bright where the ground is smooth, broad and dim
  // where it is rough.
  col += mix(vec3(1.0), uLight, 0.5) * gloss * pow(max(dot(n, normalize(uKey + V)), 0.0), shine) * (shine + 8.0) / 60.0 * (0.4 + 0.6 * key);
  // Its own light shows best on the night side.
  col += emit * mix(1.0, 0.6, clamp(key + sun, 0.0, 1.0));

  // Night, and a dawn that comes round from the side of the key light.
  col *= mix(0.006, 1.0, smoothstep(1.2 - 2.6 * uLit, 1.6 - 2.6 * uLit, dot(n0, uKey)));

  // A thin atmosphere: light caught at the edge, strongest towards the sun.
  float fres = pow(1.0 - max(dot(n0, V), 0.0), 3.0);
  float toward = 0.3 + 0.7 * max(dot(n0, uSun) + 0.35, 0.0);
  col += uAir * fres * toward * (0.55 + 0.6 * uHover) * mix(0.45, 1.0, uLit);

  col *= (1.0 + 0.35 * uHover) * mix(1.0, 0.32, uDim);
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= (1.0 - exp(-L * 1.8)) / max(L, 1e-4);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

// The glow of the atmosphere outside the disc: the back of a slightly larger sphere.
const AIR_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vView;
void main() {
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const AIR_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uSun;
uniform float uStrength;
uniform float uLit;
varying vec3 vN;
varying vec3 vView;
void main() {
  vec3 V = normalize(-vView);
  // 0 at the outer edge of the shell, ~0.55 where it meets the planet's edge.
  float x = clamp(-dot(normalize(vN), V), 0.0, 1.0);
  float glow = pow(smoothstep(0.0, 0.55, x), 2.2);
  vec2 s = uSun.xy;
  float side = length(s) > 0.05 ? 0.35 + 0.65 * max(dot(normalize(-vN.xy + 1e-5), normalize(s)), 0.0) : 0.7;
  // Additive: the alpha carries the light, so the canvas stays clear around the planet.
  gl_FragColor = vec4(uColor, glow * side * uStrength * mix(0.35, 1.0, uLit));
  #include <colorspace_fragment>
}`;

// A cloud layer just above the ground: its own sphere, so it sits apart from the surface and turns
// a little faster than it. The cover is painted in the alpha of the planet's colour map.
const CLOUD_VERT = /* glsl */ `
varying vec3 vP;
varying vec3 vN;
varying vec3 vView;
void main() {
  vP = position;
  vN = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const CLOUD_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform sampler2D uMap;
uniform float uDim;
uniform float uLit;
uniform vec3 uSun;
uniform vec3 uKey;
varying vec3 vP;
varying vec3 vN;
varying vec3 vView;
void main() {
  vec3 p = normalize(vP);
  // Two longitude cuts, as on the ground: the derivatives come from whichever is smooth here.
  float u = atan(p.z, -p.x) / 6.2832;
  vec2 uv = vec2(fract(u), 1.0 - acos(clamp(p.y, -1.0, 1.0)) / 3.1416);
  float u2 = fract(u + 0.5);
  float du = fwidth(uv.x) > fwidth(u2) ? dFdx(u2) : dFdx(uv.x);
  float dv = fwidth(uv.x) > fwidth(u2) ? dFdy(u2) : dFdy(uv.x);
  float a = textureGrad(uMap, uv, vec2(du, dFdx(uv.y)), vec2(dv, dFdy(uv.y))).a * mix(1.0, 0.4, uDim);
  a *= 1.0 - smoothstep(0.93, 0.995, abs(p.y));
  if (a < 0.01) discard;
  vec3 n = normalize(vN);
  float light = 0.05 + 0.85 * max(dot(n, uKey), 0.0) + 0.5 * max(dot(n, uSun), 0.0);
  light *= mix(0.01, 1.0, smoothstep(1.2 - 2.6 * uLit, 1.6 - 2.6 * uLit, dot(n, uKey)));
  // Thinner towards the limb, where the eye looks through less of the layer.
  a *= smoothstep(0.0, 0.35, dot(n, normalize(-vView)));
  gl_FragColor = vec4(uColor * light, a);
  #include <colorspace_fragment>
}`;

// Small moons, lit like the planets. All of a planet's moons are one instanced draw.
const MOONS_VERT = /* glsl */ `
varying vec3 vN;
void main() {
  vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}`;
const MOONS_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uSun;
uniform vec3 uKey;
uniform float uDim;
varying vec3 vN;
void main() {
  vec3 n = normalize(vN);
  vec3 col = uColor * (0.08 + 0.75 * max(dot(n, uKey), 0.0) + 0.6 * max(dot(n, uSun), 0.0)) * mix(1.0, 0.35, uDim);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const RING_VERT = /* glsl */ `
varying float vR;
varying vec2 vFlat;
varying vec3 vView;
void main() {
  vR = length(position.xy);
  vFlat = position.xy;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const RING_FRAG = /* glsl */ `
uniform vec3 uBase;
uniform vec3 uLight;
uniform float uSeed;
uniform float uDim;
uniform float uIn;
uniform float uOut;
uniform float uGlow;
uniform vec3 uTint;
uniform float uArc;
uniform vec3 uKey;
uniform vec4 uCentre;
varying float vR;
varying vec3 vView;
varying vec2 vFlat;
float h(float x) { return fract(sin(x * 91.7 + uSeed) * 43758.5453); }
float n1(float x) { float i = floor(x); float f = fract(x); return mix(h(i), h(i + 1.0), f * f * (3.0 - 2.0 * f)); }
void main() {
  float t = (vR - uIn) / (uOut - uIn);
  float bands = 0.25 + 0.75 * n1(t * 34.0) * n1(t * 9.0 + 4.0);
  float edge = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.86, t);
  float gap = 1.0 - 0.85 * smoothstep(0.02, 0.0, abs(t - 0.62));
  float a = (0.2 + 0.8 * bands) * edge * gap * 0.85 * mix(1.0, 0.35, uDim);
  // The planet's shadow falls across the ring behind it.
  vec3 q = (vView - uCentre.xyz) / uCentre.w;
  float along = dot(q, uKey);
  float shade = along < 0.0 ? smoothstep(0.92, 1.04, length(q - uKey * along)) : 1.0;
  vec3 col = mix(uBase, uLight, n1(t * 21.0)) * mix(0.1, 0.95, shade);
  if (uGlow > 0.0) {
    // A fine ring of light: a bright thread with a soft skirt.
    float c = abs(t - 0.5) * 2.0;
    a = (exp(-c * c * 90.0) * 0.9 + exp(-c * c * 7.0) * 0.16) * uGlow * mix(1.0, 0.35, uDim);
    col = mix(uTint, vec3(1.0), exp(-c * c * 40.0) * 0.6);
    // An unfinished ring: the rest of the way round is a faint track.
    float turn = atan(vFlat.y, vFlat.x) / 6.2832 + 0.5;
    a *= mix(0.16, 1.0, smoothstep(uArc + 0.004, uArc - 0.004, turn));
  }
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

// The orbit itself: a hair-thin circle in the planet's colour, brighter just behind the planet, like a wake.
const PATH_VERT = /* glsl */ `
varying vec2 vFlat;
void main() {
  vFlat = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const PATH_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAt;
uniform float uOn;
uniform float uDrawn; // how much of the circle has been traced, 0..1
varying vec2 vFlat;
void main() {
  // The same thickness on screen whatever the distance, with a soft edge.
  float r = length(vFlat);
  float line = 1.0 - smoothstep(0.35, 1.25, abs(r - 1.0) / max(fwidth(r), 1e-5));
  float behind = fract((uAt - atan(-vFlat.y, vFlat.x)) / 6.2832);
  float a = line * (0.2 + 0.7 * exp(-behind * 5.0)) * uOn * smoothstep(uDrawn, uDrawn - 0.03, behind * 0.97);
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
  #include <colorspace_fragment>
}`;

/** A small stable hash of a text, 0..1 per call of `next`. */
function seeded(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  let s = h >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

const VIOLET = new Color('#65428D');
const DEEP = new Color('#251638');
const WHITE = new Color('#f2eefa');

interface Body {
  def: PlanetDef;
  holder: Object3D;
  body: Mesh<SphereGeometry, ShaderMaterial>;
  air: Mesh<SphereGeometry, ShaderMaterial>;
  ring: Mesh<RingGeometry, ShaderMaterial> | null;
  clouds: Mesh<SphereGeometry, ShaderMaterial> | null;
  moons: InstancedMesh | null;
  /** The wave that leaves the planet with every beat. */
  wave: Mesh<RingGeometry, ShaderMaterial> | null;
  path: Mesh<RingGeometry, ShaderMaterial>;
  moonsMaterial: ShaderMaterial | null;
  /** Removed from the system: anything still loading for it is thrown away when it arrives. */
  gone: boolean;
  /** The project's texture set: not asked for, waiting for the orbit to open, loading, or in use. */
  maps: 'none' | 'wanted' | 'loading' | 'done';
  textures: Texture[];
  /** Width of the texture set on the GPU now (0 for none), and of the one being fetched. */
  res: number;
  fetching: number;
  /** Cancels the fetch in flight. */
  abort: AbortController | null;
  size: number;
  /** Orbit, in Moon radii and radians. */
  orbit: { a: number; e: number; incl: number; node: number; angle: number; off: number; spin: number };
  /** Animated values, written by tweens and read every frame. */
  live: { a: number; presence: number; hover: number; dim: number; near: number; show: number };
  shown: boolean;
  world: Vector3;
}

function blank(colour: boolean) {
  const t = new DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1);
  t.colorSpace = colour ? SRGBColorSpace : NoColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.minFilter = LinearMipmapLinearFilter;
  t.magFilter = LinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

/** Why a file did not load: missing, refused by the server, or not reachable at all. */
async function whyNot(url: string): Promise<string> {
  try {
    const r = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (r.status === 404) return 'not found: check the file name and the project slug';
    if (!r.ok) return `server answered ${r.status}`;
    return 'the file is there but could not be decoded as an image';
  } catch {
    return 'network error';
  }
}

const SLOT0 = 2.35;
const SLOT_STEP = 0.62;

export class PlanetSystem {
  readonly group = new Group();
  private bodies: Body[] = [];
  private sphere: SphereGeometry;
  private moonlet = new SphereGeometry(1, 20, 14);
  private circle = new RingGeometry(0.97, 1.03, 192, 1);
  /** A finer sphere for a planet seen as a horizon, where the facets of the usual one would show. */
  private smooth: SphereGeometry | null = null;
  private moonAt = new Vector3();
  private moonRadius = 1;
  private time = { value: 0 };
  private octaves: number;
  private lastProgress = -1;
  private pace = 1;
  private hovered: string | null = null;
  private focused: string | null = null;
  private moonView = new Vector4();
  private tmp = new Vector3();
  private tmp2 = new Vector3();
  private place = new Matrix4();
  private ray = new Ray();
  private moonSphere = new Sphere();
  private otherSphere = new Sphere();

  private quality: 'high' | 'medium' | 'low';

  /** 1×1 stand-ins with the same formats and sampling as the real maps, bound until those arrive:
   *  some drivers rebuild a shader when a texture's format or sampling changes, so the program
   *  prepared behind the loading screen stays the one used once the maps are in. */
  private blankColour = blank(true);
  private blankData = blank(false);

  /** Sends one texture to the GPU now (the renderer's initTexture). */
  private upload: (t: Texture) => void;

  constructor(quality: 'high' | 'medium' | 'low', upload: (t: Texture) => void) {
    this.quality = quality;
    this.upload = upload;
    this.sphere = new SphereGeometry(1, quality === 'high' ? 64 : quality === 'medium' ? 40 : 32, quality === 'high' ? 44 : quality === 'medium' ? 28 : 22);
    this.octaves = quality === 'high' ? 5 : 3;
    this.group.visible = false;
  }

  get ids() { return this.bodies.map((b) => b.def.id); }
  /** Share of the texture sets on the GPU, 0..1 (1 when there are none to load). */
  get loaded() { const want = this.bodies.filter((b) => b.maps !== 'none'); return want.length ? want.filter((b) => b.res > 0).length / want.length : 1; }
  /** Every texture set asked for is on the GPU (or has failed and fallen back). */
  get ready() { return this.bodies.length > 0 && this.bodies.every((b) => b.maps === 'done' || b.maps === 'none') && this.queue.length === 0 && this.active === 0; }
  has(id: string) { return this.bodies.some((b) => b.def.id === id && b.shown); }

  /** Build the planets for these projects. Planets already built for the same id are kept. */
  set(defs: PlanetDef[]) {
    const keep = new Set(defs.map((d) => d.id));
    for (const b of this.bodies.filter((x) => !keep.has(x.def.id))) this.drop(b);
    this.bodies = this.bodies.filter((b) => keep.has(b.def.id));
    for (const def of defs) {
      const old = this.bodies.find((b) => b.def.id === def.id);
      if (old) { old.def = def; continue; }
      this.bodies.push(this.make(def));
    }
    this.bodies.sort((a, b) => a.def.rank - b.def.rank);
    // Spread around the Moon, each a little off an even share.
    this.bodies.forEach((b, i) => { b.orbit.angle = (i / this.bodies.length) * Math.PI * 2 + b.orbit.off + 0.4; });
    this.layout(false);
  }

  /** Have this planet, whatever else is here: a project page opened on its own needs only its own. */
  ensure(def: PlanetDef) {
    if (!this.bodies.some((b) => b.def.id === def.id)) this.bodies.push(this.make(def));
  }

  // ---- Texture sets: streamed by priority ----
  // 1. Nothing is fetched until the projects section is near (prefetch).
  // 2. Then each planet's small set (512 wide), most important planet first, two at a time.
  // 3. A planet the visitor selects gets its large set (1024, or 2048 on a dense screen), ahead of everything else.
  // Every fetch can be cancelled (leaving the page); results for a removed planet are thrown away.
  // Decoding happens off the main thread; textures go to the GPU one per frame.

  /** Width of the set used in the general view, and the one for a selected planet. */
  // The baked sets are light (all four planets: ~140 KB at 256, ~410 KB at 512), so phones get 512
  // too; a planet seen close up on a computer gets its large set.
  private get small() { return this.quality === 'low' ? 256 : 512; }
  private get large() { return this.quality !== 'high' ? this.small : devicePixelRatio > 1.25 ? 2048 : 1024; }
  private wanted: { body: Body; width: number }[] = [];
  /** While the loading screen shows, every decoded texture goes to the GPU at once. */
  bulk = false;
  private active = 0;

  /** The section is near: fetch every planet's small set. */
  prefetch() {
    for (const b of this.bodies) if (b.maps === 'wanted' && !b.fetching && b.res === 0) this.request(b, this.small, false);
  }

  /** A planet is selected: its large set goes first. */
  sharpen(id: string) {
    const b = this.bodies.find((x) => x.def.id === id);
    if (!b || b.maps === 'none' || b.res >= this.large || b.fetching >= this.large) return;
    this.request(b, this.large, true);
  }

  /** Leaving the page: stop every fetch in flight and forget the ones waiting. */
  cancel() {
    this.wanted = [];
    for (const b of this.bodies) {
      b.abort?.abort();
      b.abort = null;
      if (b.fetching) { b.fetching = 0; if (b.maps === 'loading') b.maps = b.res ? 'done' : 'wanted'; }
    }
  }

  private request(b: Body, width: number, first: boolean) {
    this.wanted = this.wanted.filter((w) => w.body !== b);
    if (first) this.wanted.unshift({ body: b, width }); else this.wanted.push({ body: b, width });
    this.pump();
  }

  private pump() {
    while (this.active < 2 && this.wanted.length) {
      const { body, width } = this.wanted.shift()!;
      if (body.gone || body.res >= width) continue;
      this.active++;
      void this.fetchSet(body, width).finally(() => { this.active--; this.pump(); });
    }
  }

  private async fetchSet(b: Body, width: number) {
    b.abort?.abort();
    const abort = new AbortController();
    b.abort = abort;
    b.fetching = width;
    if (b.maps === 'wanted') b.maps = 'loading';
    const urls = ['albedo', 'normal', 'data'].map((n) => `/textures/planets/${b.def.id}_${n}_${width}.webp`);
    // Decoded off the main thread, flipped there, and with no colour conversion: data maps must
    // arrive exactly as stored.
    const decode = async (url: string) => {
      const res = await fetch(url, { signal: abort.signal });
      if (!res.ok) throw new Error(String(res.status));
      return createImageBitmap(await res.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    };
    // One more try for a file the network dropped: without it the planet would stay bare all visit.
    const results = await Promise.allSettled(urls.map((url) => decode(url).catch((e) => { if (abort.signal.aborted) throw e; return decode(url); })));
    const bitmaps = results.map((r) => (r.status === 'fulfilled' ? r.value : null));
    const stale = b.gone || abort.signal.aborted || b.abort !== abort;
    if (b.abort === abort) b.abort = null;
    if (stale || bitmaps.some((x) => !x)) {
      bitmaps.forEach((x) => x?.close());
      if (stale) return;
      b.fetching = 0;
      // A missing small set leaves the drawn surface; a missing large one keeps the small set.
      if (!b.res) b.maps = 'none'; else b.maps = 'done';
      for (const [i, url] of urls.entries()) if (!bitmaps[i]) console.warn(`[planets] ${b.def.id}: could not load ${url} (${await whyNot(url)}). ${b.res ? 'Keeping the smaller set.' : 'Keeping the drawn surface.'}`);
      return;
    }
    const maps = (bitmaps as ImageBitmap[]).map((bitmap, i) => {
      const t = new Texture(bitmap);
      t.flipY = false;
      // Albedo is colour (sRGB, decoded to linear by the GPU when sampled); the others are data.
      t.colorSpace = i === 0 ? SRGBColorSpace : NoColorSpace;
      t.wrapS = RepeatWrapping;
      t.wrapT = ClampToEdgeWrapping;
      t.minFilter = LinearMipmapLinearFilter;
      t.magFilter = LinearFilter;
      t.anisotropy = this.quality === 'high' ? 4 : 2;
      t.generateMipmaps = true;
      t.needsUpdate = true;
      return t;
    });
    this.queue.push({ body: b, maps, next: 0, width });
  }

  /** Decoded maps waiting to go to the GPU, one per frame, so no frame does all the work. */
  private queue: { body: Body; maps: Texture[]; next: number; width: number }[] = [];

  private uploadOne() {
    if (this.bulk) { let n = 0; while (this.queue.length && n++ < 24) this.uploadNext(); return; }
    this.uploadNext();
  }

  private uploadNext() {
    const job = this.queue[0];
    if (!job) return;
    if (job.body.gone || job.body.res >= job.width) { job.maps.forEach((t) => { (t.image as ImageBitmap).close?.(); t.dispose(); }); this.queue.shift(); return; }
    this.upload(job.maps[job.next++]);
    if (job.next < job.maps.length) return;
    this.queue.shift();
    const b = job.body;
    // Swap only once the whole new set is on the GPU, then free the old one: no flicker.
    const old = b.textures;
    b.textures = job.maps;
    const u = b.body.material.uniforms;
    [u.uAlbedoMap.value, u.uNormalMap.value, u.uDataMap.value] = job.maps;
    u.uMaps.value = 1;
    if (b.clouds) { b.clouds.visible = true; u.uCloudy.value = 1; }
    old.forEach((t) => { (t.image as ImageBitmap).close?.(); t.dispose(); });
    b.res = job.width;
    if (b.fetching === job.width) b.fetching = 0;
    b.maps = 'done';
  }

  /** Show only these planets; the others leave and the orbits close up. */
  show(ids: string[]) {
    const on = new Set(ids);
    for (const b of this.bodies) b.shown = on.has(b.def.id);
    this.layout(true);
  }

  hover(id: string | null) {
    if (id === this.hovered) return;
    this.hovered = id;
    for (const b of this.bodies) gsap.to(b.live, { hover: b.def.id === id ? 1 : 0, duration: 0.45, ease: 'power2.out', overwrite: 'auto' });
  }

  focus(id: string | null) {
    this.focused = id;
    for (const b of this.bodies) {
      const here = b.def.id === id;
      gsap.to(b.live, { dim: id && !here ? 1 : 0, near: here ? 1 : 0, duration: 1.1, ease: 'power2.inOut', overwrite: 'auto' });
      // Its night falls while the camera flies in, and the show starts as it arrives.
      if (here) gsap.timeline().to(b.live, { show: 0, duration: 0.6, overwrite: 'auto' }).to(b.live, { show: 1, duration: 3.4, ease: 'power1.inOut' }, 1.2);
      else if (b.live.show < 1) gsap.to(b.live, { show: 1, duration: 0.8, overwrite: 'auto' });
    }
  }

  /** World position and radius of a planet, for the camera. */
  where(id: string): { at: Vector3; radius: number } | null {
    const b = this.bodies.find((x) => x.def.id === id);
    if (!b) return null;
    return { at: b.world, radius: b.size * this.group.scale.x };
  }

  /** The shown planets in their order, with their world positions. Depends on which are shown only, so the
   *  framing changes in one step that the camera then blends. */
  shownWorld() { return this.bodies.filter((b) => b.shown).map((b) => b.world); }

  /** Radius of the outermost shown orbit, in Moon radii. */
  get reach() {
    const n = Math.max(1, this.bodies.filter((b) => b.shown).length);
    return SLOT0 + this.step * (n - 1) + 0.6;
  }

  /** Space between orbits: it narrows as projects are added, so a long list still fits the frame. */
  private get step() {
    return Math.min(SLOT_STEP, Math.max(0.3, 3.1 / Math.max(1, this.bodies.length)));
  }

  private make(def: PlanetDef): Body {
    const rnd = seeded(def.id);
    const accent = new Color(def.accent);
    // Each project's colour, pulled a little towards the violet of the site.
    const base = accent.clone().lerp(VIOLET, 0.12);
    const dark = accent.clone().multiplyScalar(0.22).lerp(DEEP, 0.45);
    const light = accent.clone().lerp(WHITE, 0.45);
    // The kinds of surface take turns down the list, so neighbours never look alike.
    const look = def.look ? LOOKS[def.look] : null;
    const type = look ? look.type : (def.rank + Math.floor(seeded('orbit')() * 3)) % 3;
    const sf = look?.surface ?? { relief: 4, fine: 0.8, displace: 0.02, emit: 0.6, albedo: 0.6, saturation: 1, polish: 0.3 };
    // Planets without a designed look: banded giants get a wide ring of their own colours.
    const ringConfig = look ? look.ring : type === 1 ? { inner: 1.4, outer: 2.25, glow: 0 } : undefined;
    const size = def.size
      ? (def.size === 'medium-large' ? 0.48 : 0.42)
      : (def.featured ? 0.5 - 0.045 * Math.min(def.rank, 4) : 0.3) * (0.92 + 0.16 * rnd());
    const second = new Color(def.accent2 ?? look?.second ?? '#bda5ec');
    // The halo: the planet's colour, leaning to its second colour where the look asks for it.
    const airColor = base.clone().lerp(new Color('#bda5ec'), look ? 0.15 : 0.5).lerp(second, look?.airMix ?? 0);
    // Points of light for the network look, spread evenly with a little disorder.
    const nodes = Array.from({ length: 10 }, (_, i) => {
      const y = 0.85 - (1.7 * (i + 0.5)) / 10 + (rnd() - 0.5) * 0.12;
      const a = i * 2.39996 + (rnd() - 0.5) * 0.5;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      return new Vector3(Math.cos(a) * r, y, Math.sin(a) * r).normalize();
    });

    const body = new Mesh(this.sphere, new ShaderMaterial({
      vertexShader: BODY_VERT,
      fragmentShader: BODY_FRAG,
      uniforms: {
        uDark: { value: dark.clone().convertSRGBToLinear() },
        uBase: { value: base.clone().convertSRGBToLinear() },
        uLight: { value: light.clone().convertSRGBToLinear() },
        uType: { value: type },
        uSeed: { value: rnd() * 40 },
        uHover: { value: 0 },
        uDim: { value: 0 },
        uLit: { value: 1 },
        uOctaves: { value: this.octaves },
        uSun: { value: new Vector3(0, 0, 1) },
        uKey: { value: new Vector3(-0.62, 0.5, 0.6).normalize() },
        uMoon: { value: this.moonView },
        uSecond: { value: second.clone().convertSRGBToLinear() },
        uAir: { value: airColor.clone().convertSRGBToLinear() },
        uNodes: { value: nodes },
        uPole: { value: new Vector3(...(look?.pole ?? [0.35, 0.45, 0.82])).normalize() },
        uTime: this.time,
        uMaps: { value: 0 },
        uAlbedoMap: { value: this.blankColour },
        uNormalMap: { value: this.blankData },
        uDataMap: { value: this.blankData },
        uSurface: { value: new Vector4(sf.relief, sf.fine, sf.emit, 0) },
        uSurface2: { value: new Vector4(sf.saturation, sf.polish, 0, sf.albedo) },
        uPulse: { value: look?.pulse ?? 0 },
        uStorm: { value: 0 },
        uWave: { value: 0 },
        uVotes: { value: 1 },
        uCloudTurn: { value: 0 },
        uCloudy: { value: 0 },
        uCentre: { value: new Vector4(0, 0, 0, 1) },
        uRingPlane: { value: new Vector4(0, 1, 0, ringConfig && !ringConfig.glow ? 1 : 0) },
        uRingSpan: { value: new Vector2(ringConfig?.inner ?? 0, ringConfig?.outer ?? 1) },
      },
    }));
    const air = new Mesh(this.sphere, new ShaderMaterial({
      vertexShader: AIR_VERT,
      fragmentShader: AIR_FRAG,
      uniforms: { uColor: body.material.uniforms.uAir, uSun: body.material.uniforms.uSun, uStrength: { value: look?.air ?? 0.9 }, uLit: body.material.uniforms.uLit },
      side: BackSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }));
    air.scale.setScalar(1.16);

    // holder: the place on the orbit. axis: the planet's tilted axis, which the body turns about.
    const holder = new Object3D();
    const axis = new Object3D();
    axis.rotation.set(0.3 + rnd() * 0.25, 0, (rnd() - 0.5) * 0.9);
    axis.add(body);
    holder.add(axis, air);

    let ring: Body['ring'] = null;
    if (ringConfig) {
      const { inner, outer, glow } = ringConfig;
      ring = new Mesh(new RingGeometry(inner, outer, 128, 1), new ShaderMaterial({
        vertexShader: RING_VERT,
        fragmentShader: RING_FRAG,
        uniforms: { uBase: body.material.uniforms.uBase, uLight: body.material.uniforms.uLight, uSeed: { value: rnd() * 10 }, uDim: body.material.uniforms.uDim, uIn: { value: inner }, uOut: { value: outer }, uGlow: { value: glow }, uTint: body.material.uniforms.uSecond, uArc: { value: ringConfig.arc ?? 2 }, uKey: body.material.uniforms.uKey, uCentre: body.material.uniforms.uCentre },
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
      }));
      // In the planet's equator, well clear of the ground and of the halo.
      ring.rotation.x = -Math.PI / 2;
      axis.add(ring);
    }

    let clouds: Body['clouds'] = null;
    // Low-end devices skip the secondary layers: the planet itself keeps its identity.
    if (look?.clouds && def.textures && this.quality !== 'low') {
      clouds = new Mesh(this.sphere, new ShaderMaterial({
        vertexShader: CLOUD_VERT,
        fragmentShader: CLOUD_FRAG,
        uniforms: {
          uColor: { value: new Color(look.clouds.color).convertSRGBToLinear() },
          uMap: body.material.uniforms.uAlbedoMap,
          uDim: body.material.uniforms.uDim,
          uLit: body.material.uniforms.uLit,
          uSun: body.material.uniforms.uSun,
          uKey: body.material.uniforms.uKey,
        },
        transparent: true,
        depthWrite: false,
      }));
      clouds.scale.setScalar(1.018);
      // Nothing to show until the maps are in.
      clouds.visible = false;
      axis.add(clouds);
    }

    let moons: Body['moons'] = null;
    let moonsMaterial: ShaderMaterial | null = null;
    if (look?.moons && ringConfig) {
      moonsMaterial = new ShaderMaterial({
        vertexShader: MOONS_VERT,
        fragmentShader: MOONS_FRAG,
        uniforms: { uColor: body.material.uniforms.uSecond, uSun: body.material.uniforms.uSun, uKey: body.material.uniforms.uKey, uDim: body.material.uniforms.uDim },
      });
      const moonlets = new InstancedMesh(this.moonlet, moonsMaterial, look.moons);
      moonlets.frustumCulled = false;
      axis.add(moonlets);
      moons = moonlets;
    }
    const path = new Mesh(this.circle, new ShaderMaterial({
      vertexShader: PATH_VERT,
      fragmentShader: PATH_FRAG,
      uniforms: { uColor: { value: accent.clone().lerp(WHITE, 0.35).convertSRGBToLinear() }, uAt: { value: 0 }, uOn: { value: 0 }, uDrawn: { value: 0 } },
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
    }));
    this.group.add(holder, path);
    let wave: Body['wave'] = null;
    if (look?.event === 'beat') {
      wave = new Mesh(this.circle, path.material.clone());
      wave.material.uniforms.uDrawn.value = 2;
      wave.rotation.x = -Math.PI / 2;
      axis.add(wave);
    }

    return {
      def,
      holder,
      body,
      air,
      ring,
      clouds,
      moons,
      wave,
      path,
      moonsMaterial,
      gone: false,
      maps: def.textures ? 'wanted' : 'none',
      textures: [],
      res: 0,
      fetching: 0,
      abort: null,
      size,
      orbit: {
        a: SLOT0,
        // Circles centred on the Moon. (The draw is still taken, so the other values stay as they were.)
        e: rnd() * 0,
        incl: (rnd() - 0.5) * 0.24,
        node: 0,
        angle: 0,
        off: rnd() * 0.12,
        spin: (0.06 + 0.08 * rnd()) * (rnd() > 0.2 ? 1 : -1),
      },
      live: { a: SLOT0, presence: 1, hover: 0, dim: 0, near: 0, show: 1 },
      shown: true,
      world: new Vector3(),
    };
  }

  /** Give each shown planet its orbit: the most important closest in. */
  private layout(animate: boolean) {
    let slot = 0;
    for (const b of this.bodies) {
      const a = SLOT0 + this.step * (b.shown ? slot++ : slot + 0.6);
      b.orbit.a = a;
      if (animate) {
        gsap.to(b.live, { a, duration: 1.4, ease: 'power2.inOut', overwrite: 'auto' });
        gsap.to(b.live, { presence: b.shown ? 1 : 0, duration: b.shown ? 1.1 : 0.8, ease: b.shown ? 'power2.out' : 'power2.in' });
      } else {
        b.live.a = a;
        b.live.presence = b.shown ? 1 : 0;
      }
    }
  }

  private drop(b: Body) {
    b.gone = true;
    b.abort?.abort();
    b.textures.forEach((t) => { (t.image as ImageBitmap).close?.(); t.dispose(); });
    b.textures = [];
    b.clouds?.material.dispose();
    b.moonsMaterial?.dispose();
    b.wave?.material.dispose();
    gsap.killTweensOf(b.live);
    this.group.remove(b.holder, b.path);
    b.path.material.dispose();
    b.body.material.dispose();
    b.air.material.dispose();
    if (b.ring) { b.ring.geometry.dispose(); b.ring.material.dispose(); }
  }

  /**
   * One frame. `weight` is how much of the orbit is on (0 outside the section), `progress` the
   * scroll through it. `sun` is the sun direction in view space; the Moon's place and size are given
   * in world space and its centre is turned into view space for the shadow. `reveal` is how far the
   * system has opened, 0..1. `sky`: outside the section, one planet seen as a horizon. `row`: at the end of
   * the journey, how far the planets have lined up behind the Moon, 0..1.
   */
  update(o: { dt: number; weight: number; progress: number; moon: Vector3; moonRadius: number; turn: number; reveal: number; sky: { id: string; at: Vector3; radius: number } | null; row: number; aspect: number }) {
    const on = o.weight > 0.001 && this.bodies.length > 0;
    const row = o.row > 0.02 && this.bodies.length > 1;
    this.group.visible = on || !!o.sky || row;
    this.moonAt.copy(o.moon);
    this.moonRadius = o.moonRadius;
    if (this.lastProgress < 0) this.lastProgress = o.progress;
    const scrolled = o.progress - this.lastProgress;
    this.lastProgress = o.progress;
    // Uploads happen on any frame, so they are done before the orbit is reached.
    this.uploadOne();
    if (!this.group.visible) return;
    this.time.value += o.dt;
    if (!on) {
      if (o.sky) this.horizon(o.sky, o.dt); else this.lineUp(o.row, o.aspect, o.dt);
      return;
    }
    this.group.position.copy(o.moon);
    this.group.rotation.y = o.turn;
    this.group.scale.setScalar(o.moonRadius);
    this.group.updateMatrixWorld();

    // A planet under the pointer does not run away from it.
    this.pace += ((this.hovered ? 0.1 : 1) - this.pace) * Math.min(1, o.dt * 5);
    this.bodies.forEach((b, i) => {
      const k = b.orbit;
      this.dress(b, false);
      // They fly in from the dark one after the other, and each traces its orbit once it is there.
      const turn = (o.reveal - 0.26 - (0.42 * i) / Math.max(1, this.bodies.length - 1)) / 0.3;
      const inwards = 1 - Math.pow(1 - Math.min(1, Math.max(0, turn)), 3);
      const a = b.live.a * (1 + 1.1 * (1 - inwards));
      // All go round at one pace, so they stay evenly spread: no planet covers another and the names
      // never pile up. The scroll also carries them along.
      k.angle += 0.11 * this.pace * o.dt + scrolled * 0.35;
      // Crowded systems get rounder orbits, so neighbours do not cross.
      const e = k.e * (this.step / SLOT_STEP);
      const at = k.angle - 1.3 * (1 - inwards);
      const r = (a * (1 - e * e)) / (1 + e * Math.cos(at));
      this.tmp.set(Math.cos(at) * r, 0, Math.sin(at) * r);
      // Tilt the orbit's plane, then turn it about the vertical.
      const y = -this.tmp.z * Math.sin(k.incl);
      const z = this.tmp.z * Math.cos(k.incl);
      const cn = Math.cos(k.node);
      const sn = Math.sin(k.node);
      b.holder.position.set(this.tmp.x * cn + z * sn, y, -this.tmp.x * sn + z * cn);
      // …and leave one after the other as the section closes. Only then: on the way in the last ones would wait,
      // half grown, for a visitor who stops at the start of the section.
      const late = o.progress > 0.5 ? (0.5 * i) / this.bodies.length : 0;
      const enter = Math.min(1, Math.max(0, (o.weight - late) / 0.5));
      const s = b.size * b.live.presence * enter * enter * (3 - 2 * enter) * Math.min(1, inwards * 2.5) * (1 + 0.06 * b.live.hover);
      b.holder.scale.setScalar(Math.max(s, 1e-4));
      b.path.scale.setScalar(b.live.a);
      b.path.rotation.x = k.incl - Math.PI / 2;
      b.path.material.uniforms.uAt.value = k.angle;
      b.path.material.uniforms.uDrawn.value = Math.min(1, Math.max(0, turn - 0.35) / 0.8) * 1.04;
      b.path.material.uniforms.uOn.value = enter * b.live.presence * (1 + 0.5 * b.live.hover) * (1 - 0.6 * b.live.dim);
      b.holder.visible = s > 0.002;
      b.body.rotation.y += k.spin * o.dt;
      if (b.moons) this.placeMoons(b, o.dt);
      if (b.clouds) b.clouds.rotation.y += k.spin * 0.35 * o.dt;
      const u = b.body.material.uniforms;
      if (b.clouds) u.uCloudTurn.value = (b.clouds.rotation.y - b.body.rotation.y) / (Math.PI * 2);
      u.uHover.value = b.live.hover;
      u.uDim.value = b.live.dim;
      const event = b.def.look && LOOKS[b.def.look].event;
      if (event === 'dawn') u.uLit.value = b.live.show;
      if (event === 'votes') u.uVotes.value = b.live.show;
      if (event === 'storm') u.uStorm.value = b.live.near;
      if (event === 'beat') u.uWave.value = b.live.near;
      if (b.wave) {
        // The same clock as the light of the surface.
        const t = Math.max(0, ((this.time.value * 0.95) % 1) - 0.1) / 0.9;
        b.wave.visible = b.live.near > 0.01 && t > 0;
        b.wave.scale.setScalar(1 + 2.2 * (1 - (1 - t) * (1 - t)));
        b.wave.material.uniforms.uOn.value = 1.4 * b.live.near * (1 - t) * (1 - t);
      }
      b.holder.getWorldPosition(b.world);
    });
  }

  /** One planet as the ground of a project page: only its globe and its air, lying on its side so that the
   *  land comes towards the visitor as it turns (and its poles stay out of sight). */
  private horizon(sky: { id: string; at: Vector3; radius: number }, dt: number) {
    this.group.position.set(0, 0, 0);
    this.group.rotation.y = 0;
    this.group.scale.setScalar(1);
    for (const b of this.bodies) {
      b.path.visible = false;
      b.holder.visible = b.def.id === sky.id;
      if (!b.holder.visible) continue;
      this.dress(b, true);
      b.holder.position.copy(sky.at);
      b.holder.scale.setScalar(sky.radius);
      b.body.rotation.y += 0.016 * dt;
      const u = b.body.material.uniforms;
      if (b.clouds) {
        b.clouds.rotation.y += 0.022 * dt;
        u.uCloudTurn.value = (b.clouds.rotation.y - b.body.rotation.y) / (Math.PI * 2);
      }
      u.uHover.value = 0;
      u.uDim.value = 0.35; // text may lie over it
      u.uLit.value = 1;
      u.uVotes.value = 1;
      u.uStorm.value = u.uWave.value = 0;
      this.group.updateMatrixWorld();
      b.holder.getWorldPosition(b.world);
    }
  }

  /** A planet's small moons go round its ring, evenly spread. When the visitor is near they slide along it and
   *  line up across the face of the planet, all six in view. */
  private placeMoons(b: Body, dt: number) {
    const moons = b.moons!;
    const n = moons.count;
    const near = b.live.near;
    const s = moons.userData as { out?: number; to?: number[]; even?: boolean };
    // The way out from the Moon, where the visitor stands. Gathered, they keep their place before them.
    const out = b.orbit.angle - b.orbit.node;
    moons.rotation.y += 0.22 * dt * (1 - near) - (out - (s.out ?? out)) * near;
    s.out = out;
    if (!near && s.even) return;
    s.even = !near;
    const { inner, outer } = LOOKS[b.def.look!].ring!;
    const middle = out + moons.rotation.y;
    const even = (i: number) => (i / n) * Math.PI * 2;
    if (!near) s.to = undefined;
    else if (!s.to) {
      // Each one's place in the row and the short way to it, settled once: chosen again on the way, a moon could change
      // sides and jump across the planet.
      const off = Array.from({ length: n }, (_, i) => Math.atan2(Math.sin(even(i) - middle), Math.cos(even(i) - middle)));
      const order = [...off].sort((p, q) => p - q);
      s.to = off.map((o, i) => even(i) - o - middle + (order.indexOf(o) - (n - 1) / 2) * 0.46);
    }
    const size = 0.085 * (1 + 0.25 * near);
    for (let i = 0; i < n; i++) {
      const a = s.to ? even(i) + (middle + s.to[i] - even(i)) * near : even(i);
      const r = (inner + outer) / 2;
      moons.setMatrixAt(i, this.place.makeScale(size, size, size).setPosition(Math.cos(a) * r, 0, Math.sin(a) * r));
    }
    moons.instanceMatrix.needsUpdate = true;
  }

  /** The end of the journey: the planets come out from behind the Moon to both sides, in one line with it. */
  private lineUp(weight: number, aspect: number, dt: number) {
    this.group.position.set(0, 0, 0);
    this.group.rotation.y = 0;
    this.group.scale.setScalar(1);
    const tall = aspect < 0.85;
    const room = aspect - this.moonRadius;
    const last = this.bodies.length - 1;
    this.bodies.forEach((b, i) => {
      this.dress(b, false);
      b.path.visible = false;
      const slot = Math.floor(i / 2);
      const out = Math.min(1, Math.max(0, (weight - 0.1 * slot - 0.1) / 0.7));
      // Across a wide screen, in line with the light of the hidden sun. A tall one has no room at the sides and
      // text below: there they rise in an arc over the Moon.
      const a = tall ? Math.PI / 2 + (0.5 - i / last) * 1.0 : (i % 2 ? 0 : Math.PI) - 0.245;
      const rest = tall ? this.moonRadius * 1.27 : this.moonRadius + room * (0.2 + 0.29 * slot);
      const size = tall ? this.moonRadius * 0.066 : room * (0.125 - 0.022 * slot);
      const far = this.moonRadius * 0.5 + (rest - this.moonRadius * 0.5) * (1 - Math.pow(1 - out, 3));
      // Behind the Moon at first; once clear of it, in front of the corona, which would bleach them.
      const clear = Math.min(1, Math.max(0, (far - this.moonRadius) / (rest - this.moonRadius)));
      b.holder.visible = out > 0;
      b.holder.position.set(this.moonAt.x + Math.cos(a) * far, this.moonAt.y + Math.sin(a) * far, -1.6 + 1.9 * clear);
      b.holder.scale.setScalar(size * Math.min(1, out * 4) + 1e-4);
      b.body.rotation.y += b.orbit.spin * dt;
      if (b.wave) b.wave.visible = false;
      if (b.moons) this.placeMoons(b, dt);
      const u = b.body.material.uniforms;
      if (b.clouds) {
        b.clouds.rotation.y += b.orbit.spin * 1.35 * dt;
        u.uCloudTurn.value = (b.clouds.rotation.y - b.body.rotation.y) / (Math.PI * 2);
      }
      u.uHover.value = 0;
      u.uDim.value = 0.25;
      u.uLit.value = 1;
    });
    this.group.updateMatrixWorld();
    for (const b of this.bodies) b.holder.getWorldPosition(b.world);
  }

  /** The parts a planet shows on its orbit, or as a horizon. */
  private dress(b: Body, ground: boolean) {
    if (!ground) b.path.visible = true;
    const g = ground ? (this.smooth ??= new SphereGeometry(1, 160, 110)) : this.sphere;
    if (b.body.geometry === g) return;
    b.body.geometry = b.air.geometry = g;
    if (b.clouds) b.clouds.geometry = g;
    if (b.ring) b.ring.visible = !ground;
    if (b.moons) b.moons.visible = !ground;
    if (b.wave) b.wave.visible = false;
    b.holder.rotation.z = ground ? -1.35 : 0;
  }

  /** Once the camera is placed: the sun and the Moon's shadow, in view space. */
  light(camera: PerspectiveCamera, sun: Vector3) {
    if (!this.group.visible) return;
    const m = this.moonAt;
    this.moonView.set(m.x, m.y, m.z, 1).applyMatrix4(camera.matrixWorldInverse);
    this.moonView.w = this.moonRadius;
    for (const b of this.bodies) {
      const u = b.body.material.uniforms;
      (u.uSun.value as Vector3).copy(sun);
      if (!b.ring) continue;
      const at = this.tmp.copy(b.world).applyMatrix4(camera.matrixWorldInverse);
      (u.uCentre.value as Vector4).set(at.x, at.y, at.z, b.holder.scale.x * this.group.scale.x);
      // The ring lies in its own xy plane: its z axis is the normal.
      const n = this.tmp.setFromMatrixColumn(b.ring.matrixWorld, 2).transformDirection(camera.matrixWorldInverse);
      const plane = u.uRingPlane.value as Vector4;
      plane.set(n.x, n.y, n.z, plane.w);
    }
  }

  /** Where every planet is on screen (CSS pixels), and whether the Moon hides it. */
  spots(camera: PerspectiveCamera, width: number, height: number): PlanetSpot[] {
    this.moonSphere.set(this.group.position, this.group.scale.x);
    return this.bodies.map((b) => {
      const radius = b.holder.scale.x * this.group.scale.x;
      this.tmp.copy(b.world).project(camera);
      const x = (this.tmp.x * 0.5 + 0.5) * width;
      const y = (-this.tmp.y * 0.5 + 0.5) * height;
      // Screen radius: the distance to the camera sets how large the sphere looks.
      const dist = this.tmp2.copy(b.world).sub(camera.position).length();
      // The silhouette of a sphere seen from near is a little wider than its radius at that distance.
      const r = (radius / Math.max(Math.sqrt(Math.max(dist * dist - radius * radius, 1e-8)) * Math.tan((camera.fov * Math.PI) / 360), 1e-4)) * height * 0.5;
      // Behind the Moon: the line from the camera to the planet passes through it first.
      this.ray.origin.copy(camera.position);
      this.ray.direction.copy(this.tmp2).normalize();
      const hit = this.ray.intersectSphere(this.moonSphere, this.tmp2);
      let behind = !!hit && hit.distanceTo(camera.position) < dist - radius;
      // …or through a nearer planet.
      for (const o of this.bodies) {
        if (behind || o === b || !o.holder.visible) continue;
        this.otherSphere.set(o.world, o.holder.scale.x * this.group.scale.x);
        const h2 = this.ray.intersectSphere(this.otherSphere, this.tmp2);
        if (h2 && h2.distanceTo(camera.position) < dist - radius) behind = true;
      }
      const presence = this.group.visible && b.shown ? Math.min(1, b.holder.scale.x / Math.max(b.size, 1e-4)) : 0;
      return { id: b.def.id, x, y, r, presence: this.tmp.z < 1 ? presence : 0, behind };
    });
  }

  /** The planet under a point of the screen (CSS pixels), if any. Small planets get a generous margin for touch. */
  pick(camera: PerspectiveCamera, width: number, height: number, px: number, py: number, margin: number): string | null {
    let best: string | null = null;
    let bestDist = Infinity;
    for (const s of this.spots(camera, width, height)) {
      if (s.presence < 0.5 || s.behind) continue;
      const d = Math.hypot(s.x - px, s.y - py);
      if (d <= Math.max(s.r * 1.1, margin) && d < bestDist) { best = s.id; bestDist = d; }
    }
    return best;
  }

  dispose() {
    for (const b of this.bodies) this.drop(b);
    this.bodies = [];
    this.sphere.dispose();
    this.moonlet.dispose();
    this.circle.dispose();
    this.smooth?.dispose();
    this.blankColour.dispose();
    this.blankData.dispose();
  }
}
