export const APP = "Archilog";

/** The few words a person sees in the browser, on their way back to the app. */
export function page(title: string, text: string, status = 200): Response {
  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${title} · ${APP}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 17px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 22vh auto 0; padding: 0 1.5rem; }
  h1 { font: 700 1.6rem/1.2 ui-monospace, monospace; margin: 0 0 .5rem; }
</style>
<h1>${title}</h1>
<p>${text}</p>
</html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'", "Cache-Control": "no-store" },
  });
}
