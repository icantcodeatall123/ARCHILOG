"use client";

import type { ComponentProps } from "react";
// The registry ships these under patterns/; the install flattened them into this folder.
import { Circles as VisxPatternCircles } from "./circles";
import { Hexagons as VisxPatternHexagons } from "./hexagons";
import { Lines as VisxPatternLines } from "./lines";
import { Waves as VisxPatternWaves } from "./waves";

/** @deprecated Use `PatternPreset` (Nucleo-based presets) instead. */
export function PatternLines(props: ComponentProps<typeof VisxPatternLines>) {
  return <VisxPatternLines {...props} />;
}
PatternLines.displayName = "PatternLines";

/** @deprecated Use `PatternPreset` (Nucleo-based presets) instead. */
export function PatternCircles(
  props: ComponentProps<typeof VisxPatternCircles>
) {
  return <VisxPatternCircles {...props} />;
}
PatternCircles.displayName = "PatternCircles";

/** @deprecated Use `PatternPreset` (Nucleo-based presets) instead. */
export function PatternWaves(props: ComponentProps<typeof VisxPatternWaves>) {
  return <VisxPatternWaves {...props} />;
}
PatternWaves.displayName = "PatternWaves";

/** @deprecated Use `PatternPreset` (Nucleo-based presets) instead. */
export function PatternHexagons(
  props: ComponentProps<typeof VisxPatternHexagons>
) {
  return <VisxPatternHexagons {...props} />;
}
PatternHexagons.displayName = "PatternHexagons";
