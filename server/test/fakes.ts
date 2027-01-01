// Stand-ins for Cloudflare's database, Google and Stripe, for the tests and for `local.ts`.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { Db, Env, Statement } from "../src/env.ts";

export function fakeDb(): Db {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  const migrations = new URL("../migrations/", import.meta.url);
  for (const file of readdirSync(migrations).sort()) db.exec(readFileSync(new URL(file, migrations), "utf8"));
  const statement = (sql: string, values: (string | number | null)[]): Statement => ({
    bind: (...v) => statement(sql, v),
    first: async <T>() => (db.prepare(sql).get(...values) as T | undefined) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...values) as T[] }),
    run: async () => ({ meta: { changes: Number(db.prepare(sql).run(...values).changes) } }),
  });
  return { prepare: (sql) => statement(sql, []) };
}

export const fakeEnv = (): Env => ({
  DB: fakeDb(),
  GOOGLE_CLIENT_ID: "google-client",
  GOOGLE_CLIENT_SECRET: "google-secret",
  STRIPE_SECRET_KEY: "sk_test_fake",
  STRIPE_WEBHOOK_SECRET: "whsec_fake",
  STRIPE_PRICE: "price_fake",
});

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** What Google's token endpoint answers for this person. */
export function googleAnswer(person: { sub: string; email: string }, nonce: string, change: object = {}): Response {
  const claims = { iss: "https://accounts.google.com", aud: "google-client", exp: Date.now() / 1000 + 3600, nonce, email_verified: true, ...person, ...change };
  return Response.json({ id_token: `${b64({ alg: "RS256" })}.${b64(claims)}.signature` });
}

/** An event signed the way Stripe signs one. */
export async function stripeEvent(origin: string, type: string, object: object, { secret = "whsec_fake", at = Date.now() / 1000 } = {}): Promise<Request> {
  const body = JSON.stringify({ type, data: { object } });
  const t = Math.floor(at);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const v1 = Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`))).toString("hex");
  return new Request(`${origin}/stripe/webhook`, { method: "POST", body, headers: { "Stripe-Signature": `t=${t},v1=${v1}` } });
}
