// Everything that moves. The space scene follows the scroll; the content gets its entrances,
// parallax and small interactions. With no script, or with reduced motion, all content is visible.
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { navigate } from 'astro:transitions/client';
import { SpaceController } from './space/controller';
import { FlatRenderer } from './space/flat';
import type { MoonScene } from './space/scene';
import { orbitUi, planetOf } from './orbit-ui';
import { meteorTriggers } from './meteors';
import { comet } from './comet';

gsap.registerPlugin(ScrollTrigger);

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const root = document.documentElement.classList;
let cleanups: Array<() => void> = [];
let controller: SpaceController | null = null;
/** The 3D scene, once it is running. */
let scene: Promise<MoonScene | null> = Promise.resolve(null);
/** The projects are an orbit (3D) on this device. Decided before the first paint, in the page head. */
let orbit = false;
/** On the way down to a planet: the next page starts under its clouds. */
let falling = false;

/** Which version of the scene this device gets. `?flat`, `?low`, `?medium` and `?high` force one.
 *  The head script has already checked WebGL 2, data saving and memory: `orbit-on` means 3D is possible.
 *  high: computers. medium: phones and tablets. low: devices with little memory or few cores. */
function tier(): 'high' | 'medium' | 'low' | 'flat' {
  const query = new URLSearchParams(location.search);
  if (!document.documentElement.classList.contains('orbit-on')) return 'flat';
  for (const t of ['high', 'medium', 'low'] as const) if (query.has(t)) return t;
  // This device could not keep up on an earlier visit.
  // (Remembered for three days, then 3D gets another chance.)
  try { if (Date.now() - Number(localStorage.getItem('vm-flat') || 0) < 3 * 864e5) return 'flat'; } catch {}
  const nav = navigator as Navigator & { deviceMemory?: number };
  // Brave makes these two numbers up, differently each session, so there only the timing of the GPU decides
  // (tune() in scene.ts).
  if (!('brave' in navigator) && ((nav.deviceMemory ?? 8) <= 4 || (navigator.hardwareConcurrency ?? 8) <= 4)) return 'low';
  return matchMedia('(max-width: 820px)').matches ? 'medium' : 'high';
}

/** The opening eclipse of the first visit. The head script leaves the page dark and waits for the scene; it
 *  gives up by itself if the scene takes too long. Any gesture skips it. */
const opening = () => root.contains('opening');
const lift = () => root.remove('opening');
function openingSkips() {
  if (!opening()) return;
  try { localStorage.setItem('vm-opening', '1'); } catch {}
  const over = new AbortController();
  const skip = () => { over.abort(); lift(); controller?.skip(); };
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(type, skip, { passive: true, signal: over.signal });
}

/** Start the space scene once; it then lives across page changes. */
function space() {
  const sky = document.getElementById('space');
  if (!sky) return;
  if (controller) { controller.bind(falling); return; }
  // Reduced motion: a still Moon placed by CSS, nothing follows the scroll.
  if (reduced()) { sky.classList.add('is-static'); root.remove('orbit-on'); return; }

  const canvas = sky.querySelector('canvas')!;
  const picture = sky.querySelector<HTMLElement>('.moon2d')!;
  controller = new SpaceController({ animate: true });
  const flat = () => {
    // No 3D: the projects fall back to the list, and the page is measured again.
    orbit = false;
    root.remove('orbit-on');
    sky.classList.add('is-flat');
    lift();
    controller!.attach(new FlatRenderer(picture));
    controller!.bind();
    ScrollTrigger.refresh();
    return null;
  };
  const level = tier();
  orbit = level !== 'flat';
  if (level === 'flat') flat();
  else {
    scene = import('./space/scene')
      .then(async ({ MoonScene }) => {
        // A tier forced in the address (?high, ?medium, ?low) also runs on a software renderer.
        const forced = ['high', 'medium', 'low'].some((t) => new URLSearchParams(location.search).has(t));
        const s = new MoonScene(canvas, level, !forced);
        await s.ready;
        controller!.attach(s);
        clearTimeout((window as unknown as { __opening?: number }).__opening);
        if (opening()) controller!.open(lift);
        sky.classList.add('is-live');
        // Nothing else is prepared up front: the planets wait until their section comes near.
        // If even the lowest resolution is too slow, the page goes 2D now and on later visits.
        s.onTooSlow = () => {
          try { localStorage.setItem('vm-flat', String(Date.now())); } catch {}
          sky.classList.remove('is-live');
          scene = Promise.resolve(null);
          flat();
          setTimeout(() => s.dispose(), 0);
        };
        return s;
      })
      .catch(flat);
  }
  controller.bind();
  (window as unknown as { __space?: SpaceController }).__space = controller;
}


