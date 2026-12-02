// Motion tokens for Motion (motion/react), read from the CSS variables in tokens.css so there is
// one source of truth. Every transition eases out strongly (D-107): glides are tweens on that
// curve. The one spring is for the settle after a flick, which carries the flick's speed.
import type { Transition } from "motion/react";
import { useReducedMotion } from "motion/react";
import { useUiStore } from "@/state/ui";

function cssNumber(name: string, fallback: number): number {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function cssMs(name: string, fallback: number): number {
  return cssNumber(name, fallback * 1000) / 1000;
}

function cssEase(name: string, fallback: [number, number, number, number]): [number, number, number, number] {
  if (typeof window === "undefined") return fallback;
  const v = getComputedStyle(document.documentElement).getPropertyValue(name);
  const m = v.match(/cubic-bezier\(([^)]+)\)/);
  if (!m?.[1]) return fallback;
  const parts = m[1].split(",").map((x) => parseFloat(x));
  return parts.length === 4 && parts.every(Number.isFinite) ? (parts as [number, number, number, number]) : fallback;
}

export type MotionTokens = ReturnType<typeof readMotionTokens>;

/** The strong ease-out every transition uses (an expo-like curve). */
const STRONG_OUT: [number, number, number, number] = [0.16, 1, 0.3, 1];

/** A move that starts at full speed and settles on the strong ease-out, over a set time. */
function glide(name: string, fallback: number): Transition {
  return { type: "tween", ease: cssEase("--al-ease-out", STRONG_OUT), duration: cssNumber(name, fallback) };
}

export function readMotionTokens() {
  return {
    easeOut: cssEase("--al-ease-out", STRONG_OUT),
    easeInOut: cssEase("--al-ease-in-out", STRONG_OUT),
    easeExit: cssEase("--al-ease-exit", STRONG_OUT),
    durPress: cssMs("--al-dur-press", 0.1),
    durFast: cssMs("--al-dur-fast", 0.14),
    durBase: cssMs("--al-dur-base", 0.2),
    durSlow: cssMs("--al-dur-slow", 0.32),
    durExit: cssMs("--al-dur-exit", 0.12),
    glide: glide("--al-glide-default-duration", 0.35),
    glideMove: glide("--al-glide-move-duration", 0.4),
    glideSheet: glide("--al-glide-sheet-duration", 0.3),
    springMomentum: { type: "spring", bounce: cssNumber("--al-spring-momentum-bounce", 0.2), duration: cssNumber("--al-spring-momentum-duration", 0.4) } as Transition,
    popoverScaleFrom: cssNumber("--al-popover-scale-from", 0.96),
    pressScale: cssNumber("--al-press-scale", 0.97),
    deceleration: cssNumber("--al-deceleration", 0.998),
    wheelDeceleration: cssNumber("--al-wheel-deceleration", 0.996),
    wheelThrow: cssNumber("--al-wheel-throw", 1.1),
    skeletonDelay: cssNumber("--al-skeleton-delay", 150),
    skeletonMin: cssNumber("--al-skeleton-min", 300),
    hoverIntent: cssNumber("--al-hover-intent", 400),
    hintDelay: cssNumber("--al-hint-delay", 500),
  };
}

let cached: MotionTokens | null = null;
export function motionTokens(): MotionTokens {
  if (!cached) cached = readMotionTokens();
  return cached;
}
export function resetMotionTokens() {
  cached = null;
}

/** True when motion should be reduced: the Windows setting, or the user's override. */
export function useReduceMotion(): boolean {
  const system = useReducedMotion() ?? false;
  const pref = useUiStore((s) => s.reducedMotion);
  return pref === "reduce" ? true : pref === "full" ? false : system;
}

/** Projected resting point of a flick (apple-design §6). velocity in px/s. */
export function project(velocity: number, decelerationRate = motionTokens().deceleration): number {
  return ((velocity / 1000) * decelerationRate) / (1 - decelerationRate);
}

/** Rubber-band resistance past a boundary (apple-design §9). */
export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}
