// ============================================================
// js/profile-page.js — Личный кабинет (юзер / артист / админ) — v2
// ============================================================

let __profileViewArtist = null;

let __profileRenderToken = 0;
let __profileLoadedWithData = false;

function getProfilePath() {
    return BASE_PATH + 'profile';
}

function isProfilePageOpen() {
    const page = document.getElementById('profile-page');
    return !!page && !page.classList.contains('hidden');
}

// ---------- Вход в личный кабинет ----------
// Кабинет — обычная страница со своим адресом (/profile), поэтому «Назад»,
// боковое меню и обновление страницы работают как на остальных разделах.
async function openProfilePage(artistName = null) {
    const page = document.getElementById('profile-page');
    if (!page) return;

    // При заходе сразу по адресу /profile вход мог ещё не завершиться
    const urlBefore = window.location.href;
    await authReady;
    if (window.location.href !== urlBefore) return; // пока ждали, ушли на другую страницу
    if (!currentUser || !currentProfile) {
        if (getRelativePath() === '/profile') {
            safeReplaceState(BASE_PATH);
            showMainContent();
        }
        return;
    }

    safePushState(getProfilePath());
    previousPath = getProfilePath();

    // Прячем всё, что могло быть открыто
    modal.classList.add('hidden');
    openedModalAlbum = null;
    playlistModal.classList.add('hidden');
    openedPlaylistTitle = null;
    ['main-content', 'artist-page', 'reviews-page', 'guess-page'].forEach(id => {
        document.getElementById(id)?.classList.add('hidden');
    });
    if (typeof stopGuessGame === 'function') stopGuessGame();
    updateSidebarActive();

    const hasData = allAlbums.length > 0;
    const alreadyOpen = isProfilePageOpen();
    if (alreadyOpen && !artistName && __profileLoadedWithData === hasData) return;
    __profileLoadedWithData = hasData;

    if (currentProfile.role === 'artist') {
        __profileViewArtist = currentProfile.artist_id || '';
    } else if (currentProfile.role === 'admin') {
        __profileViewArtist = artistName || __profileViewArtist || currentProfile.artist_id || getProfileArtistNames()[0] || '';
    } else {
        __profileViewArtist = null;
    }

    if (!alreadyOpen) {
        page.innerHTML = `
            <div class="profile-inner">
                ${renderProfileTopbar()}
                <div class="profile-archive-empty">Загружаем кабинет…</div>
            </div>
        `;
        page.querySelector('#profile-back-btn').addEventListener('click', leaveProfilePage);
        page.classList.remove('hidden');
        window.scrollTo(0, 0);
    }

    await renderProfilePage();
}

// Просто прячет кабинет (его вызывает роутер, когда открывается другая страница)
function closeProfilePage() {
    const page = document.getElementById('profile-page');
    if (!page) return;
    __profileRenderToken++;
    page.classList.add('hidden');
    page.innerHTML = '';
    document.getElementById('profile-all-tracks-modal')?.classList.add('hidden');
    document.getElementById('profile-archive-modal')?.classList.add('hidden');
    if (previousPath === getProfilePath()) previousPath = BASE_PATH;
}

// Уход из кабинета на главную
function leaveProfilePage() {
    closeProfilePage();
    safePushState(BASE_PATH);
    showMainContent();
}

function renderProfileTopbar() {
    return `
        <div class="profile-topbar">
            <button class="profile-back-btn" id="profile-back-btn" type="button">← На главную</button>
            <button class="profile-back-btn" id="profile-open-page" type="button">Как меня видят другие</button>
        </div>
    `;
}

function getProfileArtistNames() {
    const names = new Set(Object.keys(artistsMap));
    allAlbums.forEach(a => names.add(a.artist));
    if (__profileViewArtist) names.add(__profileViewArtist);
    return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b));
}

