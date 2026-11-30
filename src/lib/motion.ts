// Motion tokens for Motion (motion/react), read from the CSS variables in tokens.css so there is
// one source of truth. Values follow the apple-design skill: critically damped springs by
// default, bounce only after a gesture with momentum.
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

export function readMotionTokens() {
  return {
    easeOut: cssEase("--al-ease-out", [0.23, 1, 0.32, 1]),
    easeInOut: cssEase("--al-ease-in-out", [0.65, 0, 0.35, 1]),
    easeExit: cssEase("--al-ease-exit", [0.23, 1, 0.32, 1]),
    durPress: cssMs("--al-dur-press", 0.1),
    durFast: cssMs("--al-dur-fast", 0.14),
    durBase: cssMs("--al-dur-base", 0.2),
    durSlow: cssMs("--al-dur-slow", 0.32),
    durExit: cssMs("--al-dur-exit", 0.12),
    springDefault: { type: "spring", bounce: cssNumber("--al-spring-default-bounce", 0), duration: cssNumber("--al-spring-default-duration", 0.35) } as Transition,
    springMove: { type: "spring", bounce: cssNumber("--al-spring-move-bounce", 0), duration: cssNumber("--al-spring-move-duration", 0.4) } as Transition,
    springSheet: { type: "spring", bounce: cssNumber("--al-spring-sheet-bounce", 0), duration: cssNumber("--al-spring-sheet-duration", 0.3) } as Transition,
    springMomentum: { type: "spring", bounce: cssNumber("--al-spring-momentum-bounce", 0.2), duration: cssNumber("--al-spring-momentum-duration", 0.4) } as Transition,
    popoverScaleFrom: cssNumber("--al-popover-scale-from", 0.96),
    pressScale: cssNumber("--al-press-scale", 0.97),
    deceleration: cssNumber("--al-deceleration", 0.998),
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
