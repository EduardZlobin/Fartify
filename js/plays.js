/* =========================================================
   plays.js — учёт прослушиваний Fartify (Supabase)
   - Отправляет данные ТОЛЬКО авторизованные пользователи
   - Только 1 активная вкладка (Web Locks)
   ========================================================= */

const PERSONAL_STORAGE_KEY = 'fartify_personal_stats_v1';
const LISTENER_ID_KEY      = 'fartify_listener_id';
const FLUSH_INTERVAL_MS    = 30_000;
const MAX_TICK_DELTA       = 3;

let currentPlayThreshold = 30;

function getCurrentMonthKey() {
    const now = new Date();
    const moscowMs = now.getTime() + (3 * 60 * 60 * 1000);
    const moscow = new Date(moscowMs);
    const y = moscow.getUTCFullYear();
    const m = String(moscow.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
}

const playsTracker = {
    file: null,
    artist: null,
    title: null,
    listenedSeconds: 0,
    lastCurrentTime: null,
    playCounted: false,   // порог прослушивания пройден
    playReported: false,  // и уже отправлен в базу
    lastFlushAt: 0,
    isLeader: false,
};

async function updatePlayThreshold() {
    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (!user) { currentPlayThreshold = 10; return; }
        const { data: profile } = await window.supabaseClient
            .from('profiles').select('role').eq('id', user.id).single();
        if (profile && profile.role === 'admin') currentPlayThreshold = 0.7;
        else currentPlayThreshold = 30;
    } catch (e) { currentPlayThreshold = 10; }
}

if (window.supabaseClient && window.supabaseClient.auth) {
    window.supabaseClient.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'INITIAL_SESSION') {
            updatePlayThreshold();
        }
    });
}

// --- Web Locks ---
let __playLockReleaser = null;
let __playLockAttemptInFlight = false;

async function tryBecomePlayLeader() {
    if (playsTracker.isLeader) return true;
    if (!navigator.locks || !navigator.locks.request) {
        playsTracker.isLeader = true;
        return true;
    }
    if (__playLockAttemptInFlight) return false;
    __playLockAttemptInFlight = true;
    try {
        let acquired = false;
        await new Promise((resolve) => {
            navigator.locks.request('fartify-play-stats', { ifAvailable: true }, async (lock) => {
                if (!lock) { resolve(); return; }
                playsTracker.isLeader = true;
                acquired = true;
                console.log('👑 [plays] Эта вкладка считает статистику');
                resolve();
                await new Promise(r => { __playLockReleaser = r; });
                playsTracker.isLeader = false;
                __playLockReleaser = null;
            }).catch(() => resolve());
        });
        return acquired;
    } finally {
        __playLockAttemptInFlight = false;
    }
}

function releasePlayLeader() {
    if (__playLockReleaser) {
        __playLockReleaser();
        __playLockReleaser = null;
    }
    playsTracker.isLeader = false;
}

// --- Основная логика ---
// Треки короче 30 секунд иначе никогда бы не засчитались
function getPlayThreshold() {
    return audio.duration > 0 ? Math.min(currentPlayThreshold, audio.duration * 0.8) : currentPlayThreshold;
}

// Трек доиграл: следующий запуск, даже того же трека, — новое прослушивание
function finishPlayTracking() {
    flushPlaySession(false);
    playsTracker.file = null;
}

function startPlayTracking(file, meta = {}) {
    if (!file) return;
    flushPlaySession(false);
    playsTracker.file = file;
    playsTracker.artist = meta.artist || '';
    playsTracker.title = meta.title || '';
    playsTracker.listenedSeconds = 0;
    playsTracker.lastCurrentTime = (typeof audio !== 'undefined' && audio && !isNaN(audio.currentTime))
        ? audio.currentTime : null;
    playsTracker.playCounted = false;
    playsTracker.playReported = false;
    playsTracker.lastFlushAt = performance.now();
}

function tickPlayTracking() {
    if (!playsTracker.file) return;
    if (typeof audio === 'undefined' || !audio) return;

    if (audio.paused || audio.ended) {
        if (playsTracker.isLeader) releasePlayLeader();
        playsTracker.lastCurrentTime = audio.currentTime;
        return;
    }

    if (!playsTracker.isLeader) {
        tryBecomePlayLeader();
        playsTracker.lastCurrentTime = audio.currentTime;
        return;
    }

    const currentTime = audio.currentTime;
    const lastTime = playsTracker.lastCurrentTime;
    if (lastTime === null) { playsTracker.lastCurrentTime = currentTime; return; }

    const delta = currentTime - lastTime;
    if (delta > 0 && delta < MAX_TICK_DELTA) {
        playsTracker.listenedSeconds += delta;
    }
    playsTracker.lastCurrentTime = currentTime;

    if (!playsTracker.playCounted && playsTracker.listenedSeconds >= getPlayThreshold()) {
        playsTracker.playCounted = true;
        incrementPersonalPlay(playsTracker.file);
    }

    if (performance.now() - playsTracker.lastFlushAt >= FLUSH_INTERVAL_MS) {
        flushPlaySession(false);
    }
}