// ---------- Рендер ----------
async function renderProfilePage() {
    const page = document.getElementById('profile-page');
    if (!page) return;

    const token = ++__profileRenderToken;
    const isArtist = currentProfile.role === 'artist';
    const isAdmin  = currentProfile.role === 'admin';
    const isStaff  = isArtist || isAdmin;

    const [userStats, totalSeconds30d, artistAvatarUrl, loadedPlaylists, studioHtml] = await Promise.all([
        loadCurrentMonthStats(),
        loadTotalSecondsLast30d(),
        isStaff ? loadArtistAvatarUrl(__profileViewArtist) : null,
        loadAdminPlaylists(),
        renderStudioSections().catch(e => { console.warn('[studio]', e); return ''; }),
    ]);
    const staffSections = isStaff && __profileViewArtist
        ? await renderStaffSections(__profileViewArtist)
        : '';

    // Пока грузились данные, кабинет закрыли или выбрали другого артиста
    if (token !== __profileRenderToken || !currentProfile) return;

    const top5  = userStats.slice(0, 5);
    const top50 = userStats;

    const header = isStaff ? renderStaffHeader(artistAvatarUrl) : renderUserHeader();

    let body = renderWrappedCardHTML();
    if (isStaff) body += studioHtml; // то, что ждёт решения, — наверху

    body += `
        <section class="profile-section">
            <h2 class="profile-section-title">
                Топ треков за месяц
                ${top50.length > 5 ? `<button class="profile-section-toggle" id="profile-show-all">Открыть все</button>` : ''}
            </h2>
            ${top5.length > 0 ? renderTrackListHTML(top5, false) : `<div class="profile-archive-empty">Ты ещё ничего не слушал в этом месяце</div>`}
        </section>
    `;

    body += `
        <section class="profile-section">
            <div class="profile-favorites" id="profile-favorites">${renderProfileFavoritesHTML()}</div>
        </section>
    `;

    body += `
        <section class="profile-section">
            <div class="profile-total-card">
                <div class="profile-total-icon">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="12" cy="12" r="10"/>
                        <polyline points="12 6 12 12 16 14"/>
                    </svg>
                </div>
                <div>
                    <div class="profile-total-value">${formatProfileTime(totalSeconds30d)}</div>
                    <div class="profile-total-label">Прослушано на Fartify за последние 30 дней</div>
                </div>
            </div>
        </section>
    `;

    body += `
        <section class="profile-section">
            <h2 class="profile-section-title">Друзья</h2>
            <div id="profile-friends"></div>
        </section>
    `;

    body += `
        <section class="profile-section">
            <h2 class="profile-section-title">Статус в Discord</h2>
            <div id="profile-discord"></div>
        </section>
    `;

    // Свои плейлисты, у админа ещё и те, что на главной
    const adminPlaylists = loadedPlaylists?.playlists || [];
    body += renderAdminPlaylistsSection(adminPlaylists, loadedPlaylists.error);
    if (!isStaff) body += studioHtml;

    if (isStaff) {
        body += staffSections || `<div class="profile-archive-empty">К аккаунту не привязан артист. Напиши админу.</div>`;
    }

    page.innerHTML = `
        <div class="profile-inner">
            ${renderProfileTopbar()}
            ${header}
            ${body}
        </div>
    `;

    page.querySelector('#profile-back-btn')?.addEventListener('click', leaveProfilePage);
    page.querySelector('#profile-wrapped').addEventListener('click', openWrapped);
    page.querySelector('#profile-open-page').addEventListener('click', () => openUser(currentUser.id));
    mountFriends(page.querySelector('#profile-friends'));
    mountDiscord(page.querySelector('#profile-discord'));
    bindStudio(page);
    page.querySelector('#profile-show-all')?.addEventListener('click', () => openAllTracksModal(top50));

    page.querySelectorAll('.profile-track-row').forEach(row => {
        row.addEventListener('click', () => {
            playProfileTrack(row.dataset.file);
        });
    });

    bindProfileFavorites();

    // Play на карточках релизов
    page.querySelectorAll('.album-card[data-album-title] .album-play-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const { albumTitle, albumArtist } = btn.closest('.album-card').dataset;
            const album = allAlbums.find(a => a.title === albumTitle && a.artist === albumArtist);
            if (album) handleCardPlayClick(album);
        });
    });

    page.querySelector('#profile-artist-avatar-edit')?.addEventListener('click', () => {
        openArtistAvatarEditor();
    });

    page.querySelector('#profile-new-playlist-btn')?.addEventListener('click', () => openPlaylistEditor());
    page.querySelectorAll('.profile-playlist-card').forEach(card => {
        const pl = adminPlaylists.find(p => String(p.id) === card.dataset.playlistId);
        if (!pl) return;
        applyPlaylistCover(card.querySelector('img'), { title: pl.title, cover: pl.cover_url, tracks: pl.tracks });
        card.querySelector('.profile-playlist-edit-btn').addEventListener('click', () => openPlaylistEditor(pl));
    });

    page.querySelector('#profile-add-release-btn')?.addEventListener('click', () => {
        if (typeof openDashboard === 'function') openDashboard({ editReleaseId: null });
    });

    page.querySelector('#profile-artist-select')?.addEventListener('change', (e) => {
        __profileViewArtist = e.target.value;
        renderProfilePage();
    });

    page.querySelectorAll('.profile-archive-edit-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.dataset.releaseId;
            if (typeof openDashboard === 'function') openDashboard({ editReleaseId: id });
        });
    });

    page.querySelectorAll('.profile-archive-card').forEach(card => {
        card.addEventListener('click', () => {
            const id = card.dataset.releaseId;
            openArchivedReleaseModal(id);
        });
    });

    if (typeof updatePlaybackUI === 'function') updatePlaybackUI();
}

// ---------- Избранное ----------
function renderProfileFavoritesHTML() {
    return `
        <div class="profile-favorites-title">Избранное</div>
        ${favorites.length > 0 ? `
            <div class="profile-favorites-track">
                ${favorites.map(f => `
                    <div class="profile-favorites-item" data-file="${escapeHtml(f.file)}">
                        <img src="${resolveCoverUrl(f.cover || 'placeholder.jpg')}" alt=""
                             onerror="this.src='photo/placeholder.jpg'">
                        <button class="fav-play-btn" type="button" title="Слушать">
                            ${getPlaySvg(14)}
                        </button>
                        <div class="title">${escapeHtml(f.title)}</div>
                        <div class="artist">${escapeHtml(f.artist || '')}</div>
                    </div>
                `).join('')}
            </div>
        ` : `<div class="profile-favorites-empty">Пока пусто. Добавляй треки в избранное, и они появятся здесь.</div>`}
    `;
}

// Клик по карточке играет трек и делает очередь из всех избранных
function bindProfileFavorites() {
    document.querySelectorAll('#profile-favorites .profile-favorites-item').forEach(item => {
        item.addEventListener('click', () => playFavoritesFrom(item.dataset.file));
    });
}

// Вызывается, когда трек лайкнули или разлайкнули при открытом кабинете
function refreshProfileFavorites() {
    const box = document.getElementById('profile-favorites');
    if (!box) return;
    box.innerHTML = renderProfileFavoritesHTML();
    bindProfileFavorites();
}

// ---------- Шапка: юзер ----------
function renderUserHeader() {
    return `
        <div class="profile-header">
            <div class="profile-avatar-wrap">
                <img class="profile-avatar" src="${currentProfile.avatar_url || 'photo/placeholder.jpg'}" alt=""
                     onerror="this.src='photo/placeholder.jpg'">
            </div>
            <div class="profile-names">
                <div class="profile-name-main">${escapeHtml(currentProfile.username || 'Пользователь')}</div>
                <div class="profile-name-sub">
                    ${escapeHtml(currentProfile.discord_id || '')}
                    <span class="profile-role-badge user">ПОЛЬЗОВАТЕЛЬ</span>
                </div>
            </div>
        </div>
    `;
}

