// The membership server on this computer, with stand-ins for Google and Stripe, to try the whole
// path without any account: `node server/test/local.ts`, then start a development build of the app
// with ARCHILOG_PREMIUM_SERVER set to the address it prints. The Rust tests in premium.rs use it.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import server from "../src/index.ts";
import { fakeEnv, googleAnswer, stripeEvent } from "./fakes.ts";

const env = fakeEnv();
const people = ["ada", "bo"];
const link = (href: string, text: string) => `<p><a href="${href}">${text}</a></p>`;
const html = (body: string) => new Response(body, { headers: { "Content-Type": "text/html" } });

let origin = "";
globalThis.fetch = async (url, init) => {
  const sent = init!.body as URLSearchParams;
  if (String(url).startsWith("https://oauth2.googleapis.com/")) {
    const [name, nonce] = sent.get("code")!.split(".") as [string, string];
    return googleAnswer({ sub: name, email: `${name}@example.com` }, nonce);
  }
  return Response.json({ url: `${origin}/fake/checkout?account=${sent.get("client_reference_id")}` });
};

async function answer(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const q = url.searchParams;
  if (url.pathname === "/fake/google") {
    const back = (answer: string) => `/google/callback?${answer}&state=${q.get("state")}`;
    return html(people.map((p) => link(back(`code=${p}.${q.get("nonce")}`), `${p}@example.com`)).join("") + link(back("error=access_denied"), "Cancel"));
  }
  if (url.pathname === "/fake/checkout") {
    if (!q.has("pay")) return html(link(`${url.href}&pay`, "Pay"));
    const session = { id: "cs_1", payment_intent: `pi_${crypto.randomUUID()}`, payment_status: "paid", client_reference_id: q.get("account") };
    await server.fetch(await stripeEvent(origin, "checkout.session.completed", session), env);
    return Response.redirect(`${origin}/thanks`);
  }
  const reply = await server.fetch(request, env);
  const to = reply.headers.get("Location");
  if (to?.startsWith("https://accounts.google.com/")) reply.headers.set("Location", `${origin}/fake/google${new URL(to).search}`);
  return reply;
}

const http = createServer(async (req, res) => {
  const body: Buffer[] = [];
  for await (const part of req) body.push(part as Buffer);
  const reply = await answer(
    new Request(`${origin}${req.url}`, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: body.length ? Buffer.concat(body) : undefined,
    }),
  );
  res.writeHead(reply.status, Object.fromEntries(reply.headers));
  res.end(Buffer.from(await reply.arrayBuffer()));
});
http.listen(Number(process.env.PORT ?? 0), "127.0.0.1", () => {
  origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  console.log(origin);
});
// Started by a test that ends without stopping it.
if (process.argv.includes("--until-stdin-closes")) process.stdin.on("end", () => process.exit()).resume();
