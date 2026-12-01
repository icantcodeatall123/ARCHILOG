// The smoke start's end-to-end check: search the library and load one thumbnail through the
// archilog:// scheme. Runs only when the backend says it was started in smoke mode.
import { api } from "@/ipc";
import { imageUrls } from "@/ipc/images";
import { mapBase, pmtilesUrl } from "@/components/map/urls";

export async function smokeCheck(): Promise<string> {
  return `${await imageCheck()} ${await mapCheck()}`;
}

/** The offline basemap: a byte range of the PMTiles file and one glyph range. */
async function mapCheck(): Promise<string> {
  try {
    const res = await fetch(pmtilesUrl(), { headers: { Range: "bytes=0-126" } });
    const head = new Uint8Array(await res.arrayBuffer());
    const magic = String.fromCharCode(...head.slice(0, 7));
    if (res.status !== 206 || magic !== "PMTiles") return `map:fail ${res.status} ${magic}`;
    const glyphs = await fetch(`${mapBase()}/fonts/Noto%20Sans%20Regular/0-255.pbf`);
    const size = (await glyphs.arrayBuffer()).byteLength;
    if (!glyphs.ok || size < 1000) return `map:fail glyphs ${glyphs.status} ${size}`;
    return "map:ok";
  } catch (e) {
    return `map:fail ${String(e)}`;
  }
}

async function imageCheck(): Promise<string> {
  try {
    const r = await api.search({ query: "" });
    if (r.ids.length === 0) return "image:none";
    const [card] = await api.cards(r.kinds.slice(0, 1), r.ids.slice(0, 1));
    if (!card) return "image:fail no card";
    const url = imageUrls.thumb(card.assetId, card.contentHash);
    const res = await fetch(url);
    const type = res.headers.get("content-type") ?? "";
    if (!res.ok || !type.startsWith("image/")) return `image:fail ${res.status} ${type} ${url}`;
    const bytes = (await res.arrayBuffer()).byteLength;
    return `image:ok ${bytes} bytes, ${r.ids.length} items`;
  } catch (e) {
    return `image:fail ${String(e)}`;
  }
}
