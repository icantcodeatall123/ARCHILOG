// The smoke start's end-to-end check: search the library and load one thumbnail through the
// archilog:// scheme. Runs only when the backend says it was started in smoke mode.
import { api } from "@/ipc";
import { imageUrls } from "@/ipc/images";

export async function smokeCheck(): Promise<string> {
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
