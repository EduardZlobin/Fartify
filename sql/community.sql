-- Аккаунт и общение: лайки, свои плейлисты, комментарии, друзья, подписки,
-- уведомления, рекорды «Угадайки», проверка релизов перед публикацией.
-- Уже применено к базе 02.01.2027, файл хранится для истории.

-- ============ Роли ============
-- Раньше любой вошедший мог сам записать себе role = 'admin'.
revoke insert, update, delete, truncate on public.profiles from anon, authenticated;
grant update (artist_avatar_url) on public.profiles to authenticated;

create table public.bans (
    user_id uuid primary key references public.profiles(id) on delete cascade,
    reason text check (char_length(reason) <= 200),
    created_by uuid default auth.uid(),
    created_at timestamptz not null default now()
);

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
create function public.is_banned() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (select 1 from public.bans where user_id = auth.uid());
$$;

alter table public.bans enable row level security;
create policy "Ban visible to owner and admin" on public.bans for select to authenticated
    using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "Admin bans" on public.bans for insert to authenticated
    with check ((select public.is_admin())
        and not exists (select 1 from public.profiles p where p.id = user_id and p.role = 'admin'));
create policy "Admin unbans" on public.bans for delete to authenticated using ((select public.is_admin()));

-- ============ Лайки и «не нравится» ============
create table public.track_marks (
    user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    file text not null check (char_length(file) between 1 and 500),
    kind text not null check (kind in ('like', 'dislike')),
    created_at timestamptz not null default now(),
    primary key (user_id, file)
);
alter table public.track_marks enable row level security;
create policy "Own marks" on public.track_marks for all to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ============ Плейлисты ============
alter table public.playlists
    add column featured boolean not null default false,   -- показан всем на главной, решает админ
    add column is_public boolean not null default true;   -- открывается по ссылке и виден в профиле
update public.playlists set featured = true;
alter table public.playlists alter column created_by set default auth.uid();
alter table public.playlists add constraint playlists_title_len check (char_length(title) between 1 and 80) not valid;
create index if not exists playlists_created_by on public.playlists (created_by);

drop policy "Playlists readable" on public.playlists;
drop policy "Playlists writable by admin" on public.playlists;
create policy "Playlists readable" on public.playlists for select
    using (is_public or created_by = (select auth.uid()) or (select public.is_admin()));
create policy "Own playlists insert" on public.playlists for insert to authenticated with check (
    (select public.is_admin())
    or (created_by = (select auth.uid()) and not featured and not (select public.is_banned())
        and (cover_url is null or cover_url = 'auto' or cover_url ~ '^style:[a-z0-9_-]+:[0-9]+$'
             or cover_url ~ '^https://pzcxolhvwopllmeaxvtb\.supabase\.co/storage/v1/object/public/covers/[A-Za-z0-9_.-]+$')));
create policy "Own playlists update" on public.playlists for update to authenticated
    using ((created_by = (select auth.uid()) and not featured) or (select public.is_admin()))
    with check (
    (select public.is_admin())
    or (created_by = (select auth.uid()) and not featured and not (select public.is_banned())
        and (cover_url is null or cover_url = 'auto' or cover_url ~ '^style:[a-z0-9_-]+:[0-9]+$'
             or cover_url ~ '^https://pzcxolhvwopllmeaxvtb\.supabase\.co/storage/v1/object/public/covers/[A-Za-z0-9_.-]+$')));
create policy "Own playlists delete" on public.playlists for delete to authenticated
    using ((created_by = (select auth.uid()) and not featured) or (select public.is_admin()));

drop policy "Playlist tracks readable" on public.playlist_tracks;
drop policy "Playlist tracks writable by admin" on public.playlist_tracks;
create policy "Playlist tracks readable" on public.playlist_tracks for select
    using (exists (select 1 from public.playlists p where p.id = playlist_id));
create policy "Playlist tracks writable by owner" on public.playlist_tracks for all to authenticated
    using (exists (select 1 from public.playlists p where p.id = playlist_id
        and ((p.created_by = (select auth.uid()) and not p.featured) or (select public.is_admin()))))
    with check (exists (select 1 from public.playlists p where p.id = playlist_id
        and ((p.created_by = (select auth.uid()) and not p.featured) or (select public.is_admin()))));

