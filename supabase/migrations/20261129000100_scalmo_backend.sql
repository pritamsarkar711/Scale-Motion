-- Scalmo backend, rebuilt for project dgqnpppmktapvubqdaau.
-- Auth profiles, licence keys, devices, 2FA, admin desk and Scalemo Pro catalogue.

create extension if not exists pgcrypto with schema extensions;

create sequence if not exists public.scalmo_key_seq start 1001;

create table if not exists public.scalmo_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  plan_code text not null default 'FR' check (plan_code in ('FR','ST','PR','LF')),
  plan_expires_at timestamptz,
  key_id bigint,
  suspended_until timestamptz,
  moderation_note text,
  strikes integer not null default 0,
  two_factor_enabled boolean not null default false,
  two_factor_pending boolean not null default false,
  two_factor_secret text,
  two_factor_friendly text,
  two_factor_verified_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create table if not exists public.scalmo_keys (
  id bigint primary key default nextval('public.scalmo_key_seq'),
  key text not null unique,
  plan_code text not null check (plan_code in ('FR','ST','PR','LF')),
  buyer_email text,
  whatsapp text,
  note text,
  issued_on timestamptz not null default now(),
  expires_at timestamptz,
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_email text,
  activated_at timestamptz,
  revoked boolean not null default false,
  revoke_reason text
);

create table if not exists public.scalmo_devices (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  device_id text not null,
  device_name text,
  bound_at timestamptz not null default now(),
  unique (platform, device_id)
);

create table if not exists public.scalmo_moderation_log (
  id bigserial primary key,
  action text not null,
  email text,
  reason text,
  actor text,
  at timestamptz not null default now()
);

create table if not exists public.scalmo_ai_models (
  id text primary key,
  name text not null,
  provider text not null check (provider in ('openrouter','deepseek','openai','minimax')),
  upstream text not null,
  vision boolean not null default false,
  enabled boolean not null default true,
  sort integer not null default 100,
  api_key text,
  updated_at timestamptz not null default now()
);

create table if not exists public.scalmo_ai_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  period text not null,
  runs integer not null default 0,
  primary key (user_id, period)
);

alter table public.scalmo_profiles enable row level security;
alter table public.scalmo_keys enable row level security;
alter table public.scalmo_devices enable row level security;
alter table public.scalmo_moderation_log enable row level security;
alter table public.scalmo_ai_models enable row level security;
alter table public.scalmo_ai_usage enable row level security;

do $$ begin
  create policy scalmo_profiles_self on public.scalmo_profiles for select using (user_id = auth.uid());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy scalmo_devices_self on public.scalmo_devices for select using (user_id = auth.uid());
exception when duplicate_object then null; end $$;

create or replace function public.scalmo_is_admin(p_email text default null)
returns boolean language sql stable security definer set search_path = public as $$
  select lower(coalesce(p_email, auth.jwt() ->> 'email', '')) = 'pritamsarkar1321@gmail.com';
$$;

create or replace function public.scalmo_ensure_profile()
returns public.scalmo_profiles language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email',''));
  prof public.scalmo_profiles;
begin
  if v_uid is null then raise exception 'Sign in first.'; end if;
  insert into public.scalmo_profiles (user_id, email)
  values (v_uid, coalesce(nullif(v_email,''),'unknown@scalmo'))
  on conflict (user_id) do update set email = excluded.email, last_seen = now()
  returning * into prof;
  if public.scalmo_is_admin(prof.email) and prof.plan_code <> 'LF' then
    update public.scalmo_profiles set plan_code = 'LF', plan_expires_at = null where user_id = v_uid returning * into prof;
  end if;
  return prof;
end $$;

grant execute on function public.scalmo_ensure_profile() to authenticated;

create or replace function public.scalmo_handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.scalmo_profiles (user_id, email)
  values (new.id, lower(coalesce(new.email,'unknown@scalmo')))
  on conflict (user_id) do update set email = excluded.email;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert or update of email on auth.users
