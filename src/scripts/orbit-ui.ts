// The page side of the orbit of the projects: the planet labels, the hover and the selection,
// the project panel and Escape. It never moves the camera itself: it asks the scene,
// whose single director owns the camera.
import type { MoonScene, OrbitState } from './space/scene';
import { NEXT, type Look, type PlanetDef } from './space/planets';

/** What the page does when the visitor leaves the orbit through a planet. */
interface Ways {
  /** Fall to the open planet and land on its project's page. */
  land: (href: string) => void;
  /** Go to a place of this page. */
  go: (id: string) => void;
}

/** A planet as its element describes it: a label of the orbit, or the head of a project page. */
export const planetOf = (el: HTMLElement, rank: number): PlanetDef => ({
  id: el.dataset.planet!,
  accent: el.dataset.accent!,
  featured: el.dataset.featured === 'true',
  rank,
  look: (el.dataset.look as Look) || undefined,
  accent2: el.dataset.accent2 || undefined,
  size: (el.dataset.size as PlanetDef['size']) || undefined,
  textures: el.dataset.textures === 'true',
});

export function orbitUi(scene: MoonScene, ways: Ways): () => void {
  const stage = document.querySelector<HTMLElement>('[data-orbit-stage]');
  const panel = document.querySelector<HTMLElement>('[data-orbit-panel]');
  if (!stage || !panel) {
    scene.focus(null);
    return () => {};
  }
  const labels = [...stage.querySelectorAll<HTMLButtonElement>('[data-planet]')];
  const cards = [...panel.querySelectorAll<HTMLElement>('[data-card]')];
  const close = panel.querySelector<HTMLButtonElement>('[data-orbit-close]');
  const byId = new Map(labels.map((b) => [b.dataset.planet!, b]));
  let current: string | null = null;
  let returnTo: HTMLElement | null = null;
  let openTimer = 0;

  const defs = labels.map(planetOf);
  /** The planets with a project behind them: the arrows go through these only. */
  const projects = defs.filter((d) => d.id !== NEXT);
  // Half the width of each name, to keep the long ones inside the screen.
  const half = new Map(labels.map((b) => [b, (b.querySelector('span')?.offsetWidth ?? 0) / 2]));
  scene.setPlanets(defs);
  scene.showPlanets(defs.map((d) => d.id));
  // Textures are fetched only when the section comes near (a screen and a half away).
  const track = document.querySelector('[data-orbit-track]');
  const near = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { scene.prefetchPlanets(); near.disconnect(); }
  }, { rootMargin: '150% 0px 150% 0px' });
  if (track) near.observe(track);

  /** Select a planet (or none). The panel comes in once the camera is well on its way. */
  const select = (id: string | null, from: HTMLElement | null = null) => {
    if (id === current) return;
    const was = current;
    current = id;
    scene.focus(id);
    stage.classList.toggle('is-focus', !!id);
    // The scene rail steps aside while an expedition is open: the panel takes that side.
    document.documentElement.classList.toggle('orbit-open', !!id);
    labels.forEach((b) => { if (b.hasAttribute('aria-controls')) b.setAttribute('aria-expanded', String(b.dataset.planet === id)); });
    clearTimeout(openTimer);
    if (id && id !== NEXT) {
      if (!was) returnTo = from ?? byId.get(id) ?? null;
      panel.classList.remove('open');
      panel.hidden = false;
      cards.forEach((c) => { c.hidden = c.dataset.card !== id; });
      const card = cards.find((c) => c.dataset.card === id);
      if (card) panel.setAttribute('aria-labelledby', card.querySelector('h3')?.id ?? '');
      openTimer = window.setTimeout(() => {
        panel.classList.add('open');
        // Stepping through the projects keeps the focus on the arrow in use.
        if (!panel.contains(document.activeElement)) close?.focus({ preventScroll: true });
      }, was ? 380 : 620);
    } else {
      panel.classList.remove('open');
      openTimer = window.setTimeout(() => {
        panel.hidden = true;
        cards.forEach((c) => { c.hidden = true; });
      }, 420);
      // Keyboard users land back on the planet they opened.
      const lost = panel.contains(document.activeElement) || document.activeElement === document.body;
      if (returnTo && lost && !returnTo.hidden) returnTo.focus({ preventScroll: true });
      returnTo = null;
    }
  };

  /** The undiscovered planet: day breaks on it, and the way there is a message. */
  const discover = () => {
    if (current === NEXT) return;
    select(NEXT);
    scene.discover();
    openTimer = window.setTimeout(() => ways.go('contact'), 2300);
  };

  // Labels follow their planets. A planet behind the Moon cannot be picked until it comes out.
  scene.onOrbit = (s: OrbitState) => {
    stage.style.setProperty('--orbit', (s.weight * (s.reveal === 1 ? 1 : 0)).toFixed(3));
    stage.classList.toggle('is-live', s.weight > 0.5);
    for (const spot of s.spots) {
      const b = byId.get(spot.id);
      if (!b) continue;
      const size = Math.max(44, spot.r * 2);
      b.style.transform = `translate3d(${(spot.x - size / 2).toFixed(1)}px, ${(spot.y - size / 2).toFixed(1)}px, 0)`;
      b.style.width = b.style.height = `${size.toFixed(1)}px`;
      // The hover ring follows the planet's own outline, whatever the size of the touch target.
      b.style.setProperty('--ring', `${(spot.r * 2 + 6).toFixed(1)}px`);
      const room = half.get(b)! + 10;
      b.style.setProperty('--shift', `${(Math.min(innerWidth - room, Math.max(room, spot.x)) - spot.x).toFixed(1)}px`);
      const usable = spot.presence > 0.5 && !spot.behind && s.weight > 0.5;
      b.classList.toggle('is-off', !usable);
      b.style.opacity = (spot.presence * (spot.behind ? 0.25 : 1)).toFixed(3);
    }
    if (!s.spots.length) labels.forEach((b) => b.classList.add('is-off'));
    // Leaving the section closes the project: the camera goes back to the journey.
    if (current && s.weight < 0.45) select(null);
  };

  const onLabel = (e: Event) => {
    const b = e.currentTarget as HTMLButtonElement;
    if (b.classList.contains('is-off')) return;
    const id = b.dataset.planet!;
    if (id === NEXT) discover();
    else select(current === id ? null : id, b);
  };
  const onEnter = (e: Event) => scene.hover((e.currentTarget as HTMLElement).dataset.planet ?? null);
  const onLeave = () => scene.hover(null);
  labels.forEach((b) => {
    b.addEventListener('click', onLabel);
    b.addEventListener('pointerenter', onEnter);
    b.addEventListener('pointerleave', onLeave);
    b.addEventListener('focus', onEnter);
    b.addEventListener('blur', onLeave);
  });

  // The open sky of the stage: a planet picked by ray, with a margin for fingers; empty sky closes.
  const sky = stage.querySelector<HTMLElement>('[data-orbit-sky]')!;
  const onSky = (e: MouseEvent) => {
    if (e.target !== sky) return;
    const id = scene.pick(e.clientX, e.clientY, 28);
    if (id === NEXT) discover();
    else if (id) select(id);
    else if (current) select(null);
  };
  const onSkyMove = (e: PointerEvent) => {
    if (e.target !== sky || e.pointerType === 'touch') return;
    const id = scene.pick(e.clientX, e.clientY, 0);
    sky.style.cursor = id ? 'pointer' : '';
    scene.hover(id);
  };
  sky.addEventListener('click', onSky);
  sky.addEventListener('pointermove', onSkyMove);
  close?.addEventListener('click', () => select(null));
  // From one project to the next without going back to the orbit: the buttons or the arrow keys.
  const step = (by: number) => {
    const i = projects.findIndex((d) => d.id === current);
    if (i >= 0) select(projects[(i + by + projects.length) % projects.length].id);
  };
  panel.querySelectorAll<HTMLButtonElement>('[data-orbit-step]').forEach((b) => b.addEventListener('click', () => step(Number(b.dataset.orbitStep))));
  // The way to a project's own page is a fall to its planet. A click for a new tab stays a plain link.
  panel.addEventListener('click', (e) => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
    if (!a || a.origin !== location.origin || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    ways.land(a.href);
  });
  const onKey = (e: KeyboardEvent) => {
    if (!current || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape') select(null);
    else if (e.key === 'ArrowRight') step(1);
    else if (e.key === 'ArrowLeft') step(-1);
  };
  document.addEventListener('keydown', onKey);

  return () => {
    near.disconnect();
    scene.cancelPlanetLoads();
    clearTimeout(openTimer);
    document.removeEventListener('keydown', onKey);
    scene.onOrbit = null;
    scene.hover(null);
    document.documentElement.classList.remove('orbit-open');
    // The camera flies back to the Moon while the next page comes in.
    scene.focus(null);
  };
}