-- Названия и обложки треков сайт берёт из каталога, чужой текст в них не нужен
create function public.clean_playlist_track() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or public.is_admin() then return new; end if;
    if char_length(new.track_file) > 500 then raise exception 'Слишком длинное имя файла'; end if;
    if tg_op = 'INSERT' and (select count(*) from public.playlist_tracks where playlist_id = new.playlist_id) >= 500 then
        raise exception 'В плейлисте может быть не больше 500 треков';
    end if;
    new.track_title := null; new.track_artist := null; new.track_cover := null;
    return new;
end $$;
create trigger clean_playlist_track before insert or update on public.playlist_tracks
    for each row execute function public.clean_playlist_track();

create function public.limit_playlists() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is not null and not public.is_admin()
       and (select count(*) from public.playlists where created_by = auth.uid()) >= 100 then
        raise exception 'Можно создать не больше 100 плейлистов';
    end if;
    return new;
end $$;
create trigger limit_playlists before insert on public.playlists
    for each row execute function public.limit_playlists();

-- ============ Комментарии на таймкодах ============
create table public.track_comments (
    id bigint generated always as identity primary key,
    file text not null check (char_length(file) between 1 and 500),
    user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    at_second integer not null check (at_second between 0 and 36000),
    body text not null check (char_length(btrim(body)) between 1 and 200),
    created_at timestamptz not null default now()
);
create index track_comments_file on public.track_comments (file, at_second);
create index track_comments_user on public.track_comments (user_id, created_at);
alter table public.track_comments enable row level security;
create policy "Comments readable" on public.track_comments for select using (true);
create policy "Comment as yourself" on public.track_comments for insert to authenticated
    with check (user_id = (select auth.uid()) and not (select public.is_banned()));
create policy "Delete own or admin" on public.track_comments for delete to authenticated
    using (user_id = (select auth.uid()) or (select public.is_admin()));

create function public.limit_comments() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    new.created_at := now();
    new.body := btrim(regexp_replace(new.body, '\s+', ' ', 'g'));
    if (select count(*) from public.track_comments
        where user_id = new.user_id and created_at > now() - interval '1 minute') >= 5 then
        raise exception 'Слишком часто. Подожди минуту' using errcode = 'P0001';
    end if;
    return new;
end $$;
create trigger limit_comments before insert on public.track_comments
    for each row execute function public.limit_comments();

-- ============ Уведомления ============
create table public.notifications (
    id bigint generated always as identity primary key,
    user_id uuid not null references public.profiles(id) on delete cascade,
    kind text not null,
    data jsonb not null default '{}',
    created_at timestamptz not null default now(),
    read_at timestamptz
);
create index notifications_user on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
create policy "Own notifications" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "Read own notifications" on public.notifications for update to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Delete own notifications" on public.notifications for delete to authenticated using (user_id = (select auth.uid()));

-- ============ Друзья ============
create table public.friendships (
    requester uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    addressee uuid not null references public.profiles(id) on delete cascade,
    status text not null default 'pending' check (status in ('pending', 'accepted')),
    created_at timestamptz not null default now(),
    primary key (requester, addressee),
    check (requester <> addressee)
);
create unique index friendships_pair on public.friendships (least(requester, addressee), greatest(requester, addressee));
create index friendships_addressee on public.friendships (addressee);
alter table public.friendships enable row level security;
create policy "See own friendships" on public.friendships for select to authenticated
    using ((select auth.uid()) in (requester, addressee));
create policy "Ask for friendship" on public.friendships for insert to authenticated
    with check (requester = (select auth.uid()) and status = 'pending' and not (select public.is_banned()));
create policy "Accept friendship" on public.friendships for update to authenticated
    using (addressee = (select auth.uid())) with check (addressee = (select auth.uid()) and status = 'accepted');
create policy "End friendship" on public.friendships for delete to authenticated
    using ((select auth.uid()) in (requester, addressee));

create table public.user_settings (
    user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
    share_listening boolean not null default false   -- показывать друзьям, что сейчас играет
);
alter table public.user_settings enable row level security;
create policy "Own settings" on public.user_settings for all to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create table public.now_playing (
    user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
    file text not null check (char_length(file) between 1 and 500),
    updated_at timestamptz not null default now()
);
alter table public.now_playing enable row level security;
create policy "Own now playing" on public.now_playing for all to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Список друзей и заявок; трек виден только у тех, кто сам это включил
create function public.get_friends()
returns table (id uuid, username text, avatar_url text, status text, incoming boolean, file text, played_at timestamptz)
language sql stable security definer set search_path = '' as $$
    select p.id, p.username, p.avatar_url, f.status, f.addressee = auth.uid(),
           case when f.status = 'accepted' and s.share_listening then n.file end,
           case when f.status = 'accepted' and s.share_listening then n.updated_at end
    from public.friendships f
    join public.profiles p on p.id = case when f.requester = auth.uid() then f.addressee else f.requester end
    left join public.user_settings s on s.user_id = p.id
    left join public.now_playing n on n.user_id = p.id
    where auth.uid() in (f.requester, f.addressee)
    order by p.username;
