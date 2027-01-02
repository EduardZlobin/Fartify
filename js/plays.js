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
    playCounted: false,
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

async function flushPlaySession(useBeacon = false) {
    if (!playsTracker.file) return;
    const seconds = playsTracker.listenedSeconds;
    if (seconds < 1) { playsTracker.lastFlushAt = performance.now(); return; }
    if (!playsTracker.isLeader) { playsTracker.listenedSeconds = 0; return; }

    const session = (await window.supabaseClient.auth.getSession()).data.session;
    
    // ★ Если пользователь не залогинен — не отправляем
    if (!session) {
        console.warn("⚠️ [plays] Отмена отправки: нет сессии (пользователь не залогинен)");
        playsTracker.listenedSeconds = 0;
        playsTracker.lastFlushAt = performance.now();
        return; 
    }

    console.log(`✅ [plays] Отправляем ${Math.round(seconds)} сек. для трека ${playsTracker.file}`);

    const listenerId = session.user.id;
    const payload = {
        p_file: playsTracker.file,
        p_seconds: Math.round(seconds),
        p_is_new_play: playsTracker.playCounted,
        p_listener_id: listenerId,
    };

    addPersonalTime(playsTracker.file, seconds);

    try {
        const token = session.access_token;
        if (useBeacon || document.visibilityState === 'hidden') {
            fetch(`${SUPABASE_URL}/rest/v1/rpc/report_track_play`, {
                method: 'POST',
                headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true,
            }).catch(err => console.warn('[plays] beacon error:', err));

            fetch(`${SUPABASE_URL}/rest/v1/rpc/report_user_play`, {
                method: 'POST',
                headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ p_file: playsTracker.file, p_seconds: Math.round(seconds), p_is_new_play: playsTracker.playCounted }),
                keepalive: true,
            }).catch(() => {});
        } else {
            await window.supabaseClient.rpc('report_track_play', payload);
            await window.supabaseClient.rpc('report_user_play', {
                p_file: playsTracker.file,
                p_seconds: Math.round(seconds),
                p_is_new_play: playsTracker.playCounted,
            });
        }
    } catch (err) {
        console.error('❌ [plays] Ошибка при отправке:', err);
    }

    playsTracker.listenedSeconds = 0;
    playsTracker.lastFlushAt = performance.now();
}

function endPlayTracking(useBeacon = false) {
    flushPlaySession(useBeacon);
    releasePlayLeader();
    playsTracker.file = null;
    playsTracker.listenedSeconds = 0;
    playsTracker.lastCurrentTime = null;
    playsTracker.playCounted = false;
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

// Прослушивания по месяцам: { '2027-01': { файл: число } }. Таблица и функция — в sql/monthly-plays.sql
let __monthPlays = {};
async function fetchMonthPlays() {
    const { data, error } = await window.supabaseClient.rpc('get_monthly_plays');
    if (error) throw error;
    return data || {};
}
function applyMonthPlays(months) {
    __monthPlays = months || {};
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

// Прослушивания под названием трека: видны только на телефоне, на компьютере для них есть столбец
function trackPlaysNote(track) {
    const count = track?.chartPlays ?? ((track && __playCounts && __playCounts[track.file]) || parsePlaysVal(track && track.plays));
    return count ? `<span class="track-plays-note" title="Прослушивания">${count.toLocaleString('ru-RU')}</span>` : '';
}

window.getPersonalStats = getPersonalStats;
window.getPlayCount = getPlayCount;
window.loadPlayCounts = loadPlayCounts;
window.getPlayTrackingState = () => ({ ...playsTracker });

document.addEventListener('DOMContentLoaded', () => {
    setTimeout(updatePlayThreshold, 1000);
});