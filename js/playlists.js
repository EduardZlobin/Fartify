// ============================================================
// js/playlists.js — плейлисты, топ-50, избранное, модалка плейлиста
// ============================================================

// ---------- Плейлист "Избранное" ----------
const FAVORITES_COVER = 'style:heart:2';

function buildPlaylists() {
    const oldFavCard = document.querySelector('.playlist-card.favorites');
    if (oldFavCard) oldFavCard.remove();

    const playlistCard = document.createElement('a');
    playlistCard.className = 'playlist-card favorites';
    playlistCard.href = BASE_PATH + 'favorites';
    playlistCard.dataset.playlistTitle = 'Избранное';
    playlistCard.innerHTML = `
        <img alt="Избранное">
        <button class="playlist-play-btn" title="Играть">${getPlaySvg(20)}</button>
        <div class="playlist-name">Избранное</div>
        <div class="playlist-track-count">${favorites.length} треков</div>
    `;
    playlistCard.querySelector('.playlist-play-btn').addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const tracks = favorites.map(fav => ({
            file: fav.file, title: fav.title, artist: fav.artist, cover: fav.cover,
            albumTitle: fav.albumTitle, duration: fav.duration,
            dateAdded: fav.dateAdded, plays: fav.plays || ''
        }));
        if (tracks.length === 0) return;
        handlePlaylistPlayClick('Избранное', tracks);
    });

    applyPlaylistCover(playlistCard.querySelector('img'), { title: 'Избранное', cover: FAVORITES_COVER });
    playlistsGrid.insertBefore(playlistCard, playlistsGrid.firstChild);
    updatePlaybackUI();
}

// ---------- Воспроизведение плейлиста ----------
function handlePlaylistPlayClick(playlistTitle, tracks) {
    const isThisPlaylist = currentAlbum
        && currentAlbum.isPlaylist
        && currentAlbum.playlistTitle === playlistTitle
        && !isGlobalShuffle;
    if (isThisPlaylist) {
        if (audio.paused) audio.play();
        else audio.pause();
    } else {
        clearManualContext();
        stopGlobalShuffle();
        currentAlbum = {
            artist: tracks[0]?.artist || 'Playlist',
            cover: tracks[0]?.cover,
            title: playlistTitle,
            tracks: tracks,
            isPlaylist: true,
            playlistTitle: playlistTitle
        };
        playTrackByIndex(0);
    }
}

// ---------- Название авто-плейлиста ----------
async function getPlaylistTitle(playlistId) {
    const fallback = `Плейлист №${playlistId}`;
    try {
        const res = await fetch('playlist-covers.json');
        if (!res.ok) throw new Error('playlist-covers.json не загрузился');
        const items = (await res.json())[String(playlistId)];
        if (!items || items.length === 0) return fallback;
        const chosen = items[Math.floor(Math.random() * items.length)];
        return (chosen && chosen.title) || fallback;
    } catch (e) {
        return fallback;
    }
}

// У каждого авто-плейлиста свой рисунок, чтобы соседние карточки не повторялись
const AUTO_PLAYLIST_COVERS = ['style:waves:0', 'style:vinyl:6', 'style:tiles:1', 'style:paper:3', 'style:print:5'];

// ---------- Генерация авто-плейлистов и топ-50 ----------
// keep: плейлисты уже на экране — состав не перемешиваем, только обновляем данные треков и чарт
async function generateAutoPlaylists(keep = false) {
    const allTracks = [];
    allAlbums.forEach(album => {
        album.tracks.forEach(track => {
            if (isBlocked(track.file)) return;
            allTracks.push({
                ...track,
                artist: album.artist,
                cover: resolveTrackCover(track, album),
                albumTitle: album.title
            });
        });
    });

    const shown = keep ? autoPlaylists.filter(p => p.id !== 'chart') : [];
    const freshByFile = new Map(allTracks.map(t => [t.file, t]));
    autoPlaylists = [];

    for (let i = 1; i <= AUTO_PLAYLIST_COUNT; i++) {
        const old = shown.find(p => p.id === i);
        if (old) {
            autoPlaylists.push({ ...old, tracks: old.tracks.map(t => freshByFile.get(t.file) || t) });
            continue;
        }
        const shuffled = [...allTracks].sort(() => Math.random() - 0.5);
        const selected = [];
        const usedFiles = new Set();
        for (const track of shuffled) {
            if (!usedFiles.has(track.file)) {
                selected.push(track);
                usedFiles.add(track.file);
                if (selected.length >= TRACKS_PER_PLAYLIST) break;
            }
        }
        autoPlaylists.push({
            id: i,
            title: await getPlaylistTitle(i),
            cover: AUTO_PLAYLIST_COVERS[(i - 1) % AUTO_PLAYLIST_COVERS.length],
            tracks: selected
        });
    }

    buildChart(allTracks);

    renderAutoPlaylists();
}