$$;

-- Совпадение вкусов с другом, 0–100. Чужая история наружу не отдаётся, только число
create function public.get_taste_match(p_user uuid) returns integer
language sql stable security definer set search_path = '' as $$
    with ok as (
        select 1 from public.friendships
        where status = 'accepted'
          and ((requester = auth.uid() and addressee = p_user) or (addressee = auth.uid() and requester = p_user))
    ), w as (
        select user_id, file, sum(v) as v from (
            select user_id, file, ln(1 + sum(seconds_listened) / 60.0) as v
            from public.user_track_stats where user_id in (auth.uid(), p_user) group by 1, 2
            union all
            select user_id, file, 2 from public.track_marks where kind = 'like' and user_id in (auth.uid(), p_user)
        ) x group by 1, 2
    ), m as (select file, v from w where user_id = auth.uid()),
       t as (select file, v from w where user_id = p_user)
    select round(100 * (select sum(m.v * t.v) from m join t using (file))
        / nullif(sqrt((select sum(v * v) from m)) * sqrt((select sum(v * v) from t)), 0))::int
    from ok;
$$;

-- ============ Подписки на исполнителей ============
create table public.artist_follows (
    user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
    artist text not null check (char_length(artist) between 1 and 120),
    created_at timestamptz not null default now(),
    primary key (user_id, artist)
);
create index artist_follows_artist on public.artist_follows (artist);
alter table public.artist_follows enable row level security;
create policy "Own follows" on public.artist_follows for all to authenticated
    using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create function public.get_artist_followers(p_artist text) returns bigint
language sql stable security definer set search_path = '' as $$
    select count(*) from public.artist_follows where artist = p_artist;
$$;

-- ============ Рекорды «Угадайки» ============
create table public.guess_scores (
    user_id uuid not null references public.profiles(id) on delete cascade,
    month date not null,
    score integer not null check (score between 0 and 50),
    updated_at timestamptz not null default now(),
    primary key (user_id, month)
);
alter table public.guess_scores enable row level security;   -- только через функции ниже
create function public.submit_guess_score(p_score integer) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or p_score is null or p_score not between 1 and 50 then return; end if;
    insert into public.guess_scores as g (user_id, month, score)
    values (auth.uid(), date_trunc('month', now() at time zone 'Europe/Moscow')::date, p_score)
    on conflict (user_id, month) do update set score = excluded.score, updated_at = now() where excluded.score > g.score;
end $$;
create function public.get_guess_leaderboard()
returns table (id uuid, username text, avatar_url text, score integer)
language sql stable security definer set search_path = '' as $$
    select p.id, p.username, p.avatar_url, g.score
    from public.guess_scores g join public.profiles p on p.id = g.user_id
    where g.month = date_trunc('month', now() at time zone 'Europe/Moscow')::date
    order by g.score desc, g.updated_at limit 20;
$$;

-- ============ Релизы: публикует админ ============
alter table public.releases
    add column status text not null default 'published' check (status in ('pending', 'published', 'rejected')),
    add column review_note text check (char_length(review_note) <= 500);

create function public.guard_release() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_artist text;
begin
    if auth.uid() is null or public.is_admin() then return new; end if;
    select artist_id into v_artist from public.profiles where id = auth.uid() and role = 'artist';
    if v_artist is null or new.artist is distinct from v_artist then
        raise exception 'Можно загружать релизы только от имени своего артиста';
    end if;
    if new.title ~ '[<>]' or char_length(new.title) > 200 or new.label ~ '[<>"]' then
        raise exception 'В названии есть недопустимые символы';
    end if;
    if (tg_op = 'INSERT' or new.cover_url is distinct from old.cover_url)
       and new.cover_url !~ '^https://pzcxolhvwopllmeaxvtb\.supabase\.co/storage/v1/object/public/covers/[A-Za-z0-9_.-]+$' then
        raise exception 'Обложку нужно загрузить файлом';
    end if;
    if tg_op = 'INSERT' then
        new.user_id := auth.uid();
        new.status := 'pending';
        new.review_note := null;
    else
        new.user_id := old.user_id;
        -- правка текста опубликованного релиза не снимает его с сайта, новая обложка или звук снова идут на проверку
        new.status := case when old.status = 'published' and new.status = 'published'
                            and new.cover_url is not distinct from old.cover_url then 'published' else 'pending' end;
        new.review_note := case when new.status = 'pending' then null else old.review_note end;
    end if;
    return new;
