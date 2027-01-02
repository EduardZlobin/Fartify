// ============================================================
// js/account.js — то, что живёт в аккаунте, а не в браузере:
// избранное, «не нравится», настройка «показывать друзьям, что играет»
// ============================================================

const MARKS_OWNER_KEY = 'fartify_marks_owner';       // чьи лайки лежат в этом браузере
const MARKS_PENDING_KEY = 'fartify_marks_pending';   // не отправленное без интернета: { файл: 'like' | 'dislike' | null }
const DISLIKES_KEY = 'fartify_dislikes';

let dislikes = new Set();
let accountUserId = null;
let shareListening = false;

function readJson(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; }
}
function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

function initAccount() {
    const saved = readJson(DISLIKES_KEY, []);
    dislikes = new Set(Array.isArray(saved) ? saved : []);
    window.addEventListener('online', flushMarks);
    document.addEventListener('fartify:track', reportNowPlaying);
    audio.addEventListener('play', reportNowPlaying);
    setInterval(reportNowPlaying, 60000);
}

// Вызывает updateAuthUI() при каждом изменении входа. Сами запросы — уже после него:
// внутри события входа supabase их не выполняет
function accountMaybeChanged() {
    const id = currentUser && currentProfile ? currentUser.id : null;
    if (id === accountUserId) return;
    accountUserId = id;
    setTimeout(() => {
        document.dispatchEvent(new CustomEvent('fartify:account', { detail: id }));
        if (id) { syncMarks(); loadUserSettings(); }
        else shareListening = false;
    }, 0);
}

// ---------- Лайки и «не нравится» ----------
function setMark(file, kind) {
    if (!accountUserId) return;
    const pending = readJson(MARKS_PENDING_KEY, {});
    pending[file] = kind;
    writeJson(MARKS_PENDING_KEY, pending);
    flushMarks();
}

let marksFlushing = null;
function flushMarks() {
    marksFlushing = (marksFlushing || Promise.resolve()).then(async () => {
        const userId = accountUserId;
        if (!userId || localStorage.getItem(MARKS_OWNER_KEY) !== userId) return;
        const pending = readJson(MARKS_PENDING_KEY, {});
        for (const [file, kind] of Object.entries(pending)) {
            const table = window.supabaseClient.from('track_marks');
            const { error } = kind
                ? await table.upsert({ user_id: userId, file, kind })
                : await table.delete().eq('user_id', userId).eq('file', file);
            if (error) { console.warn('[account] отметка не сохранилась:', error.message); return; }
            const now = readJson(MARKS_PENDING_KEY, {});
            if (now[file] === kind) { delete now[file]; writeJson(MARKS_PENDING_KEY, now); }
        }
    }).catch(e => console.warn('[account]', e));
    return marksFlushing;
}

async function syncMarks() {
    const userId = accountUserId;
    await catalogReady;                      // названия и обложки берём из каталога
    try {
        const owner = localStorage.getItem(MARKS_OWNER_KEY);
        if (owner !== userId) {
            // Лайки, поставленные без входа, забираем в аккаунт. Чужие — нет
            const pending = {};
            if (!owner) {
                [...dislikes].forEach(f => { pending[f] = 'dislike'; });
                favorites.forEach(f => { pending[f.file] = 'like'; });
            }
            const { data, error } = await window.supabaseClient.from('track_marks').select('file').eq('user_id', userId);
            if (error) throw error;
            data.forEach(row => { delete pending[row.file]; });
            writeJson(MARKS_PENDING_KEY, pending);
            localStorage.setItem(MARKS_OWNER_KEY, userId);
        }
        await flushMarks();

        const { data, error } = await window.supabaseClient.from('track_marks')
            .select('file, kind, created_at').eq('user_id', userId).order('created_at');
        if (error) throw error;
        if (accountUserId !== userId) return;

        const pending = readJson(MARKS_PENDING_KEY, {});
        const rows = data.filter(r => !(r.file in pending));
        Object.entries(pending).forEach(([file, kind]) => kind && rows.push({ file, kind, created_at: new Date().toISOString() }));
        const before = new Map(favorites.map(f => [f.file, f]));
        favorites = rows.filter(r => r.kind === 'like').map(r => {
            const known = before.get(r.file) || findTrackDataByFile(r.file);
            return known && { ...known, dateAdded: known.dateAdded || formatDateAdded(r.created_at) };
        }).filter(Boolean);
        dislikes = new Set(rows.filter(r => r.kind === 'dislike').map(r => r.file));
        saveFavorites();
        writeJson(DISLIKES_KEY, [...dislikes]);
        refreshMarksOnScreen();
        if (rows.some(r => r.kind === 'dislike')) renderRecommendations();
    } catch (e) { console.warn('[account] избранное не загрузилось:', e); }
}

