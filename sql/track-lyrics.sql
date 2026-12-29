-- Текст, караоке и описание треков. Запустить один раз: Supabase → SQL Editor → Run.
-- Скрипт можно запускать повторно, данные он не удаляет и права не меняет.

alter table public.tracks add column if not exists lyrics            text;   -- обычный текст песни
alter table public.tracks add column if not exists live_lyrics       jsonb;  -- караоке: [{"time": 12.5, "text": "строка"}]
alter table public.tracks add column if not exists description       text;   -- блок «О релизе»
alter table public.tracks add column if not exists description_image text;   -- картинка в этом блоке

-- Чтобы API сразу увидел новые поля
notify pgrst, 'reload schema';