// ---------- Топ-50 ----------
// Чарт считается за месяц. По умолчанию — самый свежий месяц, в котором уже слушали музыку
const CHART_MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
let chartTracks = [];   // все треки без повторов
let openedPlaylistPeriod = null;
let chartPeriod = null; // '2027-01', 'all' или null — ещё не выбирали

function chartPeriodLabel(period) {
    if (period === 'all') return 'За всё время';
    const [year, month] = period.split('-');
    return `${CHART_MONTHS[month - 1]} ${year}`;
}

function getChartTop(period) {
    const counts = period === 'all' ? null : __monthPlays[period] || {};
    return chartTracks
        .map(track => ({ ...track, chartPlays: counts ? Number(counts[track.file]) || 0 : parsePlaysVal(track.plays) }))
        .filter(track => track.chartPlays > 0)
        .sort((a, b) => b.chartPlays - a.chartPlays)
        .slice(0, 50);
}

function getChartPeriods() {
    return [...Object.keys(__monthPlays).sort().reverse().filter(month => getChartTop(month).length), 'all'];
}

function buildChart(allTracks) {
    chartTracks = [...new Map([...allTracks].reverse().map(t => [t.file, t])).values()];
    const periods = getChartPeriods();
    const period = periods.includes(chartPeriod) ? chartPeriod : periods[0];

    autoPlaylists = autoPlaylists.filter(p => p.id !== 'chart');
    autoPlaylists.push({
        id: 'chart',
        title: 'Fartify топ-50',
        cover: resolveCoverUrl('photo/chart.png'),
        period,
        tracks: getChartTop(period)
    });

    const heroMeta = document.getElementById('hero-chart-meta');
    if (heroMeta) heroMeta.textContent = chartPeriodLabel(periods[0]);
}

// Переключатель месяцев в окне чарта
function renderChartPeriods(current) {
    document.getElementById('chart-periods')?.remove();
    if (!current) return;
    const box = document.createElement('div');
    box.id = 'chart-periods';
    box.className = 'chart-periods';
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Период чарта');
    getChartPeriods().forEach(period => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'chart-period';
        btn.textContent = chartPeriodLabel(period);
        btn.setAttribute('aria-pressed', String(period === current));
        btn.addEventListener('click', () => {
            if (period === current) return;
            const scroll = box.scrollLeft;
            chartPeriod = period;
            buildChart(chartTracks);
            openAutoPlaylistModal(autoPlaylists.find(p => p.id === 'chart'));
            const fresh = document.getElementById('chart-periods');
            fresh.scrollLeft = scroll;
            fresh.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
        });
        box.appendChild(btn);
    });
    document.querySelector('#playlist-modal .playlist-tracks-table').before(box);
}

// Сейчас включён именно этот плейлист (у чарта — ещё и этот месяц)
function isPlaylistCurrent(title, period) {
    return !!currentAlbum && currentAlbum.isPlaylist
        && currentAlbum.playlistTitle === title
        && (currentAlbum.period || null) === (period || null)
        && !isGlobalShuffle;
}

// ---------- Отрисовка авто-плейлистов ----------
function renderAutoPlaylists() {
    document.querySelectorAll('.playlist-card.auto-playlist').forEach(c => c.remove());

    autoPlaylists.forEach(pl => {
        if (pl.id === 'chart') return;

        const card = document.createElement('a');
        card.className = 'playlist-card auto-playlist';
        card.href = (pl.id === 'chart')
            ? BASE_PATH + 'chart'
            : BASE_PATH + 'playlist/' + pl.id;
        card.dataset.playlistTitle = pl.title;
        card.innerHTML = `
            <img alt="${escapeHtml(pl.title)}">
            <button class="playlist-play-btn" title="Играть">${getPlaySvg(20)}</button>
            <div class="playlist-name">${pl.title}</div>
            <div class="playlist-track-count">${pl.tracks.length} треков</div>
        `;
        applyPlaylistCover(card.querySelector('img'), pl);
        card.querySelector('.playlist-play-btn').addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            handlePlaylistPlayClick(pl.title, pl.tracks);
        });
        playlistsGrid.appendChild(card);
    });

    updatePlaybackUI();
}