end $$;
create trigger guard_release before insert or update on public.releases
    for each row execute function public.guard_release();

create function public.guard_track() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    if auth.uid() is null or public.is_admin() then return new; end if;
    if new.title ~ '[<>]' or char_length(new.title) > 200 then raise exception 'В названии трека есть недопустимые символы'; end if;
    if tg_op = 'INSERT' or new.file_url is distinct from old.file_url or new.release_id is distinct from old.release_id then
        if new.file_url !~ '^https://pzcxolhvwopllmeaxvtb\.supabase\.co/storage/v1/object/public/music/[A-Za-z0-9_.-]+$' then
            raise exception 'Трек нужно загрузить файлом';
        end if;
        update public.releases set status = 'pending' where id = new.release_id and status = 'published';
    end if;
    if new.description_image is not null and (tg_op = 'INSERT' or new.description_image is distinct from old.description_image)
       and new.description_image !~ '^https://pzcxolhvwopllmeaxvtb\.supabase\.co/storage/v1/object/public/covers/[A-Za-z0-9_.-]+$' then
        raise exception 'Картинку нужно загрузить файлом';
    end if;
    if new.feat_artists::text ~ '[<>]' or coalesce(new.duration, '') !~ '^[0-9:]*$' then raise exception 'Недопустимые символы в данных трека'; end if;
    return new;
end $$;
create trigger guard_track before insert or update on public.tracks
    for each row execute function public.guard_track();

drop policy "Releases readable" on public.releases;
create policy "Releases readable" on public.releases for select
    using ((not is_archived and status = 'published') or user_id = (select auth.uid()) or (select public.is_admin()));
drop policy "Tracks readable" on public.tracks;
create policy "Tracks readable" on public.tracks for select
    using (exists (select 1 from public.releases r where r.id = release_id));

-- Музыку в хранилище грузят артисты и админы, картинки — любой вошедший
drop policy "Auth Upload Access" on storage.objects;
create policy "Auth Upload Access" on storage.objects for insert to authenticated with check (
    (bucket_id = 'covers' and not public.is_banned())
    or (bucket_id = 'music' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('artist', 'admin'))));

