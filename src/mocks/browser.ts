import { mockCommands } from "@/ipc/bindings";
import { setImageResolver } from "@/ipc/images";
import { createMockHandlers, type MockContext } from "./handlers";

declare global {
  interface Window {
    __ARCHILOG_MOCK__?: true;
  }
}

/** Browser mode: install the mock IPC adapter backed by fixture data. Returns its context. */
export function installBrowserMocks(partial?: Partial<MockContext>): MockContext {
  window.__ARCHILOG_MOCK__ = true;
  const { handlers, ctx } = createMockHandlers(partial);
  mockCommands(handlers);
  const fileFor = (assetId: string) => ctx.engine.db.assets.find((a) => a.id === assetId)?.file ?? "";
  setImageResolver({
    thumb: (id) => fileFor(id),
    preview: (id) => fileFor(id),
    original: (id) => fileFor(id),
    crop: (regionId) => {
      const r = ctx.engine.db.regions.find((x) => x.id === regionId);
      return r ? `${fileFor(r.assetId)}#crop=${r.rect.x},${r.rect.y},${r.rect.w},${r.rect.h}` : "";
    },
    card: (id) => ctx.engine.db.assets[Number(id.split("-").pop()) % ctx.engine.db.assets.length]?.file ?? "",
    piece: (id) => {
      const c = ctx.engine.db.assets.find((a) => a.id === id)?.crop;
      return c ? `${fileFor(id)}#crop=${c.x},${c.y},${c.w},${c.h}` : fileFor(id);
    },
  });
  return ctx;
}
