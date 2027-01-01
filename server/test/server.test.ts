import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256, type Env } from "../src/env.ts";
import server from "../src/index.ts";
import { fakeEnv, googleAnswer, stripeEvent } from "./fakes.ts";

const ORIGIN = "https://members.example";
const ADA = { sub: "ada-1", email: "ada@example.com" };

let env: Env;
/** Who picks their account at Google, and what is wrong with the answer. */
let person: { sub: string; email: string };
let nonce: string;
let spoilt: object;
let checkouts: URLSearchParams[];

beforeEach(() => {
  env = fakeEnv();
  [person, nonce, spoilt, checkouts] = [ADA, "", {}, []];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://oauth2.googleapis.com/token") return googleAnswer(person, nonce, spoilt);
    if (url === "https://api.stripe.com/v1/checkout/sessions") {
      checkouts.push(init.body as URLSearchParams);
      return Response.json({ url: "https://checkout.stripe.com/c/pay/1" });
    }
    throw new Error(`unexpected call to ${url}`);
  });
});
afterEach(() => vi.unstubAllGlobals());

const call = (path: string, init: RequestInit = {}) => server.fetch(new Request(`${ORIGIN}${path}`, init), env);
const as = (token: string) => ({ headers: { Authorization: `Bearer ${token}` } });
const post = (path: string, body: object) => call(path, { method: "POST", body: JSON.stringify(body) });

/** The browser's part: /link, Google, and back to the app's port. */
async function throughGoogle(verifier: string, answer = "code=1") {
  const start = await call(`/link?port=50123&challenge=${await sha256(verifier)}`);
  const google = new URL(start.headers.get("Location")!);
  nonce = google.searchParams.get("nonce")!;
  const Cookie = start.headers.get("Set-Cookie")!.split(";")[0]!;
  const end = await call(`/google/callback?${answer}&state=${google.searchParams.get("state")}`, { headers: { Cookie } });
  return { google, end };
}

async function link(name: string, more: object = {}) {
  const verifier = crypto.randomUUID();
  const { end } = await throughGoogle(verifier);
  const grant = new URL(end.headers.get("Location")!).searchParams.get("grant");
  const reply = await post("/v1/devices", { grant, verifier, name, platform: "windows", ...more });
  return { reply, body: await reply.json(), grant, verifier };
}

async function buy(token: string, payment = "pi_1") {
  await call("/v1/checkout", { method: "POST", ...as(token) });
  const account = checkouts.at(-1)!.get("client_reference_id");
  await server.fetch(await stripeEvent(ORIGIN, "checkout.session.completed", { id: "cs_1", payment_intent: payment, payment_status: "paid", client_reference_id: account }), env);
}

const membership = async (token: string) => (await call("/v1/membership", as(token))).json();