// ---------- Шапка: артист / админ ----------
function renderStaffHeader(artistAvatarUrl) {
    const artistName = __profileViewArtist || currentProfile.artist_id || 'Артист';
    const artistData = artistsMap[artistName] || {};
    const artistPhoto =
        artistAvatarUrl ||
        artistData.photo ||
        artistData.avatar ||
        artistData.image ||
        'placeholder.jpg';

    const artistOptions = getProfileArtistNames();

    const selectHTML = currentProfile.role === 'admin' ? `
        <select class="profile-artist-select" id="profile-artist-select">
            ${artistOptions.map(n => `<option value="${escapeHtml(n)}" ${n === artistName ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}
        </select>
    ` : '';

    const roleBadgeHTML = `
        <span class="profile-role-badge ${currentProfile.role === 'admin' ? 'admin' : 'artist'}">
            ${currentProfile.role === 'admin' ? 'АДМИН' : 'АРТИСТ'}
        </span>
    `;

    return `
        <div class="profile-header">
            <div class="profile-avatar-wrap">
                <img class="profile-avatar profile-avatar-editable"
                     id="profile-artist-avatar-edit"
                     src="${resolveCoverUrl(artistPhoto)}"
                     alt=""
                     onerror="this.src='photo/placeholder.jpg'">
                <span class="profile-avatar-edit-hint" title="Заменить аватар артиста">✎</span>
                <img class="profile-user-avatar-small"
                     src="${currentProfile.avatar_url || 'photo/placeholder.jpg'}"
                     alt=""
                     onerror="this.src='photo/placeholder.jpg'">
            </div>
            <div class="profile-names">
                <div class="profile-name-main">${escapeHtml(artistName)}</div>
                <div class="profile-name-sub">
                    ${escapeHtml(currentProfile.username || '')}
                    ${roleBadgeHTML}
                </div>
            </div>
            <div class="profile-header-actions">
                ${selectHTML}
                <button class="profile-add-release-btn" id="profile-add-release-btn">
                    + Добавить релиз
                </button>
            </div>
        </div>
    `;
}

// ---------- Блоки артиста ----------
async function renderStaffSections(artistName) {
    let html = '';

    const archiveReleases = await loadArchivedReleases(artistName);
    html += `
        <section class="profile-section">
            <h2 class="profile-section-title">Архив</h2>
            ${archiveReleases.length > 0 ? `
                <div class="profile-archive-grid">
                    ${archiveReleases.map(r => `
                        <div class="profile-archive-card" data-release-id="${escapeHtml(r.id)}" style="cursor:pointer;">
                            <div class="album-card">
                                <img src="${resolveCoverUrl(r.cover_url)}" alt=""
                                     onerror="this.src='photo/placeholder.jpg'">
                                <div class="title">${escapeHtml(r.title)}</div>
                                <div class="artist">${escapeHtml(r.artist)}</div>
                                <div class="date">Архив · треков: ${r.tracks?.length || 0}</div>
                                <button class="profile-archive-edit-btn" data-release-id="${escapeHtml(r.id)}" type="button">
                                    Редактировать
                                </button>
                            </div>
                        </div>
                    `).join('')}
                </div>
            ` : `<div class="profile-archive-empty">Архив пуст. Отправь релиз в архив из меню загрузки.</div>`}
        </section>
    `;

    if (typeof getArtistDeduplicatedStats === 'function') {
        const stats = getArtistDeduplicatedStats(artistName);
        const artistAlbums = allAlbums.filter(a => a.artist === artistName && !a.is_archived);

        if (stats.topTracks.length > 0) {
            html += `
                <section class="profile-section">
                    <h2 class="profile-section-title">Популярные треки</h2>
                    ${renderTrackListHTML(stats.topTracks.map(t => ({
                        title: t.title,
                        artist: artistName,
                        cover: t.cover,
                        seconds: t.plays || 0,
                        plays: 0,
                        file: t.file
                    })), false)}
                </section>
            `;
        }

        if (artistAlbums.length > 0) {
            html += `
                <section class="profile-section">
                    <h2 class="profile-section-title">Музыка</h2>
                    <div class="albums-grid">
                        ${artistAlbums.map(album => `
                            <a class="album-card" href="${BASE_PATH}release/${encodeURIComponent(album.title)}"
                               data-album-title="${escapeHtml(album.title)}"
                               data-album-artist="${escapeHtml(album.artist)}">
                                <img src="${resolveCoverUrl(album.cover)}" alt=""
                                     onerror="this.src='photo/placeholder.jpg'">
                                <button class="album-play-btn" title="Играть">${getPlaySvg(20)}</button>
                                <div class="title">${escapeHtml(album.title)}</div>
                                <div class="artist">${escapeHtml(album.artist)}</div>
                                <div class="date">${formatReleaseDate(album.date)}</div>
                            </a>
                        `).join('')}
                    </div>
                </section>
            `;
        }
    }

    return html;
}

// ---------- Список треков ----------
function renderTrackListHTML(tracks, showAll = false) {
    if (!tracks || tracks.length === 0) {
        return `<div class="profile-archive-empty">Нет треков</div>`;
    }
    return `
        <div class="profile-tracks-list">
            ${tracks.map((t, i) => `
                <div class="profile-track-row" data-file="${escapeHtml(t.file || '')}">
                    <div class="profile-track-num">${i + 1}</div>
                    <img class="profile-track-cover" src="${resolveCoverUrl(t.cover || 'placeholder.jpg')}" alt=""
                         onerror="this.src='photo/placeholder.jpg'">
                    <div class="profile-track-info">
                        <div class="profile-track-title">${escapeHtml(t.title || 'Без названия')}</div>
                        <div class="profile-track-artist">${escapeHtml(t.artist || '')}</div>
                    </div>
                    <div class="profile-track-stat">
                        <div class="profile-track-time">${formatProfileTime(t.seconds || 0)}</div>
                        ${t.plays ? `<div class="profile-track-plays">${t.plays} прослуш.</div>` : ''}
                    </div>
                </div>
            `).join('')}
        </div>
    `;
}

// ---------- Загрузка статистики за текущий месяц ----------
async function loadCurrentMonthStats() {
    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (!user) return [];

        // Месяц по Москве, как и при записи статистики
        const [year, month] = getCurrentMonthKey().split('-').map(Number);
        const monthFrom = new Date(Date.UTC(year, month - 1, 1)).toISOString().split('T')[0];
        const monthTo = new Date(Date.UTC(year, month, 1)).toISOString().split('T')[0];

        const { data, error } = await window.supabaseClient
            .from('user_track_stats')
            .select('*')
            .eq('user_id', user.id)
            .gte('month', monthFrom)
            .lt('month', monthTo)
            .order('seconds_listened', { ascending: false });

        if (error || !data) return [];

        const map = {};
        data.forEach(row => {
            const f = row.file;
            if (!map[f]) map[f] = { file: f, seconds: 0, plays: 0 };
            map[f].seconds += Number(row.seconds_listened) || 0;
            map[f].plays   += Number(row.plays) || 0;
        });

        return Object.values(map).map(t => {
            const info = findTrackInfoByFile(t.file);
            return {
                file: t.file,
                title: info?.title || t.file.split('/').pop(),
                artist: info?.artist || '',
                cover: info?.cover || 'placeholder.jpg',
                seconds: t.seconds,
                plays: t.plays,
            };
        }).sort((a, b) => b.seconds - a.seconds);
    } catch (e) {
        console.warn('[profile] loadCurrentMonthStats error:', e);
        return [];
    }
}

async function loadTotalSecondsLast30d() {
    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (!user) return 0;

        const d = new Date();
        d.setDate(d.getDate() - 30);
        const since = d.toISOString();

        const { data, error } = await window.supabaseClient
            .from('user_track_stats')
            .select('seconds_listened, last_played_at')
            .eq('user_id', user.id)
            .gte('last_played_at', since);

        if (error || !data) return 0;
        return data.reduce((sum, r) => sum + (Number(r.seconds_listened) || 0), 0);
    } catch (e) {
        return 0;
    }
}

async function loadArchivedReleases(artistName) {
    try {
        let query = window.supabaseClient
            .from('releases')
            .select('*, tracks(*)')
            .eq('is_archived', true)
            .order('created_at', { ascending: false });

        if (currentProfile.role !== 'admin' && artistName) {
            query = query.eq('artist', artistName);
        }

        const { data, error } = await query;
        if (error || !data) return [];
        return data;
    } catch (e) {
        return [];
    }
}

function findTrackInfoByFile(file) {
    if (!file) return null;
    const clean = String(file).split('/').pop();
    for (const album of allAlbums) {
        if (!Array.isArray(album.tracks)) continue;
        const t = album.tracks.find(x => x.file === file || String(x.file).split('/').pop() === clean);
        if (t) {
            return {
                title: t.title,
                artist: album.artist,
                cover: resolveTrackCover(t, album),
            };
        }
    }
    return null;
}

// ---------- Воспроизведение трека из профиля ----------
function playProfileTrack(file) {
    if (!file) return;
    const clean = String(file).split('/').pop();

    for (const album of allAlbums) {
        if (!Array.isArray(album.tracks)) continue;
        const idx = album.tracks.findIndex(x => x.file === file || String(x.file).split('/').pop() === clean);
        if (idx !== -1) {
            clearManualContext();
            stopGlobalShuffle();
            currentAlbum = album;
            playTrackByIndex(idx);
            return;
        }
    }
}

// ★ Воспроизведение избранного: играет + очередь = все избранные
function playFavoritesFrom(startFile) {
    if (!startFile || !Array.isArray(favorites) || favorites.length === 0) return;

    const queueTracks = favorites.map(f => ({
        file: f.file,
        title: f.title,
        artist: f.artist || '',
        cover: f.cover || 'placeholder.jpg',
        albumTitle: f.albumTitle || 'Избранное',
        duration: f.duration || '0:00',
        plays: f.plays || '',
    }));

    const startIndex = queueTracks.findIndex(t => t.file === startFile);
    if (startIndex === -1) return;

    clearManualContext();
    stopGlobalShuffle();

    currentAlbum = {
        artist: 'Избранное',
        cover: queueTracks[0]?.cover || 'placeholder.jpg',
        title: 'Избранное',
        tracks: queueTracks,
        isPlaylist: true,
        playlistTitle: 'Избранное',
    };

    playTrackByIndex(startIndex);
}

// ---------- Модалка «Все треки» ----------
function openAllTracksModal(tracks) {
    let modal = document.getElementById('profile-all-tracks-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'profile-all-tracks-modal';
        modal.className = 'modal';
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 700px;">
                <span class="close" id="profile-all-tracks-close">&times;</span>
                <h2 style="margin-bottom: 20px; font-weight: 800; font-size: 22px;">Все треки за месяц</h2>
                <div class="profile-all-tracks-list" id="profile-all-tracks-list"></div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector('#profile-all-tracks-close').addEventListener('click', () => {
            modal.classList.add('hidden');
        });
        modal.addEventListener('click', (e) => {
            if (e.target === modal) modal.classList.add('hidden');
        });
    }

    const list = modal.querySelector('#profile-all-tracks-list');
    list.innerHTML = renderTrackListHTML(tracks, true);

    list.querySelectorAll('.profile-track-row').forEach(row => {
        row.addEventListener('click', () => {
            playProfileTrack(row.dataset.file);
        });
    });

    modal.classList.remove('hidden');
}

// ---------- Модалка архивного релиза ----------
async function openArchivedReleaseModal(releaseId) {
    const { data, error } = await window.supabaseClient
        .from('releases')
        .select('*, tracks(*)')
        .eq('id', releaseId)
        .single();

    if (error || !data) {
        alert('Не удалось загрузить релиз');
        return;
    }

    let modal = document.getElementById('profile-archive-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'profile-archive-modal';
        modal.className = 'modal';
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 700px;">
                <span class="close" id="profile-archive-close">&times;</span>
                <div class="modal-main">
                    <div class="modal-header">
                        <img id="profile-archive-cover" src="" alt="" style="width: 160px; height: 160px; object-fit: cover; border-radius: 14px;">
                        <div class="modal-info">
                            <span class="modal-type-label">Архив</span>
                            <h2 id="profile-archive-title"></h2>
                            <div id="profile-archive-artist" class="modal-meta"></div>
                            <div class="modal-actions" style="margin-top: 14px;">
                                <button id="profile-archive-edit-btn" class="modal-play-btn" style="border-radius: 14px; width: auto; padding: 0 26px; height: 52px; font-weight: 800; font-size: 14px;">
                                    Редактировать
                                </button>
                            </div>
                        </div>
                    </div>
                    <div class="modal-tracks-table">
                        <ul id="profile-archive-tracks" class="tracks-list"></ul>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector('#profile-archive-close').addEventListener('click', () => modal.classList.add('hidden'));
        modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
    }

    modal.querySelector('#profile-archive-cover').src = resolveCoverUrl(data.cover_url);
    modal.querySelector('#profile-archive-title').textContent = data.title;
    modal.querySelector('#profile-archive-artist').textContent = data.artist;

    const tracksList = modal.querySelector('#profile-archive-tracks');
    tracksList.innerHTML = '';
    data.tracks = (data.tracks || []).sort((a, b) => (a.track_number || 0) - (b.track_number || 0));
    data.tracks.forEach(applyTrackExtras);

    data.tracks.forEach((t, i) => {
        const row = document.createElement('li');
        row.className = 'track-row';
        row.innerHTML = `
            <span class="track-num">${i + 1}</span>
            <div class="track-title-col">
                <span>${escapeHtml(t.title)}</span>
            </div>
            <span class="track-duration">${escapeHtml(t.duration || '')}</span>
        `;
        row.addEventListener('click', () => {
            currentAlbum = {
                artist: data.artist,
                cover: data.cover_url,
                title: data.title,
                tracks: data.tracks.map(x => ({
                    file: x.file_url,
                    title: x.title,
                    artist: data.artist,
                    cover: data.cover_url,
                    duration: x.duration,
                })),
            };
            clearManualContext();
            stopGlobalShuffle();
            playTrackByIndex(i);
            modal.classList.add('hidden');
        });
        tracksList.appendChild(row);
    });

    // onclick, а не addEventListener: модалка одна на все релизы
    modal.querySelector('#profile-archive-edit-btn').onclick = () => {
        modal.classList.add('hidden');
        if (typeof openDashboard === 'function') openDashboard({ editReleaseId: releaseId });
    };

    modal.classList.remove('hidden');
}

// ---------- Аватар артиста ----------
async function loadArtistAvatarUrl(artistName) {
    if (!artistName) return null;
    if (currentProfile.artist_id === artistName) return currentProfile.artist_avatar_url || null;
    try {
        const { data } = await window.supabaseClient
            .from('profiles')
            .select('artist_avatar_url')
            .eq('artist_id', artistName);
        return (data || []).map(p => p.artist_avatar_url).find(Boolean) || null;
    } catch (e) {
        return null;
    }
}

// ---------- Замена аватара артиста ----------
function openArtistAvatarEditor() {
    if (typeof Cropper === 'undefined') {
        alert('Кроппер не загружен');
        return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';

    input.addEventListener('change', () => {
        const file = input.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            const cropModal = document.getElementById('crop-modal');
            const cropImg = document.getElementById('crop-image');
            cropImg.src = event.target.result;
            cropModal.classList.remove('hidden');

            const cropper = new Cropper(cropImg, {
                aspectRatio: 1,
                viewMode: 1,
                background: false,
                autoCropArea: 1,
            });

            const onSave = async () => {
                cropper.getCroppedCanvas({ width: 600, height: 600 }).toBlob(async (blob) => {
                    const artistName = __profileViewArtist;
                    if (!artistName) return;

                    const filename = `artist_avatar_${Date.now()}.jpg`;
                    const { error: uploadErr } = await window.supabaseClient.storage
                        .from('covers')
                        .upload(filename, blob);
                    if (uploadErr) {
                        alert('Ошибка загрузки: ' + uploadErr.message);
                        return;
                    }
                    const publicUrl = window.supabaseClient.storage.from('covers').getPublicUrl(filename).data.publicUrl;

                    // Пишем в профиль того артиста, чей кабинет открыт
                    const { data: saved, error: saveErr } = await window.supabaseClient
                        .from('profiles')
                        .update({ artist_avatar_url: publicUrl })
                        .eq('artist_id', artistName)
                        .select('id');
                    if (saveErr || !saved?.length) {
                        alert('Аватар не сохранён: ' + (saveErr ? saveErr.message : 'у этого артиста нет аккаунта или не хватает прав'));
                        return;
                    }
                    if (currentProfile.artist_id === artistName) currentProfile.artist_avatar_url = publicUrl;

                    closeCropper();
                    renderProfilePage();
                }, 'image/jpeg', 0.9);
            };

            const saveBtn = document.getElementById('crop-save');
            const cancelBtn = document.getElementById('crop-cancel');

            const newSaveBtn = saveBtn.cloneNode(true);
            saveBtn.parentNode.replaceChild(newSaveBtn, saveBtn);
            newSaveBtn.addEventListener('click', onSave);

            const newCancelBtn = cancelBtn.cloneNode(true);
            cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);
            newCancelBtn.addEventListener('click', closeCropper);

            // Возвращаем исходные кнопки: на них висит обрезка обложек релизов
            function closeCropper() {
                cropper.destroy();
                cropModal.classList.add('hidden');
                newSaveBtn.replaceWith(saveBtn);
                newCancelBtn.replaceWith(cancelBtn);
            }
        };
        reader.readAsDataURL(file);
    });

    input.click();
}

function formatProfileTime(sec) {
    const num = Number(sec) || 0;
    if (num <= 0) return '0 мин';
    const h = Math.floor(num / 3600);
    const m = Math.floor((num % 3600) / 60);
    if (h > 0) return `${h} ч ${m} мин`;
    return `${m} мин`;
}

// ============================================================
// ПЛЕЙЛИСТЫ
// ============================================================

async function loadAdminPlaylists() {
    try {
        const isAdmin = currentProfile.role === 'admin';
        let query = window.supabaseClient.from('playlists').select('*, playlist_tracks(*)').order('created_at', { ascending: false });
        query = isAdmin ? query.or(`featured.eq.true,created_by.eq.${currentUser.id}`) : query.eq('created_by', currentUser.id).eq('featured', false);
        const { data, error } = await query;
        if (error) throw error;
        const playlists = (data || []).map(pl => ({
            id: pl.id,
            title: pl.title,
            cover_url: pl.cover_url || 'auto',
            description: pl.description || '',
            is_public: pl.is_public,
            featured: pl.featured,
            tracks: (pl.playlist_tracks || [])
                .sort((a, b) => (a.position || 0) - (b.position || 0))
                .map(t => {
                    const info = findTrackDataByFile(t.track_file);
                    return info || { file: t.track_file, title: t.track_title || t.track_file, artist: t.track_artist || '', cover: t.track_cover || 'placeholder.jpg' };
                }),
        }));
        return { playlists, error: null };
    } catch (e) {
        console.warn('[playlists] loadAdminPlaylists error:', e);
        return { playlists: [], error: e };
    }
}

// Ошибки Supabase человеческим языком
function describePlaylistError(err) {
    const code = err?.code || '';
    const msg = err?.message || String(err);
    if (['42P01', '42703', 'PGRST200', 'PGRST204', 'PGRST205'].includes(code)) {
        return `В базе не хватает таблиц или колонок для плейлистов. Запусти файл sql/playlists.sql в Supabase (SQL Editor). Ответ базы: ${msg}`;
    }
    if (code === '42501' || code === 'NO_ROWS') {
        return `База не разрешила изменить плейлист. Проверь, что у аккаунта роль admin, и запусти sql/playlists.sql в Supabase (SQL Editor). Ответ базы: ${msg}`;
    }
    return 'Ошибка: ' + msg;
}

// При запрете RLS база молча меняет 0 строк — превращаем это в ошибку
function requireChangedRows({ data, error }) {
    if (error) throw error;
    if (!data || data.length === 0) throw { code: 'NO_ROWS', message: 'изменено 0 строк' };
    return data;
}

function renderAdminPlaylistsSection(playlists, loadError = null) {
    const cards = playlists.map(pl => `
        <div class="profile-playlist-card" data-playlist-id="${escapeHtml(pl.id)}">
            <img alt="" onerror="this.onerror=null;this.src='photo/placeholder.jpg'">
            <div class="profile-playlist-card-title">${escapeHtml(pl.title)}</div>
            <div class="profile-playlist-card-meta">${pl.tracks.length} ${plural(pl.tracks.length, 'трек', 'трека', 'треков')}${pl.featured ? ', на главной' : pl.is_public ? '' : ', виден только тебе'}</div>
            <button class="profile-playlist-edit-btn" data-playlist-id="${escapeHtml(pl.id)}" type="button">
                Редактировать
            </button>
        </div>
    `).join('');

    return `
        <section class="profile-section">
            <h2 class="profile-section-title">
                Плейлисты
                <button class="profile-section-toggle" id="profile-new-playlist-btn" type="button">
                    + Создать плейлист
                </button>
            </h2>
            ${loadError ? `<div class="playlist-editor-error">${escapeHtml(describePlaylistError(loadError))}</div>`
                : playlists.length > 0
                ? `<div class="profile-playlists-grid">${cards}</div>`
                : `<div class="profile-archive-empty">Пока нет плейлистов. Нажми «+ Создать плейлист».</div>`}
        </section>
    `;
}

// Любая картинка → квадрат 800×800, чтобы в хранилище не лежали фото по 10 МБ
async function squareCover(file) {
    const bitmap = await createImageBitmap(file);
    const side = Math.min(bitmap.width, bitmap.height), canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(800, side);
    canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(done => canvas.toBlob(done, 'image/jpeg', 0.88));
    return new File([blob], 'cover.jpg', { type: 'image/jpeg' });
}

// Модалка редактора плейлиста
function openPlaylistEditor(playlistData = null, startTracks = []) {
    const isAdmin = currentProfile?.role === 'admin';
    closeNowPanelOnPhone();
    let modal = document.getElementById('profile-playlist-editor-modal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'profile-playlist-editor-modal';
        modal.className = 'modal';
        modal.innerHTML = `
            <div class="modal-content" style="max-width: 900px;">
                <span class="close" id="profile-playlist-editor-close">&times;</span>
                <h2 style="margin-bottom: 20px; font-weight: 800; font-size: 22px;" id="profile-playlist-editor-title">Новый плейлист</h2>

                <div class="playlist-editor-top">
                    <img id="playlist-editor-preview" class="playlist-editor-preview" alt="Обложка плейлиста"
                         onerror="this.src='photo/placeholder.jpg'">
                    <div class="playlist-editor-fields">
                        <div>
                            <label for="playlist-editor-name">Название плейлиста</label>
                            <input type="text" id="playlist-editor-name" class="dash-input" maxlength="80" placeholder="Например: Лучшее 2026">
                        </div>
                        <div>
                            <span class="playlist-editor-label">Обложка</span>
                            <div class="playlist-editor-chips" id="playlist-editor-styles"></div>
                        </div>
                        <div class="playlist-editor-chips" id="playlist-editor-palettes"></div>
                        <div>
                            <button type="button" class="ui-btn" id="playlist-editor-upload">Загрузить свою картинку</button>
                            <input type="file" id="playlist-editor-file" accept="image/*" hidden>
                            <input type="hidden" id="playlist-editor-cover">
                        </div>
                        <label class="ui-switch"><span><b>Открыт для других</b><small>Виден по ссылке и на твоей странице</small></span><input type="checkbox" id="playlist-editor-public"></label>
                        <label class="ui-switch" id="playlist-editor-featured-row"><span><b>Показать всем на главной</b><small>Это решает только админ</small></span><input type="checkbox" id="playlist-editor-featured"></label>
                    </div>
                </div>

                <div class="playlist-editor-columns">
                    <div>
                        <h3 class="playlist-editor-col-title">Треки в плейлисте (<span id="playlist-editor-count">0</span>)</h3>
                        <ul id="playlist-editor-selected" class="playlist-editor-list"></ul>
                    </div>
                    <div>
                        <h3 class="playlist-editor-col-title">Найти трек</h3>
                        <input type="text" id="playlist-editor-search" class="dash-input" placeholder="Поиск по названию / артисту / альбому" style="margin-bottom: 12px;">
                        <ul id="playlist-editor-results" class="playlist-editor-list"></ul>
                    </div>
                </div>

                <div class="playlist-editor-error" id="playlist-editor-error" role="alert" hidden></div>

                <div class="dash-footer-actions" style="margin-top: 20px;">
                    <button type="button" id="playlist-editor-delete" class="dash-cancel-btn" style="display:none;">Удалить плейлист</button>
                    <button type="button" id="playlist-editor-save" class="dash-submit-btn" style="flex: 1;">Сохранить</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
        modal.querySelector('#profile-playlist-editor-close').addEventListener('click', () => modal.classList.add('hidden'));
        modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.add('hidden'); });
    }

    // состояние
    let currentId = playlistData?.id || null;
    let selectedTracks = playlistData ? [...playlistData.tracks] : [...startTracks];
    let allTracksFlat = [];

    // собираем все треки из allAlbums (уникальные по file)
    const seen = new Set();
    allAlbums.forEach(album => {
        (album.tracks || []).forEach(t => {
            const key = t.file || '';
            if (!key || seen.has(key)) return;
            seen.add(key);
            allTracksFlat.push({
                file: key,
                title: t.title || key,
                artist: t.artist || album.artist || '',
                album: album.title || '',
                cover: resolveTrackCover(t, album),
            });
        });
    });

    const nameInput = modal.querySelector('#playlist-editor-name');
    const coverInput = modal.querySelector('#playlist-editor-cover');
    const searchInput = modal.querySelector('#playlist-editor-search');
    const selectedEl = modal.querySelector('#playlist-editor-selected');
    const resultsEl = modal.querySelector('#playlist-editor-results');
    const countEl = modal.querySelector('#playlist-editor-count');
    const deleteBtn = modal.querySelector('#playlist-editor-delete');
    const saveBtn = modal.querySelector('#playlist-editor-save');
    const titleEl = modal.querySelector('#profile-playlist-editor-title');

    nameInput.value = playlistData?.title || '';
    const publicInput = modal.querySelector('#playlist-editor-public');
    const featuredInput = modal.querySelector('#playlist-editor-featured');
    publicInput.checked = playlistData?.is_public !== false;
    featuredInput.checked = isAdmin && !!playlistData?.featured;
    modal.querySelector('#playlist-editor-featured-row').classList.toggle('hidden', !isAdmin);
    featuredInput.onchange = () => { if (featuredInput.checked) publicInput.checked = true; };
    publicInput.onchange = () => { if (!publicInput.checked) featuredInput.checked = false; };

    const fileInput = modal.querySelector('#playlist-editor-file');
    const uploadBtn = modal.querySelector('#playlist-editor-upload');
    uploadBtn.onclick = () => fileInput.click();
    fileInput.onchange = async () => {
        const file = fileInput.files[0];
        fileInput.value = '';
        if (!file) return;
        uploadBtn.disabled = true;
        uploadBtn.textContent = 'Загружаем…';
        try {
            coverInput.value = await uploadToStorage('covers', await squareCover(file), 'jpg');
            renderCover();
        } catch (e) { showError('Картинка не загрузилась: ' + (e.message || 'попробуй другую')); }
        uploadBtn.disabled = false;
        uploadBtn.textContent = 'Загрузить свою картинку';
    };
    searchInput.value = '';

    // ---------- обложка: рисованная (стиль + палитра) или своя ссылка ----------
    const previewEl = modal.querySelector('#playlist-editor-preview');
    const stylesEl = modal.querySelector('#playlist-editor-styles');
    const palettesEl = modal.querySelector('#playlist-editor-palettes');
    const errorEl = modal.querySelector('#playlist-editor-error');
    errorEl.hidden = true;

    let drawnCover = 'auto';
    if (playlistData && isGeneratedCover(playlistData.cover_url)) drawnCover = playlistData.cover_url;
    coverInput.value = playlistData && !isGeneratedCover(playlistData.cover_url) ? playlistData.cover_url : '';

    const getCover = () => coverInput.value.trim() || drawnCover;

    function renderCover() {
        const title = nameInput.value.trim() || 'Новый плейлист';
        const own = !!coverInput.value.trim();
        const isAuto = !drawnCover.startsWith('style:');
        const spec = getPlaylistCoverSpec(drawnCover, title);

        stylesEl.innerHTML = `
            <button type="button" class="playlist-editor-chip ${!own && isAuto ? 'active' : ''}" data-style="">Авто</button>
        ` + Object.entries(PLAYLIST_COVER_STYLES).map(([key, st]) => `
            <button type="button" class="playlist-editor-chip ${!own && !isAuto && spec.style === key ? 'active' : ''}" data-style="${key}">${st.label}</button>
        `).join('');
        palettesEl.innerHTML = PLAYLIST_COVER_PALETTES.map((p, i) => `
            <button type="button" class="playlist-editor-swatch ${!own && spec.palette === i ? 'active' : ''}" data-palette="${i}"
                    aria-label="Цвета ${i + 1}" style="background: conic-gradient(${p.bg} 0 33%, ${p.a} 0 66%, ${p.b} 0)"></button>
        `).join('');

        applyPlaylistCover(previewEl, { title, cover: getCover(), tracks: selectedTracks });
    }

    stylesEl.onclick = (e) => {
        const btn = e.target.closest('[data-style]');
        if (!btn) return;
        const { palette } = getPlaylistCoverSpec(drawnCover, nameInput.value.trim());
        drawnCover = btn.dataset.style ? `style:${btn.dataset.style}:${palette}` : 'auto';
        coverInput.value = '';
        renderCover();
    };
    palettesEl.onclick = (e) => {
        const btn = e.target.closest('[data-palette]');
        if (!btn) return;
        const { style } = getPlaylistCoverSpec(drawnCover, nameInput.value.trim());
        drawnCover = `style:${style}:${btn.dataset.palette}`;
        coverInput.value = '';
        renderCover();
    };
    nameInput.oninput = renderCover;

    function showError(text) {
        errorEl.textContent = text;
        errorEl.hidden = false;
        errorEl.scrollIntoView({ block: 'nearest' });
    }

    titleEl.textContent = playlistData ? 'Редактирование плейлиста' : 'Новый плейлист';
    deleteBtn.style.display = playlistData ? '' : 'none';

    function renderSelected() {
        renderCover();
        countEl.textContent = selectedTracks.length;
        if (selectedTracks.length === 0) {
            selectedEl.innerHTML = `<li class="playlist-editor-empty">Пока пусто. Добавь треки из списка</li>`;
            return;
        }
        selectedEl.innerHTML = selectedTracks.map((t, i) => `
            <li class="playlist-editor-item" data-index="${i}">
                <img src="${resolveCoverUrl(t.cover || 'placeholder.jpg')}" alt=""
                     onerror="this.src='photo/placeholder.jpg'">
                <div class="playlist-editor-item-info">
                    <div class="playlist-editor-item-title">${escapeHtml(t.title)}</div>
                    <div class="playlist-editor-item-artist">${escapeHtml(t.artist || '')}</div>
                </div>
                <button type="button" class="playlist-editor-remove" data-index="${i}" title="Убрать из плейлиста">&times;</button>
            </li>
        `).join('');
    }

    function renderResults(query) {
        const q = (query || '').trim().toLowerCase();
        const already = new Set(selectedTracks.map(t => t.file));

        const filtered = allTracksFlat.filter(t => {
            if (already.has(t.file)) return false;
            if (!q) return true;
            return (
                (t.title || '').toLowerCase().includes(q) ||
                (t.artist || '').toLowerCase().includes(q) ||
                (t.album || '').toLowerCase().includes(q)
            );
        }).slice(0, 60);

        if (filtered.length === 0) {
            resultsEl.innerHTML = `<li class="playlist-editor-empty">Ничего не найдено</li>`;
            return;
        }

        resultsEl.innerHTML = filtered.map(t => `
            <li class="playlist-editor-item playlist-editor-item-add" data-file="${escapeHtml(t.file)}">
                <img src="${resolveCoverUrl(t.cover || 'placeholder.jpg')}" alt=""
                     onerror="this.src='photo/placeholder.jpg'">
                <div class="playlist-editor-item-info">
                    <div class="playlist-editor-item-title">${escapeHtml(t.title)}</div>
                    <div class="playlist-editor-item-artist">${escapeHtml(t.artist || '')}</div>
                </div>
                <button type="button" class="playlist-editor-add" data-file="${escapeHtml(t.file)}" title="Добавить">+</button>
            </li>
        `).join('');
    }

    // делегированные клики
    selectedEl.onclick = (e) => {
        const btn = e.target.closest('.playlist-editor-remove');
        if (!btn) return;
        const idx = parseInt(btn.dataset.index, 10);
        if (!isNaN(idx)) {
            selectedTracks.splice(idx, 1);
            renderSelected();
            renderResults(searchInput.value);
        }
    };

    resultsEl.onclick = (e) => {
        const btn = e.target.closest('.playlist-editor-add');
        if (!btn) return;
        const file = btn.dataset.file;
        const t = allTracksFlat.find(x => x.file === file);
        if (!t) return;
        selectedTracks.push({
            file: t.file,
            title: t.title,
            artist: t.artist,
            cover: t.cover,
        });
        renderSelected();
        renderResults(searchInput.value);
    };

    searchInput.oninput = () => renderResults(searchInput.value);

    deleteBtn.onclick = async () => {
        if (!currentId) return;
        if (!confirm('Удалить плейлист навсегда?')) return;
        try {
            requireChangedRows(await window.supabaseClient
                .from('playlists').delete().eq('id', currentId).select());
            modal.classList.add('hidden');
            if (isProfilePageOpen()) renderProfilePage();
            loadMyPlaylists().then(loadUserPlaylists);
        } catch (err) {
            showError(describePlaylistError(err));
        }
    };

    saveBtn.onclick = async () => {
        const title = nameInput.value.trim();
        if (!title) return showError('Укажите название плейлиста');
        if (selectedTracks.length === 0) return showError('Добавьте хотя бы один трек');
        // Плейлист на экране узнаём по названию, поэтому двух одинаковых быть не должно
        const same = [...customPlaylists, ...autoPlaylists].find(p => p.title === title && String(p.id) !== String(currentId));
        if (title === 'Избранное' || same) return showError('Такое название уже занято, придумай другое');
        const coverUrl = getCover();
        errorEl.hidden = true;

        saveBtn.disabled = true;
        const originalText = saveBtn.textContent;
        saveBtn.textContent = 'Сохранение...';

        try {
            let playlistId = currentId;
            if (currentId) {
                requireChangedRows(await window.supabaseClient
                    .from('playlists')
                    .update({ title, cover_url: coverUrl, is_public: publicInput.checked, ...(isAdmin && { featured: featuredInput.checked }) })
                    .eq('id', currentId)
                    .select());
            } else {
                const { data: created, error } = await window.supabaseClient
                    .from('playlists')
                    .insert({
                        title,
                        cover_url: coverUrl,
                        created_by: currentUser.id,
                        is_public: publicInput.checked,
                        ...(isAdmin && { featured: featuredInput.checked }),
                    })
                    .select()
                    .single();
                if (error) throw error;
                playlistId = created.id;
                currentId = playlistId;
            }

            // пересобираем треки плейлиста
            const { error: clearError } = await window.supabaseClient
                .from('playlist_tracks')
                .delete()
                .eq('playlist_id', playlistId);
            if (clearError) throw clearError;

            if (selectedTracks.length > 0) {
                const rows = selectedTracks.map((t, i) => ({
                    playlist_id: playlistId,
                    track_file: t.file,
                    track_title: t.title,
                    track_artist: t.artist || '',
                    track_cover: t.cover || 'placeholder.jpg',
                    position: i,
                }));
                const { error } = await window.supabaseClient
                    .from('playlist_tracks')
                    .insert(rows);
                if (error) throw error;
            }

            modal.classList.add('hidden');
            if (isProfilePageOpen()) renderProfilePage();
            loadMyPlaylists().then(loadUserPlaylists); // сразу обновляем раздел на главной
        } catch (err) {
            showError(describePlaylistError(err));
        } finally {
            saveBtn.disabled = false;
            saveBtn.textContent = originalText;
        }
    };

    renderSelected();
    renderResults('');
    modal.classList.remove('hidden');
    modal.querySelector('.modal-content').scrollTop = 0;
}

window.openProfilePage = openProfilePage;
window.closeProfilePage = closeProfilePage;
