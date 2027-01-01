// Stripe: one payment, once. Two calls are all that is needed, so there is no SDK.
import { need, Refusal, type Env } from "./env.ts";

const API = "https://api.stripe.com/v1/checkout/sessions";
const VERSION = "2026-12-16.endive";
/** Stripe's own libraries allow the same. */
const TOLERANCE_S = 5 * 60;

export async function openCheckout(env: Env, account: { id: string; email: string }, origin: string): Promise<string> {
  const reply = await fetch(API, {
    method: "POST",
    headers: { Authorization: `Bearer ${need(env.STRIPE_SECRET_KEY)}`, "Stripe-Version": VERSION },
    body: new URLSearchParams({
      mode: "payment",
      "line_items[0][price]": need(env.STRIPE_PRICE),
      "line_items[0][quantity]": "1",
      client_reference_id: account.id,
      customer_email: account.email,
      allow_promotion_codes: "true",
      success_url: `${origin}/thanks`,
      cancel_url: `${origin}/not-bought`,
      ...(env.STRIPE_MANAGED === "true" ? { "managed_payments[enabled]": "true" } : {}),
    }),
  });
  if (!reply.ok) {
    console.error("Stripe refused the checkout", reply.status, await reply.text());
    throw new Refusal(502, "stripe");
  }
  return ((await reply.json()) as { url: string }).url;
}

export type StripeEvent = { type: string; data: { object: Record<string, unknown> } };

/** The event, if Stripe sent it: anyone can post to the webhook's address. */
export async function readEvent(env: Env, request: Request): Promise<StripeEvent> {
  const secret = need(env.STRIPE_WEBHOOK_SECRET);
  const body = await request.text();
  const parts = (request.headers.get("Stripe-Signature") ?? "").split(",").map((p) => p.split("=", 2) as [string, string]);
  const time = parts.find(([k]) => k === "t")?.[1] ?? "";
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const signed = new TextEncoder().encode(`${time}.${body}`);
  let good = false;
  // More than one while a webhook secret is being replaced. `verify` compares in constant time.
  for (const [k, v] of parts) {
    if (k === "v1" && /^[0-9a-f]{64}$/.test(v)) good ||= await crypto.subtle.verify("HMAC", key, fromHex(v), signed);
  }
  if (!good || Math.abs(Date.now() / 1000 - Number(time)) > TOLERANCE_S) throw new Refusal(400, "signature");
  return JSON.parse(body) as StripeEvent;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16));
}
