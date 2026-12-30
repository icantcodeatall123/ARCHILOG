// Image URLs. In the app, images come from the `archilog` custom URI scheme with ids (never
// file paths); WebView2 serves custom schemes as http://<scheme>.localhost/. In browser mode,
// the mock adapter maps ids to fixture files.
export type ThumbSize = 256 | 512 | 1024;

type Resolver = {
  thumb: (assetId: string, size: number) => string;
  preview: (assetId: string) => string;
  original: (assetId: string) => string;
  crop: (regionId: string, version: number, size: number, padding: number) => string;
  piece: (assetId: string, version: number, size: number) => string;
  card: (id: string) => string;
};

const BASE = "http://archilog.localhost";

let resolver: Resolver = {
  thumb: (id, size) => `${BASE}/thumb/${id}?s=${size}`,
  preview: (id) => `${BASE}/preview/${id}`,
  original: (id) => `${BASE}/original/${id}`,
  crop: (id, v, size, padding) => `${BASE}/crop/${id}?v=${v}&s=${size}&p=${Math.round(padding * 100)}`,
  piece: (id, v, size) => `${BASE}/piece/${id}?v=${v}&s=${size}`,
  card: (id) => `${BASE}/card/${id}`,
};

/** Browser mode installs a resolver backed by fixtures. */
export function setImageResolver(r: Resolver) {
  resolver = r;
}

/** A changed content hash gives a new URL, so a stale image is never shown from cache. */
const withHash = (url: string, hash: string) => {
  const [base = "", crop] = url.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}h=${hash.slice(0, 12)}${crop ? `#${crop}` : ""}`;
};

export const imageUrls = {
  thumb: (assetId: string, hash: string, size: ThumbSize = 512) => withHash(resolver.thumb(assetId, size), hash),
  preview: (assetId: string, hash: string) => withHash(resolver.preview(assetId), hash),
  original: (assetId: string, hash: string) => withHash(resolver.original(assetId), hash),
  /** A box's version is in its URL already. */
  crop: (regionId: string, version: number, size: 512 | 1600, padding: number) => resolver.crop(regionId, version, size, padding),
  /** An image framed to its piece (D-170), or the whole image when it has no frame. */
  piece: (assetId: string, hash: string, version: number | null, size: 512 | 1600) =>
    withHash(version !== null ? resolver.piece(assetId, version, size) : size === 512 ? resolver.thumb(assetId, 512) : resolver.preview(assetId), hash),
  /** A photo on a memory card. Its id stands for the file as it is now. */
  card: (id: string) => resolver.card(id),
};
