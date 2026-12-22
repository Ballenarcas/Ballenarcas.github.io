// Where the Moon is and how large, for every scene of the journey. Poses hold placement only:
// the light comes from one value, the eclipse, which follows the scroll of the whole page.
// x, y: centre of the Moon in half-viewport units (0,0 is the centre of the screen, +y is up).
// r: radius as a fraction of the viewport height. tilt, spin: rotation of the surface, in radians.
// round: how far the visitor has gone round the Moon, in radians; the surface and the sun turn with it, so
//   half a turn is its far side. fly: among the stars, 0..1. row: the planets lined up behind it, 0..1.

export interface Pose {
  x: number;
  y: number;
  r: number;
  tilt: number;
  spin: number;
  round: number;
  fly: number;
  row: number;
}

export type PoseKey = 'hero' | 'about' | 'skills' | 'projects' | 'orbit' | 'contact' | 'detail' | 'detail-end' | 'page';

const TURN = Math.PI * 2;
const near = { round: 0, fly: 0, row: 0 };
const after = { round: -TURN, fly: 0, row: 0 };

const wide: Record<PoseKey, Pose> = {
  // 01 A small full violet Moon hanging in space.
  hero: { x: 0, y: 0.3, r: 0.158, tilt: 0.1, spin: 0, ...near },
  // 02 The far side: the visitor has gone half-way round, the sun is behind and about to rise.
  about: { x: 0.45, y: -0.04, r: 0.385, tilt: 0.16, spin: 0.35, ...near, round: -TURN * 0.468 },
  // 03 Back to the near side, it sinks to the bottom-right corner: the constellations take the sky.
  skills: { x: 1.06, y: -1.4, r: 0.32, tilt: 0.34, spin: 0.85, ...after, fly: 1 },
  // 04 Low orbit: a large Moon below the expeditions, only its edge still lit.
  projects: { x: -0.85, y: -1.2, r: 1.15, tilt: 0.62, spin: 1.35, ...after },
  // 04 with the 3D orbit: the Moon in the middle, the hub the project planets turn around.
  orbit: { x: 0, y: 0, r: 0.15, tilt: 0.3, spin: 1.35, ...after },
  // 05 Total eclipse, large enough for the last words to sit inside the dark disc, the corona round them.
  contact: { x: 0, y: 0, r: 0.41, tilt: 0.3, spin: 1.6, ...after, row: 1 },
  // Inner pages: small and high in the corner, away from the reading column.
  detail: { x: 0.9, y: 0.68, r: 0.12, tilt: 0.3, spin: 0.6, ...near },
  'detail-end': { x: 0, y: 0, r: 0.41, tilt: 0.3, spin: 1.2, ...near },
  page: { x: 0.9, y: 0.68, r: 0.12, tilt: 0.14, spin: 0.3, ...near },
};

// Portrait screens: the Moon stays out of the way of the text.
const tall: Record<PoseKey, Pose> = {
  hero: { ...wide.hero, x: 0, y: 0.34, r: 0.125 },
  about: { ...wide.about, x: 1.0, y: 0.9, r: 0.13 },
  skills: { ...wide.skills, x: 1.04, y: 0.92, r: 0.15 },
  projects: { ...wide.projects, x: 0, y: -2.25, r: 0.9 },
  orbit: { ...wide.orbit, y: 0.02, r: 0.085 },
  contact: { ...wide.contact, r: 0.3 },
  detail: { ...wide.detail, x: 1.0, y: 0.9, r: 0.11 },
  'detail-end': { ...wide['detail-end'], r: 0.3 },
  page: { ...wide.page, x: 1.0, y: 0.9, r: 0.11 },
};

export function poseFor(key: PoseKey, aspect: number): Pose {
  return (aspect < 0.85 ? tall : wide)[key] ?? wide.hero;
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A pose a little later in its own scene, 0..1: on the far side the visitor keeps going round, and day breaks. */
export const drift = (key: PoseKey, pose: Pose, t: number): Pose => (key === 'about' ? { ...pose, round: pose.round - 0.42 * t } : pose);

export function mixPose(a: Pose, b: Pose, t: number): Pose {
  return {
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    // Sizes are blended on a log scale, so the growth feels even.
    r: Math.exp(mix(Math.log(a.r), Math.log(b.r), t)),
    tilt: mix(a.tilt, b.tilt, t),
    spin: mix(a.spin, b.spin, t),
    round: mix(a.round, b.round, t),
    fly: mix(a.fly, b.fly, t),
    row: mix(a.row, b.row, t),
  };
}

/** The eclipse (0 full Moon … 1 total) for a scroll progress of the page (0 … 1). */
export function eclipseFor(progress: number): number {
  // A short calm at the top, so the first screen is a full Moon, then an even advance to the end.
  const t = Math.min(1, Math.max(0, (progress - 0.015) / 0.975));
  return t;
}

/** Direction towards the sun, in view space (+z is the viewer), for an eclipse value.
 *  The sun swings along one path from in front of the Moon to behind it, so the shadow always enters
 *  from the same side. Over the last stretch it hides for good and climbs to the upper left, where its
 *  last spark is clear of the words and the planets. Past 1 (the opening) it is right behind. */
export function sunFor(eclipse: number): [number, number, number] {
  const k = Math.min(1, Math.max(0, (eclipse - 0.84) / 0.16));
  const last = k * k * (3 - 2 * k);
  const degrees = eclipse <= 1 ? 150 * eclipse + 24 * last : Math.min(180, 174 + 30 * (eclipse - 1));
  const theta = (degrees * Math.PI) / 180;
  const s = Math.sin(theta);
  return [-s * mix(0.93, 0.64, last), s * mix(0.37, 0.77, last), Math.cos(theta)];
}
