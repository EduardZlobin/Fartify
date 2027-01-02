// ============================================================
// js/recommendations.js — строка «Вам понравится» вверху главной
//
// Вкус считаем по секундам, а не по числу прослушиваний: plays.js шлёт
// «новое прослушивание» каждые 30 секунд, поэтому plays в базе завышен.
// Вошедшим берём историю из user_track_stats, гостям — из этого браузера.
// ============================================================

const REC_COUNT = 14;
const REC_HALF_LIFE_DAYS = 60;     // за столько дней прослушивание теряет половину веса
const REC_STATS_TIMEOUT_MS = 4000;
const REC_DAY_MS = 24 * 60 * 60 * 1000;

let recTracks = [];
let recTitle = '';
let recUserId;                     // для кого собрана строка (null — гость)
let recRenderToken = 0;

// ---------- История: [{ file, seconds, last }] ----------
async function loadServerListening(userId) {
    const query = window.supabaseClient
        .from('user_track_stats')
        .select('file, seconds_listened, last_played_at')
        .eq('user_id', userId)
        .order('last_played_at', { ascending: false });
    const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error('база не ответила')), REC_STATS_TIMEOUT_MS));
    const { data, error } = await Promise.race([query, timeout]);
    if (error) throw error;

    // в таблице по строке на месяц, складываем
    const byFile = new Map();
    (data || []).forEach(row => {
        const item = byFile.get(row.file) || { file: row.file, seconds: 0, last: 0 };
        item.seconds += Number(row.seconds_listened) || 0;
        item.last = Math.max(item.last, Date.parse(row.last_played_at) || 0);
        byFile.set(row.file, item);
    });
    return [...byFile.values()];
}

function loadLocalListening() {
    return Object.entries(getPersonalStats()).map(([file, s]) => {
        const info = findTrackDataByFile(file);
        const duration = parseDurationToSeconds(info && info.duration) || 120;
        // у гостей секунды не пишутся, есть только честный счётчик включений
        return {
            file,
            seconds: Math.max(Number(s.secondsListened) || 0, (Number(s.plays) || 0) * duration * 0.6),
            last: Number(s.lastPlayedAt) || 0
        };
    });
}

async function loadListening(userId) {
    if (userId) {
        try {
            return await loadServerListening(userId);
        } catch (e) {
            console.warn('[recommendations] история из базы не загрузилась:', e);
        }
    }
    return loadLocalListening();
}