// ---------- Модалка плейлиста ----------
function showPlaylistModal(config) {
    const { title, cover, tracks, showDate, showFavorite, showAlbum, showPlays, period, playlist } = config;

    let plPath = BASE_PATH;
    if (playlist) plPath = BASE_PATH + 'playlist/' + encodeURIComponent(playlist.id);
    else if (title === 'Избранное') plPath = BASE_PATH + 'favorites';
    else if (title === 'Fartify топ-50') plPath = BASE_PATH + 'chart';
    else {
        const pl = customPlaylists.find(p => p.title === title) || autoPlaylists.find(p => p.title === title);
        if (pl) plPath = BASE_PATH + 'playlist/' + encodeURIComponent(pl.id);
    }
    closeNowPanelOnPhone();
    safePushState(plPath);

    openedPlaylistTitle = title;
    openedPlaylistPeriod = period || null;

    playlistModalCover.onerror = () => {
        playlistModalCover.onerror = null;
        playlistModalCover.src = 'photo/placeholder.jpg';
    };
    applyPlaylistCover(playlistModalCover, { title, cover, tracks });
    playlistModalTitle.textContent = title;
    playlistModalMeta.textContent = period ? `${chartPeriodLabel(period)}. Треков: ${tracks.length}` : `${tracks.length} ${plural(tracks.length, 'трек', 'трека', 'треков')}`;
    renderChartPeriods(period);
    renderPlaylistActions(playlist);

    let headerHTML = '<div class="tracks-header">';
    headerHTML += '<span>#</span><span></span><span>Название</span>';
    if (showAlbum) headerHTML += '<span>Альбом</span>';
    if (showPlays) headerHTML += '<span>Прослушивания</span>';
    if (showDate) headerHTML += '<span>Дата добавления</span>';
    headerHTML += '<span>Длительность</span>';
    if (showFavorite) headerHTML += '<span></span>';
    headerHTML += '</div>';

    const tableContainer = document.querySelector('#playlist-modal .playlist-tracks-table');
    tableContainer.innerHTML = headerHTML + '<ul id="playlist-tracks" class="tracks-list"></ul>';
    const list = tableContainer.querySelector('#playlist-tracks');

    tracks.forEach((track, index) => {
        const row = document.createElement('li');
        row.className = 'track-row';
        row.dataset.file = track.file;
        if (track.artist) row.dataset.artist = track.artist;
        if (isBlocked(track.file)) row.classList.add('is-blocked');

        let rowHTML = `<span class="track-num">${index + 1}</span>`;
        rowHTML += `<img class="track-cover" src="${resolveCoverUrl(track.cover)}" alt="" onerror="this.style.display='none'">`;
            rowHTML += `<div class="track-title-col"><span>${escapeHtml(track.title)}</span><span class="track-sub"><span class="track-artist">${formatTrackArtistsHtml(track.file, track.artist)}</span>${trackPlaysNote(track)}</span></div>`;
        if (showAlbum) rowHTML += `<span class="track-album">${track.albumTitle || ''}</span>`;
        if (showPlays) rowHTML += `<span class="track-plays">${track.chartPlays ?? (track.plays || '')}</span>`;
        if (showDate) rowHTML += `<span class="track-date-added">${track.dateAdded || ''}</span>`;
        rowHTML += `<span class="track-duration">${track.duration || ''}</span>`;
        if (showFavorite) {
            const isFav = isFavorite(track);
            rowHTML += `<button class="favorite-btn ${isFav ? 'active' : ''}" data-file="${track.file}" data-artist="${track.artist}">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                    <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
                </svg>
            </button>`;
        }
        row.innerHTML = rowHTML;

        if (showFavorite) {
            const favBtn = row.querySelector('.favorite-btn');
            favBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                toggleFavorite(track);
            });
        }

            row.addEventListener('click', (e) => {
                if (e.target.closest('.artist-inline-link')) return;
                if (tracks.length === 0) return;
                stopGlobalShuffle();
                
            const isSame = isPlaylistCurrent(title, period) && currentTrackIndex === index;
            if (isSame) {
                if (audio.paused) audio.play();
                else audio.pause();
                return;
            }
            clearManualContext();
            currentAlbum = {
                artist: track.artist,
                cover: track.cover,
                title: title,
                tracks: tracks,
                isPlaylist: true,
                playlistTitle: title,
                period
            };
            playTrackByIndex(index);
        });

        list.appendChild(row);
    });

    let columns = '30px 50px 1fr ';
    if (showAlbum) columns += '1fr ';
    if (showPlays) columns += '90px ';
    if (showDate) columns += '140px ';
    columns += '80px';
    if (showFavorite) columns += ' 40px';

    tableContainer.style.setProperty('--playlist-columns', columns);
    tableContainer.querySelectorAll('.tracks-header, .track-row').forEach(el => {
        el.style.gridTemplateColumns = columns;
    });

    playlistPlayBtn.onclick = () => {
        if (tracks.length === 0) return;
        const isThis = isPlaylistCurrent(title, period);
        if (isThis) {
            if (audio.paused) audio.play();
            else audio.pause();
        } else {
            clearManualContext();
            stopGlobalShuffle();
            currentAlbum = {
                artist: tracks[0].artist,
                cover: tracks[0].cover,
                title: title,
                tracks: tracks,
                isPlaylist: true,
                playlistTitle: title,
                period
            };
            playTrackByIndex(0);
        }
    };

    playlistModal.classList.remove('hidden');
    updatePlaybackUI();
}