function reveals() {
  const items = document.querySelectorAll<HTMLElement>('[data-r]');
  if (reduced() || !('IntersectionObserver' in window)) { items.forEach((el) => el.classList.add('in')); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
  }, { rootMargin: '0px 0px -10% 0px' });
  items.forEach((el) => io.observe(el));
  cleanups.push(() => io.disconnect());
}

/** The menu marks the scene on screen. */
function whereabouts() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('.nav-links a[href^="#"]')];
  if (!links.length) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      links.forEach((a) => (a.hash === `#${e.target.id}` ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
    }
  }, { rootMargin: '-50% 0px -50% 0px' });
  document.querySelectorAll('section[id], footer[id]').forEach((el) => io.observe(el));
  cleanups.push(() => io.disconnect());
}

/** Scroll-linked moves of the content itself: each scene's parts drift at their own depth. */
function depth() {
  if (reduced()) return;
  const hero = document.querySelector<HTMLElement>('[data-hero]');
  if (hero) {
    gsap.to(hero.querySelector('.hero-copy'), {
      yPercent: -28, opacity: 0, ease: 'none',
      scrollTrigger: { trigger: hero, start: 'top top', end: 'bottom 35%', scrub: true },
    });
    // From 1, said outright: at this point its entrance still holds it at 0.
    gsap.fromTo(hero.querySelector('.scroll-cue'), { opacity: 1 }, {
      opacity: 0, ease: 'none',
      scrollTrigger: { trigger: hero, start: 'top top', end: '18% top', scrub: true },
    });
  }
  document.querySelectorAll<HTMLElement>('[data-depth]').forEach((el) => {
    const amount = Number(el.dataset.depth) || 0.1;
    gsap.fromTo(el, { yPercent: amount * 60 }, {
      yPercent: -amount * 60, ease: 'none',
      scrollTrigger: { trigger: el.closest('article, section') ?? el, start: 'top bottom', end: 'bottom top', scrub: true },
    });
  });
  cleanups.push(() => ScrollTrigger.getAll().forEach((st) => st.kill()));
}

/** Elements that lean a little towards the cursor. */
function lean() {
  const items = [...document.querySelectorAll<HTMLElement>('[data-lean]')];
  if (!items.length || reduced() || !matchMedia('(hover: hover)').matches) return;
  const setters = items.map((el) => ({
    x: gsap.quickTo(el, 'x', { duration: 0.9, ease: 'power3' }),
    y: gsap.quickTo(el, 'y', { duration: 0.9, ease: 'power3' }),
    k: Number(el.dataset.lean) || 10,
  }));
  const move = (e: PointerEvent) => {
    const px = e.clientX / innerWidth - 0.5;
    const py = e.clientY / innerHeight - 0.5;
    setters.forEach((s) => { s.x(px * s.k); s.y(py * s.k); });
  };
  addEventListener('pointermove', move, { passive: true });
  cleanups.push(() => removeEventListener('pointermove', move));
}

