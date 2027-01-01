// The membership server (D-181): who bought premium, and which two computers use it. It knows
// nothing about anyone's library. The app's side is src-tauri/src/premium.rs.
import { randomToken, Refusal, sha256, type Env } from "./env.ts";
import { askGoogle, whoIs } from "./google.ts";
import { APP, page } from "./page.ts";
import { openCheckout, readEvent, type StripeEvent } from "./stripe.ts";

// Not exported: Cloudflare takes every export of this file for a handler and refuses to start.
const DEVICE_LIMIT = 2;
const PLATFORMS = ["windows", "macos", "linux"];
/** Long enough to choose which computer to unlink. */
const GRANT_MS = 10 * 60 * 1000;
/** `__Host-`: only this server can set it, so nobody can finish a sign-in in someone else's browser. */
const COOKIE = "__Host-link";

type Account = { id: string; email: string };
type Device = { id: string; name: string; platform: string; linkedAt: number; current: boolean };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const forApp = url.pathname.startsWith("/v1/");
    try {
      return (await route(request, env, url)) ?? new Response("Not found", { status: 404 });
    } catch (e) {
      const refusal = e instanceof Refusal ? e : new Refusal(500, "server");
      if (refusal !== e) console.error(e);
      if (forApp || request.method === "POST") return Response.json({ error: refusal.code, ...refusal.more }, { status: refusal.status });
      return page("This did not work", `Close this tab, go back to ${APP} and try again.`, refusal.status);
    }
  },
};

async function route(request: Request, env: Env, url: URL): Promise<Response | null> {
  const [, first, second, id] = url.pathname.split("/");
  switch (`${request.method} /${first}${second ? `/${second}` : ""}`) {
    case "GET /link":
      return startLink(env, url);
    case "GET /google/callback":
      return finishGoogle(request, env, url);
    case "POST /v1/devices":
      return linkDevice(env, await readJson(request));
    case "DELETE /v1/devices":
      return unlinkDevice(env, await signedIn(request, env), id ?? "");
    case "GET /v1/membership": {
      const me = await signedIn(request, env);
      return Response.json(await membership(env, me.account, me.device));
    }
    case "POST /v1/checkout": {
      const { account } = await signedIn(request, env);
      if (await premiumSince(env, account)) throw new Refusal(409, "alreadyPremium");
      return Response.json({ url: await openCheckout(env, account, url.origin) });
    }
    case "POST /stripe/webhook":
      await heardFromStripe(env, await readEvent(env, request));
      return new Response("ok");
    case "GET /thanks":
      return page("Thank you", `Premium is yours. Go back to ${APP}: it shows there in a moment.`);
    case "GET /not-bought":
      return page("Nothing was bought", `Close this tab and go back to ${APP}.`);
    default:
      return null;
  }
}

// ---- Linking a computer -------------------------------------------------------------------
//
// The app listens on a port of its own computer and opens /link in the browser. After Google the
// browser is sent back to that port with a one-time grant, which only the app that knows the
// verifier can use. A link sent to someone else therefore leads nowhere, which a code to type in
// or a page the app keeps asking would not guarantee.

type Started = { state: string; nonce: string; port: number; challenge: string };

function startLink(env: Env, url: URL): Response {
  const port = Number(url.searchParams.get("port"));
  const challenge = url.searchParams.get("challenge") ?? "";
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || !/^[\w-]{43}$/.test(challenge)) throw new Refusal(400, "link");
  const started: Started = { state: randomToken(), nonce: randomToken(), port, challenge };
  return new Response(null, {
    status: 302,
    headers: {
      Location: askGoogle(env, googleRedirect(url), started.state, started.nonce),
      "Set-Cookie": cookie(encodeURIComponent(JSON.stringify(started)), GRANT_MS / 1000),
      "Cache-Control": "no-store",
    },
  });
}

async function finishGoogle(request: Request, env: Env, url: URL): Promise<Response> {
  const cookies = (request.headers.get("Cookie") ?? "").split("; ");
  const kept = cookies.find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const started = kept ? (JSON.parse(decodeURIComponent(kept)) as Started) : null;
  if (!started || started.state !== url.searchParams.get("state")) throw new Refusal(400, "link");
  const code = url.searchParams.get("code");
  // Without a code the person pressed Cancel at Google.
  if (!code) return backToApp(started, "error=cancelled");

  const person = await whoIs(env, googleRedirect(url), code, started.nonce);
  const now = Date.now();
  const account = await env.DB.prepare(
    `INSERT INTO accounts (id, google_sub, email, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(google_sub) DO UPDATE SET email = excluded.email RETURNING id`,
  )
    .bind(crypto.randomUUID(), person.sub, person.email, now)
    .first<{ id: string }>();
  await env.DB.prepare("DELETE FROM grants WHERE expires_at < ?").bind(now).run();
  const grant = randomToken();
  await env.DB.prepare("INSERT INTO grants (code_hash, device_id, account_id, challenge, expires_at) VALUES (?, ?, ?, ?, ?)")
    .bind(await sha256(grant), crypto.randomUUID(), account!.id, started.challenge, now + GRANT_MS)
    .run();
  return backToApp(started, `grant=${grant}`);
}

const googleRedirect = (url: URL) => `${url.origin}/google/callback`;
const cookie = (value: string, seconds: number) => `${COOKIE}=${value}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;

function backToApp({ port, challenge }: Started, answer: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: `http://127.0.0.1:${port}/${challenge}?${answer}`, "Set-Cookie": cookie("", 0), "Cache-Control": "no-store" },
  });
}