// ---------- Подбор ----------
// Чистая функция: каталог, история, избранное и плейлисты на входе, список треков на выходе.
function pickRecommendations({ catalog, listening, favoriteFiles, dislikedFiles = new Set(), playlists, count, now }) {
    const byFile = new Map(catalog.map(t => [t.file, t]));
    const heard = new Map();       // file → { liked, last, skipped }

    listening.forEach(({ file, seconds, last }) => {
        const track = byFile.get(file);
        if (!track) return;
        const full = seconds / (parseDurationToSeconds(track.duration) || 120);
        const skipped = full < 0.3;
        const age = Math.max(0, now - last) / REC_DAY_MS;
        heard.set(file, {
            last,
            skipped,
            liked: skipped ? 0 : Math.log2(1 + full) * Math.pow(0.5, age / REC_HALF_LIFE_DAYS)
        });
    });
    favoriteFiles.forEach(file => {
        if (!byFile.has(file)) return;
        const item = heard.get(file) || { last: 0, liked: 0 };
        heard.set(file, { ...item, skipped: false, liked: item.liked + 2 });
    });

    // «Не нравится» тянет вниз и сам трек, и всё похожее
    dislikedFiles.forEach(file => { if (byFile.has(file)) heard.set(file, { last: 0, skipped: true, liked: -1.5 }); });

    const personal = [...heard.values()].some(h => h.liked > 0);

    // Вес группы (артист, релиз, плейлист) от 0 до 1. Делим на корень из размера,
    // чтобы артист с сотней треков не выигрывал только за счёт количества.
    const groupWeights = (groups) => {
        const weights = new Map();
        groups.forEach((files, key) => {
            let sum = 0;
            files.forEach(f => { sum += heard.get(f)?.liked || 0; });
            weights.set(key, sum / Math.sqrt(files.size));
        });
        const max = Math.max(0, ...weights.values());
        if (max > 0) weights.forEach((w, key) => weights.set(key, w / max));
        return weights;
    };
    const addTo = (map, key, file) => {
        if (!map.has(key)) map.set(key, new Set());
        map.get(key).add(file);
    };

    const artistFiles = new Map(), albumFiles = new Map(), playlistFiles = new Map();
    catalog.forEach(t => {
        t.artists.forEach(a => addTo(artistFiles, a, t.file));
        addTo(albumFiles, t.albumKey, t.file);
    });
    playlists.forEach((files, i) => files.forEach(f => { if (byFile.has(f)) addTo(playlistFiles, i, f); }));

    const artistW = groupWeights(artistFiles);
    const albumW = groupWeights(albumFiles);
    const playlistW = groupWeights(playlistFiles);
    const playlistOf = new Map();
    playlistFiles.forEach((files, i) => files.forEach(f => {
        playlistOf.set(f, Math.max(playlistOf.get(f) || 0, playlistW.get(i)));
    }));

    const maxLiked = Math.max(1, ...[...heard.values()].map(h => h.liked));
    const maxPop = Math.max(1, ...catalog.map(t => t.popularity));
    const day = Math.floor(now / REC_DAY_MS);

    const scored = catalog.filter(t => !dislikedFiles.has(t.file)).map(t => {
        const popularity = Math.log1p(t.popularity) / Math.log1p(maxPop);
        if (!personal) return { t, score: popularity };

        const h = heard.get(t.file);
        let score = Math.max(...t.artists.map(a => artistW.get(a)))
            + 0.8 * (playlistOf.get(t.file) || 0)
            + 0.4 * albumW.get(t.albumKey)
            + 0.15 * popularity
            + 0.15 * recDailyNoise(t.file, day);

        if (!h) score += 0.35;                               // ещё не слышал
        else {
            score += 0.35 * h.liked / maxLiked;
            const age = (now - h.last) / REC_DAY_MS;
            if (age < 2) score -= 0.6;                       // только что играло
            else if (age < 14) score -= 0.2;
            if (h.skipped) score -= 0.5;                     // включил и бросил
        }
        return { t, score };
    });

    // Набираем по одному и каждый раз немного штрафуем уже взятых артистов и релизы
    const result = [];
    const usedArtists = new Map(), usedAlbums = new Map();
    while (result.length < count && scored.length) {
        let best = 0, bestScore = -Infinity;
        scored.forEach(({ t, score }, i) => {
            const s = score
                - 0.12 * (usedArtists.get(t.artist) || 0)
                - 0.2 * (usedAlbums.get(t.albumKey) || 0);
            if (s > bestScore) { bestScore = s; best = i; }
        });
        const { t } = scored.splice(best, 1)[0];
        usedArtists.set(t.artist, (usedArtists.get(t.artist) || 0) + 1);
        usedAlbums.set(t.albumKey, (usedAlbums.get(t.albumKey) || 0) + 1);
        result.push(t);
    }
    return { personal, tracks: result };
}

