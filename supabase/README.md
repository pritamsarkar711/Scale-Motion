# Scalmo cloud desk

The app talks to Supabase project **`dgqnpppmktapvubqdaau`** (Scale Motion, ap-northeast-1).

| Item | Value |
| --- | --- |
| Project URL | `https://dgqnpppmktapvubqdaau.supabase.co` |
| Publishable key | `sb_publishable_l4fJI06ftwsJTdpeRdepKw_GNkSWOQQ` |
| Owner account | `pritamsarkar1321@gmail.com` (the only account `scalmo_is_admin()` accepts) |
| Edge function | `scalmo-ai` (Scalemo Pro proxy, JWT verified) |
| SQL schema | `supabase/migrations/20261129000100_scalmo_backend.sql` |

## First-run setup

1. Apply the SQL migration in the Supabase SQL editor (or `supabase db push`).
2. Deploy `supabase/functions/scalmo-ai` with JWT verification on.
3. Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_RESET_URL` in the hosting
   project. Vercel already carries the current values.
4. Sign up `pritamsarkar1321@gmail.com`, confirm the email, then sign in. The account
   is promoted to the admin-only Lifetime plan automatically by `scalmo_ensure_profile()`.

## RPC surface

| Function | Purpose |
| --- | --- |
| `scalmo_check_entitlement()` | plan, key, expiry, admin flag, 2FA and device count |
| `scalmo_activate(key, platform, device)` | claims a key and binds one device |
| `scalmo_register_device()` / `scalmo_unregister_device()` | device slots |
| `scalmo_2fa_status/enroll/activate/consume/disable()` | authenticator TOTP |
| `scalmo_mint_key(plan, email, whatsapp, days, hours, note)` | issue a licence key |
| `scalmo_admin_list_keys()` / `scalmo_admin_list_accounts()` | owner desk lists |
| `scalmo_admin_assign_plan(email, plan, days, note)` | activate/modify a subscription without a key |
| `scalmo_admin_suspend_account()` / `scalmo_admin_unsuspend_account()` | account holds |
| `scalmo_admin_reset_2fa()` / `scalmo_admin_remove_account()` | account recovery and removal |
| `scalmo_admin_set_key_revocation(id, revoked, reason)` | cancel or restore a key |
| `scalmo_admin_list_models()` / `save_model(jsonb)` / `delete_model(id)` | Scalemo Pro catalogue and provider keys |
| `scalmo_ai_models_public()` | safe model list for signed-in clients |

Provider API keys are stored in `scalmo_ai_models.api_key`, readable only by the
edge function's service role. `scalmo_admin_list_models()` returns a `····abcd`
hint, never the key. The public catalogue RPC omits the column entirely.

## Plans

| Code | Name | Price | Scalemo Pro metadata |
| --- | --- | --- | --- |
| `FR` | Free | ৳0 | own API key · 5/day |
| `ST` | Starter | ৳99/month | 200 runs/month |
| `PR` | Pro | ৳249/month | 750 runs/month |
| `LF` | Lifetime | admin only | unlimited |

`scalmo-ai` enforces the monthly allowance on the server. The browser only sees
the plan and remaining allowance; it never receives an upstream provider key.

## Auth email

Email confirmation and password recovery are enabled. Set the production SMTP
provider and paste the branded confirmation/recovery HTML from the Supabase
dashboard (Authentication → Email Templates) to replace the default copy.
