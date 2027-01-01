# Premium

Bought once through Stripe, then linked to a computer with the Google account it was bought with. No user name, no password, two computers for each account (D-181). Mac and Windows share all of it.

**Today it is off.** `SERVER` in `src-tauri/src/premium.rs` is `None`: the Premium page is not in Settings, nothing is locked, and nothing goes online for it. No account with Stripe, Google or Cloudflare exists yet.

## How it works

1. **Get premium** opens the browser: the person picks their Google account, then pays on Stripe's page. The app notices the payment by itself.
2. On the other computer they press **Link Google account** and pick the same account. That is all.
3. On a third computer the app shows the two that are linked, and one is unlinked to make room.

| Part | Where |
| --- | --- |
| The app's side: link, buy, the two computers, what is kept | `src-tauri/src/premium.rs`; the link is in the system's keychain (`keychain.rs`) |
| The page in Settings | `src/screens/settings/Premium.tsx` |
| The membership server: a Cloudflare Worker with a small database | `server/` |
| Which features are for members | `MEMBERS_ONLY` in `premium.rs`, empty now |

- The server keeps the Google id and email address, the names of the linked computers, and the Stripe payment ids. It knows nothing about a library.
- Card numbers are seen by Stripe only.
- Without a connection premium goes on for 30 days after the last check, which is made at each start.
- A full refund in Stripe, or a dispute that is lost, ends premium on both computers by itself. A partial refund does not.

## Turning it on

Each step needs Jacob's own accounts. Run the commands in `server/`.

1. **Cloudflare.** Make an account, then `pnpm dlx wrangler login`, `pnpm dlx wrangler d1 create membership`, and put the id it prints in `wrangler.jsonc`. Then `pnpm dlx wrangler d1 migrations apply membership --remote` and `pnpm dlx wrangler deploy`, which prints the server's address. Put it on a domain of your own (`members.…`) before anyone buys: installed copies keep the address they were built with.
2. **Google.** In the Google Cloud Console make an OAuth client of the type Web application, with the redirect address `https://<server>/google/callback`. The only scopes are `openid` and `email`. Put the client id in `wrangler.jsonc` and the secret in with `pnpm dlx wrangler secret put GOOGLE_CLIENT_SECRET`. Publish the consent screen, or only test users can link.
3. **Stripe**, in test mode first. Make one product with one one-time price and put the price's id in `wrangler.jsonc` (`STRIPE_PRICE`). Add a webhook to `https://<server>/stripe/webhook` for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `charge.refunded` and `charge.dispute.closed`. Put in the secrets `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`.
4. **Sales tax.** With Stripe's Managed Payments, Stripe is the seller and takes care of sales tax and VAT. Software is among the products it takes, after a review by Stripe; its fee was not on the pages read on 2026-12-31. Turn it on in Stripe, then set `STRIPE_MANAGED` to `"true"`. Without it the tax is yours to register for and pay.
5. Deploy again, and set `SERVER` in `premium.rs` to the address. Buy it once in test mode, link a second computer, refund it.
6. Put the chosen features in `MEMBERS_ONLY`. Each one's commands then start with `premium.require(Feature::…)?`, and its screen shows that it is part of premium. That part is not built: it depends on the choice.

Before the Mac App Store: Apple has rules of its own for buying inside an app from its store, and they may not allow this page as it is. Read guidelines 3.1.1 and 3.1.3(b) then.

## Trying it without any account

`node server/test/local.ts` runs the real server with stand-ins for Google and Stripe and prints its address. Start a development build with `ARCHILOG_PREMIUM_SERVER` set to that address. The Rust tests in `premium.rs` do the same (Node 22.18 or newer); `pnpm test` runs the server's own tests.

## Suggested split

Not decided yet. The idea: everything needed to keep and find a collection is free, and what saves hours or is shown to others is premium. Nobody's own tags, backups or exports are ever locked.

| Free | Premium |
| --- | --- |
| The library, with no limit on images | Identify with your own Claude |
| Art and architecture, tags, people, works, places | Import from a memory card, with files named and foldered by work |
| Search, Elements, the map | Presentations and collection export |
| Collections and snips | Insights and the timeline |
| Backups, library export, Look up, updates | Duplicates |
