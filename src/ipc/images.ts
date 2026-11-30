// Image URLs. In the app, images come from the `archilog` custom URI scheme with ids (never
// file paths); WebView2 serves custom schemes as http://<scheme>.localhost/. In browser mode,
// the mock adapter maps ids to fixture files.
import { isTauri } from "@/lib/platform";

export type ThumbSize = 256 | 512 | 1024;

type Resolver = {
  thumb: (assetId: string, size: number) => string;
  preview: (assetId: string) => string;
  original: (assetId: string) => string;
  crop: (regionId: string, version: number, size: number, padding: number) => string;
};

const BASE = "http://archilog.localhost";

const schemeResolver: Resolver = {
  thumb: (id, size) => `${BASE}/thumb/${id}?s=${size}`,
  preview: (id) => `${BASE}/preview/${id}`,
  original: (id) => `${BASE}/original/${id}`,
  crop: (id, v, size, padding) => `${BASE}/crop/${id}?v=${v}&s=${size}&p=${Math.round(padding * 100)}`,
};

let resolver: Resolver = schemeResolver;

/** Browser mode installs a resolver backed by fixtures. */
export function setImageResolver(r: Resolver) {
  resolver = r;
}

export function resetImageResolver() {
  resolver = schemeResolver;
}

/** Cache-busting suffix: a changed content hash or box version gives a new URL. */
export const imageUrls = {
  thumb: (assetId: string, hash: string, size: ThumbSize = 512) =>
    `${resolver.thumb(assetId, size)}${sep(resolver.thumb(assetId, size))}h=${hash.slice(0, 12)}`,
  preview: (assetId: string, hash: string) => `${resolver.preview(assetId)}${sep(resolver.preview(assetId))}h=${hash.slice(0, 12)}`,
  original: (assetId: string, hash: string) => `${resolver.original(assetId)}${sep(resolver.original(assetId))}h=${hash.slice(0, 12)}`,
  crop: (regionId: string, version: number, size: 512 | 1600, padding: number) => resolver.crop(regionId, version, size, padding),
};

function sep(url: string) {
  return url.includes("?") ? "&" : "?";
}

export function usesScheme() {
  return isTauri();
}
