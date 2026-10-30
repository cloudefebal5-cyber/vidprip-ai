create extension if not exists "uuid-ossp";

create table if not exists profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  full_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists chats (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists messages (
  id uuid primary key default uuid_generate_v4(),
  chat_id uuid not null references chats(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists quiz_history (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists content_history (
  id uuid primary key default uuid_generate_v4(),
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null check (kind in ('short', 'long')),
  title text not null,
  payload jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists ai_usage (
  user_id uuid not null references profiles(id) on delete cascade,
  usage_date date not null default ((now() at time zone 'UTC')::date),
  request_count integer not null default 0 check (request_count >= 0),
  primary key (user_id, usage_date)
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do update set email = excluded.email, updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert or update of email on auth.users
  for each row execute function public.handle_new_user();

insert into public.profiles (id, email)
select id, email from auth.users
on conflict (id) do update set email = excluded.email;

revoke all on function public.handle_new_user() from public, anon, authenticated;

alter table profiles enable row level security;
alter table chats enable row level security;
alter table messages enable row level security;
alter table quiz_history enable row level security;
alter table content_history enable row level security;
alter table ai_usage enable row level security;

drop policy if exists "profiles_are_private" on profiles;
create policy "profiles_are_private" on profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "users_manage_own_chats" on chats;
create policy "users_manage_own_chats" on chats
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users_manage_own_messages" on messages;
create policy "users_manage_own_messages" on messages
  for all using (
    exists (
      select 1 from chats c where c.id = messages.chat_id and c.user_id = auth.uid()
    )
  ) with check (
    exists (
      select 1 from chats c where c.id = messages.chat_id and c.user_id = auth.uid()
    )
  );

drop policy if exists "users_manage_own_quiz_history" on quiz_history;
create policy "users_manage_own_quiz_history" on quiz_history
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users_manage_own_content_history" on content_history;
create policy "users_manage_own_content_history" on content_history
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "users_manage_own_ai_usage" on ai_usage;
create policy "users_manage_own_ai_usage" on ai_usage
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on profiles, chats, messages, quiz_history, content_history to authenticated;
revoke all on profiles, chats, messages, quiz_history, content_history, ai_usage from anon;
revoke all on ai_usage from authenticated;

drop function if exists public.consume_ai_request();

create or replace function public.consume_ai_request(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := p_user_id;
  v_usage_date date := (now() at time zone 'UTC')::date;
  v_count integer;
begin
  if auth.role() <> 'service_role' or v_user_id is null then
    raise exception 'Server authorization required' using errcode = '42501';
  end if;

  insert into public.ai_usage (user_id, usage_date, request_count)
  values (v_user_id, v_usage_date, 1)
  on conflict (user_id, usage_date) do update
    set request_count = ai_usage.request_count + 1
    where ai_usage.request_count < 20
  returning request_count into v_count;

  if v_count is null then
    select request_count into v_count
      from public.ai_usage
      where user_id = v_user_id and usage_date = v_usage_date;
    return jsonb_build_object(
      'allowed', false,
      'used', coalesce(v_count, 20),
      'limit', 20,
      'remaining', 0,
      'resetAt', ((v_usage_date + 1)::timestamp at time zone 'UTC')
    );
  end if;

  return jsonb_build_object(
    'allowed', true,
    'used', v_count,
    'limit', 20,
    'remaining', 20 - v_count,
    'resetAt', ((v_usage_date + 1)::timestamp at time zone 'UTC')
  );
end;
$$;

drop function if exists public.release_ai_request();

create or replace function public.release_ai_request(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := p_user_id;
  v_usage_date date := (now() at time zone 'UTC')::date;
begin
  if auth.role() <> 'service_role' or v_user_id is null then
    raise exception 'Server authorization required' using errcode = '42501';
  end if;

  update public.ai_usage
    set request_count = request_count - 1
    where user_id = v_user_id and usage_date = v_usage_date and request_count > 0;
  return found;
end;
$$;

create or replace function public.get_ai_usage()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_usage_date date := (now() at time zone 'UTC')::date;
  v_count integer := 0;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select request_count into v_count
    from public.ai_usage
    where user_id = v_user_id and usage_date = v_usage_date;
  v_count := coalesce(v_count, 0);

  return jsonb_build_object(
    'used', v_count,
    'limit', 20,
    'remaining', greatest(20 - v_count, 0),
    'resetAt', ((v_usage_date + 1)::timestamp at time zone 'UTC')
  );
end;
$$;

drop function if exists public.save_chat_exchange(text, text, text);

create or replace function public.save_chat_exchange(
  p_chat_id uuid,
  p_title text,
  p_user_message text,
  p_assistant_message text
)
returns uuid
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_chat_id uuid;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if coalesce(length(p_title), 0) > 120
    or coalesce(length(p_user_message), 0) < 1
    or length(p_user_message) > 12000
    or coalesce(length(p_assistant_message), 0) < 1
    or length(p_assistant_message) > 20000 then
    raise exception 'Invalid chat content' using errcode = '22023';
  end if;

  if p_chat_id is null then
    insert into public.chats (user_id, title)
    values (v_user_id, p_title)
    returning id into v_chat_id;
  else
    update public.chats
      set updated_at = now()
      where id = p_chat_id and user_id = v_user_id
      returning id into v_chat_id;
    if v_chat_id is null then
      raise exception 'Chat not found' using errcode = 'P0002';
    end if;
  end if;

  insert into public.messages (chat_id, role, content)
  values
    (v_chat_id, 'user', p_user_message),
    (v_chat_id, 'assistant', p_assistant_message);

  return v_chat_id;
end;
$$;

revoke all on function public.consume_ai_request(uuid) from public, anon, authenticated;
revoke all on function public.release_ai_request(uuid) from public, anon, authenticated;
revoke all on function public.get_ai_usage() from public, anon;
revoke all on function public.save_chat_exchange(uuid, text, text, text) from public, anon;
grant execute on function public.consume_ai_request(uuid) to service_role;
grant execute on function public.release_ai_request(uuid) to service_role;
grant execute on function public.get_ai_usage() to authenticated;
grant execute on function public.save_chat_exchange(uuid, text, text, text) to authenticated;
