# The Scalmo licence desk

Scalmo signs in to the **Scalmo** backend: the same account, key and
admin desk that the desktop app uses. Nothing about a plan is stored in the
renderer or trusted from it: the app asks the database, and the database decides.

| | |
| --- | --- |
| Project | `Scalmo` |
| Ref | `ptrhjlcclasidtfulubq` |
| Region | `ap-southeast-2` |
| URL | `https://ptrhjlcclasidtfulubq.supabase.co` |
| Publishable key | see the Supabase dashboard → Project settings → API keys |
| Storefront | <https://scalmo.vercel.app> |
| Owner account | `pritamsarkar1321@gmail.com` (the only account `is_scalmo_admin()` accepts) |

**Never ship the `service_role` key.** Only the publishable/anon key goes into
`VITE_SUPABASE_ANON_KEY`; every privileged operation runs through a
`SECURITY DEFINER` function that re-checks `auth.uid()`.

## What the desktop client calls

Sign-in itself is ordinary Supabase Auth (`signInWithPassword`,
`signUp`, `resetPasswordForEmail`, `updateUser`). The licence comes from these
functions:

| Call | Purpose |
| --- | --- |
| `scalmo_check_entitlement()` | plan code `FR/ST/PR/LF`, key, expiry, `is_admin`, `two_factor`, `needs_code`, `suspended`, bound device count |
| `scalmo_activate(p_key, 'windows', p_device)` | claim a key for this account and bind this PC; returns the plan and expiry |
| `scalmo_register_device(platform, id, name, force)` | bind this PC; the app always sends `force: false` so a key cannot move to a second PC |
| `scalmo_unregister_device(platform, id)` | admin-only release for a replaced machine |
| `scalmo_2fa_status()` / `scalmo_2fa_enroll()` / `scalmo_2fa_activate()` | show, start and confirm an authenticator |
| `scalmo_2fa_consume(code)` | the step-up that unlocks a session |
| `scalmo_2fa_disable(code, password)` | turn the authenticator off |
| `scalmo_admin_list_keys()` / `scalmo_admin_list_accounts()` | owner desk lists |
| `scalmo_mint_key(plan, email, whatsapp, days, hours, note)` | issue a key |
| `scalmo_admin_set_key_revocation(id, revoked, reason)` | cancel or restore a key |
| `scalmo_admin_suspend_account(email, days, reason)` / `scalmo_admin_unsuspend_account(email)` | hold an account |
| `scalmo_admin_reset_2fa(email, reason)` / `scalmo_admin_remove_account(email, reason)` | clear a lost authenticator / delete an account |
| `scalmo_admin_moderation_log(limit)` | the audit trail |

`scalmo_activate`, every device call and every admin write call
`scalmo_require_step_up()` first, so a 2FA account must pass a code before those
run.

## Plan codes

| Code | Plan | Sold as | Studio behaviour |
| --- | --- | --- | --- |
| `FR` | Free | ৳0 | local Enhance tools, HTML and generators at 5 runs per day, 2K images and 2K video |
| `ST` | Starter | ৳99 / month | every tool, no daily caps, 4K video, 8K images |
| `PR` | Pro | ৳249 / month | everything in Starter, 8K video, 16K images |
| `LF` | Lifetime | ৳999 once | everything in Pro, no expiry |

The renderer maps `ST`, `PR` and `LF` to its `pro` tier; `FR` stays `free`. The
plan name (Free / Starter / Pro / Lifetime) is shown as-is so the app and the
storefront agree.

## How a sale works

1. Buyer messages +880 1887-799071 and pays by bKash or Nagad.
2. The owner opens **Plan → Admin desk** in the Windows app (or issues the key
   from the admin tools) and mints a key: `SCALMO-XXXX-XXXX-XXXX`.
3. The buyer creates an account, signs in, and pastes the key under **Plan**.
4. `scalmo_activate` claims the key for that account and binds this PC. The same
   key is refused on a second PC.
5. Cancelling a key in the admin desk drops the device back to Free the next
   time the entitlement is checked.

## Auth configuration (applied)

- `mailer_autoconfirm: true`: sign-up completes without an email round-trip, so
  a buyer can install and sign in immediately. Keys, not email verification,
  are the paywall.
- `site_url: https://scalmo.vercel.app`,
  `uri_allow_list: https://scalmo.vercel.app/**, https://scale-motion.vercel.app/**`.
- `password_min_length: 6` on the server; the app asks for 8.
- `jwt_exp: 3600`, refresh rotation on.

### Still to configure: SMTP

No SMTP host is set on the project, so **password-reset mail cannot be
delivered**. Until it is:

- a user who forgets the password must ask the owner to act;
- the "Forgot password" screen reaches Supabase but no message arrives.

Add a provider in Supabase → Authentication → Emails (Resend, Postmark,
SendGrid or Gmail SMTP all work), set the sender and confirm the reset template.
The app already opens `https://scalmo.vercel.app/#/auth?mode=reset` after the link.
The Supabase client uses the PKCE flow, exchanges the returned code and
shows the new-password form; without SMTP the screen offers the WhatsApp
fallback.

## Environment

The desk URL and publishable key are compiled into `src/lib/supabase.ts`, so
`npm run build` produces a build that signs in and activates keys with no
environment at all. The variables below only override that:

```dotenv
VITE_SUPABASE_URL=https://ptrhjlcclasidtfulubq.supabase.co
VITE_SUPABASE_ANON_KEY=<publishable key>
VITE_RESET_URL=https://scalmo.vercel.app/#/auth?mode=reset
```

Setting `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to empty strings builds
a strictly local copy (offline accounts only); this is how the QA render
harness stays off the network. GitHub Actions passes the two repository secrets
when they exist and falls back to the built-in desk otherwise.

## Web build

`https://scale-motion.vercel.app` is the same renderer deployed from
`pritamsarkar711/Scale-Motion` (Vercel project `scale-motion`,
`prj_0I1nmH3gO5knkIrRQI5SYn7E6h0U`, production branch `main`). The first
production deployment was built from `arena/23f0ec1f-scale-motion`; deploy again
after merging to `main`, or redeploy the branch deployment.

## Offline keys

`VITE_LICENSE_PUBLIC_KEY` enables independent Ed25519 keys (`SM1.…`) for studios
that stay off the network. They are not issued by this desk and do not touch the
database.


## Full Model catalogue

`scalmo_ai_models` holds public labels, the provider and the upstream model ID.
It never holds a provider key. The `scalmo-ai` edge function checks the caller's
plan, reads the enabled model, loads the key from its own secrets and proxies the
request. The browser receives only the text reply.

| Provider | Secret |
| --- | --- |
| OpenRouter | `OPENROUTER_API_KEY` |
| DeepSeek | `DEEPSEEK_API_KEY` |
| OpenAI | `OPENAI_API_KEY` |
| MiniMax | `MINIMAX_API_KEY` |

Add the key in Supabase → Edge Functions → Secrets. Until a key exists the
function answers `503` and the app does not fall back to a browser key. The owner
edits the catalogue from **Plan → Admin desk → Full Model**.
