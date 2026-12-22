# Ángel Espada · Portfolio (Violet Moon)

The source of [ballenarcas.github.io](https://ballenarcas.github.io): a bilingual (Spanish and English) portfolio built around a violet 3D Moon. As the visitor scrolls through the five scenes (home, about, skills, expeditions and contact) the Moon moves, grows and slides into a total eclipse with a violet corona; scrolling back up brings the light back.

Built with [Astro](https://astro.build), [Three.js](https://threejs.org) and [GSAP](https://gsap.com). Every push to `main` publishes the site through GitHub Actions.

## Run it

You need Node 22 or newer.

```bash
npm install
```

```bash
npm run dev
```

```bash
npm run build
```

`npm run check` type-checks the project, including the front matter of every project file.

## Add a project in 4 steps

Projects are data. Nothing about a project is written in a component.

1. **Copy the template** `src/content/projects/_template.mdx.txt` to `src/content/projects/es/<slug>.mdx` and `src/content/projects/en/<slug>.mdx`. Use the same `<slug>` in both.
2. **Add the pictures** to `src/assets/projects/<slug>/`. Optional films go in `public/videos/`.
3. **Fill in the front matter** in both files:

   | Field | What it does |
   | --- | --- |
   | `status` | `completed`, `in-progress` or `archived` |
   | `featured` | `true` gives the project a full expedition; `false` lists it in one line under "More expeditions" |
   | `categories` | Kinds of project. Kept in the data; not shown on the site at the moment |
   | `order`, `date` | Position in the list. `src/data/site.ts` chooses whether the list is sorted by priority or by date |
   | `accent` | Colour of the project's planet |
   | `repo`, `demo` | Links. Leave `demo` out when there is none |
   | `draft` | `true` hides the project from the published site |
   | `planet`, `accent2`, `planetSize` | Optional. The planet's designed look in the 3D orbit (`tech`, `organic`, `network`, `celestial`, `loop`), its second colour and its size. Without `planet`, a surface is picked automatically |
   | `planetTextures` | `true` when the project has a drawn planet: a function for its slug in `tools/make_planets.py`. Run `python tools/make_planets.py <slug>` (needs numpy and Pillow; `--draft` for a quick look) to write `public/textures/planets/<slug>_{albedo,normal,data}_{256,512,1024,2048}.webp` and `<slug>_still.webp`, the picture used outside the 3D scene. Without them the planet is a plain sphere in the project's colours |
   | `status: "private"` | The project shows only its name and summary: no page, no links, no stack. `repo`, `cover` and `tagline` can then be left out |

4. **Push to `main`.** The project appears among the expeditions, gets its own page in both languages and joins the "next expedition" chain.

To change or remove a project, edit or delete its two files.

## Where things are

| Path | What it holds |
| --- | --- |
| `src/content/projects/` | One MDX case study per project and language |
| `src/content.config.ts` | The fields a project file can have |
| `src/data/skills.ts` | The constellations: each technology's star (position, size, glow) and the lines between them |
| `src/data/site.ts` | How the projects are sorted |
| `src/i18n/ui.ts` | Interface texts and contact details |
| `src/components/` | The five scenes and the reusable pieces (`Expedition`, `Planet`, `StatusBadge`) |
| `src/scripts/space/poses.ts` | Where the Moon is and how large in every scene, and how the scroll becomes the eclipse |
| `src/scripts/space/controller.ts` | Turns the scroll position into the state of the scene |
| `src/scripts/space/scene.ts` | The Three.js scene: stars, the violet Moon (surface and aura shaders), the orbit's camera rigs |
| `src/scripts/space/camera.ts` | The only code that moves the camera: rigs and the director that blends them |
| `src/scripts/space/planets.ts` | The project planets: generated from the project data, orbits, surfaces, picking |
| `src/scripts/orbit-ui.ts` | Planet labels, selection, the project panel and Escape in the orbit |
| `src/scripts/space/flat.ts` | The 2D fallback |
| `src/scripts/motion.ts` | Starts the scene and runs the animations of the content |
| `src/styles/global.css` | Colours, type and every layout |

## The eclipse

One value, `eclipse`, goes from 0 (full violet Moon) to 1 (total eclipse) with the scroll of the whole page (`eclipseFor` in `poses.ts`). The controller eases it together with the Moon's position, and the scene derives everything from it: the direction of the sun (`sunFor`), the earthshine on the night side, the violet rim and the corona. Over the last stretch the sun goes right behind the Moon and climbs to the upper left, where its last spark shows. Poses only place the Moon; nothing else changes the light.

## The Moon

- **Surface**, in three scales: basins, maria and rays come from the Clementine photograph; craters, rims and ridges from NASA's measured relief (LOLA), whose slopes tilt the light and whose curvature finds rims and floors; craters too small for the map are procedural and only appear once they are a few pixels wide. The photograph's brightness runs through the violet palette (deep purple maria, violet and lavender highlands, lilac rays). The full Moon is evenly bright and the shadow only grows; along its edge the high ground catches the light first and the colour deepens.
- **Aura**, one shader on one plane behind the Moon, made of simple curves: a breathing halo on the limb, fine rays of uneven length and a rose thread at totality. It leans towards the sun during the eclipse and opens all round once the sun is behind; it steps back when the Moon is close.
- On slow devices the fine grit, the smallest craters, the motes and the finer threads go first.

## The three big moments

- **The opening eclipse** (first visit to the home page). The page stays dark; a thin ring of light appears round the Moon, the flash of the diamond ring bursts at its edge and the Moon comes out of the shadow while the name lights up. About three seconds; any click, key, wheel or touch skips it. The head script in `Base.astro` adds `opening` to `<html>` and gives up after three seconds if the scene is not ready; `OPENING` in `controller.ts` holds the times. It plays once per browser (`vm-opening` in `localStorage`); `?opening` in the address brings it back.
- **The reveal of the system.** Entering the expeditions, the camera opens on a close-up of the Moon and pulls back at speed; the planets fly in one after the other and each traces its orbit. It plays by itself (`REVEAL` in `scene.ts`), shorter when the visitor comes back.
- **The landing.** Opening an expedition, the camera falls to its planet (`DIVE` in `scene.ts`), the planet's air closes over the screen (`.veil`) and the project page appears over that planet's horizon. A new-tab click stays a plain link.

None of them runs with reduced motion or in 2D: the page shows at once and projects open as plain pages with their planet's colour in the sky.

## And the way between them

- **The far side.** Arriving at "who is behind this moon", the visitor goes half-way round it: the sun ends up behind, and day breaks on the edge as they read. It is the `round` of a pose (`poses.ts`), an angle that turns the surface and the sun together; `drift` is the little that goes on turning during the scene.
- **Among the constellations.** Each one comes from the depth ahead, lights up star by star and line by line with the scroll, and goes by on its own side (`.flying` in `global.css`, `constellations()` in `motion.ts`). The 3D stars rush past as fast as the page moves (`rush` in `scene.ts`).
- **Every planet has its event**, when the visitor comes close: `event` in the `LOOKS` of `planets.ts`. CIELITH has a storm (kept under three flashes a second), Booost sends a wave with every beat, the six moons of Ciclo line up in front of their planet, day breaks on Mercadito, and the lights of Votify go on one by one.
- **The final row.** In the last scene the planets come out from behind the Moon, in line with it on wide screens and in an arc over it on tall ones (`lineUp` in `planets.ts`), and the comet crosses the total eclipse, once per session.

With reduced motion none of this moves and every star is lit. In 2D only the constellations and the comet do.

## The orbit of the projects

With the 3D scene, the expeditions section is a pinned stage the scroll travels through: every published project is a planet circling the Moon. Nothing is written per project: size, orbit, surface (rock, banded gas or ice), ring and colour come from the project's data (`featured`, `order`, `accent`, its slug as a seed). Add a project and it gets a planet.

- **Each planet says something about its project.** CIELITH, a night-blue giant with rings, a great storm and an aurora. Booost, ice plates whose light beats at a resting heart rate, inside an activity ring. Ciclo, a world built level on level, with six moons for the six agents of `/ciclo`. Mercadito, olive country with fields, a green sea and weather. Votify, a violet night where every light is a vote.
- **A system round the Moon.** The Moon is the hub and the largest body. Each planet has its orbit drawn in its own colour, brighter behind it like a wake.
- **An even pace.** All planets go round at one pace, evenly spread, so they never cover each other or leave the frame; under the pointer they slow down.
- **One camera, one owner.** `camera.ts` describes a camera as a rig (what it looks at, from where, how much fits on screen). The director follows one source at a time, the exploration (the scroll through the section) or one planet. Any change starts from the camera as it is at that moment and blends into the new source, so quick clicks, planet to planet, closing and scrolling during a focus never jump.
- **Exploration**: the progress is measured on the section itself. The system of planets comes in as the section arrives, holds a steady view centred on the Moon while it scrolls (no zoom, a few degrees of drift) and goes as it leaves. The planets keep turning on their orbits by themselves.
- **Focus**: a click, a tap or Enter on a planet's label flies the camera to it, follows it round its orbit and opens its panel; the scroll keeps working. The arrows in the panel, or the arrow keys, go from project to project. Escape, the close button or clicking empty sky go back to the composition of the current scroll position. Leaving the section closes it.
- Without 3D (2D, reduced motion, no script) the section is the list of expeditions, as before.

## How the scene adapts

- **High** (computers): full planets with 512-wide texture sets, and a 1024 or 2048 set (dense screens) for the one selected. Pixel ratio up to 2.
- **Medium** (phones and tablets): 512-wide planet textures, pixel ratio up to 2, lighter geometry.
- **Low** (little memory or 4 cores or fewer; not in Brave, which makes those figures up): as medium, pixel ratio 1, fewer stars, planets without cloud layers, and only their small texture sets.
- **2D**: no WebGL, very little memory or data-saver mode. A picture of the violet Moon moved with CSS.
- **Reduced motion**: a still full violet Moon over the first screen, no eclipse and no animation; the projects are a list.
- At the start the scene times a few frames and keeps the sharpest resolution the GPU draws with ease (`tune()` in `scene.ts`). If frames arrive late afterwards, it lowers it.

Add `?high`, `?medium`, `?low` or `?flat` to the address to force one of them while testing.

### Loading order

1. The page, its text and its links: they never wait for WebGL.
2. The 3D Moon, with a light 512 map (50 KB) on every device; when the browser is idle, the 4K map on computers with a dense screen or the 2K one on the rest (not on Low).
3. The planets' textures, only when the projects section is about a screen and a half away (or behind the loading screen): one light set per planet (512 wide on computers, 256 on phones), most important first, two at a time, decoded off the main thread.

Nothing blocks the page: there is no loading screen. The head script asks for the 3D scene's code and the Moon's first map at once (the chunk name is written in at build time by the `preload-scene` integration in `astro.config.mjs`), the Moon fades in when ready, and at the first idle moment the planets are prepared in the background: textures, shaders and one draw into a single pixel. Fetches are cancelled when leaving the page.

## The planets' maps

`tools/make_planets.py` draws every planet offline from 3D noise. `assets-src/planets/`, `tools/bake_planets.cjs`, `tools/planet_surface_bake.glsl` and `tools/pack_planet_textures.py` made the previous planets and are no longer used; running `pack_planet_textures.py` would overwrite the current maps.

## Credits

- Moon relief: the LOLA laser altimeter of NASA's Lunar Reconnaissance Orbiter (`ldem_16`, NASA/GSFC, public domain), resampled to 2048×1024 (`assets-src/moon/moon-relief-2k.webp`, 8 bits, tanh of the local height). `tools/bake_moon.py` bakes the photo, the violet palette and this relief into the one map the page loads (`public/textures/moon-violet-*.webp`), so the GPU does almost no work per pixel.
- Moon map: Clementine mission data (USGS), version processed by Jens Meyer and Steve Albers, free for personal non-commercial use. The violet colour is applied in the shader, not baked into the map. To replace it, put another equirectangular map in `assets-src/moon/moon-4k.webp` and run the script (NASA's CGI Moon Kit is in the public domain).
- Technology icons: [Simple Icons](https://simpleicons.org).
- The films of Boost and Votify were recorded with sample data.

To publish, the repository needs **Settings → Pages → Source: GitHub Actions**.
