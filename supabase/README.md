# Supabase setup

Scale Motion works fully offline with local accounts. Connecting Supabase adds
cloud sign-in, password reset by email and a server-side Pro plan.

## 1. Create the project

1. Create a project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run [`schema.sql`](./schema.sql).
3. In **Authentication → Providers → Email**, keep email + password enabled.
4. In **Authentication → URL configuration**, add your site URL and the
   redirect used by password recovery, e.g. `https://your-domain/app/auth`.

## 2. Environment

Create `.env` in the repository root (never commit it):

```
VITE_SUPABASE_URL=https://<project-ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
VITE_LICENSE_PUBLIC_KEY=<ed25519 public key in base64, optional>
VITE_UPGRADE_URL=https://your-checkout-page.example.com
```

Only the **anon** key belongs in the client. Never put the service role key in
the app or in a build workflow.

## 3. Plan upgrades

`profiles.plan` and `profiles.plan_expires_at` are writable only by the service
role (the trigger in `schema.sql` strips those fields from client updates), so a
payment webhook is the single place that grants Pro:

```sql
update public.profiles
set plan = 'pro', plan_expires_at = now() + interval '1 year'
where id = '<user id>';
```

Alternatively, sell offline licence keys: the app verifies `SM1.` tokens signed
with your Ed25519 private key against `VITE_LICENSE_PUBLIC_KEY`, and a valid key
upgrades the device without any server call.

## 4. Build-time notes

Vite inlines these variables at build time. Add them as repository secrets and
export them in the release workflow if you want the shipped installer to point at
your project. Without them, the app starts in local-account mode.
