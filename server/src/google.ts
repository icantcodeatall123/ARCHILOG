// "Sign in with Google", the server side: Google says who the person is, and nothing else is asked.
import { need, Refusal, type Env } from "./env.ts";

const AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN = "https://oauth2.googleapis.com/token";
const ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

export type Person = { sub: string; email: string };

export function askGoogle(env: Env, redirect: string, state: string, nonce: string): string {
  const url = new URL(AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: need(env.GOOGLE_CLIENT_ID),
    redirect_uri: redirect,
    response_type: "code",
    scope: "openid email",
    // People with a work and a private account must see which one gets the purchase.
    prompt: "select_account",
    state,
    nonce,
  }).toString();
  return url.href;
}

export async function whoIs(env: Env, redirect: string, code: string, nonce: string): Promise<Person> {
  const clientId = need(env.GOOGLE_CLIENT_ID);
  const reply = await fetch(TOKEN, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: need(env.GOOGLE_CLIENT_SECRET),
      redirect_uri: redirect,
    }),
  });
  if (!reply.ok) throw new Refusal(502, "google");
  const { id_token } = (await reply.json()) as { id_token: string };
  // The signature is not checked: the token comes straight from Google over TLS, which Google's
  // OpenID Connect guide accepts in its place.
  const claims = JSON.parse(utf8(id_token.split(".")[1] ?? "")) as {
    iss: string;
    aud: string;
    exp: number;
    nonce?: string;
    sub: string;
    email?: string;
    email_verified?: boolean | string;
  };
  const good =
    ISSUERS.includes(claims.iss) &&
    claims.aud === clientId &&
    claims.exp * 1000 > Date.now() &&
    claims.nonce === nonce &&
    !!claims.email &&
    String(claims.email_verified) === "true";
  if (!good) throw new Refusal(502, "google");
  return { sub: claims.sub, email: claims.email! };
}

function utf8(base64url: string): string {
  const raw = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
  return new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0)));
}
