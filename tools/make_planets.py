"""Draws the project planets and writes the files the site loads. Needs only numpy and Pillow.

Each planet is a function of the point on the sphere (3D noise), so its maps have no seam and no
stretched poles. Output, in public/textures/planets/, for each size (256, 512 and 1024 wide):
  <slug>_albedo_<w>.webp  RGB colour (sRGB), A cloud cover
  <slug>_normal_<w>.webp  RGB tangent normal (x east, y south), A roughness
  <slug>_data_<w>.webp    RGB light the surface gives off (half, gamma 2.2), A gloss
and <slug>_still.webp, a picture of the planet for the pages without the 3D scene.

Run: python tools/make_planets.py [--draft] [slug ...]     --draft: stills only, quickly.
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent.parent / 'public' / 'textures' / 'planets'
KEY = np.array([-0.62, 0.5, 0.6]) / np.linalg.norm([-0.62, 0.5, 0.6])  # the scene's key light


# ---- Noise ----
def lattice(ix, iy, iz, seed):
    """A repeatable random number, 0..1, for each lattice point."""
    h = (ix.astype(np.uint32) * np.uint32(374761393)) ^ (iy.astype(np.uint32) * np.uint32(668265263)) \
        ^ (iz.astype(np.uint32) * np.uint32(2147483647)) ^ np.uint32(seed * 1274126177 & 0xFFFFFFFF)
    h = (h ^ (h >> np.uint32(13))) * np.uint32(1274126177)
    h = (h ^ (h >> np.uint32(16))) * np.uint32(2246822519)
    return ((h ^ (h >> np.uint32(15))) & np.uint32(0xFFFFFF)).astype(np.float32) / 0xFFFFFF


def noise(p, seed):
    """Smooth value noise, 0..1."""
    i = np.floor(p).astype(np.int32)
    f = (p - i).astype(np.float32)
    f = f * f * f * (f * (f * 6 - 15) + 10)
    out = 0
    for dx in (0, 1):
        wx = f[..., 0] if dx else 1 - f[..., 0]
        for dy in (0, 1):
            wy = f[..., 1] if dy else 1 - f[..., 1]
            for dz in (0, 1):
                wz = f[..., 2] if dz else 1 - f[..., 2]
                out = out + wx * wy * wz * lattice(i[..., 0] + dx, i[..., 1] + dy, i[..., 2] + dz, seed)
    return out


def fbm(p, octaves, seed, gain=0.5):
    total, amp, norm = 0, 1.0, 0
    for o in range(octaves):
        total = total + amp * noise(p * 2.03 ** o + 17.3 * o, seed + o)
        norm += amp
        amp *= gain
    return total / norm


def ridged(p, octaves, seed):
    total, amp, norm = 0, 1.0, 0
    for o in range(octaves):
        total = total + amp * (1 - np.abs(2 * noise(p * 2.07 ** o + 9.1 * o, seed + o) - 1)) ** 2
        norm += amp
        amp *= 0.5
    return total / norm


def cells(p, seed):
    """Distances to the nearest and second nearest random points, and the nearest one's number."""
    i = np.floor(p).astype(np.int32)
    f = p - i
    d1 = np.full(p.shape[:-1], 9.0, np.float32)
    d2 = d1.copy()
    who = np.zeros_like(d1)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = (i[..., 0] + dx, i[..., 1] + dy, i[..., 2] + dz)
                d = np.sqrt((dx + lattice(*c, seed) - f[..., 0]) ** 2 + (dy + lattice(*c, seed + 1) - f[..., 1]) ** 2
                            + (dz + lattice(*c, seed + 2) - f[..., 2]) ** 2)
                near = d < d1
                d2 = np.where(near, d1, np.minimum(d2, d))
                who = np.where(near, lattice(*c, seed + 3), who)
                d1 = np.where(near, d, d1)
    return d1, d2, who


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def rgb(hexa):
    return np.array([int(hexa[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def ramp(x, *stops):
    """A colour from a gradient of (position, '#hex') stops."""
    at = [s[0] for s in stops]
    cs = np.array([rgb(s[1]) for s in stops])
    return np.stack([np.interp(x, at, cs[:, k]) for k in range(3)], -1).astype(np.float32)


def warp(p, freq, amount, seed, octaves=3):
    return p + amount * (np.stack([fbm(p * freq + 31 * k, octaves, seed + 40 * k) for k in range(3)], -1) - 0.5)


def swirl(p, centre, turns, tight):
    """Turn the points round a centre, more the closer they are: a storm."""
    c = np.array(centre, np.float32) / np.linalg.norm(centre)
    k = p @ c
    a = (turns * np.exp(-(1 - k) * tight))[..., None]
    return p * np.cos(a) + np.cross(np.broadcast_to(c, p.shape), p) * np.sin(a) + c * k[..., None] * (1 - np.cos(a)), 1 - k


# ---- The planets. Each returns colour, height, light, roughness, gloss, clouds ----
def cielith(p):
    """CIELITH: a night-blue giant with one great storm, its rings and an aurora round the pole."""
    q, d = swirl(p, (0.55, 0.42, 0.72), 5.0, 26)
    q, _ = swirl(q, (-0.7, -0.35, 0.3), -3.4, 60)
    q, _ = swirl(q, (-0.1, -0.5, -0.85), 3.6, 50)
    flow = warp(q * [1, 2.6, 1], 2.2, 0.42, 3, 4)
    lat = q[..., 1] + 0.10 * (fbm(flow * [2.2, 3, 2.2], 5, 11) - 0.5) + 0.035 * (fbm(flow * [6, 22, 6], 4, 19) - 0.5)
    one = np.zeros_like(lat)
    band = fbm(np.stack([lat * 6.5, one + 3.7, one + 1.9], -1), 3, 7, 0.55)
    streak = fbm(flow * [3, 30, 3], 5, 23)
    x = np.clip((band - 0.5) * 2.0 + 0.5 + 0.30 * (streak - 0.5), 0, 1)
    col = ramp(x, (0, '#090b2c'), (0.25, '#1b1f66'), (0.45, '#343a9e'), (0.62, '#6166cf'), (0.8, '#a99cf0'), (1, '#efe6ff'))
    # The great storm: a pale collar round a dark eye.
    collar = np.exp(-((d - 0.05) / 0.018) ** 2)
    col = mix(col, rgb('#d9ccff'), (0.65 * collar * (0.6 + 0.8 * (streak - 0.2)))[..., None].clip(0, 1))
    col = mix(col, rgb('#1a1556'), (0.75 * np.exp(-(d / 0.022) ** 2))[..., None])
    col *= mix(1, 0.55, step(0.72, 1.0, np.abs(p[..., 1])))[..., None]
    curtain = p[..., 1] + 0.05 * (fbm(p * 5, 3, 51) - 0.5)
    aurora = np.exp(-((curtain - 0.86) / 0.028) ** 2) * (0.35 + 1.1 * fbm(p * [26, 2, 26], 3, 57))
    light = aurora[..., None] * rgb('#6fe8e0') * 0.7 + np.exp(-((curtain - 0.81) / 0.05) ** 2)[..., None] * rgb('#8a5cff') * 0.35
    return col, 0.012 * x + 0.01 * streak, light, one + 0.75, one + 0.10, None


def boost(p):
    """Booost: ice plates over a bright sea; the light beats through the cracks (the pulse is in the shader)."""
    w = warp(p, 2.6, 0.32, 5)
    d1, d2, who = cells(w * 2.3, 60)
    e1, e2, _ = cells(warp(p, 5, 0.16, 25) * 6.5, 70)
    big, small = d2 - d1, e2 - e1
    rough = fbm(p * 9, 5, 80)
    zone = step(0.44, 0.62, fbm(p * 1.7, 3, 90))
    ice = ramp(np.clip(0.5 * who + 0.75 * (rough - 0.25), 0, 1),
               (0, '#081426'), (0.4, '#163253'), (0.7, '#3a6796'), (0.88, '#8fbfe6'), (1, '#f1faff'))
    open_ = mix(0.35, 1, step(0.40, 0.62, fbm(p * 1.4 + 9, 3, 93)))
    rift = 1 - step(0.01, 0.09 * open_ + 0.01, big + 0.05 * (rough - 0.5))
    vein = (1 - step(0.015, 0.09, small)) * mix(0.15, 1, zone)
    col = mix(ice, rgb('#071226'), np.maximum(0.9 * rift, 0.55 * vein)[..., None])
    frost = step(0.70, 0.88, np.abs(p[..., 1]) + 0.22 * (rough - 0.5))
    col = mix(col, rgb('#e6f4ff'), (0.8 * frost * (1 - rift))[..., None])
    core = np.exp(-(np.maximum(big, 0) / (0.020 * open_)) ** 2) * mix(0.45, 1, open_)
    halo = np.exp(-(np.maximum(big, 0) / (0.085 * open_)) ** 2) * open_
    glint = np.exp(-(np.maximum(small, 0) / 0.022) ** 2) * zone * (1 - frost)
    light = core[..., None] * rgb('#d8f4ff') * 0.8 + halo[..., None] * rgb('#2f8dff') * 0.42 + glint[..., None] * rgb('#5fb8ff') * 0.30
    h = 0.030 * step(0.0, 0.22, big) + 0.008 * step(0, 0.1, small) + 0.020 * rough
    return col, h, light, mix(0.25, 0.8, rough), 0.45 * (1 - rift) * step(0.3, 0.7, who), None


def ciclo(p):
    """Ciclo: a world drawn in steps, like a contour map, each level resting on the one below."""
    w = warp(p, 1.7, 0.55, 14)
    raw = fbm(w * 1.75, 4, 21, 0.42)
    x = np.clip((raw - 0.28) / 0.44, 0, 0.999) * 9
    level = np.floor(x)
    part = np.where(raw > 0.72, 0.5, x - level)  # the top level is a plain: nothing rises from it
    rough = fbm(p * 14, 4, 33)
    col = ramp((level + 0.35 * (rough - 0.5) + 0.25 * part) / 8.5, (0, '#03201f'), (0.22, '#07403d'), (0.45, '#12766a'), (0.68, '#3fb79d'),
               (0.86, '#7fe0c0'), (1, '#b9ffdf'))
    edge = np.exp(-(part / 0.10) ** 2) * (level > 0)
    foot = np.exp(-((1 - part) / 0.16) ** 2)
    col = mix(col, rgb('#e6fff4'), (0.45 * edge)[..., None]) * (1 - 0.45 * foot)[..., None]
    light = edge[..., None] * rgb('#7dffd8') * (0.10 + 0.32 * step(3, 0, level))[..., None]
    h = 0.016 * (level + step(0, 0.14, part)) + 0.004 * rough
    mist = step(0.56, 0.78, fbm(warp(p, 2, 0.7, 71) * [2.2, 4.5, 2.2], 5, 77)) * 0.5
    return col, h, light, mix(0.75, 0.3, level < 2), np.where(level < 2, 0.35, 0.03), mist


def aceituna(p):
    """Mercadito: a living world of olive country, fields, ochre ranges and a green sea."""
    w = warp(p, 1.5, 0.6, 2, 4)
    land = fbm(w * 1.55, 7, 9) + 0.02
    shore = 0.505
    up = np.clip((land - shore) / 0.22, 0, 1)
    range_ = ridged(w * 3.2, 5, 41) * step(0.05, 0.45, up)
    rough = fbm(p * 16, 4, 47)
    dry = step(0.42, 0.62, fbm(p * 2.4 + 5, 4, 61) + 0.12 * (0.4 - np.abs(p[..., 1])))
    green = ramp(np.clip(rough * 0.9 + 0.1, 0, 1), (0, '#223510'), (0.5, '#4d6a1e'), (1, '#93a83f'))
    gold = ramp(np.clip(rough, 0, 1), (0, '#7a5a1f'), (0.5, '#b98f3c'), (1, '#e6cb82'))
    col = mix(green, gold, dry[..., None])
    # Fields: patches of slightly different crops on the low ground.
    f1, f2, crop = cells(warp(p, 7, 0.05, 88) * 15, 83)
    plain = (1 - step(0.25, 0.5, up)) * step(0.02, 0.08, up)
    col *= (1 + plain * (0.55 * (crop - 0.5) - 0.25 * (1 - step(0, 0.09, f2 - f1))))[..., None]
    col = mix(col, ramp(np.clip(range_ * 0.8 + 0.3 * rough, 0, 1), (0, '#4b3a1d'), (0.55, '#9a7a4a'), (1, '#f3e9d2')),
              (step(0.35, 0.7, range_) * 0.85)[..., None])
    deep = np.clip((shore - land) / 0.2, 0, 1)
    sea = ramp(deep, (0, '#4fb3a0'), (0.10, '#1f7f80'), (0.35, '#0e4d5e'), (1, '#062437'))
    wet = 1 - step(shore - 0.002, shore + 0.004, land)
    col = mix(col, rgb('#e2cf93'), ((1 - step(0, 0.035, up)) * 0.7)[..., None])
    col = mix(col, sea, wet[..., None])
    cap = step(0.86, 0.93, np.abs(p[..., 1]) + 0.12 * (rough - 0.5))
    col = mix(col, rgb('#eef4ee'), cap[..., None])
    h = (1 - wet) * (0.02 * up + 0.05 * range_ + 0.016 * rough)
    c, _ = swirl(p, (0.5, 0.5, 0.7), 2.6, 18)
    c, _ = swirl(c, (-0.6, -0.4, 0.6), -2.8, 16)
    c, _ = swirl(c, (0.2, -0.3, -0.9), 2.4, 14)
    cloud = fbm(warp(c, 2.4, 0.7, 91, 4) * [2.1, 3.4, 2.1], 7, 95, 0.56)
    return col, h, np.zeros_like(col), mix(0.8, 0.12, wet), wet * 0.85 * (1 - cap), step(0.49, 0.67, cloud) * 0.95


def votify(p):
    """Votify: a violet world at night; every point of light is a vote, gathered in cities."""
    w = warp(p, 1.8, 0.5, 6, 4)
    land = fbm(w * 1.9, 6, 13)
    rough = fbm(p * 11, 5, 17)
    ground = step(0.47, 0.53, land)
    col = mix(ramp(np.clip(rough, 0, 1), (0, '#120634'), (1, '#2b1170')),
              ramp(np.clip(1.5 * (land - 0.45) + 0.7 * rough, 0, 1), (0, '#3a1a86'), (0.4, '#6a3bd0'), (0.7, '#9a62f5'), (1, '#cf94ff')), ground[..., None])
    town = step(0.50, 0.72, fbm(warp(p, 4, 0.2, 35) * 3.6, 4, 37)) * ground
    light = 0
    for freq, size, power, seed in ((26, 0.30, 0.95, 101), (52, 0.34, 0.8, 111)):
        d1, _, who = cells(p * freq, seed)
        lit = (who > 1 - 0.95 * town) * town
        dot = np.exp(-(d1 / size) ** 2) * lit * power
        light = light + dot[..., None] * np.where((who * 7 % 1 > 0.55)[..., None], rgb('#ffd9f4'), rgb('#ff5fd2'))
    light = light + (town ** 2)[..., None] * rgb('#ff3fc4') * 0.13
    # Roads between the cities.
    r1, r2, _ = cells(warp(p, 4, 0.12, 125) * 4.6, 121)
    light = light + (np.exp(-((r2 - r1) / 0.012) ** 2) * ground * (0.12 + 0.5 * town))[..., None] * rgb('#ff8fe0') * 0.6
    h = 0.02 * ground + 0.035 * ground * ridged(w * 3, 4, 131) + 0.012 * rough
    return col, h, light, mix(0.35, 0.7, ground), mix(0.1, 0.03, ground), None


def dawn(p):
    """next: the undiscovered world. Coral land and rose seas under a first light, with nothing built on it."""
    w = warp(p, 1.5, 0.6, 41, 4)
    land = fbm(w * 1.8, 6, 211)
    rough = fbm(p * 13, 5, 217)
    dunes = ridged(warp(p * [1, 2.2, 1], 3, 0.35, 221) * 3.2, 5, 223)
    ground = step(0.485, 0.515, land)
    sea = ramp(np.clip(1.6 * (land - 0.22) + 0.25 * rough, 0, 1), (0, '#2c1136'), (0.45, '#6a2a5c'), (1, '#c86a86'))
    soil = ramp(np.clip(2.2 * (land - 0.5) + 0.55 * dunes + 0.2 * (rough - 0.5), 0, 1),
                (0, '#8a3d3c'), (0.3, '#d0703f'), (0.6, '#f2a566'), (0.85, '#ffd9a6'), (1, '#fff3df'))
    col = mix(sea, soil, ground[..., None])
    frost = step(0.80, 0.94, np.abs(p[..., 1]) + 0.16 * (rough - 0.5))
    col = mix(col, rgb('#ffeef0'), (0.85 * frost)[..., None])
    # The shores catch the light: one bright line round every coast.
    shore = np.exp(-((land - 0.498) / 0.006) ** 2) * (1 - frost)
    light = shore[..., None] * rgb('#ffc48a') * 0.35
    h = ground * (0.012 + 0.05 * dunes * step(0.5, 0.62, land)) + 0.012 * rough
    return col, h, light, mix(0.3, 0.8, ground), mix(0.45, 0.04, ground), None


# Slug: the drawing, how strong its relief is, its air, and what goes round it (as in planets.ts).
PLANETS = {
    'cielith': dict(draw=cielith, relief=0.9, air='#9d8cff', ring=dict(inner=1.38, outer=2.15, tilt=(0.42, -0.36), color=('#5a57b8', '#d9ceff'))),
    'boost': dict(draw=boost, relief=1.5, air='#6fb8ff', ring=dict(inner=1.5, outer=1.62, tilt=(0.95, 0.42), color=('#8fd4ff', '#ffffff'), thread=True)),
    'ciclo': dict(draw=ciclo, relief=1.5, air='#7ff0d0', ring=dict(inner=1.5, outer=1.58, tilt=(0.36, 0.30), color=('#7fe8cc', '#ffffff'), thread=True, moons=6)),
    'aceituna': dict(draw=aceituna, relief=1.7, air='#a9d8c0'),
    'votify': dict(draw=votify, relief=1.4, air='#c06cff'),
    'next': dict(draw=dawn, relief=1.5, air='#ffb08a'),  # not a project: the undiscovered planet
}


def sphere(w):
    """The points of an equirectangular map, laid out as the shader reads it."""
    a = (np.arange(w) + 0.5) / w * 2 * np.pi
    t = (np.arange(w // 2) + 0.5) / (w // 2) * np.pi
    a, t = np.meshgrid(a, t)
    return np.stack([-np.cos(a) * np.sin(t), np.cos(t), np.sin(a) * np.sin(t)], -1).astype(np.float32), np.sin(t)


def slopes(h, sin_t, relief):
    """Tangent normal (x east, y south) of a height map."""
    w = h.shape[1]
    d = 2 * np.pi / w
    east = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / (2 * d * np.maximum(sin_t, 0.05))
    south = np.gradient(h, d, axis=0)
    n = np.stack([-east * relief, -south * relief, np.ones_like(h)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def full(x, like):
    return np.broadcast_to(np.asarray(x, np.float32), like.shape).astype(np.float32)


def image(*channels):
    return Image.fromarray((np.clip(np.dstack(channels), 0, 1) * 255 + 0.5).astype(np.uint8))


def still(slug, spec, col, nrm, light, gloss, clouds, px=460, spread=2.3):
    """The planet lit as in the scene, on a transparent square `spread` planet diameters wide."""
    ss = px * 2
    y, x = np.mgrid[0:ss, 0:ss].astype(np.float32)
    x, y = (x + 0.5 - ss / 2) / (ss / 2) * spread, -(y + 0.5 - ss / 2) / (ss / 2) * spread
    r2 = x * x + y * y
    on = r2 < 1
    n = np.stack([x, y, np.sqrt(np.clip(1 - r2, 0, 1))], -1)
    # Lean the axis towards the viewer, then read the maps.
    c, s, spin = np.cos(0.35), np.sin(0.35), 1.2
    o = np.stack([n[..., 0], n[..., 1] * c + n[..., 2] * s, -n[..., 1] * s + n[..., 2] * c], -1)
    w, h = col.shape[1], col.shape[0]
    u = ((np.arctan2(o[..., 2], -o[..., 0]) + spin) / (2 * np.pi) % 1 * w).astype(int) % w
    v = np.clip(np.arccos(np.clip(o[..., 1], -1, 1)) / np.pi * h, 0, h - 1).astype(int)
    east = np.stack([o[..., 2], 0 * x, -o[..., 0]], -1)
    east /= np.maximum(np.linalg.norm(east, axis=-1, keepdims=True), 1e-4)
    t = nrm[v, u]
    b = east * t[..., :1] - np.cross(o, east) * t[..., 1:2] + o * t[..., 2:]
    b = np.stack([b[..., 0], b[..., 1] * c - b[..., 2] * s, b[..., 1] * s + b[..., 2] * c], -1)
    key = np.clip(b @ KEY, 0, 1)
    base = np.clip(n @ KEY, 0, 1)
    half = KEY + [0, 0, 1]
    half = half / np.linalg.norm(half)
    out = col[v, u] ** 2.2 * (0.045 + 1.35 * key)[..., None] + (gloss[v, u] * np.clip(b @ half, 0, 1) ** 60 * 0.45)[..., None]
    out += light[v, u] ** 2.2 * 2 * mix(1.0, 0.45, base)[..., None]
    if clouds is not None:
        a = clouds[v, u][..., None]
        out = mix(out, (0.05 + 1.25 * base)[..., None] * rgb('#f6f4ee') ** 2.2, a)
    air = rgb(spec['air']) ** 2.2
    out += air * ((1 - n[..., 2]) ** 3 * (0.15 + 1.1 * base))[..., None]
    alpha = on.astype(np.float32)
    glow = np.exp(-np.clip(np.sqrt(r2) - 1, 0, 9) / 0.07) * (0.25 + 0.75 * np.clip((x * KEY[0] + y * KEY[1]) / np.maximum(np.sqrt(r2), 1e-3), 0, 1)) * 0.6
    out = np.where(on[..., None], out, air * 1.2)
    alpha = np.where(on, 1, glow)
    ring = spec.get('ring')
    if ring:
        lean, roll = ring['tilt']
        X, Y = x * np.cos(roll) + y * np.sin(roll), -x * np.sin(roll) + y * np.cos(roll)
        Y = Y / np.sin(lean)
        R = np.hypot(X, Y)
        k = (R - ring['inner']) / (ring['outer'] - ring['inner'])
        front = ~on | (Y < 0)
        if ring.get('thread'):
            a = np.exp(-((k - 0.5) * 2) ** 2 * 5)
            a = a * np.where(R > 0, 0.9, 0)
        else:
            rows = np.stack([k * 26, 0 * k + 0.5, 0 * k + 0.5], -1)
            a = (0.25 + 0.75 * fbm(rows, 3, 5)) * step(0, 0.05, k) * step(1, 0.93, k) * (1 - 0.9 * np.exp(-((k - 0.66) / 0.025) ** 2))
            # The planet's shadow on its ring.
            behind = (x * KEY[0] + y * KEY[1] < 0) & (np.abs(x * KEY[1] - y * KEY[0]) < 0.8) & (Y > 0)
            a = a * np.where(behind, 0.35, 1)
        tone = mix(rgb(ring['color'][0]), rgb(ring['color'][1]), np.clip(a, 0, 1)[..., None]) ** 2.2
        a = (np.clip(a, 0, 1) * front)[..., None]
        out = mix(out, tone, a)
        alpha = np.maximum(alpha, a[..., 0])
        for m in range(ring.get('moons', 0)):
            ang = m / ring['moons'] * 2 * np.pi + 0.35
            mid = (ring['inner'] + ring['outer']) / 2
            mx, my = np.cos(ang) * mid, np.sin(ang) * mid * np.sin(lean)
            cx, cy = mx * np.cos(roll) - my * np.sin(roll), mx * np.sin(roll) + my * np.cos(roll)
            if np.hypot(cx, cy) < 1 and np.sin(ang) > 0:
                continue
            q2 = ((x - cx) ** 2 + (y - cy) ** 2) / 0.095 ** 2
            disc = q2 < 1
            mz = np.sqrt(np.clip(1 - q2, 0, 1))
            lit = np.clip((x - cx) / 0.095 * KEY[0] + (y - cy) / 0.095 * KEY[1] + mz * KEY[2], 0, 1)
            out = np.where(disc[..., None], rgb('#d6fff0') ** 2.2 * (0.12 + 1.1 * lit)[..., None], out)
            alpha = np.where(disc, 1, alpha)
    L = out @ np.array([0.2126, 0.7152, 0.0722])
    out = out * ((1 - np.exp(-1.8 * L)) / np.maximum(L, 1e-4))[..., None]
    im = image(np.clip(out, 0, 1) ** (1 / 2.2), alpha).resize((px, px), Image.LANCZOS)
    im.save(OUT / f'{slug}_still.webp', quality=84, alpha_quality=85, method=6)


def make(slug, draft):
    spec = PLANETS[slug]
    p, sin_t = sphere(512 if draft else 1024)
    col, h, light, rough, gloss, clouds = spec['draw'](p)
    col = np.clip(col, 0, 1).astype(np.float32)
    rough, gloss = full(rough, h), full(gloss, h)
    nrm = slopes(h, sin_t, spec['relief'])
    light = (np.clip(light, 0, 2) / 2) ** (1 / 2.2)
    still(slug, spec, col, nrm, light, gloss, clouds)
    if draft:
        return slug
    maps = {
        'albedo': (image(col, clouds) if clouds is not None else image(col), 88),
        'normal': (image(nrm * 0.5 + 0.5, rough), 90),
        'data': (image(light, gloss), 86),
    }
    for name, (im, q) in maps.items():
        for w in (256, 512, 1024):
            # Channel by channel: resized together, Pillow would darken the colour where alpha is low.
            small = Image.merge(im.mode, [c.resize((w, w // 2), Image.LANCZOS) for c in im.split()])
            small.save(OUT / f'{slug}_{name}_{w}.webp', quality=q, alpha_quality=88, method=6, exact=True)
    return slug


if __name__ == '__main__':
    args = sys.argv[1:]
    draft = '--draft' in args
    slugs = [a for a in args if not a.startswith('--')] or list(PLANETS)
    with ProcessPoolExecutor(4) as pool:
        for done in pool.map(make, slugs, [draft] * len(slugs)):
            print(done, 'done')
