// ============================================================
// js/discord-status.js — «Слушает Fartify» в профиле Discord
//
// Сайт сам писать в профиль Discord не может, это разрешено только программам
// на компьютере. Поэтому трек и секунду мы передаём маленькой программе
// (папка discord-app) через закрытый канал Supabase Realtime. Код канала знают
// только она и этот аккаунт, поэтому музыка с телефона тоже видна.
// ============================================================

const DISCORD_KEY = 'fartify_discord';                 // { code, synced }: synced — код уже лежит в аккаунте
const DISCORD_CODE_RE = /^[0-9a-f]{32}$/;
const DISCORD_APP_URL = 'https://github.com/EduardZlobin/Fartify/releases/download/discord-app/FartifyDiscord.exe';
const discordDevice = Math.random().toString(36).slice(2, 12);   // своя у каждой вкладки

let discordLink = null;        // { code, channel, ready, helper: { discord, at } }

function readDiscordCode() {
    const saved = readJson(DISCORD_KEY, null);
    return saved && DISCORD_CODE_RE.test(saved.code) ? saved : null;
}

function initDiscordStatus() {
    ['play', 'playing', 'pause', 'seeked'].forEach(type => audio.addEventListener(type, () => setTimeout(announceTrack, 50)));
    setInterval(() => { if (!audio.paused) announceTrack(); }, 15000);
    document.addEventListener('fartify:account', (e) => { if (e.detail) syncDiscordCode(e.detail); });

    const saved = readDiscordCode();
    if (saved) openDiscordLink(saved.code);
    const code = new URLSearchParams(window.location.search).get('discord');
    if (code && DISCORD_CODE_RE.test(code)) offerDiscord(code);
}

// ---------- Что играет ----------
function describeTrack() {
    const t = currentTrackMeta;
    if (!t?.file) return null;
    const info = findTrackDataByFile(t.file) || t;
    const absolute = path => new URL(path, 'https://fartify.vip/').href;
    const cover = absolute(resolveFullCoverUrl(info.cover || t.cover));
    return {
        device: discordDevice,
        title: String(info.title || '').trim().slice(0, 128),
        artist: formatTrackArtists(t.file, info.artist || t.artist || '').slice(0, 128),
        album: String(info.albumTitle || '').trim().slice(0, 128),
        cover: cover.length <= 250 ? cover : '',
        url: absolute(trackPath(info)),
        time: audio.currentTime,
        duration: Number.isFinite(audio.duration) ? audio.duration : parseDurationToSeconds(info.duration),
        playing: !audio.paused,
    };
}

function announceTrack() {
    const state = describeTrack();
    if (!state) return;
    updateDiscordActivity(state);                      // сайт открыт внутри самого Discord
    if (discordLink?.ready) discordLink.channel.send({ type: 'broadcast', event: 'state', payload: state });
}

// ---------- Связь с программой ----------
function openDiscordLink(code) {
    if (discordLink?.code === code) return;
    closeDiscordLink();
    const channel = window.supabaseClient.channel('discord:' + code, { config: { broadcast: { self: false } } });
    const link = discordLink = { code, channel, ready: false, helper: null };
    channel
        .on('broadcast', { event: 'hello' }, () => { if (discordLink === link && !audio.paused) announceTrack(); })
        .on('broadcast', { event: 'alive' }, ({ payload }) => {
            if (discordLink !== link) return;
            link.helper = { discord: !!payload?.discord, at: Date.now() };
            discordChanged();
        })
        .subscribe((status) => {
            if (discordLink !== link) return;
            link.ready = status === 'SUBSCRIBED';
            if (!link.ready) return;
            pingDiscordHelper();
            if (!audio.paused) announceTrack();
        });
}

function closeDiscordLink() {
    if (!discordLink) return;
    window.supabaseClient.removeChannel(discordLink.channel);
    discordLink = null;
}

function pingDiscordHelper() {
    if (discordLink?.ready) discordLink.channel.send({ type: 'broadcast', event: 'ping', payload: {} });
}

function discordChanged() { document.dispatchEvent(new CustomEvent('fartify:discord')); }

// Код хранится в аккаунте, чтобы телефон и компьютер говорили с одной программой
async function syncDiscordCode(userId) {
    const { data, error } = await window.supabaseClient.from('user_settings').select('discord_code').eq('user_id', userId).maybeSingle();
    if (error || accountUserId !== userId) return;
    const saved = readDiscordCode();
    if (data?.discord_code) {
        writeJson(DISCORD_KEY, { code: data.discord_code, synced: true });
        openDiscordLink(data.discord_code);
    } else if (saved?.synced) forgetDiscord();         // отключили на другом устройстве
    else if (saved) await saveDiscordCode(saved.code);
    discordChanged();
}

