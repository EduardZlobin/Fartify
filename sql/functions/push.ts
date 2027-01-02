// Edge-функция push: отдаёт открытый ключ и рассылает уведомления на устройства.
// Ключи создаёт сама при первом обращении и хранит в app_secrets, наружу закрытый ключ не выходит.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function secret(name: string): Promise<string | null> {
  const { data, error } = await db.from('app_secrets').select('value').eq('name', name).maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

async function vapidKeys() {
  let saved = await secret('vapid');
  if (!saved) {
    await db.from('app_secrets').upsert({ name: 'vapid', value: JSON.stringify(webpush.generateVAPIDKeys()) }, { onConflict: 'name', ignoreDuplicates: true });
    saved = await secret('vapid');
  }
  return JSON.parse(saved!) as { publicKey: string; privateKey: string };
}

// deno-lint-ignore no-explicit-any
function message(kind: string, d: any) {
  const release = '/release/' + encodeURIComponent(d.title ?? '');
  switch (kind) {
    case 'release': return { title: d.artist, body: `Новый релиз: ${d.title}`, path: release };
    case 'friend_request': return { title: 'Заявка в друзья', body: `${d.username} хочет добавить тебя`, path: `/user/${d.user}` };
    case 'friend_accepted': return { title: 'Новый друг', body: `${d.username} теперь у тебя в друзьях`, path: `/user/${d.user}` };
    case 'review': return { title: 'Релиз на проверке', body: `${d.artist}: ${d.title}`, path: '/profile' };
    case 'release_approved': return { title: 'Релиз опубликован', body: d.title, path: release };
    case 'release_rejected': return { title: 'Релиз не прошёл проверку', body: d.note || d.title, path: '/profile' };
    case 'artist_request': return { title: 'Заявка в артисты', body: `${d.username}: ${d.artist}`, path: '/profile' };
    case 'artist_approved': return { title: 'Заявка принята', body: `Ты артист «${d.artist}»`, path: '/profile' };
    case 'artist_rejected': return { title: 'Заявку отклонили', body: d.artist, path: '/profile' };
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    if (body.action === 'key') return json({ key: (await vapidKeys()).publicKey });

    // Остальное умеет только база: она знает секрет
    const expected = await secret('push_hook');
    if (!expected || req.headers.get('x-push-secret') !== expected) return json({ error: 'forbidden' }, 403);

    const { data: note } = await db.from('notifications').select('user_id, kind, data').eq('id', body.id).maybeSingle();
    const text = note && message(note.kind, note.data);
    if (!text) return json({ sent: 0 });
    const { data: subs } = await db.from('push_subscriptions').select('endpoint, p256dh, auth').eq('user_id', note.user_id);
    const keys = await vapidKeys();
    let sent = 0;
    await Promise.all((subs ?? []).map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ ...text, tag: `n${body.id}` }),
          { vapidDetails: { subject: 'https://fartify.vip', ...keys }, TTL: 86400, timeout: 10000 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
        else console.error('push', code, String(e));
      }
    }));
    return json({ sent });
  } catch (e) {
    console.error(e);
    return json({ error: 'internal' }, 500);
  }
});
