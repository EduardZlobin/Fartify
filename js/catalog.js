// ============================================================
// js/catalog.js — загрузка релизов и плейлистов, отрисовка главной
// ============================================================
//
// Сайт не ждёт базу: сначала показываем релизы из файлов сайта и то, что база
// прислала в прошлый раз (копия лежит в браузере). Когда база ответит,
// обновляем только то, что изменилось.

const DB_CACHE_KEY = 'fartify_db_cache_v1';
const DB_CACHE_MAX_CHARS = 1500000; // чтобы не занять всё хранилище браузера

let catalogFiles = null;

function loadCatalog() {
    const json = (url, fallback) => {
        const request = fetch(url).then(r => r.json());
        return fallback === undefined ? request : request.catch(() => fallback);
    };

    const dbRequest = fetchDbData(); // запрашиваем сразу, параллельно с файлами
    const cached = readDbCache();

    let userActed = false;
    ['pointerdown', 'keydown'].forEach(type =>
        document.addEventListener(type, () => { userActed = true; }, { once: true, capture: true }));

    return Promise.all([
        json('data.json'),
        json('artists.json', []),
        json('text.json', []),
        json('track-covers.json', []),
        json('critics.json', []),
        json('artist-of-year.json', null),
        json('live_text.json', {}),
        json('release-info.json', {}),
        json('custom-playlists.json', []),
        json('feats.json', {})
    ])
    .then(async ([albums, artists, textList, covers, critics, artistOfYear, live, info, playlists, feats]) => {
        catalogFiles = { albums: albums || [], textList, artistOfYear, live, info, playlists };

        artistsMap = {};
        if (Array.isArray(artists)) artists.forEach(a => { artistsMap[a.name] = a; });

        trackCovers = {};
        if (Array.isArray(covers)) covers.forEach(t => { trackCovers[t.file] = t.cover; });

        criticsData = critics || [];
        featsData = feats || {};

        // Первый показ
        applyDbData(cached || {});
        setupForYouSort();
        const autoPlaylistsReady = renderCatalog();
        if (cached) showRecommendations(); // без копии базы ждём ответа, чтобы подборка не сменилась на глазах

        // Адрес, которого ещё нет в списках, мог появиться в базе — такой ждём
        const startUrl = window.location.href;
        await autoPlaylistsReady;
        const startKnown = isRouteReady(!!cached);
        if (startKnown) openStartPage();

        const db = await dbRequest;
        const fresh = {
            releases: db.releases || cached?.releases || [],
            playlists: db.playlists || cached?.playlists || [],
            plays: db.plays || cached?.plays || {},
            months: db.months || cached?.months || {}
        };
        writeDbCache(fresh);

        const differs = key => JSON.stringify(fresh[key]) !== JSON.stringify((cached || {})[key] || (key === 'plays' || key === 'months' ? {} : []));
        const changed = { releases: differs('releases'), playlists: differs('playlists'), plays: differs('plays'), months: differs('months') };

        if (changed.releases || changed.playlists || changed.plays || changed.months) {
            const lyricsBefore = getTrackExtrasKey(currentTrackMeta);
            applyDbData(fresh);
            await renderCatalog(changed);
            refreshOpenChart();
            if (currentTrackMeta && getTrackExtrasKey(currentTrackMeta) !== lyricsBefore) {
                updateLyricsPanel(currentTrackMeta);
            }
        }

        if (!cached || changed.releases) showRecommendations();
        resumeWrappedAfterLogin();

        if (window.location.href !== startUrl) return; // человек уже ушёл на другую страницу
        if (!startKnown) {
            openStartPage();
        } else if (!cached && !userActed && /^\/(release|Artist|chart|playlist)(\/|$)/.test(getRelativePath())) {
            handleRouting(); // страница открыта по прямой ссылке: показываем настоящие прослушивания
        }
    })
    .catch(err => console.error('КРИТИЧЕСКАЯ ОШИБКА ЗАГРУЗКИ ДАННЫХ:', err));
}

// Чарт открыли раньше, чем база прислала новый месяц: показываем этот месяц
function refreshOpenChart() {
    const chart = autoPlaylists.find(p => p.id === 'chart');
    const isOpen = openedPlaylistPeriod && openedPlaylistTitle === chart?.title && !playlistModal.classList.contains('hidden');
    if (isOpen && openedPlaylistPeriod !== chart.period) openAutoPlaylistModal(chart);
}

// Админ только что опубликовал релиз: показываем его без перезагрузки
async function refreshCatalogFromDb() {
    const db = await fetchDbData();
    if (!db.releases || !db.playlists) return;
    const fresh = { releases: db.releases, playlists: db.playlists, plays: db.plays || {}, months: db.months || {} };
    writeDbCache(fresh);
    applyDbData(fresh);
    await renderCatalog({ releases: true, playlists: true, plays: true, months: true });
}

// ---------- База ----------
// Каждая часть грузится отдельно: null — не ответила, остаётся прошлая копия
async function fetchDbData() {
    const part = async (name, load) => {
        try { return await load(); }
        catch (e) { console.warn(`[catalog] ${name} из БД не загрузились:`, e); return null; }
    };
    const [releases, playlists, plays, months] = await Promise.all([
        part('релизы', async () => {
            const { data, error } = await window.supabaseClient
                .from('releases')
                .select('*, tracks(*)')
                .eq('is_archived', false)
                .eq('status', 'published')
                .order('created_at', { ascending: false });
            if (error) throw error;
            return data || [];
        }),
        part('плейлисты', fetchUserPlaylists),
        part('прослушивания', fetchPlayCounts),
        part('прослушивания по месяцам', fetchMonthPlays)
    ]);
    return { releases, playlists, plays, months };
}