// Секунды копит только ведущая вкладка, поэтому всё накопленное можно отправлять,
// даже если пауза уже отдала лидерство. Данные снимаем и обнуляем до первого await:
// пока ждём сессию, может включиться следующий трек.
async function flushPlaySession(useBeacon = false) {
    const file = playsTracker.file;
    const seconds = Math.round(playsTracker.listenedSeconds);
    if (!file) return;
    playsTracker.lastFlushAt = performance.now();
    if (seconds < 1) return;

    // Одно включение трека — одно прослушивание, сколько бы раз ни отправляли секунды
    const isNewPlay = playsTracker.playCounted && !playsTracker.playReported;
    if (isNewPlay) playsTracker.playReported = true;
    playsTracker.listenedSeconds = 0;

    const hidden = useBeacon || document.visibilityState === 'hidden';
    try {
        const session = (await window.supabaseClient.auth.getSession()).data.session;
        if (!session) return; // гостей в общую статистику не считаем

        addPersonalTime(file, seconds);

        const personal = { p_file: file, p_seconds: seconds, p_is_new_play: isNewPlay };
        const common = { ...personal, p_listener_id: session.user.id };

        if (hidden) {
            const send = (name, body) => fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
                method: 'POST',
                headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${session.access_token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                keepalive: true,
            }).catch(err => console.warn('[plays] beacon error:', err));
            send('report_track_play', common);
            send('report_user_play', personal);
        } else {
            await window.supabaseClient.rpc('report_track_play', common);
            await window.supabaseClient.rpc('report_user_play', personal);
        }
    } catch (err) {
        console.error('❌ [plays] Ошибка при отправке:', err);
    }
}

function endPlayTracking(useBeacon = false) {
    flushPlaySession(useBeacon);
    releasePlayLeader();
    playsTracker.file = null;
    playsTracker.listenedSeconds = 0;
    playsTracker.lastCurrentTime = null;
    playsTracker.playCounted = false;
    playsTracker.playReported = false;
}

// --- Личная статистика (для будущего) ---
function getPersonalStats() {
    try { return JSON.parse(localStorage.getItem(PERSONAL_STORAGE_KEY)) || {}; }
    catch { return {}; }
}
function savePersonalStats(stats) {
    try { localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(stats)); }
    catch (err) {}
}
function incrementPersonalPlay(file) {
    if (!file) return;
    const stats = getPersonalStats();
    const monthKey = getCurrentMonthKey();
    if (!stats[file]) stats[file] = { plays: 0, secondsListened: 0, lastPlayedAt: 0, months: {} };
    if (!stats[file].months) stats[file].months = {};
    stats[file].plays = (stats[file].plays || 0) + 1;
    stats[file].lastPlayedAt = Date.now();
    if (!stats[file].months[monthKey]) stats[file].months[monthKey] = { plays: 0, secondsListened: 0 };
    stats[file].months[monthKey].plays += 1;
    savePersonalStats(stats);
}
function addPersonalTime(file, seconds) {
    if (!file || seconds <= 0) return;
    const stats = getPersonalStats();
    const monthKey = getCurrentMonthKey();
    const roundedSeconds = Math.round(seconds);
    if (!stats[file]) stats[file] = { plays: 0, secondsListened: 0, lastPlayedAt: 0, months: {} };
    if (!stats[file].months) stats[file].months = {};
    stats[file].secondsListened = (stats[file].secondsListened || 0) + roundedSeconds;
    if (!stats[file].months[monthKey]) stats[file].months[monthKey] = { plays: 0, secondsListened: 0 };
    stats[file].months[monthKey].secondsListened += roundedSeconds;
    savePersonalStats(stats);
}

// --- Чтение общей статистики ---
let __playCounts = null;
async function fetchPlayCounts() {
    const { data, error } = await window.supabaseClient.rpc('get_track_plays');
    if (error) throw error;
    const counts = {};
    (data || []).forEach(row => {
        counts[row.file] = Number(row.total_seconds) || 0;
    });
    return counts;
}
function applyPlayCounts(counts) {
    __playCounts = counts || {};
    patchPlayCounts();
}
async function loadPlayCounts() {
    try {
        applyPlayCounts(await fetchPlayCounts());
    } catch (err) {
        console.warn('[plays] failed to load counts:', err);
        applyPlayCounts({});
    }
}
function patchPlayCounts() {
    if (!__playCounts) return;
    const live = Object.keys(__playCounts).length > 0; // тогда нарисованные числа из data.json не нужны
    const patch = (tracks) => {
        if (!Array.isArray(tracks)) return;
        tracks.forEach(t => {
            if (!t || !t.file) return;
            if (live) t.plays = String(__playCounts[t.file] || 0);
        });
    };
    if (typeof allAlbums !== 'undefined') allAlbums.forEach(a => patch(a.tracks || []));
    if (typeof autoPlaylists !== 'undefined') autoPlaylists.forEach(p => patch(p.tracks || []));
}
// В общей статистике лежат секунды, а не число прослушиваний: показываем время.
// Пока статистики нет, пусто: в data.json числа нарисованные.
function formatListenTime(seconds) {
    if (!__playCounts || Object.keys(__playCounts).length === 0) return '';
    const sec = parsePlaysVal(seconds);
    if (sec < 60) return `${sec} сек`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min} мин`;
    const rest = min % 60;
    return `${Math.floor(min / 60).toLocaleString('ru-RU')} ч${rest ? ` ${rest} мин` : ''}`;
}
function formatTrackListenTime(file) {
    return formatListenTime(__playCounts?.[file] || 0);
}
function getPlayCount(track) {
    if (!track) return 0;
    if (__playCounts && __playCounts[track.file] !== undefined) return __playCounts[track.file];
    return Number(track.plays) || 0;
}

window.getPersonalStats = getPersonalStats;
window.getPlayCount = getPlayCount;
window.loadPlayCounts = loadPlayCounts;
window.getPlayTrackingState = () => ({ ...playsTracker });

document.addEventListener('DOMContentLoaded', () => {
    setTimeout(updatePlayThreshold, 1000);
});