// ============================================================
// js/notifications.js — колокольчик и уведомления на устройство
// ============================================================

let notifications = [];

const NOTIFICATION_KINDS = {
    release:          d => ({ text: `${d.artist}: новый релиз «${d.title}»`, go: () => goTo(releasePath({ title: d.title, artist: d.artist })) }),
    friend_request:   d => ({ text: `${d.username} хочет добавить тебя в друзья`, go: () => openUser(d.user) }),
    friend_accepted:  d => ({ text: `${d.username} теперь у тебя в друзьях`, go: () => openUser(d.user) }),
    review:           d => ({ text: `На проверке: ${d.artist} — «${d.title}»`, go: () => goTo(getProfilePath()) }),
    release_approved: d => ({ text: `«${d.title}» проверен и опубликован`, go: () => goTo(releasePath({ title: d.title, artist: d.artist })) }),
    release_rejected: d => ({ text: `«${d.title}» не прошёл проверку${d.note ? ': ' + d.note : ''}`, go: () => goTo(getProfilePath()) }),
    artist_request:   d => ({ text: `${d.username} хочет стать артистом: «${d.artist}»`, go: () => goTo(getProfilePath()) }),
    artist_approved:  d => ({ text: `Заявка принята, ты артист «${d.artist}»`, go: () => goTo(getProfilePath()) }),
    artist_rejected:  d => ({ text: `Заявку «${d.artist}» отклонили`, go: () => goTo(getProfilePath()) }),
};

function goTo(path) {
    closeSheets();
    closeNowPanelOnPhone();
    safePushState(path);
    handleRouting();
}

function initNotifications() {
    const bell = document.getElementById('notify-btn');
    if (!bell) return; // страница из кэша, разметка ещё старая
    bell.insertAdjacentHTML('afterbegin', uiIcon('bell', 21));
    bell.addEventListener('click', openNotifications);
    document.addEventListener('fartify:account', (e) => {
        notifications = [];
        bell.classList.toggle('hidden', !e.detail);
        loadNotifications();
    });
    setInterval(() => { if (!document.hidden) loadNotifications(); }, 120000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadNotifications(); });
}

async function loadNotifications() {
    const userId = accountUserId;
    if (!userId) return;
    const { data, error } = await window.supabaseClient.from('notifications')
        .select('id, kind, data, created_at, read_at').order('created_at', { ascending: false }).limit(50);
    if (error || accountUserId !== userId) return;
    notifications = data.filter(n => NOTIFICATION_KINDS[n.kind]);
    const unread = notifications.filter(n => !n.read_at).length;
    const badge = document.querySelector('#notify-btn b');
    if (!badge) return;
    badge.textContent = unread > 9 ? '9+' : unread || '';
    document.getElementById('notify-btn').setAttribute('aria-label', unread ? `Уведомления, новых: ${unread}` : 'Уведомления');
}

function timeAgo(date) {
    const min = Math.floor((Date.now() - Date.parse(date)) / 60000);
    if (min < 1) return 'только что';
    if (min < 60) return `${min} мин назад`;
    if (min < 1440) return `${Math.floor(min / 60)} ч назад`;
    return new Date(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

function openNotifications() {
    const sheet = openSheet({
        title: 'Уведомления',
        html: `
            <div data-box="push"></div>
            <ul class="notify-list">${notifications.length ? notifications.map((n, i) => `
                <li><button type="button" data-i="${i}" class="${n.read_at ? '' : 'is-new'}"><span>${escapeHtml(NOTIFICATION_KINDS[n.kind](n.data).text)}</span><small>${timeAgo(n.created_at)}</small></button></li>`).join('')
                : '<li class="ui-note">Пока пусто. Подпишись на артиста на его странице, и тут появятся новые релизы.</li>'}</ul>
        `,
    });
    const shown = notifications;
    sheet.querySelector('.notify-list').addEventListener('click', (e) => {
        const btn = e.target.closest('[data-i]');
        if (btn) NOTIFICATION_KINDS[shown[btn.dataset.i].kind](shown[btn.dataset.i].data).go();
    });
    renderPushSwitch(sheet.querySelector('[data-box="push"]'));

    if (notifications.some(n => !n.read_at)) {
        window.supabaseClient.from('notifications').update({ read_at: new Date().toISOString() })
            .eq('user_id', accountUserId).is('read_at', null).then(loadNotifications);
    }
}

// ---------- Уведомления на устройство, когда сайт закрыт ----------
const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !window.FartifyNative;

async function getPushSubscription() {
    const reg = await navigator.serviceWorker.getRegistration(BASE_PATH);
    return reg ? reg.pushManager.getSubscription() : null;
}

async function renderPushSwitch(box) {
    if (!pushSupported) return;
    const sub = await getPushSubscription().catch(() => null);
    box.innerHTML = `<label class="ui-switch"><span><b>Присылать на это устройство</b><small>${Notification.permission === 'denied'
        ? 'Браузер запретил уведомления. Разреши их в настройках сайта' : 'Придут, даже когда Fartify закрыт'}</small></span><input type="checkbox" ${sub ? 'checked' : ''} ${Notification.permission === 'denied' ? 'disabled' : ''}></label>`;
    box.querySelector('input').addEventListener('change', async (e) => {
        e.target.disabled = true;
        try { await (e.target.checked ? enablePush() : disablePush()); }
        catch (err) { console.warn('[push]', err); toast('Не получилось включить уведомления'); }
        renderPushSwitch(box);
    });
}

async function enablePush() {
    if (await Notification.requestPermission() !== 'granted') return;
    const { data, error } = await window.supabaseClient.functions.invoke('push', { body: { action: 'key' } });
    if (error) throw error;
    await navigator.serviceWorker.register(BASE_PATH + 'sw.js');
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: data.key });
    const { endpoint, keys } = sub.toJSON();
    const saved = await window.supabaseClient.rpc('save_push_subscription', { p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth });
    if (saved.error) { await sub.unsubscribe(); throw saved.error; }
    toast('Готово, уведомления включены');
}

async function disablePush() {
    const sub = await getPushSubscription();
    if (!sub) return;
    await window.supabaseClient.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
}