function readDbCache() {
    try {
        const data = JSON.parse(localStorage.getItem(DB_CACHE_KEY));
        return data && Array.isArray(data.releases) && Array.isArray(data.playlists) ? data : null;
    } catch (e) { return null; }
}

function writeDbCache(data) {
    try {
        const text = JSON.stringify(data);
        if (text.length > DB_CACHE_MAX_CHARS) localStorage.removeItem(DB_CACHE_KEY);
        else localStorage.setItem(DB_CACHE_KEY, text);
    } catch (e) {}
}

// ---------- Данные ----------
function applyDbData({ releases = [], playlists = [], plays = {}, months = {} }) {
    const dbAlbums = releases.map(rel => ({
        title: rel.title,
        artist: rel.artist,
        cover: rel.cover_url,
        date: rel.release_date,
        label: rel.label,
        tracks: [...(rel.tracks || [])]
            .sort((a, b) => (a.track_number || 0) - (b.track_number || 0))
            .map(t => ({
                file: t.file_url,
                title: t.title,
                duration: t.duration,
                plays: "0",
                feat_artists: t.feat_artists || []
            }))
    }));
    allAlbums = [...dbAlbums, ...catalogFiles.albums];

    texts = {};
    if (Array.isArray(catalogFiles.textList)) catalogFiles.textList.forEach(t => { texts[t.file] = t.text; });
    liveTexts = { ...catalogFiles.live };
    releaseInfo = { ...catalogFiles.info };
    releases.forEach(rel => (rel.tracks || []).forEach(applyTrackExtras));

    applyPlayCounts(plays);
    applyMonthPlays(months);
    try {
        buildCustomPlaylists(catalogFiles.playlists);
        applyUserPlaylists(playlists);
    } catch (e) { console.error('Ошибка плейлистов:', e); }
}

function getTrackExtrasKey(track) {
    const file = track?.file;
    return file ? JSON.stringify([texts[file], liveTexts[file], releaseInfo[file]]) : '';
}

// ---------- Отрисовка ----------
// changed не передан — первый показ, рисуем всё
function renderCatalog(changed = null) {
    const step = (name, fn) => {
        try { return fn(); }
        catch (e) { console.error(name + ':', e); }
    };

    step('buildUniqueArtists', () => buildUniqueArtists(allAlbums));
    if (!changed) step('buildPlaylists', () => buildPlaylists());

    if (!changed || changed.releases) {
        step('renderAlbums (Для вас)', () => renderAlbums(changed && currentForYouSort === 'random'
            ? keepShownOrder(allAlbums)
            : sortAlbums(allAlbums, currentForYouSort)));
        step('renderRecent', () => renderRecent());
        step('renderArtistOfYear', () => renderArtistOfYear(catalogFiles.artistOfYear));
        step('renderNewReleases', () => {
            const slide = __heroNewCarouselIndex;
            renderNewReleases();
            if (slide) goToHeroNewSlide(slide);
        });
    }

    return generateAutoPlaylists(!!changed).catch(e => console.error('generateAutoPlaylists:', e));
}

// Строка рекомендаций (js/recommendations.js)
function showRecommendations() {
    if (typeof renderRecommendations !== 'function') return;
    try { renderRecommendations(); } catch (e) { console.error('renderRecommendations:', e); }
}

// Карточки, которые человек уже видит, остаются на своих местах, новые встают вперёд
function keepShownOrder(albums) {
    const key = (title, artist) => JSON.stringify([title, artist]);
    const place = new Map([...albumsGrid.querySelectorAll('.album-card')]
        .map((card, i) => [key(card.dataset.albumTitle, card.dataset.albumArtist), i]));
    const at = album => place.get(key(album.title, album.artist)) ?? -1;
    return [...albums].sort((a, b) => at(a) - at(b));
}

// ---------- Первая страница ----------
function isRouteReady(hasDbData) {
    const params = new URLSearchParams(window.location.search);
    const shared = params.get('share') && (params.get('release') || params.get('title'));
    if (shared) return !!findTrackBySlug(shared) || allAlbums.some(a => a.title === shared);

    const [section, raw] = getRelativePath().replace(/^\/+/, '').split('/');
    const name = safeDecode(raw || '');
    if (section === 'profile') return hasDbData; // в кабинете артиста нужны релизы из базы
    if (!name) return true;
    if (section === 'release') return !!findReleaseByPath(name);
    if (section === 'Artist') return !!findArtistByPath(name);
    if (section === 'song' || section === 'track') return !!findTrackBySlug(name);
    if (section === 'playlist') return [...autoPlaylists, ...customPlaylists].some(p => String(p.id) === name);
    return true;
}

function openStartPage() {
    try {
        handleRouting();
        goToSlide(currentSlide);
        startCarouselAuto();
        updatePlaybackUI();
    } catch (e) { console.error('Routing error:', e); }

    // Пока ждали базу, человек мог сам что-то включить
    if (!currentTrackMeta && !initialPath && ['/', '/profile', BASE_PATH.replace(/\/$/, '')].includes(getRelativePath())) {
        restorePlayerFromState();
    }

    try { tryHandleShareParams(); } catch (e) { console.error('share params:', e); }
    try { loadSponsorsFromJson(); } catch (e) { console.error('sponsors:', e); }
}
