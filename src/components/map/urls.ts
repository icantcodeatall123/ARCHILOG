// Where the offline basemap is served: the archilog:// scheme in the app, Vite's /__map in
// browser mode. Kept apart from the style so the smoke check doesn't pull in the map libraries.
import { isTauri, schemeBase } from "@/lib/platform";

export function mapBase(): string {
  return isTauri() ? `${schemeBase("archilog")}/map` : `${window.location.origin}/__map`;
}

export const pmtilesUrl = () => `${mapBase()}/world.pmtiles`;
