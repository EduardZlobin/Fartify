/* =========================================================
   plays.js — учёт прослушиваний Fartify (Supabase)
   - Общая статистика: секунды → public.track_plays (через RPC)
   - Личная статистика: public.user_track_stats (через RPC)
   - Плюс кэш в localStorage (на случай оффлайна)
   ========================================================= */

const PERSONAL_STORAGE_KEY = 'fartify_personal_stats_v1';
const PLAY_THRESHOLD       = 30;            // сек до зачёта 1 личного прослушивания
const FLUSH_INTERVAL_MS    = 30_000;        // как часто пушим в Supabase
const MAX_TICK_DELTA       = 3;             // защита от seek-прыжков

// ─── Состояние текущей сессии ─────────────────────────────
const playsTracker = {
    file: null,
    artist: null,
    title: null,
    listenedSeconds: 0,
    lastCurrentTime: null,
    playCounted: false,
    lastFlushAt: 0,
};

// ─── Старт новой сессии ───────────────────────────────────
function startPlayTracking(file, meta = {}) {
    if (!file) return;
    flushPlaySession(false);

    playsTracker.file = file;
    playsTracker.artist = meta.artist || '';
    playsTracker.title = meta.title || '';
    playsTracker.listenedSeconds = 0;
    playsTracker.lastCurrentTime = (typeof audio !== 'undefined' && audio && !isNaN(audio.currentTime))
        ? audio.currentTime
        : null;
    playsTracker.playCounted = false;
    playsTracker.lastFlushAt = performance.now();
}

// ─── Тик (раз в секунду) ─────────────────────────────────
function tickPlayTracking() {
    if (!playsTracker.file) return;
    if (typeof audio === 'undefined' || !audio) return;

    if (audio.paused || audio.ended) {
        playsTracker.lastCurrentTime = audio.currentTime;
        return;
    }

    const currentTime = audio.currentTime;
    const lastTime = playsTracker.lastCurrentTime;

    if (lastTime === null) {
        playsTracker.lastCurrentTime = currentTime;
        return;
    }

    const delta = currentTime - lastTime;
    if (delta > 0 && delta < MAX_TICK_DELTA) {
        playsTracker.listenedSeconds += delta;
    }

    playsTracker.lastCurrentTime = currentTime;

    if (!playsTracker.playCounted && playsTracker.listenedSeconds >= PLAY_THRESHOLD) {
        playsTracker.playCounted = true;
        incrementPersonalPlay(playsTracker.file);
    }

    if (performance.now() - playsTracker.lastFlushAt >= FLUSH_INTERVAL_MS) {
        flushPlaySession(false);
    }
}

// ─── Отправка накопленного в Supabase ─────────────────────
async function flushPlaySession(useBeacon = false) {
    if (!playsTracker.file) return;
    const seconds = playsTracker.listenedSeconds;

    if (seconds < 1) {
        playsTracker.lastFlushAt = performance.now();
        return;
    }

    const payload = {
        p_file: playsTracker.file,
        p_seconds: Math.round(seconds),
        p_is_new_play: playsTracker.playCounted,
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
            }).catch(err => console.warn('[plays] track_play beacon error:', err));

            if (session) {
                fetch(`${SUPABASE_URL}/rest/v1/rpc/report_user_play`, {
                    method: 'POST',
                    headers: {
                        'apikey': SUPABASE_ANON_KEY,
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(payload),
                    keepalive: true,
                }).catch(() => {});
            }
        } else {
            await window.supabaseClient.rpc('report_track_play', payload);
            if (session) {
                await window.supabaseClient.rpc('report_user_play', payload);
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
    playsTracker.file = null;
    playsTracker.listenedSeconds = 0;
    playsTracker.lastCurrentTime = null;
    playsTracker.playCounted = false;
}

// ─── Личная статистика (локальный кэш) ───────────────────
function getPersonalStats() {
    try {
        return JSON.parse(localStorage.getItem(PERSONAL_STORAGE_KEY)) || {};
    } catch { return {}; }
}

function savePersonalStats(stats) {
    try {
        localStorage.setItem(PERSONAL_STORAGE_KEY, JSON.stringify(stats));
    } catch (err) {
        console.warn('[plays] localStorage save failed:', err);
    }
}

function incrementPersonalPlay(file) {
    if (!file) return;
    const stats = getPersonalStats();
    if (!stats[file]) stats[file] = { plays: 0, secondsListened: 0, lastPlayedAt: 0 };
    stats[file].plays += 1;
    stats[file].lastPlayedAt = Date.now();
    savePersonalStats(stats);
}

function addPersonalTime(file, seconds) {
    if (!file || seconds <= 0) return;
    const stats = getPersonalStats();
    if (!stats[file]) stats[file] = { plays: 0, secondsListened: 0, lastPlayedAt: 0 };
    stats[file].secondsListened += Math.round(seconds);
    savePersonalStats(stats);
}

// ─── Общая статистика: чтение из Supabase ─────────────────
let __playCounts = null;

async function loadPlayCounts() {
    try {
        const { data, error } = await window.supabaseClient.rpc('get_track_plays');
        if (error) throw error;

        __playCounts = {};
        (data || []).forEach(row => {
            __playCounts[row.file] = Number(row.total_seconds) || 0;
        });
        console.log('[plays] counts loaded:', Object.keys(__playCounts).length, 'tracks');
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
            if (__playCounts[t.file] !== undefined) {
                // ★ ВАЖНО: пишем строку, чтобы старый код с .replace() не падал
                t.plays = String(__playCounts[t.file]);
            }
        });
    };
    if (typeof allAlbums !== 'undefined' && Array.isArray(allAlbums)) {
        allAlbums.forEach(a => patch(a.tracks || []));
    }
    if (typeof autoPlaylists !== 'undefined' && Array.isArray(autoPlaylists)) {
        autoPlaylists.forEach(pl => patch(pl.tracks || []));
    }
}

function getPlayCount(track) {
    if (!track) return 0;
    if (__playCounts && __playCounts[track.file] !== undefined) {
        return __playCounts[track.file];
    }
    return Number(track.plays) || 0;
}

// Экспорт
window.getPersonalStats = getPersonalStats;
window.getPlayCount = getPlayCount;
window.loadPlayCounts = loadPlayCounts;
window.getPlayTrackingState = () => ({ ...playsTracker });