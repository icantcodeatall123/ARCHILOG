import { describe, expect, it } from "vitest";
import { comboFromEvent, effectiveKeys, isReserved, toTinykeys } from "./shortcuts";

describe("shortcut keys", () => {
  it("converts display combos to tinykeys bindings", () => {
    expect(toTinykeys("Ctrl+K")).toBe("$mod+k");
    expect(toTinykeys("Ctrl+Shift+C")).toBe("$mod+Shift+c");
    expect(toTinykeys("Ctrl+,")).toBe("[Shift]+$mod+,");
    expect(toTinykeys("Ctrl+2")).toBe("$mod+Digit2");
    expect(toTinykeys("E")).toBe("e");
  });

  it("records a key press as a combo", () => {
    const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    expect(comboFromEvent(ev({ key: "k", code: "KeyK", ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(comboFromEvent(ev({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull();
    expect(comboFromEvent(ev({ key: ",", code: "Comma", ctrlKey: true }))).toBe("Ctrl+,");
    // AZERTY: the printed letter counts, not the key position.
    expect(comboFromEvent(ev({ key: "a", code: "KeyQ", ctrlKey: true }))).toBe("Ctrl+A");
    expect(comboFromEvent(ev({ key: "1", code: "Numpad1", ctrlKey: true }))).toBe("Ctrl+1");
    expect(comboFromEvent(ev({ key: "AltGraph", code: "AltRight", ctrlKey: true, altKey: true }))).toBeNull();
    expect(comboFromEvent(ev({ key: "+", code: "NumpadAdd", ctrlKey: true }))).toBeNull();
  });

  it("keeps typing and navigation keys out of reach", () => {
    expect(isReserved("Tab")).toBe(true);
    expect(isReserved("Ctrl+V")).toBe(true);
    expect(isReserved("Ctrl+P")).toBe(false);
  });

  it("uses overrides when present", () => {
    expect(effectiveKeys("palette", {})).toBe("Ctrl+K");
    expect(effectiveKeys("palette", { palette: "Ctrl+P" })).toBe("Ctrl+P");
  });
});
