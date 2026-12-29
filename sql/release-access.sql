-- Права на релизы и треки. Уже применено к базе 29.12.2026, файл хранится для истории.
-- Скрипт можно запускать повторно, данные он не меняет.
--
-- Архив видят только владелец релиза и админ, создавать релизы могут только артист и админ.
-- Правила складываются через «или», поэтому лишние открытые убираем.
drop policy if exists "Public read releases" on public.releases;   -- открывало архив всем
drop policy if exists "Releases insertable" on public.releases;    -- пускало любого вошедшего
drop policy if exists "Insert releases policy" on public.releases; -- позволяло создать релиз от чужого имени
-- Остаются "Releases readable" и "Only artists can insert releases".

drop policy if exists "Public read tracks" on public.tracks;
drop policy if exists "Tracks readable" on public.tracks;
create policy "Tracks readable" on public.tracks for select using (
    exists (
        select 1 from public.releases r
        where r.id = tracks.release_id
          and (r.is_archived = false
               or r.user_id = auth.uid()
               or (select p.role from public.profiles p where p.id = auth.uid()) = 'admin')
    )
);
