import { describe, expect, it } from "vitest";
import { comboFromEvent, effectiveKeys, toTinykeys } from "./shortcuts";

describe("shortcut keys", () => {
  it("converts display combos to tinykeys bindings", () => {
    expect(toTinykeys("Ctrl+K")).toBe("$mod+KeyK");
    expect(toTinykeys("Ctrl+Shift+C")).toBe("$mod+Shift+KeyC");
    expect(toTinykeys("Ctrl+,")).toBe("$mod+Comma");
    expect(toTinykeys("Ctrl+2")).toBe("$mod+Digit2");
    expect(toTinykeys("E")).toBe("KeyE");
  });

  it("records a key press as a combo", () => {
    const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);
    expect(comboFromEvent(ev({ key: "k", code: "KeyK", ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+K");
    expect(comboFromEvent(ev({ key: "Control", code: "ControlLeft", ctrlKey: true }))).toBeNull();
    expect(comboFromEvent(ev({ key: ",", code: "Comma", ctrlKey: true }))).toBe("Ctrl+,");
  });

  it("uses overrides when present", () => {
    expect(effectiveKeys("palette", {})).toBe("Ctrl+K");
    expect(effectiveKeys("palette", { palette: "Ctrl+P" })).toBe("Ctrl+P");
  });
});
