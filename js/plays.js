/* =========================================================
   plays.js — учёт прослушиваний Fartify (Supabase)
   - Анти-накрутка: убывающая отдача по дневному лимиту
   - Только 1 активная вкладка (Web Locks)
   - Динамический порог: аноним=10с, админ=0.7с, юзер=30с
   - Личная статистика: с разбивкой по месяцам
   ========================================================= */

const PERSONAL_STORAGE_KEY = 'fartify_personal_stats_v1';
const LISTENER_ID_KEY      = 'fartify_listener_id';
const FLUSH_INTERVAL_MS    = 30_000;
const MAX_TICK_DELTA       = 3;

let currentPlayThreshold = 30;

// ─── ID слушателя ─────────────────────────────────────────
function getAnonListenerId() {
    let id = localStorage.getItem(LISTENER_ID_KEY);
    if (!id) {
        id = (crypto.randomUUID && crypto.randomUUID()) 
            || ('anon_' + Math.random().toString(36).slice(2) + '_' + Date.now());
        localStorage.setItem(LISTENER_ID_KEY, id);
    }
    return id;
}

async function getListenerId() {
    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (user && user.id) return user.id;
    } catch (e) {}
    return getAnonListenerId();
}

// ─── Ключ текущего месяца "YYYY-MM" (по Москве) ──────────
function getCurrentMonthKey() {
    const now = new Date();
    // Пересчёт по Москве (UTC+3). Если нужна другая зона — подстрой.
    const moscowMs = now.getTime() + (3 * 60 * 60 * 1000);
    const moscow = new Date(moscowMs);
    const y = moscow.getUTCFullYear();
    const m = String(moscow.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
}

// ─── Состояние текущей сессии ─────────────────────────────
const playsTracker = {
    file: null,
    artist: null,
    title: null,
    listenedSeconds: 0,
    lastCurrentTime: null,
    playCounted: false,
    lastFlushAt: 0,
    isLeader: false,
};

// ─── Динамический порог ───────────────────────────────────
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

// ─── Web Locks ────────────────────────────────────────────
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

// ─── Старт новой сессии ───────────────────────────────────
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
    playsTracker.lastFlushAt = performance.now();
}

// ─── Тик ──────────────────────────────────────────────────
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

    if (!playsTracker.playCounted && playsTracker.listenedSeconds >= currentPlayThreshold) {
        playsTracker.playCounted = true;
        incrementPersonalPlay(playsTracker.file);
    }

    if (performance.now() - playsTracker.lastFlushAt >= FLUSH_INTERVAL_MS) {
        flushPlaySession(false);
    }
}