// ---------- Открытие встроенных плейлистов ----------
function openPlaylistModal() {
    const tracksWithDate = favorites.map(fav => ({
        file: fav.file, title: fav.title, artist: fav.artist, cover: fav.cover,
        albumTitle: fav.albumTitle, duration: fav.duration,
        dateAdded: fav.dateAdded, plays: fav.plays || ''
    }));
    showPlaylistModal({
        title: 'Избранное',
        cover: FAVORITES_COVER,
        tracks: tracksWithDate,
        showDate: true,
        showFavorite: true,
        showAlbum: true,
        showPlays: false
    });
}

function openAutoPlaylistModal(playlist) {
    showPlaylistModal({
        title: playlist.title,
        cover: playlist.cover,
        tracks: playlist.tracks,
        period: playlist.period,
        showDate: false,
        showFavorite: false,
        showAlbum: true,
        showPlays: true
    });
}

function closePlaylistAndRestoreUrl() {
    playlistModal.classList.add('hidden');
    openedPlaylistTitle = null;
    restorePreviousUrl();
    updatePlaybackUI();
}

// ---------- Обработчики ----------
function setupPlaylistEvents() {
    closePlaylistBtn.addEventListener('click', closePlaylistAndRestoreUrl);
    window.addEventListener('click', (e) => {
        if (e.target === playlistModal) closePlaylistAndRestoreUrl();
    });
}

// ============================================================
// CUSTOM PLAYLISTS — плейлисты из custom-playlists.json
// ============================================================

function findTrackDataByFile(file) {
    if (!file) return null;
    for (const album of allAlbums) {
        if (!Array.isArray(album.tracks)) continue;
        const t = album.tracks.find(x => x.file === file);
        if (t) {
            return {
                file: t.file,
                title: t.title,
                artist: album.artist,
                cover: resolveTrackCover(t, album),
                albumTitle: album.title,
                duration: t.duration || '',
                plays: t.plays || ''
            };
        }
    }
    return null;
}

function buildCustomPlaylists(rawData) {
    customPlaylists = [];

    const list = Array.isArray(rawData) ? rawData
               : (rawData && Array.isArray(rawData.playlists) ? rawData.playlists : []);

    list.forEach(pl => {
        if (!pl || !pl.id || !pl.title) return;

        const files = Array.isArray(pl.tracks) ? pl.tracks : [];
        const resolved = [];
        const missed = [];

        files.forEach(file => {
            const data = findTrackDataByFile(file);
            if (data) resolved.push(data);
            else missed.push(file);
        });

        if (missed.length > 0) {
            console.warn(`[custom-playlists] "${pl.title}": не найдены треки →`, missed);
        }

        customPlaylists.push({
            id: String(pl.id),
            title: String(pl.title),
            cover: String(pl.cover || 'photo/placeholder.jpg'),
            description: pl.description ? String(pl.description) : '',
            tracks: resolved
        });
    });

    renderCustomPlaylists();
}

// ---------- Плейлисты из базы (создаются в кабинете админа) ----------
async function fetchUserPlaylists() {
    const { data, error } = await window.supabaseClient
        .from('playlists')
        .select('*, playlist_tracks(*)')
        .eq('featured', true)
        .order('created_at', { ascending: false });
    if (error) throw error;
    return data || [];
}