for each row execute function public.scalmo_handle_new_user();

create or replace function public.scalmo_check_entitlement()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
  v_devices integer;
  v_key text;
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'plan', 'FR', 'needs_code', true);
  end if;
  prof := public.scalmo_ensure_profile();
  if prof.suspended_until is not null and prof.suspended_until > now() then
    return jsonb_build_object('ok', false, 'plan', 'FR', 'suspended', true, 'email', prof.email,
      'message', 'This account is on hold until ' || to_char(prof.suspended_until, 'DD Mon YYYY HH24:MI'));
  end if;
  if prof.plan_code <> 'FR' and prof.plan_expires_at is not null and prof.plan_expires_at <= now() then
    update public.scalmo_profiles set plan_code = 'FR', plan_expires_at = null, key_id = null where user_id = prof.user_id returning * into prof;
  end if;
  select count(*) into v_devices from public.scalmo_devices where user_id = prof.user_id;
  select k.key into v_key from public.scalmo_keys k where k.id = prof.key_id;
  return jsonb_build_object(
    'ok', true, 'plan', prof.plan_code, 'email', prof.email, 'key', v_key,
    'expires_at', prof.plan_expires_at, 'expires_at_exact', prof.plan_expires_at,
    'is_admin', public.scalmo_is_admin(prof.email),
    'two_factor', prof.two_factor_enabled,
    'active_devices', v_devices
  );
end $$;

grant execute on function public.scalmo_check_entitlement() to authenticated;