async function saveDiscordCode(code) {
    writeJson(DISCORD_KEY, { code, synced: false });
    if (!accountUserId) return;
    const { error } = await window.supabaseClient.from('user_settings').upsert({ user_id: accountUserId, discord_code: code });
    if (!error) writeJson(DISCORD_KEY, { code, synced: true });
}

function forgetDiscord() {
    closeDiscordLink();
    try { localStorage.removeItem(DISCORD_KEY); } catch (e) {}
    discordChanged();
}

async function disconnectDiscord() {
    if (accountUserId) {
        const { error } = await window.supabaseClient.from('user_settings').update({ discord_code: null }).eq('user_id', accountUserId);
        if (error) { toast(dbErrorText(error)); return; }
    }
    // Убираем трек из профиля сразу, не дожидаясь, пока программа заметит тишину
    if (discordLink?.ready) await discordLink.channel.send({ type: 'broadcast', event: 'state', payload: { device: discordDevice, playing: false } });
    forgetDiscord();
    toast('Discord отключён');
}

// Страницу ?discord=… открывает программа. Без нажатия не подключаем: чужой код отдал бы
// чужому человеку то, что ты слушаешь
async function offerDiscord(code) {
    await Promise.all([catalogReady, authReady]);     // первая страница при открытии закрывает все окна
    const sheet = openSheet({
        title: 'Подключить Discord',
        html: `<p>Друзья в Discord увидят, какой трек у тебя играет и на какой он секунде.</p>
            <p class="ui-note">Нажимай, только если ты сам сейчас запустил программу «Fartify для Discord».</p>
            <button type="button" class="ui-btn ui-btn-main">Подключить</button>`,
        onClose: () => { if (new URLSearchParams(window.location.search).has('discord')) safeReplaceState(BASE_PATH); },
    });
    sheet.querySelector('.ui-btn').addEventListener('click', async () => {
        sheet.close();
        await saveDiscordCode(code);
        openDiscordLink(code);
        discordChanged();
        toast(accountUserId ? 'Готово! Включи любой трек' : 'Готово! Войди в аккаунт, и музыка с телефона тоже будет видна');
    });
}

// ---------- Раздел в кабинете ----------
function mountDiscord(box) {
    const draw = () => {
        if (!box.isConnected) { clearInterval(timer); document.removeEventListener('fartify:discord', draw); return; }
        const online = discordLink?.helper && Date.now() - discordLink.helper.at < 50000;
        const onPhone = isPhone() || /Android|iPhone|iPad/.test(navigator.userAgent);
        box.innerHTML = readDiscordCode() ? `
            <p><b class="discord-dot ${online && discordLink.helper.discord ? 'is-on' : ''}">${!online ? 'Программа сейчас не запущена' : discordLink.helper.discord ? 'Подключено' : 'Программа запущена, но Discord закрыт'}</b></p>
            <p class="ui-note">${online && discordLink.helper.discord ? 'Включи трек, и он появится в твоём профиле Discord.' : 'Трек виден, пока на компьютере запущены Discord и «Fartify для Discord». Слушать можно хоть с телефона.'}</p>
            <div class="ui-row">${onPhone ? '' : `<a class="ui-btn" href="${DISCORD_APP_URL}" data-no-router="1">Скачать программу ещё раз</a>`}<button type="button" class="ui-btn" data-discord="off">Отключить</button></div>` : `
            <p>Друзья увидят, какой трек у тебя играет и на какой он секунде, как со Spotify.</p>
            <ol class="discord-steps"><li>Скачай маленькую программу для Windows и запусти её.</li><li>Откроется Fartify, нажми там «Подключить».</li></ol>
            ${onPhone ? '<p class="ui-note">Программа ставится на компьютер. Зайди сюда с него, а слушать потом можно и с телефона.</p>'
                : `<div class="ui-row"><a class="ui-btn ui-btn-main" href="${DISCORD_APP_URL}" data-no-router="1">Скачать для Windows</a></div>
            <p class="ui-note">Windows может написать, что издатель неизвестен: у программы нет платной подписи. Нажми «Подробнее», потом «Выполнить в любом случае».</p>`}`;
        box.querySelector('[data-discord="off"]')?.addEventListener('click', disconnectDiscord);
    };
    const timer = setInterval(() => { if (!document.hidden) pingDiscordHelper(); draw(); }, 20000);
    document.addEventListener('fartify:discord', draw);
    draw();
    pingDiscordHelper();
}