// ---------- Свои плейлисты (видны только хозяину и по ссылке) ----------
let myPlaylists = [];

// Названия берём из каталога: чужому тексту из базы тут не верим
function dbPlaylistToCard(pl) {
    return {
        id: String(pl.id),
        title: pl.title,
        cover: pl.cover_url || 'auto',
        isFromDb: true,
        isMine: pl.created_by === accountUserId,
        isPublic: pl.is_public,
        owner: pl.created_by,
        row: pl,
        tracks: [...(pl.playlist_tracks || [])].sort((a, b) => a.position - b.position)
            .map(t => findTrackDataByFile(t.track_file)).filter(Boolean)
    };
}

async function loadMyPlaylists() {
    const userId = accountUserId;
    await catalogReady;
    if (userId) {
        const { data, error } = await window.supabaseClient.from('playlists').select('*, playlist_tracks(*)')
            .eq('created_by', userId).eq('featured', false).order('created_at', { ascending: false });
        if (error) { console.warn('[playlists]', error.message); return; }
        if (accountUserId !== userId) return;
        myPlaylists = data.map(dbPlaylistToCard);
    } else myPlaylists = [];
    customPlaylists = [...myPlaylists, ...customPlaylists.filter(p => !p.isMine)];
    renderCustomPlaylists();
}
document.addEventListener('fartify:account', loadMyPlaylists);

async function openPlaylistByLink(id) {
    await authReady;
    const { data, error } = await window.supabaseClient.from('playlists').select('*, playlist_tracks(*)').eq('id', id).maybeSingle();
    if (!data) {
        showMainContent();
        toast(error ? dbErrorText(error) : 'Плейлист удалён или закрыт');
        return;
    }
    openCustomPlaylistModal(dbPlaylistToCard(data));
}

// «В плейлист»: список своих с галочками
function openAddToPlaylist(file) {
    if (!file || !requireLogin('Плейлисты хранятся в аккаунте. Войди через Discord, и они будут на всех устройствах.')) return;
    const track = findTrackDataByFile(file);
    if (!track) return;
    const sheet = openSheet({ title: 'В плейлист', html: '<p class="ui-note">Загружаем…</p>' });
    const body = sheet.querySelector('.ui-sheet-body');
    const draw = () => {
        body.innerHTML = `
            <p class="ui-note">${escapeHtml(track.title)}</p>
            <ul class="pick-list">${myPlaylists.map(p => `
                <li><label><img alt=""><span><b>${escapeHtml(p.title)}</b><small>${p.tracks.length} ${plural(p.tracks.length, 'трек', 'трека', 'треков')}</small></span>
                <input type="checkbox" data-id="${escapeHtml(p.id)}" ${p.tracks.some(t => t.file === file) ? 'checked' : ''}></label></li>`).join('')}</ul>
            <button type="button" class="ui-btn ui-btn-main">Новый плейлист</button>`;
        body.querySelectorAll('.pick-list img').forEach((img, i) => applyPlaylistCover(img, myPlaylists[i]));
        body.querySelector('.ui-btn').onclick = () => { closeSheets(); openPlaylistEditor(null, [track]); };
    };
    loadMyPlaylists().then(() => { if (sheet.isConnected) draw(); });
    body.addEventListener('change', async (e) => {
        const { id } = e.target.dataset;
        const pl = myPlaylists.find(p => p.id === id);
        if (!pl) return;
        e.target.disabled = true;
        const table = window.supabaseClient.from('playlist_tracks');
        const last = Math.max(-1, ...pl.row.playlist_tracks.map(t => t.position));
        const { error } = e.target.checked
            ? await table.insert({ playlist_id: id, track_file: file, position: last + 1 })
            : await table.delete().eq('playlist_id', id).eq('track_file', file);
        toast(error ? dbErrorText(error) : e.target.checked ? `Добавлено в «${pl.title}»` : `Убрано из «${pl.title}»`);
        await loadMyPlaylists();
        if (sheet.isConnected) draw();
    });
}

async function loadUserPlaylists() {
    try {
        applyUserPlaylists(await fetchUserPlaylists());
    } catch (e) {
        console.warn('Не удалось загрузить плейлисты из БД:', e);
    }
}

