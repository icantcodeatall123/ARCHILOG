import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "@/app/App";
import { installBrowserMocks } from "@/mocks/browser";
import { buildStyle, buildingFeatures } from "@/components/map/style";

// jsdom has no WebGL: the map is a stand-in that reports clicks the way the real one does.
vi.mock("@/components/map/BuildingMap", () => ({
  BuildingMap: (p: { onPlace: (lon: number, lat: number) => void; onSelect: (id: string | null) => void; placing: boolean }) => (
    <div data-testid="map" data-placing={p.placing}>
      <button type="button" onClick={() => p.onPlace(140.8651, 38.2656)}>
        map click
      </button>
      <button type="button" onClick={() => p.onSelect("b-salk")}>
        salk pin
      </button>
    </div>
  ),
}));

describe("map style", () => {
  it("uses the bundled basemap and glyphs, and no sprite icons", () => {
    const style = buildStyle(false);
    expect(style.glyphs).toMatch(/\/__map\/fonts\/\{fontstack\}\/\{range\}\.pbf$/);
    expect(JSON.stringify(style.sources)).toContain("pmtiles://");
    expect(style.sprite).toBeUndefined();
    expect(style.layers.some((l) => "layout" in l && l.layout && "icon-image" in l.layout)).toBe(false);
    expect(style.layers.length).toBeGreaterThan(20);
  });

  it("puts only buildings with coordinates on the map, as lon, lat", () => {
    const base = { kind: "building", domain: "architecture" as const, medium: null, dimensions: null, heldAt: null, aliases: [], isStarter: false, credits: [], tags: [], assetCount: 0, yearStart: null, yearEnd: null, status: null, city: null, region: null, country: null, address: null, website: null, note: null, heroAssetId: null, officialName: null, prominent: false };
    const fc = buildingFeatures([
      { ...base, id: "a", name: "A", lat: 10, lon: 20 },
      { ...base, id: "b", name: "B", lat: null, lon: null },
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0]!.geometry.coordinates).toEqual([20, 10]);
  });
});

describe("map screen", () => {
  it("pins a building that had no location, and selects pins", async () => {
    const ctx = installBrowserMocks();
    window.location.hash = "#/map";
    render(<App />);
    const user = userEvent.setup();
    const panel = await screen.findByRole("complementary", { name: "Map" });
    expect(within(panel).getByText("5 of 6 works on the map")).toBeInTheDocument();

    await user.click(within(panel).getByRole("radio", { name: /Not placed/ }));
    await user.click(within(panel).getByRole("button", { name: "Place" }));
    expect(await screen.findByText("Click the map where Sendai Mediatheque stands")).toBeInTheDocument();
    expect(screen.getByTestId("map")).toHaveAttribute("data-placing", "true");

    await user.click(screen.getByRole("button", { name: "map click" }));
    await waitFor(() => {
      const p = ctx.engine.db.projects.find((x) => x.id === "b-sendai");
      expect([p?.lat, p?.lon]).toEqual([38.2656, 140.8651]);
    });
    expect(await within(panel).findByText("6 of 6 works on the map")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "salk pin" }));
    const card = await within(panel).findByRole("region", { name: "Salk Institute" });
    expect(within(card).getByRole("button", { name: "Open work" })).toBeInTheDocument();
    window.location.hash = "";
  });
});