create or replace function public.scalmo_activate(p_key text, p_platform text default 'windows', p_device text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
  k public.scalmo_keys;
  v_bound integer;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  prof := public.scalmo_ensure_profile();
  select * into k from public.scalmo_keys where upper(key) = upper(trim(p_key));
  if k.id is null then return jsonb_build_object('ok', false, 'message', 'That key was not issued by Scalmo.'); end if;
  if k.revoked then return jsonb_build_object('ok', false, 'message', 'That key has been cancelled.'); end if;
  if k.expires_at is not null and k.expires_at <= now() then return jsonb_build_object('ok', false, 'message', 'That key has expired.'); end if;
  if k.claimed_by is not null and k.claimed_by <> auth.uid() then return jsonb_build_object('ok', false, 'message', 'That key belongs to another account.'); end if;
  select count(*) into v_bound from public.scalmo_devices where user_id = auth.uid() and platform = coalesce(p_platform,'windows');
  if v_bound >= 1 and p_device is not null and not exists (
    select 1 from public.scalmo_devices where user_id = auth.uid() and platform = coalesce(p_platform,'windows') and device_id = p_device
  ) then
    return jsonb_build_object('ok', false, 'message', 'This account already has a device on that platform.');
  end if;
  update public.scalmo_keys set claimed_by = auth.uid(), claimed_email = prof.email, activated_at = coalesce(activated_at, now()) where id = k.id;
  update public.scalmo_profiles set plan_code = k.plan_code, plan_expires_at = k.expires_at, key_id = k.id where user_id = auth.uid();
  if p_device is not null then
    insert into public.scalmo_devices (user_id, platform, device_id, device_name)
    values (auth.uid(), coalesce(p_platform,'windows'), p_device, 'Scalmo desktop')
    on conflict (platform, device_id) do update set user_id = excluded.user_id, bound_at = now();
  end if;
  return jsonb_build_object('ok', true, 'plan', k.plan_code, 'message', 'Plan activated.', 'device_limit', 1);
end $$;

grant execute on function public.scalmo_activate(text, text, text) to authenticated;

create or replace function public.scalmo_register_device(p_platform text, p_device_id text, p_device_name text default null, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  insert into public.scalmo_devices (user_id, platform, device_id, device_name)
  values (auth.uid(), p_platform, p_device_id, p_device_name)
  on conflict (platform, device_id) do update set user_id = excluded.user_id, device_name = excluded.device_name, bound_at = now();
  return jsonb_build_object('ok', true, 'rebound', false);
end $$;

create or replace function public.scalmo_unregister_device(p_platform text, p_device_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from public.scalmo_devices where user_id = auth.uid() and platform = p_platform and device_id = p_device_id;
  return jsonb_build_object('ok', true, 'message', 'Device released.');
end $$;

grant execute on function public.scalmo_register_device(text,text,text,boolean) to authenticated;
grant execute on function public.scalmo_unregister_device(text,text) to authenticated;

-- Base32 + TOTP for authenticator apps.
create or replace function public.scalmo_base32_decode(p_input text)
returns bytea language plpgsql immutable as $$
declare
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  cleaned text := upper(regexp_replace(coalesce(p_input,''), '[^A-Z2-7]', '', 'g'));
  buffer integer := 0;
  bits integer := 0;
  i integer;
  value integer;
  out bytea := ''::bytea;
begin
  for i in 1..length(cleaned) loop
    value := position(substr(cleaned,i,1) in alphabet) - 1;
    if value < 0 then continue; end if;
    buffer := (buffer << 5) | value;
    bits := bits + 5;
    if bits >= 8 then
      bits := bits - 8;
      out := out || set_byte('\x00'::bytea, 0, (buffer >> bits) & 255);
    end if;
  end loop;
  return out;
end $$;

create or replace function public.scalmo_totp_code(p_secret text, p_offset integer default 0)
returns text language plpgsql immutable as $$
declare
  counter bigint := floor(extract(epoch from now()) / 30)::bigint + p_offset;
  msg bytea := substring(int8send(counter) from 1 for 8);
  key bytea := public.scalmo_base32_decode(p_secret);
  hash bytea := extensions.hmac(msg, key, 'sha1');
  off integer := get_byte(hash, 19) & 15;
  value bigint;
begin
  value := ((get_byte(hash, off) & 127)::bigint << 24)
        | (get_byte(hash, off+1)::bigint << 16)
        | (get_byte(hash, off+2)::bigint << 8)
        | get_byte(hash, off+3)::bigint;
  return lpad((value % 1000000)::text, 6, '0');
end $$;

create or replace function public.scalmo_totp_valid(p_secret text, p_code text)
returns boolean language sql immutable as $$
  select p_secret is not null and trim(p_code) in (
    public.scalmo_totp_code(p_secret, -1),
    public.scalmo_totp_code(p_secret, 0),
    public.scalmo_totp_code(p_secret, 1)
  );
$$;

create or replace function public.scalmo_2fa_status()
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  return jsonb_build_object('ok', true, 'enabled', prof.two_factor_enabled, 'pending', prof.two_factor_pending,
    'friendly_name', prof.two_factor_friendly, 'verified_at', prof.two_factor_verified_at, 'step_up', prof.two_factor_enabled);
end $$;

create or replace function public.scalmo_2fa_enroll(p_password text default null, p_friendly_name text default 'Authenticator')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
  raw bytea := extensions.gen_random_bytes(20);
  secret text := '';
  alphabet constant text := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  buffer integer := 0;
  bits integer := 0;
  i integer;
begin
  prof := public.scalmo_ensure_profile();
  for i in 0..length(raw)-1 loop
    buffer := (buffer << 8) | get_byte(raw, i);
    bits := bits + 8;
    while bits >= 5 loop
      bits := bits - 5;
      secret := secret || substr(alphabet, ((buffer >> bits) & 31) + 1, 1);
    end loop;
  end loop;
  update public.scalmo_profiles set two_factor_secret = secret, two_factor_pending = true, two_factor_friendly = p_friendly_name where user_id = prof.user_id;
  return jsonb_build_object('ok', true, 'secret', secret,
    'uri', 'otpauth://totp/Scalmo:' || prof.email || '?secret=' || secret || '&issuer=Scalmo&digits=6&period=30',
    'issuer', 'Scalmo', 'label', prof.email, 'message', 'Scan the code, then enter the six digit code.');
end $$;

create or replace function public.scalmo_2fa_activate(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if prof.two_factor_secret is null then return jsonb_build_object('ok', false, 'message', 'Start enrolment first.'); end if;
  if not public.scalmo_totp_valid(prof.two_factor_secret, p_code) then return jsonb_build_object('ok', false, 'message', 'That code is not valid.'); end if;
  update public.scalmo_profiles set two_factor_enabled = true, two_factor_pending = false, two_factor_verified_at = now() where user_id = prof.user_id;
  return jsonb_build_object('ok', true, 'message', 'Two-factor authentication is on.');
end $$;

create or replace function public.scalmo_2fa_consume(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not prof.two_factor_enabled then return jsonb_build_object('ok', true, 'message', 'Two-factor is not enabled.'); end if;
  if not public.scalmo_totp_valid(prof.two_factor_secret, p_code) then return jsonb_build_object('ok', false, 'message', 'That code is not valid.'); end if;
  return jsonb_build_object('ok', true, 'message', 'Code accepted.');
end $$;

create or replace function public.scalmo_2fa_disable(p_code text, p_password text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if prof.two_factor_enabled and not public.scalmo_totp_valid(prof.two_factor_secret, p_code) then
    return jsonb_build_object('ok', false, 'message', 'That code is not valid.');
  end if;
  update public.scalmo_profiles set two_factor_enabled = false, two_factor_pending = false, two_factor_secret = null, two_factor_friendly = null, two_factor_verified_at = null where user_id = prof.user_id;
  return jsonb_build_object('ok', true, 'message', 'Two-factor authentication is off.');
end $$;

grant execute on function public.scalmo_2fa_status() to authenticated;
grant execute on function public.scalmo_2fa_enroll(text,text) to authenticated;
grant execute on function public.scalmo_2fa_activate(text) to authenticated;
grant execute on function public.scalmo_2fa_consume(text) to authenticated;
grant execute on function public.scalmo_2fa_disable(text,text) to authenticated;

-- Key issuing and the owner desk.
create or replace function public.scalmo_generate_key()
returns text language plpgsql volatile as $$
declare alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  return 'SCALMO-' ||
    (select string_agg(substr(alphabet, 1 + floor(random()*length(alphabet))::int, 1), '') from generate_series(1,4)) || '-' ||
    (select string_agg(substr(alphabet, 1 + floor(random()*length(alphabet))::int, 1), '') from generate_series(1,4)) || '-' ||
    (select string_agg(substr(alphabet, 1 + floor(random()*length(alphabet))::int, 1), '') from generate_series(1,4));
end $$;

create or replace function public.scalmo_mint_key(p_plan text, p_buyer_email text default null, p_whatsapp text default null, p_days integer default null, p_hours integer default null, p_note text default null)
returns table (id bigint, license_key text, plan text, plan_name text, expires_on date, expiry_exact timestamptz, duration_label text)
language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
  v_plan text;
  v_expiry timestamptz;
  v_days integer;
  v_key text;
  v_id bigint;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  v_plan := case lower(coalesce(p_plan,'starter')) when 'trial' then 'ST' when 'starter' then 'ST' when 'pro' then 'PR' when 'lifetime' then 'LF' when 'fr' then 'FR' when 'st' then 'ST' when 'pr' then 'PR' when 'lf' then 'LF' else 'ST' end;
  v_days := p_days;
  if v_days is null and p_hours is null then v_days := case when v_plan = 'LF' then null else 30 end; end if;
  v_expiry := case when v_days is null and p_hours is null then null else now() + (coalesce(v_days,0) || ' days')::interval + (coalesce(p_hours,0) || ' hours')::interval end;
  v_key := public.scalmo_generate_key();
  insert into public.scalmo_keys (key, plan_code, buyer_email, whatsapp, note, expires_at)
  values (v_key, v_plan, nullif(trim(p_buyer_email),''), nullif(trim(p_whatsapp),''), nullif(trim(p_note),''), v_expiry)
  returning scalmo_keys.id into v_id;
  insert into public.scalmo_moderation_log (action, email, reason, actor) values ('key_minted', nullif(trim(p_buyer_email),''), v_plan, prof.email);
  return query select v_id, v_key, v_plan,
    case v_plan when 'PR' then 'Pro' when 'ST' then 'Starter' when 'LF' then 'Lifetime' else 'Free' end,
    v_expiry::date, v_expiry,
    case when v_expiry is null then 'Open ended' else coalesce(v_days,0) || ' days' end;
end $$;

create or replace function public.scalmo_admin_list_keys(p_query text default '', p_limit integer default 80)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  return jsonb_build_object('ok', true, 'keys', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', k.id, 'key', k.key, 'plan_code', k.plan_code, 'buyer_email', k.buyer_email,
      'whatsapp', k.whatsapp, 'claimed_email', k.claimed_email, 'claimed', k.claimed_by is not null,
      'revoked', k.revoked, 'expired', k.expires_at is not null and k.expires_at <= now(),
      'activation_count', case when k.claimed_by is null then 0 else 1 end,
      'duration_label', case when k.expires_at is null then 'Open ended' else 'Expires ' || to_char(k.expires_at,'DD Mon YYYY') end,
      'note', k.note, 'revoke_reason', k.revoke_reason,
      'issued_on', k.issued_on, 'expires_on', k.expires_at::date, 'expires_at_exact', k.expires_at,
      'android_device', '', 'windows_device', coalesce((select d.device_id from public.scalmo_devices d where d.user_id = k.claimed_by and d.platform='windows' limit 1),'')
    ) order by k.issued_on desc)
    from public.scalmo_keys k
    where p_query = '' or k.key ilike '%'||p_query||'%' or k.buyer_email ilike '%'||p_query||'%' or k.claimed_email ilike '%'||p_query||'%'
    limit greatest(1, least(p_limit, 500))
  ), '[]'::jsonb));
end $$;

create or replace function public.scalmo_admin_list_accounts(p_query text default '', p_limit integer default 80)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  return jsonb_build_object('ok', true, 'accounts', coalesce((
    select jsonb_agg(jsonb_build_object(
      'user_id', p.user_id, 'email', p.email,
      'suspended', p.suspended_until is not null and p.suspended_until > now(),
      'suspended_until', p.suspended_until, 'two_factor', p.two_factor_enabled,
      'two_factor_pending', p.two_factor_pending, 'moderation_note', p.moderation_note,
      'joined_on', p.created_at, 'last_seen', p.last_seen,
      'devices', (select count(*) from public.scalmo_devices d where d.user_id = p.user_id),
      'device_rows', coalesce((select jsonb_agg(jsonb_build_object('platform',d.platform,'device',d.device_id,'name',d.device_name)) from public.scalmo_devices d where d.user_id = p.user_id),'[]'::jsonb),
      'key', (select k.key from public.scalmo_keys k where k.id = p.key_id),
      'plan', p.plan_code, 'expires_at', p.plan_expires_at,
      'activated_at', (select k.activated_at from public.scalmo_keys k where k.id = p.key_id),
      'strikes', p.strikes
    ) order by p.created_at desc)
    from public.scalmo_profiles p
    where p_query = '' or p.email ilike '%'||p_query||'%'
    limit greatest(1, least(p_limit, 500))
  ), '[]'::jsonb));
end $$;

create or replace function public.scalmo_admin_moderation_log(p_limit integer default 25)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  return jsonb_build_object('ok', true, 'entries', coalesce((
    select jsonb_agg(jsonb_build_object('action',l.action,'email',l.email,'reason',l.reason,'at',l.at) order by l.at desc)
    from (select * from public.scalmo_moderation_log order by at desc limit greatest(1, least(p_limit,200))) l
  ), '[]'::jsonb));
end $$;

create or replace function public.scalmo_admin_suspend_account(p_account text, p_days integer default 7, p_reason text default 'Suspicious activity')
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  update public.scalmo_profiles set suspended_until = now() + (greatest(1,p_days)||' days')::interval,
    moderation_note = p_reason, strikes = strikes + 1 where lower(email) = lower(p_account);
  insert into public.scalmo_moderation_log (action,email,reason,actor) values ('suspend',p_account,p_reason,prof.email);
  return jsonb_build_object('ok', true, 'message', 'Account on hold.');
end $$;

create or replace function public.scalmo_admin_unsuspend_account(p_account text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  update public.scalmo_profiles set suspended_until = null, moderation_note = null where lower(email) = lower(p_account);
  insert into public.scalmo_moderation_log (action,email,reason,actor) values ('unsuspend',p_account,'Restored',prof.email);
  return jsonb_build_object('ok', true, 'message', 'Account restored.');
end $$;

create or replace function public.scalmo_admin_reset_2fa(p_account text, p_reason text default 'Lost authenticator')
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  update public.scalmo_profiles set two_factor_enabled = false, two_factor_pending = false, two_factor_secret = null,
    two_factor_friendly = null, two_factor_verified_at = null where lower(email) = lower(p_account);
  insert into public.scalmo_moderation_log (action,email,reason,actor) values ('reset_2fa',p_account,p_reason,prof.email);
  return jsonb_build_object('ok', true, 'message', 'Two-factor reset.');
end $$;

create or replace function public.scalmo_admin_remove_account(p_account text, p_reason text default 'Suspicious activity')
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  if lower(p_account) = lower(prof.email) then raise exception 'You cannot remove the owner account.'; end if;
  delete from auth.users where lower(email) = lower(p_account);
  insert into public.scalmo_moderation_log (action,email,reason,actor) values ('remove',p_account,p_reason,prof.email);
  return jsonb_build_object('ok', true, 'message', 'Account removed.');
end $$;

create or replace function public.scalmo_admin_set_key_revocation(p_id bigint, p_revoked boolean, p_reason text default 'Cancelled by owner')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
  k public.scalmo_keys;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  update public.scalmo_keys set revoked = p_revoked, revoke_reason = case when p_revoked then p_reason else null end where id = p_id returning * into k;
  if p_revoked and k.claimed_by is not null then
    update public.scalmo_profiles set plan_code = 'FR', plan_expires_at = null where user_id = k.claimed_by and plan_code <> 'LF';
  end if;
  insert into public.scalmo_moderation_log (action,email,reason,actor) values (case when p_revoked then 'key_revoked' else 'key_restored' end,k.claimed_email,p_reason,prof.email);
  return jsonb_build_object('ok', true, 'message', case when p_revoked then 'Key cancelled.' else 'Key restored.' end);
end $$;

create or replace function public.scalmo_admin_assign_plan(p_account text, p_plan text, p_days integer default 30, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  prof public.scalmo_profiles;
  v_plan text;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  v_plan := case lower(coalesce(p_plan,'fr')) when 'starter' then 'ST' when 'st' then 'ST' when 'pro' then 'PR' when 'pr' then 'PR' when 'lifetime' then 'LF' when 'lf' then 'LF' else 'FR' end;
  update public.scalmo_profiles set plan_code = v_plan,
    plan_expires_at = case when v_plan = 'FR' then null when v_plan = 'LF' then null else now() + (greatest(1,coalesce(p_days,30))||' days')::interval end,
    moderation_note = coalesce(p_note, moderation_note), key_id = null
    where lower(email) = lower(p_account);
  if not found then raise exception 'No account with that email.'; end if;
  insert into public.scalmo_moderation_log (action,email,reason,actor) values ('plan_assigned',p_account,v_plan || coalesce(' · ' || p_note,''),prof.email);
  return jsonb_build_object('ok', true, 'message', 'Subscription updated.', 'plan', v_plan);
end $$;

grant execute on function public.scalmo_mint_key(text,text,text,integer,integer,text) to authenticated;
grant execute on function public.scalmo_admin_list_keys(text,integer) to authenticated;
grant execute on function public.scalmo_admin_list_accounts(text,integer) to authenticated;
grant execute on function public.scalmo_admin_moderation_log(integer) to authenticated;
grant execute on function public.scalmo_admin_suspend_account(text,integer,text) to authenticated;
grant execute on function public.scalmo_admin_unsuspend_account(text) to authenticated;
grant execute on function public.scalmo_admin_reset_2fa(text,text) to authenticated;
grant execute on function public.scalmo_admin_remove_account(text,text) to authenticated;
grant execute on function public.scalmo_admin_set_key_revocation(bigint,boolean,text) to authenticated;
grant execute on function public.scalmo_admin_assign_plan(text,text,integer,text) to authenticated;

-- Scalemo Pro catalogue. Provider keys never leave the server.
create or replace function public.scalmo_ai_models_public()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'name', m.name, 'provider', m.provider, 'upstream', m.upstream,
    'vision', m.vision, 'enabled', m.enabled, 'sort', m.sort
  ) order by m.sort, m.name), '[]'::jsonb)
  from public.scalmo_ai_models m where m.enabled = true;
$$;

create or replace function public.scalmo_admin_list_models()
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  return jsonb_build_object('ok', true, 'models', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', m.id, 'name', m.name, 'provider', m.provider, 'upstream', m.upstream,
      'vision', m.vision, 'enabled', m.enabled, 'sort', m.sort,
      'key_set', m.api_key is not null and length(m.api_key) > 0,
      'key_hint', case when m.api_key is null or length(m.api_key) = 0 then null else '••••' || right(m.api_key, 4) end
    ) order by m.sort, m.name)
  ), '[]'::jsonb));
