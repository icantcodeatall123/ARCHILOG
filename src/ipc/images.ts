// Image URLs. In the app, images come from the `archilog` custom URI scheme with ids (never
// file paths); WebView2 serves custom schemes as http://<scheme>.localhost/. In browser mode,
// the mock adapter maps ids to fixture files.
export type ThumbSize = 256 | 512 | 1024;

type Resolver = {
  thumb: (assetId: string, size: number) => string;
  preview: (assetId: string) => string;
  original: (assetId: string) => string;
  crop: (regionId: string, version: number, size: number, padding: number) => string;
};

const BASE = "http://archilog.localhost";

let resolver: Resolver = {
  thumb: (id, size) => `${BASE}/thumb/${id}?s=${size}`,
  preview: (id) => `${BASE}/preview/${id}`,
  original: (id) => `${BASE}/original/${id}`,
  crop: (id, v, size, padding) => `${BASE}/crop/${id}?v=${v}&s=${size}&p=${Math.round(padding * 100)}`,
};

/** Browser mode installs a resolver backed by fixtures. */
export function setImageResolver(r: Resolver) {
  resolver = r;
}

/** A changed content hash gives a new URL, so a stale image is never shown from cache. */
const withHash = (url: string, hash: string) => `${url}${url.includes("?") ? "&" : "?"}h=${hash.slice(0, 12)}`;

export const imageUrls = {
  thumb: (assetId: string, hash: string, size: ThumbSize = 512) => withHash(resolver.thumb(assetId, size), hash),
  preview: (assetId: string, hash: string) => withHash(resolver.preview(assetId), hash),
  original: (assetId: string, hash: string) => withHash(resolver.original(assetId), hash),
  /** A box's version is in its URL already. */
  crop: (regionId: string, version: number, size: 512 | 1600, padding: number) => resolver.crop(regionId, version, size, padding),
};
