-- Плейлисты Fartify. Запустить один раз: Supabase → SQL Editor → Run.
-- Скрипт можно запускать повторно, данные он не удаляет.

create table if not exists public.playlists (
    id          uuid primary key default gen_random_uuid(),
    title       text not null,
    cover_url   text,
    description text,
    created_by  uuid,
    created_at  timestamptz not null default now()
);

create table if not exists public.playlist_tracks (
    id           uuid primary key default gen_random_uuid(),
    playlist_id  uuid not null references public.playlists(id) on delete cascade,
    track_file   text not null,
    track_title  text,
    track_artist text,
    track_cover  text,
    position     integer not null default 0
);

create index if not exists playlist_tracks_playlist_id_idx
    on public.playlist_tracks (playlist_id);

alter table public.playlists       enable row level security;
alter table public.playlist_tracks enable row level security;

grant select on public.playlists, public.playlist_tracks to anon, authenticated;
grant insert, update, delete on public.playlists, public.playlist_tracks to authenticated;

-- Смотреть плейлисты могут все
drop policy if exists "playlists read" on public.playlists;
create policy "playlists read" on public.playlists for select using (true);

drop policy if exists "playlist_tracks read" on public.playlist_tracks;
create policy "playlist_tracks read" on public.playlist_tracks for select using (true);

-- Создавать, менять и удалять — только админ
drop policy if exists "playlists admin write" on public.playlists;
create policy "playlists admin write" on public.playlists for all to authenticated
    using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
    with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

drop policy if exists "playlist_tracks admin write" on public.playlist_tracks;
create policy "playlist_tracks admin write" on public.playlist_tracks for all to authenticated
    using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'))
    with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'admin'));

-- Чтобы API сразу увидел новые таблицы
notify pgrst, 'reload schema';