// ─── Отправка в БД ───────────────────────────────────────
async function flushPlaySession(useBeacon = false) {
    if (!playsTracker.file) return;
    const seconds = playsTracker.listenedSeconds;
    if (seconds < 1) { playsTracker.lastFlushAt = performance.now(); return; }
    if (!playsTracker.isLeader) { playsTracker.listenedSeconds = 0; return; }

    const listenerId = await getListenerId();

    const payload = {
        p_file: playsTracker.file,
        p_seconds: Math.round(seconds),
        p_is_new_play: playsTracker.playCounted,
        p_listener_id: listenerId,
    };

    addPersonalTime(playsTracker.file, seconds);

    try {
        const session = (await window.supabaseClient.auth.getSession()).data.session;
        const token = session ? session.access_token : SUPABASE_ANON_KEY;

        if (useBeacon || document.visibilityState === 'hidden') {
            fetch(`${SUPABASE_URL}/rest/v1/rpc/report_track_play`, {
                method: 'POST',
                headers: {
                    'apikey': SUPABASE_ANON_KEY,
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify(payload),
                keepalive: true,
            }).catch(err => console.warn('[plays] beacon error:', err));

            if (session) {
                fetch(`${SUPABASE_URL}/rest/v1/rpc/report_user_play`, {
                    method: 'POST',
                    headers: {
                        'apikey': SUPABASE_ANON_KEY,
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({
                        p_file: playsTracker.file,
                        p_seconds: Math.round(seconds),
                        p_is_new_play: playsTracker.playCounted,
                    }),
                    keepalive: true,
                }).catch(() => {});
            }
        } else {
            await window.supabaseClient.rpc('report_track_play', payload);
            if (session) {
                await window.supabaseClient.rpc('report_user_play', {
                    p_file: playsTracker.file,
                    p_seconds: Math.round(seconds),
                    p_is_new_play: playsTracker.playCounted,
                });
            }
        }
    } catch (err) {
        console.warn('[plays] flush error:', err);
    }

    playsTracker.listenedSeconds = 0;
    playsTracker.lastFlushAt = performance.now();
}

// ─── Завершение сессии ───────────────────────────────────
function endPlayTracking(useBeacon = false) {
    flushPlaySession(useBeacon);
    releasePlayLeader();
    playsTracker.file = null;
    playsTracker.listenedSeconds = 0;
    playsTracker.lastCurrentTime = null;
    playsTracker.playCounted = false;
}

// ─── Личная статистика (localStorage, с месяцами) ────────
function getPersonalStats() {
    try { return JSON.parse(localStorage.getItem(PERSONAL_STORAGE_KEY)) || {}; }
    catch { return {}; }
}

function savePersonalStats(stats) {
    try { localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(stats)); }
    catch (err) { console.warn('[plays] localStorage save failed:', err); }
}

function incrementPersonalPlay(file) {
    if (!file) return;
    const stats = getPersonalStats();
    const monthKey = getCurrentMonthKey();

    if (!stats[file]) {
        stats[file] = { plays: 0, secondsListened: 0, lastPlayedAt: 0, months: {} };
    }
    if (!stats[file].months) stats[file].months = {};

    // Общий счётчик
    stats[file].plays = (stats[file].plays || 0) + 1;
    stats[file].lastPlayedAt = Date.now();

    // Месячный счётчик
    if (!stats[file].months[monthKey]) {
        stats[file].months[monthKey] = { plays: 0, secondsListened: 0 };
    }
    stats[file].months[monthKey].plays += 1;

    savePersonalStats(stats);
}

function addPersonalTime(file, seconds) {
    if (!file || seconds <= 0) return;
    const stats = getPersonalStats();
    const monthKey = getCurrentMonthKey();
    const roundedSeconds = Math.round(seconds);

    if (!stats[file]) {
        stats[file] = { plays: 0, secondsListened: 0, lastPlayedAt: 0, months: {} };
    }
    if (!stats[file].months) stats[file].months = {};

    // Общий счётчик
    stats[file].secondsListened = (stats[file].secondsListened || 0) + roundedSeconds;

    // Месячный
    if (!stats[file].months[monthKey]) {
        stats[file].months[monthKey] = { plays: 0, secondsListened: 0 };
    }
    stats[file].months[monthKey].secondsListened += roundedSeconds;

    savePersonalStats(stats);
}

// ─── Хелперы для будущего «Итогов года» ──────────────────
// 1. Сколько секунд юзер слушал за конкретный месяц
function getPersonalSecondsForMonth(year, month) {
    const stats = getPersonalStats();
    const key = `${year}-${String(month).padStart(2, '0')}`;
    let total = 0;
    Object.values(stats).forEach(track => {
        if (track.months && track.months[key]) {
            total += track.months[key].secondsListened || 0;
        }
    });
    return total;
}

// 2. Итоги за весь год: топ-10 треков, топ-5 артистов, общее время
function getPersonalYearReview(year) {
    const stats = getPersonalStats();
    const prefix = `${year}-`;

    const trackAgg = {};
    Object.entries(stats).forEach(([file, data]) => {
        if (!data.months) return;
        Object.entries(data.months).forEach(([monthKey, mData]) => {
            if (!monthKey.startsWith(prefix)) return;
            if (!trackAgg[file]) trackAgg[file] = { file, plays: 0, seconds: 0 };
            trackAgg[file].plays += mData.plays || 0;
            trackAgg[file].seconds += mData.secondsListened || 0;
        });
    });

    const topTracks = Object.values(trackAgg)
        .sort((a, b) => b.seconds - a.seconds)
        .slice(0, 10);

    const totalSeconds = Object.values(trackAgg).reduce((s, t) => s + t.seconds, 0);
    const totalPlays = Object.values(trackAgg).reduce((s, t) => s + t.plays, 0);

    // Месяц с максимумом прослушивания
    const monthlyTotals = {};
    Object.entries(stats).forEach(([file, data]) => {
        if (!data.months) return;
        Object.entries(data.months).forEach(([monthKey, mData]) => {
            if (!monthKey.startsWith(prefix)) return;
            monthlyTotals[monthKey] = (monthlyTotals[monthKey] || 0) + (mData.secondsListened || 0);
        });
    });
    const topMonthEntry = Object.entries(monthlyTotals).sort((a, b) => b[1] - a[1])[0];

    return {
        year,
        totalSeconds,
        totalPlays,
        topTracks,
        topMonth: topMonthEntry ? { month: topMonthEntry[0], seconds: topMonthEntry[1] } : null,
        monthlyTotals,
    };
}

// ─── Чтение общей статистики (без изменений) ─────────────
let __playCounts = null;
async function loadPlayCounts() {
    try {
        const { data, error } = await window.supabaseClient.rpc('get_track_plays');
        if (error) throw error;
        __playCounts = {};
        (data || []).forEach(row => {
            __playCounts[row.file] = Number(row.total_seconds) || 0;
        });
    } catch (err) {
        console.warn('[plays] failed to load counts:', err);
        __playCounts = {};
    }
    patchPlayCounts();
}
function patchPlayCounts() {
    if (!__playCounts) return;
    const patch = (tracks) => {
        if (!Array.isArray(tracks)) return;
        tracks.forEach(t => {
            if (!t || !t.file) return;
            if (__playCounts[t.file] !== undefined) t.plays = String(__playCounts[t.file]);
        });
    };
    if (typeof allAlbums !== 'undefined') allAlbums.forEach(a => patch(a.tracks || []));
    if (typeof autoPlaylists !== 'undefined') autoPlaylists.forEach(p => patch(p.tracks || []));
}
function getPlayCount(track) {
    if (!track) return 0;
    if (__playCounts && __playCounts[track.file] !== undefined) return __playCounts[track.file];
    return Number(track.plays) || 0;
}

// Экспорт
window.getPersonalStats = getPersonalStats;
window.getPlayCount = getPlayCount;
window.loadPlayCounts = loadPlayCounts;
window.getPlayTrackingState = () => ({ ...playsTracker });
window.getPersonalSecondsForMonth = getPersonalSecondsForMonth;
window.getPersonalYearReview = getPersonalYearReview;

document.addEventListener('DOMContentLoaded', () => {
    setTimeout(updatePlayThreshold, 1000);
});