// Число от 0 до 1, одинаковое весь день: подборка чуть меняется каждый день, а не при каждом обновлении
function recDailyNoise(file, day) {
    let h = 2166136261 ^ day;
    for (let i = 0; i < file.length; i++) h = Math.imul(h ^ file.charCodeAt(i), 16777619);
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function buildRecCatalog() {
    const catalog = new Map();
    allAlbums.forEach(album => (album.tracks || []).forEach(track => {
        if (!track.file || catalog.has(track.file) || isBlocked(track.file)) return;
        catalog.set(track.file, {
            file: track.file,
            title: track.title,
            artist: album.artist,
            artists: getTrackArtists(track.file, album.artist),
            cover: resolveTrackCover(track, album),
            albumTitle: album.title,
            albumKey: album.artist + '||' + album.title,
            duration: track.duration || '',
            plays: track.plays || '',
            popularity: recPopularity(track)
        });
    }));
    return [...catalog.values()];
}

// В data.json прослушивания нарисованные, поэтому при живой статистике берём только её
function recPopularity(track) {
    const live = __playCounts && Object.keys(__playCounts).length > 0;
    return live ? (__playCounts[track.file] || 0) : parsePlaysVal(track.plays);
}

// ---------- Отрисовка ----------
// Можно вызывать повторно, например когда из базы догрузились новые релизы
async function renderRecommendations() {
    const section = document.getElementById('rec-section');
    const grid = document.getElementById('rec-grid');
    if (!section || !grid) return;

    const token = ++recRenderToken;
    await authReady;
    if (token !== recRenderToken) return;
    const userId = currentUser ? currentUser.id : null;
    recUserId = userId;
    const listening = await loadListening(userId);
    if (token !== recRenderToken) return;            // пока ждали, вошли или вышли

    const { personal, tracks } = pickRecommendations({
        catalog: buildRecCatalog(),
        listening,
        favoriteFiles: favorites.map(f => f.file),
        dislikedFiles: dislikes,
        playlists: customPlaylists.map(p => p.tracks.map(t => t.file)),
        count: REC_COUNT,
        now: Date.now()
    });

    // Повторный вызов с тем же результатом не трогает карточки на экране
    const sameCards = !grid.hasAttribute('aria-busy')
        && tracks.map(t => t.file + t.cover).join() === recTracks.map(t => t.file + t.cover).join();

    recTracks = tracks;
    recTitle = personal ? 'Вам понравится' : 'Популярное на Fartify';
    section.classList.toggle('hidden', tracks.length === 0);
    section.querySelector('.rec-title').textContent = recTitle;
    section.querySelector('.rec-note').textContent = personal
        ? 'Подобрано по тому, что вы слушаете'
        : 'Послушайте несколько треков, и здесь появится подборка под вас';

    if (sameCards) return;
    grid.innerHTML = '';
    tracks.forEach((track, index) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'album-card rec-card';
        card.dataset.file = track.file;
        card.innerHTML = `
            <img src="${escapeHtml(resolveCoverUrl(track.cover))}" alt="" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='photo/placeholder.jpg'">
            <span class="album-play-btn">${getPlaySvg(20)}</span>
            <span class="title">${escapeHtml(track.title)}</span>
            <span class="artist">${escapeHtml(track.artists.join(', '))}</span>
        `;
        card.addEventListener('click', () => playRecommendation(index));
        grid.appendChild(card);
    });
    grid.removeAttribute('aria-busy');
    updateRecPlayState();
}

function playRecommendation(index) {
    const track = recTracks[index];
    if (!track) return;
    if (currentTrackMeta && currentTrackMeta.file === track.file) {
        if (audio.paused) audio.play();
        else audio.pause();
        return;
    }
    clearManualContext();
    stopGlobalShuffle();
    currentAlbum = {
        artist: track.artist,
        cover: track.cover,
        title: recTitle,
        tracks: recTracks,
        isPlaylist: true,
        playlistTitle: recTitle
    };
    playTrackByIndex(index);
}

function updateRecPlayState() {
    const isPlaying = !audio.paused && !!audio.src;
    document.querySelectorAll('.rec-card').forEach(card => {
        const isCurrent = !!currentTrackMeta && currentTrackMeta.file === card.dataset.file;
        const btn = card.querySelector('.album-play-btn');
        btn.innerHTML = isCurrent && isPlaying ? getPauseSvg(20) : getPlaySvg(20);
        btn.classList.toggle('is-playing-state', isCurrent);
        card.classList.toggle('is-playing', isCurrent);
    });
}

// Вход и выход меняют историю. Повторные события того же пользователя пропускаем.
function refreshRecommendationsForUser() {
    if (recUserId === undefined) return;             // первая отрисовка ещё впереди
    if ((currentUser ? currentUser.id : null) !== recUserId) renderRecommendations();
}
