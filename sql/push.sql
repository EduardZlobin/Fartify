-- Уведомления на устройство. Уже применено к базе 02.01.2027. Сама рассылка — sql/functions/push.ts
create extension if not exists pg_net;

create table public.app_secrets (name text primary key, value text not null);
alter table public.app_secrets enable row level security;            -- правил нет: читает только сервер
revoke all on public.app_secrets from anon, authenticated;
insert into public.app_secrets values ('push_hook', encode(extensions.gen_random_bytes(32), 'hex'));

create table public.push_subscriptions (
    endpoint text primary key check (char_length(endpoint) <= 1000 and endpoint ~
        '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*notify\.windows\.com)/'),
    user_id uuid not null references public.profiles(id) on delete cascade,
    p256dh text not null check (char_length(p256dh) <= 200),
    auth text not null check (char_length(auth) <= 100),
    created_at timestamptz not null default now()
);
create index push_subscriptions_user on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "Own push" on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy "Delete own push" on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;

-- На одном устройстве мог раньше сидеть другой аккаунт, поэтому подписка переходит к новому
create function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null then raise exception 'Нужен вход'; end if;
    insert into public.push_subscriptions (endpoint, user_id, p256dh, auth) values (p_endpoint, auth.uid(), p_p256dh, p_auth)
    on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
    delete from public.push_subscriptions where user_id = auth.uid() and endpoint not in (
        select endpoint from public.push_subscriptions where user_id = auth.uid() order by created_at desc limit 10);
end $$;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;

create function public.send_push() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if exists (select 1 from public.push_subscriptions where user_id = new.user_id) then
        perform net.http_post(
            url := 'https://pzcxolhvwopllmeaxvtb.supabase.co/functions/v1/push',
            body := jsonb_build_object('id', new.id),
            headers := jsonb_build_object('Content-Type', 'application/json',
                'x-push-secret', (select value from public.app_secrets where name = 'push_hook')));
    end if;
    return null;
exception when others then
    raise warning 'push: %', sqlerrm;                                -- само уведомление должно сохраниться
    return null;
end $$;
revoke execute on function public.send_push() from public, anon, authenticated;
create trigger send_push after insert on public.notifications for each row execute function public.send_push();
