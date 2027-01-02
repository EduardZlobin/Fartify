-- Прослушивания по месяцам для чарта.
-- Считаются из track_plays, поэтому защита от накрутки (report_track_play) действует и здесь.
create table public.track_month_plays (
    month date not null,
    file text not null,
    total_seconds bigint not null default 0,
    primary key (month, file)
);
alter table public.track_month_plays enable row level security;
revoke all on public.track_month_plays from anon, authenticated;
grant select on public.track_month_plays to anon, authenticated;
create policy "Public read track_month_plays" on public.track_month_plays for select using (true);

-- Каждая прибавка к общему счётчику попадает и в текущий месяц (по Москве, как в report_user_play)
create function public.add_month_plays() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
    v_added bigint := new.total_seconds - case when tg_op = 'UPDATE' then old.total_seconds else 0 end;
begin
    if v_added > 0 then
        insert into public.track_month_plays as m (month, file, total_seconds)
        values (date_trunc('month', now() at time zone 'Europe/Moscow')::date, new.file, v_added)
        on conflict (month, file) do update set total_seconds = m.total_seconds + excluded.total_seconds;
    end if;
    return null;
end;
$$;
revoke execute on function public.add_month_plays() from public, anon, authenticated;

create trigger track_plays_month after insert or update of total_seconds on public.track_plays
for each row execute function public.add_month_plays();

-- Уже прошедшее время берём из личной статистики, но не больше общего счётчика
insert into public.track_month_plays (month, file, total_seconds)
select s.month, s.file, least(sum(s.seconds_listened), t.total_seconds)
from public.user_track_stats s join public.track_plays t on t.file = s.file
group by s.month, s.file, t.total_seconds
having least(sum(s.seconds_listened), t.total_seconds) > 0;

-- { "2027-01": { "файл": секунды } } за последние 12 месяцев
create function public.get_monthly_plays() returns jsonb
language sql stable set search_path = '' as $$
    select coalesce(jsonb_object_agg(to_char(m.month, 'YYYY-MM'), m.files), '{}'::jsonb)
    from (
        select month, jsonb_object_agg(file, total_seconds) as files
        from public.track_month_plays
        where month > (now() - interval '12 months')::date
        group by month
    ) m;
$$;
grant execute on function public.get_monthly_plays() to anon, authenticated;
