// Scrolling that feels like a phone's (D-115). A mouse wheel moves in notches; each notch here is a
// small throw instead of a jump: the page starts moving at once and glides to a stop on an
// exponential decay, the way a flicked list does on an iPhone. Notches that follow quickly add
// their speed together, as repeated flicks do. At the top or bottom the page does not stop dead:
// it runs on a little past the end, held back harder the further it goes, and springs back.
//
// It covers every scroll area of the app (`.al-scroll`). It leaves alone: a touchpad (Windows
// already gives it momentum), Ctrl+wheel (zoom), sideways scrolling, anything another handler has
// taken (the viewer's zoom, the map, compare), and a scroll area of something else (a text box)
// that can still scroll itself. With reduced motion it is off and the wheel steps as before.
// Dragging the scrollbar, the keyboard, or code moving the scroll all stop a glide in progress.

import { motionTokens, rubberband } from "@/lib/motion";

type State = {
  /** Where the glide has the page, in px (the scroll can only show whole device pixels). */
  pos: number;
  /** Speed, in px per ms. */
  vel: number;
  /** The last scroll position this engine set, to tell its own scroll events from anyone else's. */
  wrote: number;
  /** The spring past an edge: the speed it went over with, when it started, and its direction. */
  bounce: { v: number; t0: number } | null;
  frame: number;
  last: number;
};

const states = new WeakMap<HTMLElement, State>();

/** The decay per millisecond, and the speed it is tuned from; read from the motion tokens. */
const decay = () => motionTokens().wheelDeceleration;
/** How hard the spring past an edge pulls back (per ms): it settles in about 0.6 s. */
const SPRING = 0.008;
/** How much of the speed at the edge goes into the stretch past it. */
const STRETCH = 1.4;
/** Below this speed (px per ms) a glide has ended. */
const REST = 0.01;