function applyUserPlaylists(data) {
    const fromDb = (data || []).map(pl => ({
        // числовые id заняты авто-плейлистами (/playlist/1 … /playlist/5)
        id: /^\d+$/.test(String(pl.id)) ? 'pl-' + pl.id : String(pl.id),
        title: pl.title,
        cover: pl.cover_url || 'auto',
        description: pl.description || '',
        isFromDb: true,
        tracks: (pl.playlist_tracks || [])
            .sort((a, b) => (a.position || 0) - (b.position || 0))
            .map(t => {
                const info = findTrackDataByFile(t.track_file) || {};
                return {
                    file: t.track_file,
                    title: t.track_title || info.title || t.track_file,
                    artist: t.track_artist || info.artist || '',
                    cover: t.track_cover || info.cover || 'placeholder.jpg',
                    albumTitle: info.albumTitle || '',
                    duration: info.duration || '',
                    plays: info.plays || ''
                };
            })
    })).filter(pl => pl.tracks.length > 0);

    // свежие плейлисты админа идут первыми, за ними — из custom-playlists.json
    customPlaylists = [...myPlaylists, ...fromDb, ...customPlaylists.filter(p => !p.isFromDb)];
    renderCustomPlaylists();
}

function renderCustomPlaylists() {
    if (!playlistsGrid) return;

    document.querySelectorAll('.playlist-card.custom-playlist').forEach(c => c.remove());

    customPlaylists.forEach(pl => {
        const card = document.createElement('a');
        card.className = 'playlist-card custom-playlist';
        card.href = BASE_PATH + 'playlist/' + encodeURIComponent(pl.id);
        card.dataset.playlistTitle = pl.title;

        card.innerHTML = `
            <img class="custom-playlist-cover" alt="${escapeHtml(pl.title)}"
                 onerror="this.onerror=null;this.src='photo/placeholder.jpg'">
            <button class="playlist-play-btn" title="Играть">${getPlaySvg(20)}</button>
            <div class="playlist-name">${escapeHtml(pl.title)}</div>
            <div class="playlist-track-count">${pl.isMine ? 'Твой, ' : ''}${pl.tracks.length} ${plural(pl.tracks.length, 'трек', 'трека', 'треков')}</div>
        `;

        card.querySelector('.playlist-play-btn').addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (pl.tracks.length === 0) return;
            handlePlaylistPlayClick(pl.title, pl.tracks);
        });

        applyPlaylistCover(card.querySelector('.custom-playlist-cover'), pl);
        // авто-плейлисты всегда в конце, даже если этот список перерисован позже них
        playlistsGrid.insertBefore(card, playlistsGrid.querySelector('.auto-playlist'));
    });

    updatePlaybackUI();
}

function openCustomPlaylistModal(playlist) {
    if (!playlist) return;

    showPlaylistModal({
        playlist,
        title: playlist.title,
        cover: playlist.cover,
        tracks: playlist.tracks,
        showDate: false,
        showFavorite: false,
        showAlbum: true,
        showPlays: true
    });
}

// «Поделиться», «Изменить» и хозяин плейлиста
function renderPlaylistActions(playlist) {
    const box = document.getElementById('playlist-actions');
    if (!box) return;
    box.innerHTML = '';
    if (!playlist?.isFromDb) return;
    const add = (text, onClick) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ui-btn';
        btn.textContent = text;
        btn.addEventListener('click', onClick);
        box.appendChild(btn);
    };
    if (playlist.isPublic !== false) add('Скопировать ссылку', () => copyText(window.location.origin + BASE_PATH + 'playlist/' + encodeURIComponent(playlist.id)));
    if (playlist.isMine) add('Изменить', () => { closePlaylistAndRestoreUrl(); openPlaylistEditor(playlistForEditor(playlist)); });
    else if (playlist.owner && playlist.row) add('Кто собрал', () => { closePlaylistAndRestoreUrl(); openUser(playlist.owner); });
    if (playlist.isPublic === false) box.insertAdjacentHTML('beforeend', '<span class="ui-note">Виден только тебе</span>');
}

function playlistForEditor(p) {
    return { id: p.id, title: p.title, cover_url: p.cover, is_public: p.isPublic, featured: false, tracks: p.tracks };
}

function resolveCoverPath(path) {
    if (!path) return 'photo/placeholder.jpg';
    if (/^[a-z]+:/i.test(path)) return path;
    if (path.startsWith('/')) return path;
    if (path.startsWith('photo/') || path.startsWith('custom/')) return path;
    return BASE_PATH + path;
}