describe("linking a Google account", () => {
  it("goes through Google and back to the app's own port", async () => {
    const { google, end } = await throughGoogle("v");
    expect(google.origin + google.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(google.searchParams)).toMatchObject({ redirect_uri: `${ORIGIN}/google/callback`, scope: "openid email", prompt: "select_account" });
    expect(end.headers.get("Location")).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:50123/${await sha256("v")}\\?grant=[\\w-]{43}$`));
  });

  it("gives the app a token, once", async () => {
    const { reply, body, grant, verifier } = await link("HOME");
    expect(reply.status).toBe(200);
    expect(body).toMatchObject({ email: ADA.email, premiumSince: null, deviceLimit: 2, devices: [{ name: "HOME", platform: "windows", current: true }] });
    expect(await membership(body.token)).toMatchObject({ email: ADA.email });
    expect((await post("/v1/devices", { grant, verifier })).status).toBe(400);
  });

  it("refuses a grant without the verifier of the app that asked", async () => {
    const { end } = await throughGoogle("mine");
    const grant = new URL(end.headers.get("Location")!).searchParams.get("grant");
    expect((await post("/v1/devices", { grant, verifier: "theirs" })).status).toBe(400);
  });

  it("refuses a callback that this browser did not start", async () => {
    expect((await call("/google/callback?code=1&state=x")).status).toBe(400);
  });

  it.each([{ aud: "another app" }, { nonce: "old" }, { exp: 1 }, { email_verified: false }, { iss: "https://evil.example" }])("refuses an answer from Google with %o", async (change) => {
    spoilt = change;
    expect((await throughGoogle("v")).end.status).toBe(502);
  });

  it("tells the app when Cancel was pressed at Google", async () => {
    const { end } = await throughGoogle("v", "error=access_denied");
    expect(end.headers.get("Location")).toMatch(/\?error=cancelled$/);
  });

  it("only ever sends the browser back to this computer", async () => {
    expect((await call(`/link?port=80&challenge=${await sha256("v")}`)).status).toBe(400);
    expect((await call("/link?port=50123&challenge=//evil.example")).status).toBe(400);
  });

  it("keeps the account when its email address changes", async () => {
    const first = await link("HOME");
    await buy(first.body.token);
    person = { ...ADA, email: "ada@new.example" };
    const second = await link("LAPTOP");
    expect(second.body).toMatchObject({ email: "ada@new.example", premiumSince: expect.any(Number) });
  });
});

describe("two computers", () => {
  it("asks which one to unlink for the third, and goes on with the same grant", async () => {
    const home = await link("HOME");
    await link("LAPTOP");
    const third = await link("STUDIO");
    expect(third.reply.status).toBe(409);
    expect(third.body).toMatchObject({ error: "deviceLimit", devices: [{ name: "HOME" }, { name: "LAPTOP" }] });

    const again = await post("/v1/devices", { grant: third.grant, verifier: third.verifier, name: "STUDIO", platform: "macos", replace: third.body.devices[0].id });
    const now = await again.json();
    expect(now.devices.map((d: { name: string }) => d.name)).toEqual(["LAPTOP", "STUDIO"]);
    expect((await call("/v1/membership", as(home.body.token))).status).toBe(401);
  });

  it("does not let one account unlink another's computer", async () => {
    const ada = await link("HOME");
    person = { sub: "bo-1", email: "bo@example.com" };
    const bo = await link("OFFICE");
    const adas = ada.body.devices[0].id;
    await call(`/v1/devices/${adas}`, { method: "DELETE", ...as(bo.body.token) });
    await link("LAPTOP", { replace: adas });
    expect((await membership(ada.body.token)).devices).toHaveLength(1);
  });

  it("frees its place when it is unlinked", async () => {
    const home = await link("HOME");
    await link("LAPTOP");
    expect((await call("/v1/devices/current", { method: "DELETE", ...as(home.body.token) })).status).toBe(204);
    expect((await link("STUDIO")).reply.status).toBe(200);
  });
});

describe("a gift", () => {
  it("is premium for that address alone, however it is written, until it is taken back", async () => {
    await env.DB.prepare("INSERT INTO gifts (email) VALUES ('Ada@Example.com')").bind().run();
    const { token } = (await link("HOME")).body;
    expect((await membership(token)).premiumSince).toBeGreaterThan(Date.now() - 60_000);
    expect((await call("/v1/checkout", { method: "POST", ...as(token) })).status).toBe(409);
    person = { sub: "bo-1", email: "bo@example.com" };
    expect((await link("STUDIO")).body.premiumSince).toBeNull();
    await env.DB.prepare("DELETE FROM gifts").bind().run();
    expect((await membership(token)).premiumSince).toBeNull();
  });
});

describe("buying", () => {
  it("is one payment, for every computer of the account", async () => {
    const home = await link("HOME");
    await buy(home.body.token);
    expect(Object.fromEntries(checkouts[0]!)).toMatchObject({ mode: "payment", "line_items[0][price]": "price_fake", customer_email: ADA.email });
    expect((await link("LAPTOP")).body.premiumSince).toEqual(expect.any(Number));
    expect((await call("/v1/checkout", { method: "POST", ...as(home.body.token) })).status).toBe(409);
  });

  it("waits for a payment that settles later, and takes an event that comes twice", async () => {
    const { token } = (await link("HOME")).body;
    await call("/v1/checkout", { method: "POST", ...as(token) });
    const session = { id: "cs_1", payment_intent: "pi_1", client_reference_id: checkouts[0]!.get("client_reference_id") };
    await server.fetch(await stripeEvent(ORIGIN, "checkout.session.completed", { ...session, payment_status: "unpaid" }), env);
    expect((await membership(token)).premiumSince).toBeNull();
    for (let i = 0; i < 2; i++) {
      const r = await server.fetch(await stripeEvent(ORIGIN, "checkout.session.async_payment_succeeded", { ...session, payment_status: "paid" }), env);
      expect(r.status).toBe(200);
    }
    expect((await membership(token)).premiumSince).toEqual(expect.any(Number));
  });

  it("ends with a full refund or a lost dispute, and not with a partial refund", async () => {
    const { token } = (await link("HOME")).body;
    await buy(token);
    const tell = async (type: string, object: object) => server.fetch(await stripeEvent(ORIGIN, type, object), env);
    await tell("charge.refunded", { payment_intent: "pi_1", refunded: false });
    await tell("charge.dispute.closed", { payment_intent: "pi_1", status: "won" });
    expect((await membership(token)).premiumSince).not.toBeNull();
    await tell("charge.refunded", { payment_intent: "pi_1", refunded: true });
    expect((await membership(token)).premiumSince).toBeNull();
    await buy(token, "pi_2");
    await tell("charge.dispute.closed", { payment_intent: "pi_2", status: "lost" });
    expect((await membership(token)).premiumSince).toBeNull();
  });

  it("believes only Stripe", async () => {
    const paid = { id: "cs_1", payment_status: "paid", client_reference_id: "x" };
    for (const forged of [{ secret: "whsec_other" }, { at: Date.now() / 1000 - 3600 }]) {
      expect((await server.fetch(await stripeEvent(ORIGIN, "checkout.session.completed", paid, forged), env)).status).toBe(400);
    }
    expect((await post("/stripe/webhook", paid)).status).toBe(400);
  });

  it("ignores a sale of something else on the same Stripe account", async () => {
    const other = await stripeEvent(ORIGIN, "checkout.session.completed", { id: "cs_9", payment_intent: "pi_9", payment_status: "paid", client_reference_id: null });
    expect((await server.fetch(other, env)).status).toBe(200);
  });
});

it("says that it is not ready while keys are missing", async () => {
  const { token } = (await link("HOME")).body;
  env.STRIPE_SECRET_KEY = "";
  const r = await call("/v1/checkout", { method: "POST", ...as(token) });
  expect([r.status, await r.json()]).toEqual([503, { error: "notReady" }]);
});