function reduced(): boolean {
  const pref = document.documentElement.dataset.motion;
  if (pref === "reduce") return true;
  if (pref === "full") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A wheel notch, not a touchpad's stream of small movements. */
function isNotch(e: WheelEvent): boolean {
  if (e.deltaMode === WheelEvent.DOM_DELTA_LINE || e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return true;
  return e.deltaX === 0 && Math.abs(e.deltaY) >= 40 && Number.isInteger(e.deltaY);
}

function pixels(e: WheelEvent, el: HTMLElement): number {
  if (e.deltaMode === WheelEvent.DOM_DELTA_LINE) return e.deltaY * 40;
  if (e.deltaMode === WheelEvent.DOM_DELTA_PAGE) return e.deltaY * el.clientHeight * 0.9;
  return e.deltaY;
}

const maxOf = (el: HTMLElement) => Math.max(0, el.scrollHeight - el.clientHeight);

/** Show the page `px` past its edge (positive: past the bottom). */
function showOver(el: HTMLElement, px: number) {
  if (Math.abs(px) < 0.5) {
    delete el.dataset.overscroll;
    el.style.removeProperty("--al-overscroll");
    return;
  }
  el.dataset.overscroll = "";
  el.style.setProperty("--al-overscroll", `${-px}px`);
}

function stop(el: HTMLElement, s: State) {
  cancelAnimationFrame(s.frame);
  s.frame = 0;
  s.vel = 0;
  s.bounce = null;
  showOver(el, 0);
}

function step(el: HTMLElement, s: State, now: number) {
  // A glide someone else ended does not take another step.
  if (!s.frame) return;
  const dt = Math.min(32, now - s.last);
  s.last = now;
  const max = maxOf(el);
  if (s.bounce) {
    // Past the edge: x(t) = v·t·e^(−kt), a spring that takes the speed and gives it back, then
    // held back the further it goes (rubber band). Done when it is home.
    const t = now - s.bounce.t0;
    const x = s.bounce.v * t * Math.exp(-SPRING * t);
    showOver(el, rubberband(x, el.clientHeight));
    if (t > 120 && Math.abs(x) < 0.5) {
      stop(el, s);
      return;
    }
  } else {
    s.pos += s.vel * dt;
    s.vel *= Math.pow(decay(), dt);
    if (s.pos < 0 || s.pos > max) {
      // Over the edge with speed left: the rest of it goes into the spring.
      s.pos = s.pos < 0 ? 0 : max;
      if (Math.abs(s.vel) > REST * 4) s.bounce = { v: s.vel * STRETCH, t0: now };
      s.vel = 0;
    }
    el.scrollTop = s.pos;
    s.wrote = el.scrollTop;
    if (!s.bounce && Math.abs(s.vel) < REST) {
      stop(el, s);
      return;
    }
  }
  s.frame = requestAnimationFrame((t) => step(el, s, t));
}

/** The scroll area the wheel is over that should take it, or null to leave it to the browser. */
function target(e: WheelEvent): HTMLElement | null {
  const down = e.deltaY > 0;
  let fallback: HTMLElement | null = null;
  // Something that handles the wheel itself and says so.
  if (e.target instanceof Element && e.target.closest("[data-native-wheel]")) return null;
  for (let n = e.target instanceof Element ? e.target : null; n && n !== document.body; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue;
    const style = getComputedStyle(n);
    const scrolls = (style.overflowY === "auto" || style.overflowY === "scroll") && n.scrollHeight > n.clientHeight + 1;
    if (!scrolls) continue;
    const can = down ? n.scrollTop < maxOf(n) - 1 : n.scrollTop > 1;
    if (!n.classList.contains("al-scroll")) {
      // Someone else's scroll area (a text box): it scrolls itself while it can.
      if (can) return null;
      continue;
    }
    if (can) return n;
    // At its end: it bounces, unless an outer area can still go.
    fallback ??= n;
  }
  return fallback;
}

function onWheel(e: WheelEvent) {
  if (e.defaultPrevented || e.ctrlKey || e.deltaY === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
  if (!isNotch(e) || reduced()) return;
  const el = target(e);
  if (!el) return;
  e.preventDefault();
  let s = states.get(el);
  if (!s) {
    s = { pos: el.scrollTop, vel: 0, wrote: el.scrollTop, bounce: null, frame: 0, last: performance.now() };
    states.set(el, s);
  }
  const now = performance.now();
  if (!s.frame) {
    s.pos = el.scrollTop;
    s.wrote = el.scrollTop;
    s.last = now;
  }
  // The notch becomes speed: what it adds would carry the page the notch's own distance on its
  // own (distance = speed / decay rate), so one notch goes as far as before, only gliding.
  const rate = -Math.log(decay());
  const add = pixels(e, el) * rate * motionTokens().wheelThrow;
  const max = maxOf(el);
  const atEdge = (add < 0 && s.pos <= 0.5) || (add > 0 && s.pos >= max - 0.5);
  if (s.bounce) {
    // Springing back from an end: a notch away from it catches the page and sends it back the
    // other way at once; a notch further into the end is held off by the spring.
    if (Math.sign(add) !== Math.sign(s.bounce.v)) {
      s.bounce = null;
      showOver(el, 0);
      s.pos = el.scrollTop;
      s.wrote = el.scrollTop;
      s.vel = add;
    }
  } else if (atEdge) {
    // Pushed against the end: the page gives a little and comes back.
    s.vel = 0;
    s.bounce = { v: add * STRETCH, t0: now };
  } else {
    // A notch the other way stops the glide before it starts the new one, as a finger would.
    s.vel = Math.sign(add) === Math.sign(s.vel) ? s.vel + add : add;
  }
  if (!s.frame) s.frame = requestAnimationFrame((t) => step(el, s, t));
}

/** Anyone else moving the scroll (scrollbar, keys, code) ends the glide where they put it. */
function onScroll(e: Event) {
  const el = e.target;
  if (!(el instanceof HTMLElement)) return;
  const s = states.get(el);
  if (!s || !s.frame || s.bounce) return;
  if (Math.abs(el.scrollTop - s.wrote) > 2) stop(el, s);
}

let installed = false;

/** Turn it on for the whole app, once. */
export function installMomentumScroll(): () => void {
  if (installed || typeof window === "undefined") return () => {};
  installed = true;
  window.addEventListener("wheel", onWheel, { passive: false });
  document.addEventListener("scroll", onScroll, true);
  return () => {
    installed = false;
    window.removeEventListener("wheel", onWheel);
    document.removeEventListener("scroll", onScroll, true);
  };
}
