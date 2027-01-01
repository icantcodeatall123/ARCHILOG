// Temporary: takes the place of src/lib/smoke.ts in a trial build, and says what the map does.
import { Map as MlMap, addProtocol, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { Protocol } from "pmtiles";
import { buildStyle } from "@/components/map/style";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function smokeCheck(): Promise<string> {
  const out: string[] = [];
  const say = (x: string) => out.push(x.replace(/\s+/g, " ").slice(0, 300));
  addEventListener("error", (e) => say(`error event ${e.message} ${e.filename}`));
  addEventListener("unhandledrejection", (e) => say(`rejection ${String(e.reason)}`));
  addEventListener("securitypolicyviolation", (e) => say(`csp ${e.violatedDirective} ${e.blockedURI}`));
  const box = (left: number) => {
    const d = document.createElement("div");
    d.style.cssText = `position:fixed;z-index:99999;top:100px;left:${left}px;width:400px;height:400px;background:yellow`;
    document.body.append(d);
    return d;
  };
  const plain = document.createElement("canvas");
  plain.width = plain.height = 400;
  box(20).append(plain);
  const gl = plain.getContext("webgl2");
  const ext = gl?.getExtension("WEBGL_debug_renderer_info");
  say(`webgl2 ${!!gl} ${ext ? String(gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : ""}`);
  gl?.clearColor(1, 0, 0, 1);
  gl?.clear(gl.COLOR_BUFFER_BIT);
  try {
    const w = new Worker(workerUrl, { type: "module" });
    w.addEventListener("error", (e) => say(`worker error ${e.message} ${e.filename}:${e.lineno}`));
    setWorkerUrl(workerUrl);
    addProtocol("pmtiles", new Protocol().tile);
    const m = new MlMap({ container: box(440), style: buildStyle(false), center: [12, 30], zoom: 1.3, canvasContextAttributes: { preserveDrawingBuffer: true } });
    for (const e of ["styledata", "load", "idle", "webglcontextlost", "sourcedata", "render"] as const) void m.once(e, () => say(`map ${e} ${Math.round(performance.now())}`));
    m.on("error", (e) => say(`map error ${e.error.message}`));
    await wait(12000);
    const c = m.getCanvas();
    const g = c.getContext("webgl2");
    const px = new Uint8Array(4);
    g?.readPixels(c.width / 2, c.height / 2, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px);
    say(`map canvas ${c.width}x${c.height} ${c.clientWidth}x${c.clientHeight} pixel ${px.join()} loaded ${m.loaded()} style ${m.isStyleLoaded()} tiles ${m.areTilesLoaded()} gl error ${g?.getError()} lost ${g?.isContextLost()}`);
  } catch (e) {
    say(`threw ${String(e)}`);
  }
  await wait(4000);
  return out.join(" ; ");
}