function formatDateAdded(date) {
    return new Date(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function refreshMarksOnScreen() {
    buildPlaylists();
    refreshProfileFavorites();
    document.querySelectorAll('.favorite-btn[data-file]').forEach(btn =>
        btn.classList.toggle('active', isFavorite({ file: btn.dataset.file })));
    if (currentTrackMeta) {
        const fav = isFavorite(currentTrackMeta);
        playerFavBtn.classList.toggle('active', fav);
        updatePlayerHeartFill(fav);
        updateLyricsNowPlaying(currentTrackMeta);
    }
    document.dispatchEvent(new CustomEvent('fartify:marks'));
}

// Вышел из аккаунта сам: лайки остаются в аккаунте, из браузера убираем
function forgetMarks() {
    if (Object.keys(readJson(MARKS_PENDING_KEY, {})).length) return; // ещё не отправились, не теряем
    if (!localStorage.getItem(MARKS_OWNER_KEY)) return;
    localStorage.removeItem(MARKS_OWNER_KEY);
    favorites = [];
    dislikes = new Set();
    saveFavorites();
    writeJson(DISLIKES_KEY, []);
    refreshMarksOnScreen();
}

function isDisliked(file) { return dislikes.has(file); }

function toggleDislike(file) {
    if (!file) return;
    const on = !dislikes.has(file);
    if (on) {
        dislikes.add(file);
        if (isFavorite({ file })) {
            favorites = favorites.filter(f => f.file !== file);
            saveFavorites();
        }
    } else dislikes.delete(file);
    writeJson(DISLIKES_KEY, [...dislikes]);
    setMark(file, on ? 'dislike' : null);
    refreshMarksOnScreen();
    renderRecommendations();
    toast(on ? 'Понял, такого в рекомендациях будет меньше' : 'Отметка снята');
    // В потоке и рекомендациях сразу включаем другое
    if (on && currentTrackMeta?.file === file && !audio.paused && (isGlobalShuffle || currentAlbum?.playlistTitle === recTitle)) nextTrack();
}

// ---------- «Сейчас слушает» ----------
async function loadUserSettings() {
    const userId = accountUserId;
    const { data } = await window.supabaseClient.from('user_settings').select('share_listening').eq('user_id', userId).maybeSingle();
    if (accountUserId !== userId) return;
    shareListening = !!data?.share_listening;
    reportNowPlaying();
}

async function setShareListening(on) {
    const { error } = await window.supabaseClient.from('user_settings').upsert({ user_id: accountUserId, share_listening: on });
    if (error) { toast(dbErrorText(error)); return false; }
    shareListening = on;
    if (on) reportNowPlaying();
    else await window.supabaseClient.from('now_playing').delete().eq('user_id', accountUserId);
    return true;
}

let nowPlayingSent = { file: '', at: 0 };
function reportNowPlaying() {
    const file = currentTrackMeta?.file;
    if (!shareListening || !accountUserId || !file || audio.paused) return;
    if (nowPlayingSent.file === file && Date.now() - nowPlayingSent.at < 50000) return;
    nowPlayingSent = { file, at: Date.now() };
    window.supabaseClient.from('now_playing')
        .upsert({ user_id: accountUserId, file, updated_at: new Date().toISOString() })
        .then(({ error }) => { if (error) console.warn('[account] now playing:', error.message); });
}