end $$;

create or replace function public.scalmo_admin_save_model(p_model jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
declare v_key text;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  v_key := nullif(trim(coalesce(p_model->>'api_key','')), '');
  insert into public.scalmo_ai_models (id,name,provider,upstream,vision,enabled,sort,api_key,updated_at)
  values (
    trim(p_model->>'id'), trim(p_model->>'name'), trim(p_model->>'provider'), trim(p_model->>'upstream'),
    coalesce((p_model->>'vision')::boolean,false), coalesce((p_model->>'enabled')::boolean,true),
    coalesce((p_model->>'sort')::integer,100), v_key, now()
  )
  on conflict (id) do update set
    name = excluded.name, provider = excluded.provider, upstream = excluded.upstream,
    vision = excluded.vision, enabled = excluded.enabled, sort = excluded.sort,
    api_key = coalesce(v_key, public.scalmo_ai_models.api_key), updated_at = now();
  return jsonb_build_object('ok', true, 'message', 'Model saved.');
end $$;

create or replace function public.scalmo_admin_delete_model(p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare prof public.scalmo_profiles;
begin
  prof := public.scalmo_ensure_profile();
  if not public.scalmo_is_admin(prof.email) then raise exception 'Owner only.'; end if;
  delete from public.scalmo_ai_models where id = p_id;
  return jsonb_build_object('ok', true, 'message', 'Model removed.');
end $$;

grant execute on function public.scalmo_ai_models_public() to authenticated, anon;
grant execute on function public.scalmo_admin_list_models() to authenticated;
grant execute on function public.scalmo_admin_save_model(jsonb) to authenticated;
grant execute on function public.scalmo_admin_delete_model(text) to authenticated;

-- Usage counter used by the Scalemo Pro edge function.
create or replace function public.scalmo_admin_grant(p_email text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.scalmo_profiles set plan_code = 'LF', plan_expires_at = null where lower(email) = lower(p_email);
end $$;

insert into public.scalmo_profiles (user_id, email)
select id, lower(email) from auth.users where email is not null
on conflict (user_id) do nothing;