type LinkRequest = { grant?: string; verifier?: string; name?: string; platform?: string; replace?: string | null };

async function linkDevice(env: Env, asked: LinkRequest): Promise<Response> {
  const now = Date.now();
  const hash = await sha256(asked.grant ?? "");
  const grant = await env.DB.prepare(
    `SELECT g.device_id AS deviceId, g.challenge, a.id, a.email FROM grants g JOIN accounts a ON a.id = g.account_id
     WHERE g.code_hash = ? AND g.expires_at > ?`,
  )
    .bind(hash, now)
    .first<{ deviceId: string; challenge: string } & Account>();
  if (!grant || grant.challenge !== (await sha256(asked.verifier ?? ""))) throw new Refusal(400, "grant");
  if (asked.replace) await env.DB.prepare("DELETE FROM devices WHERE id = ? AND account_id = ?").bind(asked.replace, grant.id).run();

  const token = randomToken();
  // Counted and added in one statement, so two computers at the same moment can't both be second.
  const added = await env.DB.prepare(
    `INSERT INTO devices (id, account_id, token_hash, name, platform, linked_at, seen_at)
     SELECT ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM devices WHERE account_id = ?) < ?`,
  )
    .bind(
      grant.deviceId,
      grant.id,
      await sha256(token),
      asked.name?.trim().slice(0, 60) || "Computer",
      PLATFORMS.includes(asked.platform ?? "") ? asked.platform! : "other",
      now,
      now,
      grant.id,
      DEVICE_LIMIT,
    )
    .run();
  if (added.meta.changes === 0) throw new Refusal(409, "deviceLimit", { devices: await devices(env, grant.id, "") });
  await env.DB.prepare("DELETE FROM grants WHERE code_hash = ?").bind(hash).run();
  return Response.json({ token, ...(await membership(env, grant, grant.deviceId)) });
}

async function unlinkDevice(env: Env, me: SignedIn, id: string): Promise<Response> {
  await env.DB.prepare("DELETE FROM devices WHERE id = ? AND account_id = ?")
    .bind(id === "current" ? me.device : id, me.account.id)
    .run();
  return new Response(null, { status: 204 });
}

// ---- Who is asking, and what they have ----------------------------------------------------

type SignedIn = { account: Account; device: string };

async function signedIn(request: Request, env: Env): Promise<SignedIn> {
  const token = /^Bearer (.+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];
  const row =
    token &&
    (await env.DB.prepare(
      `UPDATE devices SET seen_at = ? WHERE token_hash = ?
       RETURNING id AS device, account_id AS id, (SELECT email FROM accounts WHERE id = account_id) AS email`,
    )
      .bind(Date.now(), await sha256(token))
      .first<Account & { device: string }>());
  if (!row) throw new Refusal(401, "unlinked");
  return { account: { id: row.id, email: row.email }, device: row.device };
}

async function membership(env: Env, account: Account, device: string) {
  return {
    email: account.email,
    premiumSince: await premiumSince(env, account),
    devices: await devices(env, account.id, device),
    deviceLimit: DEVICE_LIMIT,
  };
}

/** Bought, or a gift to this address, which Google has checked is theirs. */
async function premiumSince(env: Env, account: Account): Promise<number | null> {
  const row = await env.DB.prepare(
    `SELECT MIN(at) AS at FROM (
       SELECT paid_at AS at FROM purchases WHERE account_id = ? AND revoked_at IS NULL
       UNION ALL SELECT given_at FROM gifts WHERE email = ?)`,
  )
    .bind(account.id, account.email)
    .first<{ at: number | null }>();
  return row?.at ?? null;
}

async function devices(env: Env, accountId: string, current: string): Promise<Device[]> {
  const rows = await env.DB.prepare("SELECT id, name, platform, linked_at AS linkedAt FROM devices WHERE account_id = ? ORDER BY linked_at")
    .bind(accountId)
    .all<Omit<Device, "current">>();
  return rows.results.map((d) => ({ ...d, current: d.id === current }));
}

// ---- What Stripe says ---------------------------------------------------------------------

/** Stripe sends an event again when it is not sure it arrived, so each one may come twice. */
async function heardFromStripe(env: Env, event: StripeEvent) {
  const o = event.data.object;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      // Some ways to pay settle days later: then the first event says unpaid and the second paid.
      if (o.payment_status === "unpaid") return;
      // Only for an account of ours: the same Stripe account may sell other things.
      await env.DB.prepare("INSERT OR IGNORE INTO purchases (id, account_id, paid_at) SELECT ?, id, ? FROM accounts WHERE id = ?")
        .bind(String(o.payment_intent ?? o.id), Date.now(), String(o.client_reference_id ?? ""))
        .run();
      return;
    case "charge.refunded":
      // `refunded` stays false when only a part was given back.
      if (o.refunded === true) await revoke(env, o.payment_intent);
      return;
    case "charge.dispute.closed":
      if (o.status === "lost") await revoke(env, o.payment_intent);
  }
}

async function revoke(env: Env, payment: unknown) {
  await env.DB.prepare("UPDATE purchases SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(Date.now(), String(payment)).run();
}

async function readJson(request: Request): Promise<LinkRequest> {
  try {
    return (await request.json()) as LinkRequest;
  } catch {
    throw new Refusal(400, "json");
  }
}