/** Constellations: lighting a star lights the lines that touch it (pointer, keyboard focus or tap). */
function constellations() {
  // The faint field stars only twinkle while the sky is on screen.
  const sky = document.querySelector<HTMLElement>('.sky');
  if (sky && !reduced()) {
    const io = new IntersectionObserver(([e]) => sky.classList.toggle('live', e.isIntersecting));
    io.observe(sky);
    cleanups.push(() => io.disconnect());
    // The visitor flies among them: each comes from the depth ahead, lights up star by star with the scroll,
    // and goes by on its own side. The styles do the rest (.flying in global.css).
    sky.classList.add('flying');
    const middle = sky.getBoundingClientRect();
    sky.querySelectorAll<HTMLElement>('[data-constellation]').forEach((group) => {
      const box = group.getBoundingClientRect();
      group.style.setProperty('--side', ((box.left + box.width / 2 - middle.left - middle.width / 2) / (middle.width / 2)).toFixed(3));
      group.style.setProperty('--of', String(Math.max(group.querySelectorAll('.c-node').length, group.querySelectorAll('line').length)));
      gsap.fromTo(group, { '--p': 0 }, { '--p': 1, ease: 'none', scrollTrigger: { trigger: group, start: 'center 116%', end: 'center 76%', scrub: 0.5 } });
      gsap.fromTo(group, { '--out': 0 }, { '--out': 1, ease: 'none', scrollTrigger: { trigger: group, start: 'center 20%', end: 'center -14%', scrub: 0.3 } });
    });
  }
  document.querySelectorAll<HTMLElement>('[data-constellation]').forEach((group) => {
    const lines = [...group.querySelectorAll<SVGLineElement>('line')];
    const nodes = [...group.querySelectorAll<HTMLElement>('.c-node')];
    const light = (node: HTMLElement | null) => {
      const i = node?.dataset.i;
      nodes.forEach((n) => n.classList.toggle('on', n === node));
      lines.forEach((l) => l.classList.toggle('on', i !== undefined && (l.dataset.a === i || l.dataset.b === i)));
    };
    nodes.forEach((n) => {
      n.addEventListener('pointerenter', () => light(n));
      n.addEventListener('focus', () => light(n));
      n.addEventListener('click', () => light(n));
    });
    group.addEventListener('pointerleave', () => light(null));
    group.addEventListener('focusout', (e) => { if (!group.contains(e.relatedTarget as Node)) light(null); });
  });
}

/** Clips play only while they are on screen. */
function clips() {
  const vids = document.querySelectorAll<HTMLVideoElement>('video[data-autoplay]');
  if (!vids.length) return;
  // Posters arrive a screen before their clip.
  const near = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target as HTMLVideoElement;
      if (e.isIntersecting && v.dataset.poster && !v.poster) { v.poster = v.dataset.poster; near.unobserve(v); }
    }
  }, { rootMargin: '100% 0px' });
  vids.forEach((v) => near.observe(v));
  cleanups.push(() => near.disconnect());
  if (reduced()) { vids.forEach((v) => v.setAttribute('controls', '')); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target as HTMLVideoElement;
      if (e.isIntersecting) { if (!v.src && v.dataset.src) v.src = v.dataset.src; v.play().catch(() => {}); }
      else v.pause();
    }
  }, { threshold: 0.35 });
  vids.forEach((v) => io.observe(v));
  cleanups.push(() => io.disconnect());
}

/** The orbit of the projects: labels, selection and panel, once the 3D scene is running. */
function orbitPage() {
  // A project page stands on its planet.
  const head = document.querySelector<HTMLElement>('.phead[data-planet]');
  const fell = falling;
  void scene.then((s) => {
    s?.land(head && planetOf(head, Number(head.dataset.rank)), fell);
    falling = false;
    requestAnimationFrame(() => requestAnimationFrame(() => root.remove('falling')));
  });
  if (!orbit || !document.querySelector('[data-orbit-stage]')) {
    void scene.then((s) => s?.focus(null));
    return;
  }
  let stop: (() => void) | null = null;
  let gone = false;
  void scene.then((s) => {
    if (!s || gone || !orbit) return;
    // The page fades, the camera falls, the planet's air closes in; only then does the page change.
    stop = orbitUi(s, async (href) => {
      if (falling) return;
      falling = true;
      root.add('falling');
      document.getElementById('veil')!.style.setProperty('--accent', document.querySelector<HTMLElement>('[data-card]:not([hidden])')?.style.getPropertyValue('--accent') ?? '');
      lenis?.stop();
      void fetch(href).catch(() => {}); // so the page is at hand on arrival
      // The clock is for a scene that stops on the way: a hidden tab, a lost context.
      await Promise.race([s.fall(), new Promise((r) => setTimeout(r, 2600))]);
      if (!gone) void navigate(href);
    });
  });
  cleanups.push(() => { gone = true; stop?.(); });
}

