// The 3D scene: stars in depth, a soft halo and the Moon, drawn with Three.js on one fixed canvas.
// This file is loaded on demand, after the page has painted.
import {
  AdditiveBlending,
  BufferGeometry,
  Color,
  Euler,
  Float32BufferAttribute,
  LineSegments,
  LinearFilter,
  LinearMipmapLinearFilter,
  RepeatWrapping,
  Matrix3,
  Matrix4,
  Mesh,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  Quaternion,
  Points,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
  Texture,
} from 'three';
import gsap from 'gsap';
import type { Frame, SpaceRenderer } from './controller';
import { applyRig, copyRig, Director, makeRig, mixRig, nearAngle, TELE_DISTANCE, TELE_FOV, type Rig } from './camera';
import { PlanetSystem, type PlanetDef, type PlanetSpot } from './planets';

/** What the page needs to know about the orbit, every frame it is on. */
export interface OrbitState {
  weight: number;
  spots: PlanetSpot[];
  focus: string | null;
  /** 0..1 while the camera travels to a new target, 1 when it has arrived. */
  travel: number;
  /** 0..1 while the camera pulls back and the system comes into view. */
  reveal: number;
}

export type Quality = 'high' | 'medium' | 'low';

const MOON_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vP;
varying vec3 vView;
void main() {
  vUv = uv;
  vP = position;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vView = mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;

// The surface. The palette, the relief, the cavities and the rims are baked into one violet map
// (tools/bake_moon.py), so the GPU does very little here: one texture read, the light of the eclipse,
// the shadow side and the rim. Kept this cheap on purpose: modest GPUs froze on the live version.
const MOON_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uLight;
uniform mat3 uRot;
uniform float uExposure;
uniform float uAmbient;
uniform float uRim;
varying vec2 vUv;
varying vec3 vP;
varying vec3 vView;

vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

void main() {
  vec3 p = normalize(vP);
  vec3 pW = normalize(uRot * p);
  vec3 V = normalize(-vView);
  vec3 surface = texture2D(uMap, vUv).rgb;

  // The sun of the eclipse; a full Moon is evenly lit. Along the edge of the shadow the high, bright
  // ground catches the light before the low ground does, so the edge breaks up over the craters.
  float facing = dot(pW, uLight);
  float height = dot(surface, vec3(0.3, 0.5, 0.2)) - 0.22;
  float day = smoothstep(-0.05, 0.3, facing + 0.3 * height * (1.0 - smoothstep(0.1, 0.5, abs(facing))));
  float key = 0.8 + 0.3 * dot(pW, normalize(vec3(-0.62, 0.5, 0.6)));
  // Light that only grazes the ground is a deeper, warmer violet.
  vec3 graze = mix(vec3(1.0, 0.52, 1.12), vec3(1.0), smoothstep(0.1, 0.85, day));
  vec3 col = surface * graze * key * day * uExposure * 1.25;

  // Inside the shadow the Moon is still there, in deep violet, lost towards the side away from the sun.
  float wrap = smoothstep(-0.8, 0.2, facing);
  col += surface * vec3(0.5, 0.24, 1.0) * uAmbient * (1.0 - day) * (0.4 + 1.3 * wrap * wrap);

  // Rim light, strongest towards the sun.
  float fres = pow(1.0 - clamp(dot(pW, V), 0.0, 1.0), 3.5);
  vec2 limb = normalize(pW.xy + 1e-5);
  // With the sun right behind, the light comes round the whole edge.
  float aside = length(uLight.xy);
  float side = mix(0.62, clamp(dot(limb, uLight.xy / max(aside, 1e-4)), 0.0, 1.0), smoothstep(0.08, 0.5, aside));
  vec3 rimCol = mix(lin(vec3(0.643, 0.416, 0.839)), lin(vec3(0.812, 0.682, 0.941)), 0.4 + 0.3 * side);
  col += rimCol * fres * (uRim * (0.04 + 0.96 * side * side * side) + 0.07 * uExposure);

  // Tone curve on brightness only, so the violet keeps its colour in the highlights.
  float L = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col *= (1.0 - exp(-L * 1.7)) / max(L, 1e-4);
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const STAR_VERT = /* glsl */ `
attribute vec4 aLook; // size, phase, warmth, strength
uniform vec2 uShift;
uniform float uTime;
uniform float uPx;
uniform float uFade;
varying float vAlpha;
varying float vWarm;
void main() {
  // "position" holds the place on the screen (0..1) and the depth of the star.
  vec2 p = fract(position.xy + uShift * (0.12 + position.z));
  // At the far end of the depth range: the Moon and the planets hide the stars behind them.
  gl_Position = vec4(p * 2.0 - 1.0, 0.9999, 1.0);
  float twinkle = 0.8 + 0.2 * sin(uTime * (0.5 + aLook.y * 1.6) + aLook.y * 40.0);
  gl_PointSize = aLook.x * uPx;
  vAlpha = twinkle * uFade * aLook.w;
  vWarm = aLook.z;
}`;

const STAR_FRAG = /* glsl */ `
varying float vAlpha;
varying float vWarm;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a *= a;
  vec3 col = mix(vec3(0.8, 0.74, 1.0), vec3(1.0, 0.97, 1.0), vWarm);
  gl_FragColor = vec4(col, a * vAlpha);
}`;

const GLOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** Half the size of the aura's plane, in Moon radii. */
const AURA_SPAN = 2.2;

// The aura: a soft violet glow on one plane that faces the camera, behind the disc. Only simple
// curves, no noise loops: this plane can cover much of the screen, so every pixel must be cheap.
// During the eclipse it leans towards the sun; once the sun is behind, it opens into a corona all round:
// fine rays of uneven length, longer to both sides, and a rose thread on the limb.
const GLOW_FRAG = /* glsl */ `
uniform float uStrength;
uniform float uEclipse;
uniform vec2 uSun;
uniform float uTime;
uniform float uNear;
varying vec2 vUv;
const float SPAN = ${AURA_SPAN.toFixed(2)}; // half the plane, in Moon radii
vec3 lin(vec3 c) { return pow(c, vec3(2.2)); }

void main() {
  vec2 q = (vUv - 0.5) * 2.0 * SPAN;
  float d = length(q);
  if (d < 0.985 || d > SPAN) discard;
  vec2 dir = q / d;
  float x = d - 1.0;
  float e = uEclipse;
  float aside = length(uSun);
  float toward = max(dot(dir, uSun / max(aside, 1e-4)), 0.0);
  float lean = mix(1.0, 0.25 + 1.6 * pow(toward, 1.5), 0.85 * e * smoothstep(0.08, 0.5, aside));
  float total = smoothstep(0.75, 1.0, e);
  float edge = smoothstep(SPAN, SPAN * 0.6, d);
  float breathe = 0.93 + 0.07 * sin(uTime * 0.25);
  float ang = atan(dir.y, dir.x);
  // The rays: sums of sines round the disc, drifting slowly and bending a little as they go out.
  float a = ang + 0.1 * x * sin(ang * 3.0 + 0.7);
  float broad = 0.5 + 0.28 * sin(a * 5.0 + 1.1 + uTime * 0.03) + 0.22 * sin(a * 9.0 - uTime * 0.02);
  float fine = 0.5 + 0.2 * sin(a * 23.0 + 2.0 * sin(a * 4.0) + uTime * 0.04) + 0.17 * sin(a * 41.0 + 3.0 * sin(a * 6.0)) + 0.13 * sin(a * 73.0 - uTime * 0.05);
  float across = cos(ang + 0.35);
  float reach = mix(0.2, 0.1 + (0.62 * broad * broad + 0.12 * fine) * (0.4 + 0.95 * across * across), e);
  float core = exp(-x / 0.05);
  float wide = exp(-x / mix(0.3, 0.42, e));
  float streams = exp(-x / reach) * (0.4 + 0.35 * broad + 0.75 * fine * fine) * (0.1 + 1.1 * e * e);
  vec3 VIOLET = lin(vec3(0.5, 0.27, 0.84));
  vec3 LAV = lin(vec3(0.8, 0.66, 1.0));
  vec3 sum = VIOLET * wide * (0.2 + 0.2 * e) * breathe + LAV * core * (0.5 + 0.7 * e) * breathe + mix(LAV, VIOLET, smoothstep(0.0, 0.5, x)) * streams;
  sum += vec3(1.0, 0.16, 0.5) * exp(-x / 0.014) * total * (0.25 + 1.3 * broad * broad * broad);
  sum *= lean * edge * uStrength * (1.0 - 0.55 * uNear);
  // Bright light rolls off instead of ending in a flat patch.
  sum = 1.0 - exp(-1.15 * sum);
  float I = max(max(sum.r, sum.g), sum.b);
  if (I < 1e-4) discard;
  gl_FragColor = vec4(sum / I, I);
  #include <colorspace_fragment>
}`;

// Speed: the stars stretched into lines from the centre of the screen, while the camera pulls back from the
// Moon or falls to a planet.
const STREAK_VERT = /* glsl */ `
attribute vec4 aRay; // direction, place along it, depth, which end of the line
uniform float uTravel;
uniform float uOn;
uniform float uAspect;
varying float vAlpha;
void main() {
  float r = fract(aRay.y + uTravel * (0.35 + 0.65 * aRay.z));
  float along = 0.08 + 2.1 * r * r + aRay.w * uOn * aRay.z * (0.05 + 0.5 * r);
  gl_Position = vec4(cos(aRay.x) * along / uAspect, sin(aRay.x) * along, 0.9998, 1.0);
  vAlpha = uOn * (1.0 - aRay.w) * smoothstep(0.0, 0.3, r) * smoothstep(1.0, 0.85, r) * (0.3 + 0.7 * aRay.z);
}`;
const STREAK_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() { gl_FragColor = vec4(uColor, vAlpha); }`;

// The diamond ring: the first sunlight past the edge of the Moon.
const FLARE_FRAG = /* glsl */ `
uniform float uOn;
varying vec2 vUv;
void main() {
  vec2 q = (vUv - 0.5) * 2.0;
  float d = length(q);
  float light = 2.6 * exp(-d * d * 900.0) + 0.75 * exp(-d * 17.0) + 0.22 * exp(-d * 4.5);
  light += 0.7 * exp(-abs(q.y) * 120.0) * exp(-abs(q.x) * 4.0) + 0.3 * exp(-abs(q.x) * 150.0) * exp(-abs(q.y) * 9.0);
  light *= uOn * smoothstep(1.0, 0.55, d);
  if (light < 0.002) discard;
  gl_FragColor = vec4(mix(vec3(0.66, 0.5, 1.0), vec3(1.0, 0.98, 1.0), min(1.0, light * 1.6)), min(1.0, light));
}`;

const ease = (t: number) => 1 - Math.pow(1 - t, 3);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (t: number) => t * t * (3 - 2 * t);
/** The pull back: it takes off at once and brakes for most of the way. */
const pull = (t: number) => (1 - Math.pow(2, -9 * Math.pow(t, 1.4))) / (1 - Math.pow(2, -9));
/** Seconds the reveal of the system lasts: the first time, and when the visitor comes back to it. */
const REVEAL = [2.8, 1.5];
/** Seconds of the fall to a planet. */
const DIVE = 1.5;
const UP = new Vector3(0, 1, 0);
/** The camera's drift round the Moon for a progress through the orbit: a few degrees, no more. */
const orbitYaw = (s: number) => 0.35 + s * 0.3;

export class MoonScene implements SpaceRenderer {
  readonly ready: Promise<void>;
  readonly alive = true;
  private renderer: WebGLRenderer;
  private scene = new Scene();
  // A perspective camera. Away from the orbit it is a tele lens far away, which draws the plane of
  // the Moon exactly like a flat camera would, so the poses keep their meaning.
  private camera = new PerspectiveCamera(TELE_FOV, 1, 0.1, TELE_DISTANCE + 200);
  private director = new Director();
  private tele = makeRig();
  private orbitRig = makeRig();
  private focusRig = makeRig();
  private explore = makeRig();
  private view = new Matrix4();
  private planets: PlanetSystem;
  private moonAt = new Vector3();
  private focusYaw = 0;
  private prevTime = -1;
  private weight = 0;
  private width = 1;
  private height = 1;
  private spotsOn = false;
  /** Called every frame the orbit is on (and once when it goes off), for the labels and the panel. */
  onOrbit: ((state: OrbitState) => void) | null = null;
  private moon: Mesh<SphereGeometry, ShaderMaterial>;
  private glow: Mesh<PlaneGeometry, ShaderMaterial>;
  private stars: Points<BufferGeometry, ShaderMaterial>;
  private streaks: LineSegments<BufferGeometry, ShaderMaterial>;
  private flare: Mesh<PlaneGeometry, ShaderMaterial>;
  /** How far the system has been revealed, 0..1: 0 is a close-up of the Moon. */
  private reveal = 0;
  private revealFor = REVEAL[0];
  /** The fall to a planet: -1 when there is none, else 0..1. */
  private dive = -1;
  private landed: (() => void) | null = null;
  /** The planet a project page stands on: its horizon, how far it has risen, and what is left of the fall. */
  private sky = { id: null as string | null, next: null as PlanetDef | null, k: 0, fall: 0 };
  private skyAt = new Vector3();
  /** Scroll position of the last frame, in screens, and how fast the visitor flies among the stars. */
  private lastScreens = 0;
  private rush = 0;
  private aspect = 1;
  private rotation = new Matrix4();
  private euler = new Euler();
  private light = new Vector3();
  private sunAside = new Vector3();
  private map: Texture | null = null;
  private pixelRatio: number;
  private maxRatio: number;
  // Frame-time watch: if the device cannot keep up, quality steps down by itself.
  private slow = 0;
  private frames = 0;
  private lastTime = 0;

  /** Called once if the device cannot keep up even at the lowest resolution. */
  onTooSlow: (() => void) | null = null;

  constructor(private canvas: HTMLCanvasElement, private quality: Quality, strict = true) {
    // The default GPU (asking for the fast one can wake a second GPU and stall the
    // whole browser while it switches), and no 3D at all on a software renderer.
    this.renderer = new WebGLRenderer({ canvas, antialias: quality !== 'low', alpha: true, powerPreference: 'default', failIfMajorPerformanceCaveat: strict });
    // Start low; once the Moon's map is in, tune() picks the sharpest resolution this GPU draws with ease.
    this.maxRatio = Math.min(devicePixelRatio || 1, quality === 'low' ? 1 : 2);
    this.pixelRatio = Math.min(this.maxRatio, quality === 'low' ? 0.75 : 1);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setClearColor(0x000000, 0);
    applyRig(this.camera, this.director.update(this.explore, 0));

    this.stars = this.makeStars(quality === 'high' ? 900 : quality === 'medium' ? 500 : 300);
    this.glow = new Mesh(
      new PlaneGeometry(1, 1),
      new ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: { uStrength: { value: 0 }, uEclipse: { value: 0 }, uSun: { value: new Vector2() }, uTime: { value: 0 }, uNear: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending }),
    );
    this.moon = new Mesh(
      new SphereGeometry(1, quality === 'high' ? 72 : 48, quality === 'high' ? 48 : 32),
      new ShaderMaterial({
        vertexShader: MOON_VERT,
        fragmentShader: MOON_FRAG,
        uniforms: {
          uMap: { value: null },
          uLight: { value: new Vector3(0, 0, 1) },
          uRot: { value: new Matrix3() },
          uExposure: { value: 0 },
          uAmbient: { value: 0 },
          uRim: { value: 0 },
        },
      }),
    );
    this.moon.visible = false;
    this.stars.renderOrder = 0;
    this.glow.renderOrder = 1;
    this.moon.renderOrder = 2;
    this.streaks = this.makeStreaks(quality === 'high' ? 260 : quality === 'medium' ? 150 : 70);
    this.flare = new Mesh(new PlaneGeometry(1, 1), new ShaderMaterial({ vertexShader: GLOW_VERT, fragmentShader: FLARE_FRAG, uniforms: { uOn: { value: 0 } }, transparent: true, depthTest: false, depthWrite: false, blending: AdditiveBlending }));
    this.flare.renderOrder = 4;
    this.flare.visible = false;
    this.planets = new PlanetSystem(quality, (t) => this.renderer.initTexture(t));
    this.scene.add(this.stars, this.streaks, this.glow, this.moon, this.planets.group, this.flare);

    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());

    // One baked map (the palette and the relief are in it). A small one first, for everyone; the
    // sharp one comes later, when the browser is idle.
    this.ready = this.loadMap('/textures/moon-violet-512.webp').then(() => {
      this.moon.visible = true;
      this.tune();
      if (quality !== 'low') {
        const sharp = quality === 'high' && this.maxRatio > 1.25 && this.renderer.capabilities.maxTextureSize >= 4096 ? '4k' : '2k';
        const later = () => void this.loadMap(`/textures/moon-violet-${sharp}.webp`, true).catch(() => undefined);
        if ('requestIdleCallback' in window) requestIdleCallback(later, { timeout: 8000 }); else setTimeout(later, 4000);
      }
    });
  }

  /** Width of the Moon map in use: a map only ever replaces a smaller one, whatever order they arrive in. */
  private mapWidth = 0;

  /** `large`: decoded off the main thread, so a big map never stops the page. */
  private async loadMap(url: string, large = false) {
    let texture: Texture;
    if (large) {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      texture = new Texture(await createImageBitmap(await res.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
      texture.flipY = false;
      texture.needsUpdate = true;
    } else texture = await new TextureLoader().loadAsync(url);
    const width = (texture.image as { width: number }).width;
    if (width <= this.mapWidth) { texture.dispose(); return; }
    this.mapWidth = width;
    texture.colorSpace = SRGBColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.anisotropy = Math.min(large ? 8 : 2, this.renderer.capabilities.getMaxAnisotropy());
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    // Uploaded now, then swapped in: the change of map never shows as a gap or a pause mid-scroll.
    this.renderer.initTexture(texture);
    const u = this.moon.material.uniforms;
    u.uMap.value = texture;
    this.map?.dispose();
    this.map = texture;
  }

  private makeStars(count: number) {
    const place = new Float32Array(count * 3);
    const look = new Float32Array(count * 4);
    // A small seeded generator: the sky is the same on every visit.
    let seed = 20261111;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < count; i++) {
      const dust = i % 23 === 0;
      const depth = dust ? 1.1 + rnd() * 0.9 : Math.pow(rnd(), 1.6);
      place.set([rnd(), rnd(), depth], i * 3);
      const bright = rnd() > 0.965;
      const size = dust ? 7 + rnd() * 12 : bright ? 3.2 + rnd() * 1.8 : 1.1 + depth * 1.6 + rnd() * 0.6;
      const strength = dust ? 0.05 + rnd() * 0.05 : bright ? 0.95 : 0.3 + depth * 0.55;
      look.set([size, rnd(), rnd() > 0.82 ? 0.8 : rnd() * 0.25, strength], i * 4);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(place, 3));
    geometry.setAttribute('aLook', new Float32BufferAttribute(look, 4));
    const material = new ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: { uShift: { value: new Vector2() }, uTime: { value: 0 }, uPx: { value: this.pixelRatio }, uFade: { value: 0 } },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const points = new Points(geometry, material);
    points.frustumCulled = false;
    return points;
  }

  private makeStreaks(count: number) {
    const ray = new Float32Array(count * 8);
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996;
      const at = (i * 0.61803) % 1;
      const depth = (i * 0.75488) % 1;
      ray.set([a, at, depth, 0, a, at, depth, 1], i * 8);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('aRay', new Float32BufferAttribute(ray, 4));
    geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(count * 6), 3));
    const lines = new LineSegments(geometry, new ShaderMaterial({
      vertexShader: STREAK_VERT,
      fragmentShader: STREAK_FRAG,
      uniforms: { uTravel: { value: 0 }, uOn: { value: 0 }, uAspect: { value: 1 }, uColor: { value: new Color(0.82, 0.76, 1) } },
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    }));
    lines.frustumCulled = false;
    lines.visible = false;
    return lines;
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.aspect = width / Math.max(1, height);
    this.camera.aspect = this.aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  draw(f: Frame) {
    const intro = ease(f.intro);
    const radius = f.r * 2 * (0.9 + 0.1 * intro);
    const x = f.x * this.aspect + f.pointer[0] * 0.012;
    const y = f.y + f.pointer[1] * 0.012;

    this.moon.position.set(x, y, 0);
    this.moon.scale.setScalar(radius);
    this.euler.set(f.tilt + f.pointer[1] * -0.015, -Math.PI / 2 + f.spin + f.round + f.time * 0.004 + f.pointer[0] * 0.02, 0.06, 'XYZ');
    this.moon.rotation.copy(this.euler);
    // Leaving the orbit, the camera goes back to its plain place in front of the Moon. Unwinding its
    // trip round would spin everything backwards, so the Moon and the planets turn with it instead
    // and nothing is seen to rotate: the view simply pulls back.
    const through = f.orbitProgress;
    const on = f.orbit * f.orbit * (3 - 2 * f.orbit);
    const leaving = Math.min(1, Math.max(0, (through - 0.75) / 0.25));
    const carried = -(leaving * leaving * (3 - 2 * leaving)) * (orbitYaw(1) - on * orbitYaw(through));
    this.moon.quaternion.premultiply(this.turnY.setFromAxisAngle(UP, carried));
    this.moon.updateMatrixWorld();

    const dt = this.prevTime < 0 ? 0 : Math.min(0.1, Math.max(0, f.time - this.prevTime));
    this.prevTime = f.time;
    this.weight = f.orbit;
    this.moonAt.set(x, y, 0);
    // The reveal plays by itself once the section is in place, whatever the scroll does. Coming back up
    // from the last scene the system is already there.
    if (f.orbit < 0.02) this.reveal = 0;
    else if (this.reveal === 0 && f.orbitProgress > 0.6) this.reveal = 1;
    else if (f.orbit > 0.5 && this.reveal < 1) {
      this.reveal = Math.min(1, this.reveal + dt / this.revealFor);
      if (this.reveal === 1) this.revealFor = REVEAL[1];
    }
    if (this.dive >= 0 && this.dive < 1) {
      this.dive = Math.min(1, this.dive + dt / DIVE);
      if (this.dive === 1) { this.landed?.(); this.landed = null; }
    }
    this.planets.update({ dt, weight: f.orbit, progress: f.orbitProgress, moon: this.moonAt, moonRadius: radius, turn: carried, reveal: this.reveal, sky: this.horizon(f), row: f.row, aspect: this.aspect });
    this.camera.aspect = this.aspect;
    applyRig(this.camera, this.director.update(this.wanted(f.orbit, f.orbitProgress), dt));
    // The shading works in view space: the Moon's turn as the camera sees it.
    this.view.multiplyMatrices(this.camera.matrixWorldInverse, this.moon.matrixWorld);
    this.rotation.extractRotation(this.view);

    const u = this.moon.material.uniforms;
    (u.uRot.value as Matrix3).setFromMatrix4(this.rotation);
    // Going round the Moon, the sun swings to its other side.
    const [sunX, sunY, sunZ] = f.light;
    const c = Math.cos(f.round);
    const d = Math.sin(f.round);
    this.light.set(sunX * c + sunZ * d, sunY, sunZ * c - sunX * d).normalize();
    /** How much of the far side is in view, 0..1. */
    const far = (1 - c) / 2;
    (u.uLight.value as Vector3).copy(this.light);
    const e = Math.max(f.eclipse, 0.72 * far * far);
    u.uExposure.value = intro;
    u.uAmbient.value = (0.03 + 0.035 * e + 0.05 * far * far) * intro;
    u.uRim.value = (0.05 + 0.6 * e * e) * intro;
    // How large the Moon really looks (the camera may be anywhere): half its height on screen.
    const distance = Math.max(radius * 1.001, this.camera.position.distanceTo(this.moonAt));
    const tanHalf = Math.tan((this.camera.fov * Math.PI) / 360);
    const apparent = radius / (Math.sqrt(distance * distance - radius * radius) * tanHalf) / 2;
    // The aura steps back when the Moon is large on screen.
    const zoom = Math.min(1, Math.max(0, (apparent - 0.45) / 0.9));

    const g = this.glow.material.uniforms;
    this.glow.position.copy(this.moonAt);
    // Facing the camera itself, so the aura meets the limb all round, even off-axis and close up.
    this.glow.lookAt(this.camera.position);
    // Inside the orbit the corona sits among the planets: the ones in front of the Moon hide it.
    this.glow.material.depthTest = f.orbit > 0.001 || f.row > 0;
    // Scaled to the silhouette, which is a little larger than the radius when seen from near.
    this.glow.scale.setScalar(radius * (distance / Math.sqrt(distance * distance - radius * radius)) * 2 * AURA_SPAN);
    g.uStrength.value = (0.5 + 0.8 * Math.pow(e, 2.0)) * intro;
    g.uEclipse.value = e;
    (g.uSun.value as Vector2).set(this.light.x, this.light.y);
    g.uTime.value = f.time;
    g.uNear.value = zoom;

    // The planets stand beside the Moon, not in front of the sun: for them it never hides further than 150°.
    const edge = Math.hypot(this.light.x, this.light.y);
    this.planets.light(this.camera, this.sunAside.set(this.light.x, this.light.y, Math.max(this.light.z, -1.732 * edge)).normalize());

    // The sun as a spark on the edge of the Moon: the flash of the opening, the dawn on the far side and the
    // last light of the total eclipse.
    const dawn = this.light.z < 0 ? far * far * smoothstep(Math.min(1, Math.max(0, (edge - 0.1) / 0.3))) : 0;
    const spark = Math.max(f.flash, 0.5 * dawn, 0.34 * f.row * f.row);
    this.flare.visible = spark > 0.002;
    if (this.flare.visible) {
      // On the edge of the disc, where the sun is about to come out.
      this.flare.position.set(x + radius * (edge > 0.02 ? this.light.x / edge : -0.93), y + radius * (edge > 0.02 ? this.light.y / edge : 0.37), 0.1);
      this.flare.scale.setScalar(f.flash ? radius * (3.4 + 3.4 * f.flash) : 1.5);
      this.flare.material.uniforms.uOn.value = spark;
    }
    const pulling = this.reveal > 0 && this.reveal < 1 ? Math.sin(Math.PI * Math.min(1, this.reveal / 0.55)) * f.orbit : 0;
    const falling = this.dive > 0 ? this.dive * this.dive : 0;
    // Among the constellations the stars rush past as fast as the visitor scrolls, and hang still when they stop.
    const moved = Math.min(0.2, Math.max(-0.2, f.screens - this.lastScreens));
    this.lastScreens = f.screens;
    if (dt > 0) this.rush += (Math.min(1, (Math.abs(moved) / dt) * 0.8) * f.fly - this.rush) * Math.min(1, dt * 5);
    const speed = Math.max(pulling, falling, 0.6 * this.rush);
    this.streaks.visible = speed > 0.01;
    if (this.streaks.visible) {
      const w = this.streaks.material;
      w.uniforms.uOn.value = speed;
      w.uniforms.uAspect.value = this.aspect;
      w.uniforms.uTravel.value += falling ? 1.1 * falling * dt : pulling ? -0.9 * pulling * dt : 0.5 * moved;
      // Falling, they pass in front of the planet.
      w.depthTest = !falling;
      this.streaks.renderOrder = falling ? 5 : 0;
    }

    // The stars turn with the camera, so a move round the Moon reads as travel.
    const rig = this.director.rig;
    const s = this.stars.material.uniforms;
    (s.uShift.value as Vector2).set(f.pointer[0] * -0.006 - (rig.yaw - carried) * 0.08 - f.round * 0.16, f.screens * 0.05 + f.pointer[1] * -0.006 + rig.pitch * 0.12);
    s.uTime.value = f.time;
    s.uFade.value = Math.min(1, f.intro * 2.2) * f.stars;

    this.renderer.render(this.scene, this.camera);
    this.warm();
    this.report();
    this.watch(f);
  }

  /** The rig of whatever the camera follows now. */
  private wanted(weight: number, progress: number): Rig {
    copyRig(this.explore, this.tele);
    if (weight > 0) {
      this.makeOrbitRig(progress);
      const w = weight * weight * (3 - 2 * weight);
      mixRig(this.explore, this.tele, this.orbitRig, w);
    }
    const src = this.director.source;
    if (src.kind === 'focus') {
      const rig = this.makeFocusRig(src.id);
      if (rig) return rig;
    }
    return this.explore;
  }

  /** The exploration: the system comes in, holds still while the section scrolls, and goes. */
  private makeOrbitRig(s: number) {
    const r = this.orbitRig;
    const reach = this.planets.reach * this.moon.scale.x;
    // A steady view of the whole system, centred on the Moon: no zoom, no lean, only a slow drift round.
    r.target.copy(this.moonAt);
    r.yaw = orbitYaw(s);
    // Tall screens look down on the system more, so the orbits use their height.
    const tall = this.aspect < 0.85;
    const k = pull(this.reveal);
    r.yaw -= 1.1 * (1 - k);
    r.pitch = mix(0.04, tall ? 0.78 : 0.4, k);
    // Wide enough for the outermost orbit with room to spare, so the system is seen from afar.
    // On tall screens the view stops short of that, or the planets would be specks.
    const system = Math.min(3, Math.max(1.2, (reach * 1.12) / this.aspect));
    // It opens on a close-up of the Moon and pulls back at speed until the whole system is in view.
    r.frame = Math.exp(mix(Math.log(this.moon.scale.x * 0.95), Math.log(system), k));
    r.fov = mix(52, 30, k);
    // Wide screens: a little to the right and down, clear of the heading.
    r.shiftX = tall ? 0 : 0.07 * k;
    r.shiftY = tall ? 0 : -0.08 * k;
  }

  /** Close on one planet, from outside its orbit, with the Moon behind it. The planet sits to the left
   *  of the panel on wide screens, above it on tall ones. It follows the planet round its orbit. */
  private makeFocusRig(id: string): Rig | null {
    const p = this.planets.where(id);
    if (!p) return null;
    const r = this.focusRig;
    const tall = this.aspect < 0.85;
    // Still centred on the Moon: the camera stands on the line from the Moon through the planet,
    // beyond the planet, so following it round its orbit is a turn about the Moon.
    r.target.copy(this.moonAt);
    const out = this.tmpV.copy(p.at).sub(this.moonAt);
    r.out = Math.hypot(out.x, out.z);
    r.lift = out.y;
    this.focusYaw = nearAngle(Math.atan2(out.x, out.z), this.focusYaw);
    r.yaw = this.focusYaw;
    // From a little above the plane of the orbits, so the other planets pass below the line of sight.
    r.pitch = 0.4;
    r.frame = p.radius / (tall ? 0.25 : 0.38);
    r.fov = 34;
    r.shiftX = tall ? 0 : -0.36;
    r.shiftY = tall ? 0.44 : 0.02;
    if (this.dive >= 0) {
      // The fall: straight down until the ground is all there is.
      const k = Math.pow(this.dive, 2.4);
      const fov = mix(r.fov, 62, k);
      r.frame = Math.exp(mix(Math.log(r.frame), Math.log(p.radius * 1.12 * Math.tan((fov * Math.PI) / 360)), k));
      r.fov = fov;
      r.pitch = mix(r.pitch, 0.12, k);
      r.shiftX *= 1 - smoothstep(this.dive);
      r.shiftY *= 1 - smoothstep(this.dive);
    }
    return r;
  }

  /** Where the planet of a project page stands: a great curve of ground across the foot of the first screen.
   *  It goes down with the scroll, and leaves the frame. Null when there is none to draw. */
  private horizon(f: Frame) {
    const s = this.sky;
    // Taking off to the orbit: the close-up of the Moon covers the change.
    if (!s.next && s.id && f.orbit > 0.02) { gsap.killTweensOf(s); s.id = null; s.k = 0; }
    if (s.next && !s.id && f.orbit <= 0.02) {
      s.id = s.next.id;
      gsap.fromTo(s, { k: 0, fall: 0 }, { k: 1, duration: 1.7, ease: 'power3.out' });
    }
    if (!s.id || s.k <= 0) return null;
    const tall = this.aspect < 0.85;
    const radius = tall ? 1.35 : Math.max(1.8, 1.6 * this.aspect);
    const top = (tall ? 0.2 : 0.46) * s.k - 0.35 * (1 - s.k) + 1.25 * s.fall - f.screens * 1.1 + f.pointer[1] * 0.02;
    if (top < -0.5) return null;
    // On a wide screen it rises on the side of the film and falls away under the text.
    this.skyAt.set((tall ? 0 : 0.36 * this.aspect) - f.pointer[0] * 0.03, -1 - radius + top, -radius - 0.5);
    return { id: s.id, at: this.skyAt, radius };
  }

  private tmpV = new Vector3();
  private turnY = new Quaternion();

  /** Tell the page where the planets are. */
  private report() {
    if (!this.onOrbit) return;
    const on = this.weight > 0.001;
    if (!on && !this.spotsOn) return;
    this.spotsOn = on;
    const src = this.director.source;
    this.onOrbit({
      weight: this.weight,
      spots: on ? this.planets.spots(this.camera, this.width, this.height) : [],
      focus: src.kind === 'focus' ? src.id : null,
      travel: this.director.progress,
      reveal: this.reveal,
    });
  }

  // ---- The orbit, as the page sees it ----

  get busy() { return this.weight > 0.001 || this.rush > 0.01 || !this.director.settled || gsap.isTweening(this.sky); }

  setPlanets(defs: PlanetDef[]) {
    // Only the data: no shader is compiled and no texture fetched until the section comes near.
    this.planets.set(defs);
  }

  /** Draw the whole system once into a single pixel, far from the orbit, so the driver finishes
   *  preparing every shader before the first frame that shows the planets. */
  private warmed = true;
  private warm() {
    if (this.warmed || this.weight > 0.001) return;
    this.warmed = true;
    // Show everything for the one draw, then put every object's visibility back as it was.
    const shown: [Object3D, boolean][] = [];
    for (const part of [this.planets.group, this.streaks]) part.traverse((o) => { shown.push([o, o.visible]); o.visible = true; });
    this.renderer.setScissorTest(true);
    this.renderer.setScissor(0, 0, 1, 1);
    this.renderer.render(this.scene, this.camera);
    this.renderer.setScissorTest(false);
    for (const [o, v] of shown) o.visible = v;
  }

  /** The projects section is near: start streaming the planets' textures, and prepare their
   *  shaders with one tiny draw at the next quiet moment. Nothing of the planets is done before. */
  prefetchPlanets() {
    this.planets.prefetch();
    // In the background where the browser can compile in parallel; the tiny draw finishes the job.
    if (this.renderer.extensions.has('KHR_parallel_shader_compile')) {
      const shown = this.planets.group.visible;
      this.planets.group.visible = true;
      void this.renderer.compileAsync(this.scene, this.camera).catch(() => undefined);
      this.planets.group.visible = shown;
    }
    this.warmed = false;
  }
  /** Leaving the page: stop fetching. */
  cancelPlanetLoads() { this.planets.cancel(); }
  showPlanets(ids: string[]) {
    this.planets.show(ids);
    // The framing of the exploration changes with the planets on show: blend into it, never cut.
    if (this.weight > 0 && this.director.source.kind === 'explore') this.director.follow({ kind: 'explore' }, 1.4);
  }
  hover(id: string | null) { this.planets.hover(id); }

  /** Fly to a planet, or back to the exploration with null. */
  focus(id: string | null) {
    const src = this.director.source;
    const current = src.kind === 'focus' ? src.id : null;
    if (id === current) return;
    if (id && !this.planets.has(id)) return;
    if (id && !current) this.focusYaw = this.director.rig.yaw;
    this.director.follow(id ? { kind: 'focus', id } : { kind: 'explore' }, id ? 1.9 : 1.6);
    this.planets.focus(id);
    // Close up, the planet gets its large texture set.
    if (id) this.planets.sharpen(id);
  }

  /** Fall to the planet the camera is on. Resolves when the ground fills the screen. */
  fall(): Promise<void> {
    this.dive = 0;
    return new Promise((done) => { this.landed = done; });
  }

  /** The page now on screen belongs to a planet (its horizon rises) or to none (it goes down).
   *  `fell`: the visitor has just fallen to it, with the screen covered: come out close to the ground. */
  land(def: PlanetDef | null, fell = false) {
    const s = this.sky;
    this.dive = -1;
    s.next = def;
    if (def) {
      this.planets.ensure(def);
      this.planets.sharpen(def.id);
    }
    if (def && fell) {
      this.director.cut();
      this.planets.focus(null);
      gsap.killTweensOf(s);
      s.id = def.id;
      s.k = 1;
      gsap.fromTo(s, { fall: 1 }, { fall: 0, duration: 2.4, ease: 'power3.out' });
    } else if (s.id && s.id !== def?.id) gsap.to(s, { k: 0, fall: 0, duration: 0.6, ease: 'power2.in', overwrite: true, onComplete: () => { s.id = null; } });
  }

  /** The planet under a point of the screen, in CSS pixels. */
  pick(x: number, y: number, margin = 22): string | null {
    if (this.weight < 0.5) return null;
    return this.planets.pick(this.camera, this.width, this.height, x, y, margin);
  }

  /** Adaptive quality: every 40 frames, look at how many arrived late (under ~14 fps, so the
   *  frames the controller skips on purpose when nothing moves, even on a 30 fps screen, are not
   *  mistaken for slowness). Too many: the resolution drops a quarter step (down to 0.5). Several
   *  clean windows in a row: a quarter step back. Still slow at the lowest resolution for three
   *  windows in a row, or a run of frames that take a fifth of a second or more: no 3D. */
  private good = 0;
  private hopeless = 0;
  private stalls = 0;
  private watch(f: Frame) {
    const now = f.time;
    const dt = now - this.lastTime;
    this.lastTime = now;
    // The first frames, and any gap of seconds (a hidden tab, a sleeping laptop), say nothing.
    if (f.intro < 1 || dt <= 0 || dt > 2 || document.hidden) return;
    if (dt > 0.2) {
      if (++this.stalls >= 5) {
        // A busy moment on a computer that draws well: first try with less resolution.
        if (this.pixelRatio <= 1) { this.giveUp(); return; }
        this.setRatio(1);
        this.stalls = 0;
      }
    } else this.stalls = 0;
    this.frames++;
    if (dt > 0.07) this.slow++;
    if (this.frames < 40) return;
    if (this.slow > 12) {
      this.good = 0;
      if (this.pixelRatio > 0.5) this.setRatio(Math.max(0.5, this.pixelRatio - 0.25));
      else if (++this.hopeless >= 3) this.giveUp();
    } else {
      this.hopeless = 0;
      if (this.slow === 0 && ++this.good >= 4 && this.pixelRatio < this.maxRatio) {
        this.good = 0;
        this.setRatio(Math.min(this.maxRatio, this.pixelRatio + 0.25));
      }
    }
    this.frames = 0;
    this.slow = 0;
  }

  private giveUp() {
    const give = this.onTooSlow;
    this.onTooSlow = null;
    give?.();
  }

  /** Time a few real frames, GPU included, and keep the sharpest resolution that leaves most of the
   *  frame free (the planets cost more than the Moon alone). It is also the most watch() goes back to. */
  private tune() {
    if (this.quality === 'low' || !this.canvas.clientWidth) return;
    const gl = this.renderer.getContext();
    const pixel = new Uint8Array(4);
    const time = () => {
      const from = performance.now();
      this.renderer.render(this.scene, this.camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits for the GPU
      return performance.now() - from;
    };
    for (const ratio of [this.maxRatio, 1.5, 1.25, 1]) {
      if (ratio > this.maxRatio) continue;
      this.setRatio(ratio);
      time(); // the first one prepares the shaders
      // The best of a few: the page is still busy loading, and that is not the GPU's fault.
      if (Math.min(time(), time(), time(), time()) < 7) break;
    }
    this.maxRatio = this.pixelRatio;
  }

  private setRatio(ratio: number) {
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.stars.material.uniforms.uPx.value = ratio;
    this.renderer.setSize(this.canvas.clientWidth, this.canvas.clientHeight, false);
  }

  dispose() {
    this.planets.dispose();
    this.map?.dispose();
    this.moon.geometry.dispose();
    this.moon.material.dispose();
    this.glow.geometry.dispose();
    this.glow.material.dispose();
    for (const part of [this.stars, this.streaks, this.flare]) { part.geometry.dispose(); part.material.dispose(); }
    gsap.killTweensOf(this.sky);
    this.renderer.dispose();
  }
}
