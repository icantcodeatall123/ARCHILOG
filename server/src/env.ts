/** The part of Cloudflare's D1 this server uses, so that it needs no packages. */
export interface Db {
  prepare(sql: string): Statement;
}

export interface Statement {
  bind(...values: (string | number | null)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta: { changes: number } }>;
}

export interface Env {
  DB: Db;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  /** The id of the one-time price in Stripe. */
  STRIPE_PRICE?: string;
  /** "true": Stripe is the seller and takes care of sales tax (Managed Payments). */
  STRIPE_MANAGED?: string;
}

/** An answer the app understands: `error` is a code, never text for the user. */
export class Refusal extends Error {
  readonly status: number;
  readonly code: string;
  readonly more: object;
  constructor(status: number, code: string, more: object = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.more = more;
  }
}

/** A setting that is not there yet stops only what needs it. */
export function need(value: string | undefined): string {
  if (!value) throw new Refusal(503, "notReady");
  return value;
}

export const randomToken = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

export async function sha256(text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}