create function public.review_release(p_id uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
    if not public.is_admin() then raise exception 'Только для админа'; end if;
    update public.releases set
        status = case when p_approve then 'published' else 'rejected' end,
        review_note = nullif(btrim(p_note), ''),
        release_date = case when p_approve and release_date is null then current_date else release_date end
    where id = p_id and status = 'pending';
    if not found then raise exception 'Релиз уже проверен'; end if;
end $$;

-- ============ Заявки «хочу быть артистом» ============
create table public.artist_requests (
    user_id uuid primary key default auth.uid() references public.profiles(id) on delete cascade,
    artist_name text not null check (char_length(btrim(artist_name)) between 2 and 60 and artist_name !~ '[<>"]'),
    message text check (char_length(message) <= 500),
    status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
    created_at timestamptz not null default now()
);
alter table public.artist_requests enable row level security;
create policy "Request visible to owner and admin" on public.artist_requests for select to authenticated
    using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "Ask to be artist" on public.artist_requests for insert to authenticated
    with check (user_id = (select auth.uid()) and status = 'pending' and not (select public.is_banned()));
create policy "Withdraw request" on public.artist_requests for delete to authenticated
    using (user_id = (select auth.uid()) or (select public.is_admin()));

create function public.review_artist_request(p_user uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
    if not public.is_admin() then raise exception 'Только для админа'; end if;
    update public.artist_requests set status = case when p_approve then 'approved' else 'rejected' end
    where user_id = p_user and status = 'pending' returning btrim(artist_name) into v_name;
    if v_name is null then raise exception 'Заявка уже рассмотрена'; end if;
    if p_approve then
        update public.profiles set role = 'artist', artist_id = v_name where id = p_user and role = 'user';
    end if;
    insert into public.notifications (user_id, kind, data)
    values (p_user, case when p_approve then 'artist_approved' else 'artist_rejected' end, jsonb_build_object('artist', v_name));
end $$;

-- ============ Кто о чём узнаёт ============
create function public.notify_release() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_live boolean := new.status = 'published' and not new.is_archived;
        v_was_live boolean := tg_op = 'UPDATE' and old.status = 'published' and not old.is_archived;
        v_data jsonb := jsonb_build_object('release', new.id, 'title', new.title, 'artist', new.artist, 'cover', new.cover_url);
begin
    if v_live and not v_was_live
       and not exists (select 1 from public.notifications where kind = 'release' and data->>'release' = new.id::text) then
        insert into public.notifications (user_id, kind, data)
        select user_id, 'release', v_data from public.artist_follows
        where artist = new.artist and user_id is distinct from new.user_id;
    end if;
    if new.status = 'pending' and not new.is_archived and (tg_op = 'INSERT' or old.status <> 'pending' or old.is_archived) then
        insert into public.notifications (user_id, kind, data)
        select id, 'review', v_data from public.profiles p where role = 'admin'
          and not exists (select 1 from public.notifications n where n.user_id = p.id and n.kind = 'review'
                          and n.data->>'release' = new.id::text and n.read_at is null);
    end if;
    if tg_op = 'UPDATE' and old.status = 'pending' and new.status <> 'pending' and new.user_id is not null then
        insert into public.notifications (user_id, kind, data) values (new.user_id,
            case new.status when 'published' then 'release_approved' else 'release_rejected' end,
            v_data || jsonb_build_object('note', new.review_note));
    end if;
    return null;
end $$;
create trigger notify_release after insert or update on public.releases
    for each row execute function public.notify_release();

create function public.notify_friendship() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_from uuid := case when tg_op = 'INSERT' then new.requester else new.addressee end;
        v_to uuid := case when tg_op = 'INSERT' then new.addressee else new.requester end;
begin
    if tg_op = 'UPDATE' and old.status = new.status then return null; end if;
    insert into public.notifications (user_id, kind, data)
    select v_to, case when tg_op = 'INSERT' then 'friend_request' else 'friend_accepted' end,
           jsonb_build_object('user', p.id, 'username', p.username, 'avatar', p.avatar_url)
    from public.profiles p where p.id = v_from
      -- отозвал и попросил снова: второй раз за день не дёргаем
      and not exists (select 1 from public.notifications n where n.user_id = v_to and n.data->>'user' = v_from::text
                      and n.kind like 'friend_%' and n.created_at > now() - interval '1 day');
    return null;
end $$;
create trigger notify_friendship after insert or update on public.friendships
    for each row execute function public.notify_friendship();

create function public.notify_artist_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
    insert into public.notifications (user_id, kind, data)
    select a.id, 'artist_request', jsonb_build_object('user', p.id, 'username', p.username, 'artist', new.artist_name)
    from public.profiles a, public.profiles p where a.role = 'admin' and p.id = new.user_id
      and not exists (select 1 from public.notifications n where n.user_id = a.id and n.kind = 'artist_request'
                      and n.data->>'user' = new.user_id::text and n.created_at > now() - interval '1 day');
    return null;
end $$;
create trigger notify_artist_request after insert on public.artist_requests
    for each row execute function public.notify_artist_request();

-- ============ Права таблиц и функций ============
revoke all on public.bans, public.track_marks, public.track_comments, public.notifications, public.friendships,
    public.user_settings, public.now_playing, public.artist_follows, public.guess_scores, public.artist_requests from anon, authenticated;
grant select, insert, delete on public.bans, public.track_comments, public.friendships, public.artist_follows, public.artist_requests to authenticated;
grant select on public.track_comments to anon;
grant select, insert, update, delete on public.track_marks, public.user_settings, public.now_playing to authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant update (status) on public.friendships to authenticated;

revoke execute on function public.get_friends(), public.get_taste_match(uuid), public.submit_guess_score(integer),
    public.review_release(uuid, boolean, text), public.review_artist_request(uuid, boolean) from public, anon;
grant execute on function public.get_friends(), public.get_taste_match(uuid), public.submit_guess_score(integer),
    public.review_release(uuid, boolean, text), public.review_artist_request(uuid, boolean) to authenticated;
revoke execute on function public.clean_playlist_track(), public.limit_playlists(), public.limit_comments(), public.guard_release(),
    public.guard_track(), public.notify_release(), public.notify_friendship(), public.notify_artist_request() from public, anon, authenticated;

-- 02.01.2027, позже: код канала программы «Fartify для Discord» (js/discord-status.js)
alter table public.user_settings add column discord_code text check (discord_code ~ '^[0-9a-f]{32}$');