/** "Copy email": for visitors with no mail program behind mailto links. */
function copyButtons() {
  document.querySelectorAll<HTMLButtonElement>('[data-copy]').forEach((b) => {
    const label = b.querySelector('span')!;
    const before = label.textContent;
    b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy!); } catch { return; }
      label.textContent = b.dataset.done!;
      setTimeout(() => { label.textContent = before; }, 2200);
    });
  });
}

function menu() {
  const box = document.querySelector<HTMLDetailsElement>('[data-menu]');
  if (!box) return;
  box.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => { box.open = false; }));
}

/** The smooth scroll, while it runs. */
let lenis: Lenis | null = null;

/** Links to a place on the same page (the menu, "back to top"). Handled here alone: with
 *  both the page router and the smooth scroll reacting to them, every other jump was undone at once. */
function anchors() {
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.target) return;
    const url = new URL(a.href, location.href);
    if (!url.hash || url.origin !== location.origin || url.pathname !== location.pathname) return;
    if (!go(decodeURIComponent(url.hash.slice(1)))) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    // The listeners on the link itself do not run: close the mobile menu here.
    document.querySelectorAll<HTMLDetailsElement>('[data-menu][open]').forEach((m) => { m.open = false; });
  }, true);
}
/** Travel to a place of this page. False if it is not here. */
function go(id: string) {
  const to = id === 'top' ? document.body : document.getElementById(id);
  if (!to) return false;
  history.pushState(history.state, '', `#${id}`);
  if (lenis) lenis.scrollTo(id === 'top' ? 0 : to, { duration: 1.4 });
  else if (id === 'top') window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
  else to.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth' });
  // Keyboard users carry on from where they land.
  if (id !== 'top') {
    if (!to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1');
    to.focus({ preventScroll: true });
  }
  return true;
}
anchors();
meteorTriggers();

function smooth() {
  if (reduced()) return;
  lenis = new Lenis();
  const l = lenis;
  l.on('scroll', ScrollTrigger.update);
  const tick = (time: number) => l.raf(time * 1000);
  gsap.ticker.add(tick);
  gsap.ticker.lagSmoothing(0);
  cleanups.push(() => { gsap.ticker.remove(tick); l.destroy(); if (lenis === l) lenis = null; });
}

function init() {
  root.add('ready');
  openingSkips();
  space();
  reveals();
  whereabouts();
  smooth();
  depth();
  lean();
  constellations();
  clips();
  orbitPage();
  menu();
  copyButtons();
  cleanups.push(comet());
  ScrollTrigger.refresh();
  // Arriving from another page with a place in the address (/es/#about): go there once laid out.
  const id = decodeURIComponent(location.hash.slice(1));
  const to = id && id !== 'top' ? document.getElementById(id) : null;
  if (to) requestAnimationFrame(() => {
    if (lenis) lenis.scrollTo(to, { immediate: true, force: true });
    else to.scrollIntoView();
  });
}

document.addEventListener('astro:page-load', init);
document.addEventListener('astro:before-swap', (event) => {
  cleanups.forEach((fn) => fn());
  cleanups = [];
  // The incoming page must know that scripts are running, or it shows its no-script fallbacks.
  const { newDocument, viewTransition } = event as Event & { newDocument: Document; viewTransition: ViewTransition };
  const next = newDocument.documentElement;
  next.classList.add('js', 'ready');
  next.classList.toggle('orbit-on', orbit);
  next.classList.toggle('falling', falling);
  // Landing on a planet, the change happens behind the veil: no fade of its own on top.
  if (falling) { viewTransition.ready.catch(() => {}); viewTransition.skipTransition(); }
});
