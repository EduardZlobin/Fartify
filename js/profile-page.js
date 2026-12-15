// ============================================================
// js/profile-page.js — Личный кабинет (юзер / артист / админ)
// ============================================================

let __profileViewArtist = null;

// ---------- Вход в личный кабинет ----------
async function openProfilePage(artistName = null) {
    const page = document.getElementById('profile-page');
    if (!page) return;

    if (!currentUser || !currentProfile) {
        alert('Войдите, чтобы открыть личный кабинет');
        return;
    }

    if (typeof stopGlobalShuffle === 'function') stopGlobalShuffle();

    page.classList.remove('hidden');
    document.body.style.overflow = 'hidden';

    if (currentProfile.role === 'artist') {
        __profileViewArtist = currentProfile.artist_id || '';
    } else if (currentProfile.role === 'admin') {
        __profileViewArtist = artistName || __profileViewArtist || currentProfile.artist_id || '';
    } else {
        __profileViewArtist = null;
    }

    await renderProfilePage();
}

function closeProfilePage() {
    const page = document.getElementById('profile-page');
    if (!page) return;
    page.classList.add('hidden');
    page.innerHTML = '';
    document.body.style.overflow = '';
}

// ---------- Рендер ----------
async function renderProfilePage() {
    const page = document.getElementById('profile-page');
    if (!page) return;

    const isArtist = currentProfile.role === 'artist';
    const isAdmin  = currentProfile.role === 'admin';
    const isStaff  = isArtist || isAdmin;

    // ★ Загружаем статистику за текущий месяц
    const userStats = await loadCurrentMonthStats();

    // ★ Топ-5 + топ-50
    const top5  = userStats.slice(0, 5);
    const top50 = userStats;

    // ★ Избранное
    const favTracks = favorites.map(f => ({
        file: f.file,
        title: f.title,
        artist: f.artist,
        cover: f.cover || 'placeholder.jpg',
    }));

    // ★ Общее время за 30 дней
    const totalSeconds30d = await loadTotalSecondsLast30d();

    // ★ Шапка
    const header = isStaff ? renderStaffHeader() : renderUserHeader();

    // ★ Тело
    let body = '';

    // Топ-5
    body += `
        <section class="profile-section">
            <h2 class="profile-section-title">
                Топ треков за месяц
                ${top50.length > 5 ? `<button class="profile-section-toggle" id="profile-show-all">Открыть все</button>` : ''}
            </h2>
            ${top5.length > 0 ? renderTrackListHTML(top5, false) : `<div class="profile-archive-empty">Ты ещё ничего не слушал в этом месяце</div>`}
        </section>
    `;

    // Избранное
    body += `
        <section class="profile-section">
            <div class="profile-favorites">
                <div class="profile-favorites-title">💜 Избранное</div>
                ${favTracks.length > 0 ? `
                    <div class="profile-favorites-grid">
                        ${favTracks.map(f => `
                            <div class="profile-favorites-item" data-file="${escapeHtml(f.file)}">
                                <img src="${resolveCoverUrl(f.cover)}" alt=""
                                     onerror="this.src='photo/placeholder.jpg'">
                                <div class="title">${escapeHtml(f.title)}</div>
                                <div class="artist">${escapeHtml(f.artist || '')}</div>
                            </div>
                        `).join('')}
                    </div>
                ` : `<div class="profile-favorites-empty">Пока пусто. Добавляй треки в избранное, и они появятся здесь.</div>`}
            </div>
        </section>
    `;

    // Общее время за 30 дней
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

    // ★ Если артист/админ — блоки «Архив», «Музыка», «Популярные треки», «Самый популярный трек», «Ещё с этим»
    if (isStaff && __profileViewArtist) {
        body += await renderStaffSections(__profileViewArtist);
    }

    page.innerHTML = `
        <div class="profile-topbar">
            <button class="profile-back-btn" id="profile-back-btn">← Назад</button>
        </div>
        ${header}
        ${body}
    `;

    // ★ Слушатели
    page.querySelector('#profile-back-btn')?.addEventListener('click', closeProfilePage);
    page.querySelector('#profile-show-all')?.addEventListener('click', () => openAllTracksModal(top50));

    // ★ Клик по треку → воспроизвести
    page.querySelectorAll('.profile-track-row').forEach(row => {
        row.addEventListener('click', () => {
            const file = row.dataset.file;
            playProfileTrack(file);
        });
    });

    // ★ Клик по избранному → открыть релиз
    page.querySelectorAll('.profile-favorites-item').forEach(item => {
        item.addEventListener('click', () => {
            const file = item.dataset.file;
            const fav = favorites.find(f => f.file === file);
            if (!fav) return;
            const album = allAlbums.find(a => a.title === fav.albumTitle && a.tracks?.some(t => t.file === file));
            if (album) openModal(album, getAlbumType(album.tracks.length));
        });
    });

    // ★ Аватар артиста (замена)
    page.querySelector('#profile-artist-avatar-edit')?.addEventListener('click', () => {
        openArtistAvatarEditor();
    });

    // ★ Кнопка «Добавить релиз»
    page.querySelector('#profile-add-release-btn')?.addEventListener('click', () => {
        if (typeof openDashboard === 'function') openDashboard({ editReleaseId: null });
    });

    // ★ Селект артиста у админа
    page.querySelector('#profile-artist-select')?.addEventListener('change', (e) => {
        __profileViewArtist = e.target.value;
        renderProfilePage();
    });

    // ★ Кнопки у архивных релизов
    page.querySelectorAll('.profile-archive-edit-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = btn.dataset.releaseId;
            closeProfilePage();
            if (typeof openDashboard === 'function') openDashboard({ editReleaseId: id });
        });
    });

    // ★ Клик по карточке архивного релиза → модалка релиза (с треками и «Редактировать»)
    page.querySelectorAll('.profile-archive-card').forEach(card => {
        card.addEventListener('click', () => {
            const id = card.dataset.releaseId;
            openArchivedReleaseModal(id);
        });
    });

    if (typeof updatePlaybackUI === 'function') updatePlaybackUI();
}

// ---------- Шапка: юзер ----------
function renderUserHeader() {
    return `
        <header class="profile-header">
            <div class="profile-avatar-wrap">
                <img class="profile-avatar" src="${currentProfile.avatar_url || 'photo/placeholder.jpg'}" alt=""
                     onerror="this.src='photo/placeholder.jpg'">
            </div>
            <div class="profile-names">
                <div class="profile-name-main">${escapeHtml(currentProfile.username || 'Пользователь')}</div>
                <div class="profile-name-sub">${escapeHtml(currentProfile.discord_id || '')}</div>
            </div>
        </header>
    `;
}

// ---------- Шапка: артист / админ ----------
function renderStaffHeader() {
    const artistName = __profileViewArtist || currentProfile.artist_id || 'Артист';
    const artistData = artistsMap[artistName] || {};
    const artistPhoto =
        currentProfile.artist_avatar_url ||
        artistData.photo ||
        artistData.avatar ||
        artistData.image ||
        'placeholder.jpg';

    const artistOptions = Object.values(artistsMap)
        .map(a => a.name)
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b));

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
        <header class="profile-header">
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
                <div class="profile-name-main">
                    ${escapeHtml(artistName)}
                </div>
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
        </header>
    `;
}

// ---------- Блоки артиста ----------
async function renderStaffSections(artistName) {
    let html = '';

    // Архив (только свои релизы артиста, у админа — все)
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
                                <div class="date">Архив · ${r.tracks?.length || 0} треков</div>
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

    // ★ Музыка / Популярные / Самый популярный / Ещё с этим
    // Используем существующие функции artists.js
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
                <div class="profile-track-row" data-file="${escapeHtml(t.file || '')}" style="cursor:pointer;">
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

        // Текущий месяц в формате YYYY-MM-01
        const now = new Date();
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
        const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
        const monthFrom = monthStart.toISOString().split('T')[0];
        const monthTo = monthEnd.toISOString().split('T')[0];

        const { data, error } = await window.supabaseClient
            .from('user_track_stats')
            .select('*')
            .eq('user_id', user.id)
            .gte('month', monthFrom)
            .lt('month', monthTo)
            .order('seconds_listened', { ascending: false });

        if (error || !data) return [];

        // Агрегируем по file
        const map = {};
        data.forEach(row => {
            const f = row.file;
            if (!map[f]) map[f] = { file: f, seconds: 0, plays: 0 };
            map[f].seconds += Number(row.seconds_listened) || 0;
            map[f].plays   += Number(row.plays) || 0;
        });

        // Обогащаем названиями/обложками
        const result = Object.values(map).map(t => {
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

        return result;
    } catch (e) {
        console.warn('[profile] loadCurrentMonthStats error:', e);
        return [];
    }
}

// ---------- Общее время за 30 дней ----------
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

// ---------- Архивные релизы ----------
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

// ---------- Найти инфо о треке по file ----------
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

    // Ищем трек в allAlbums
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

    (data.tracks || []).forEach((t, i) => {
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
            // Воспроизведение: создаём псевдо-альбом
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

    modal.querySelector('#profile-archive-edit-btn').addEventListener('click', () => {
        modal.classList.add('hidden');
        closeProfilePage();
        if (typeof openDashboard === 'function') openDashboard({ editReleaseId: releaseId });
    });

    modal.classList.remove('hidden');
}

// ---------- Замена аватара артиста (с кроппером) ----------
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

            let cropper = new Cropper(cropImg, {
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

                    // Обновляем artistsMap и файл? artists.json — статический.
                    // Но мы можем хранить в localStorage или в profile.
                    // Самый простой путь — сохранить в profiles.artist_avatar_url (нужно создать колонку).
                    const { data: { user } } = await window.supabaseClient.auth.getUser();
                    if (user) {
                        await window.supabaseClient.from('profiles').update({
                            artist_avatar_url: publicUrl
                        }).eq('id', user.id);
                    }

                    if (artistsMap[artistName]) {
                        artistsMap[artistName].photo = publicUrl;
                    }

                    cropper.destroy();
                    cropper = null;
                    cropModal.classList.add('hidden');
                    renderProfilePage();
                }, 'image/jpeg', 0.9);
            };

            const saveBtn = document.getElementById('crop-save');
            const cancelBtn = document.getElementById('crop-cancel');

            // Вешаем одноразовые обработчики
            const newSaveBtn = saveBtn.cloneNode(true);
            saveBtn.parentNode.replaceChild(newSaveBtn, saveBtn);
            newSaveBtn.addEventListener('click', onSave);

            const newCancelBtn = cancelBtn.cloneNode(true);
            cancelBtn.parentNode.replaceChild(newCancelBtn, cancelBtn);
            newCancelBtn.addEventListener('click', () => {
                cropper.destroy();
                cropper = null;
                cropModal.classList.add('hidden');
            });
        };
        reader.readAsDataURL(file);
    });

    input.click();
}

// ---------- Форматирование ----------
function formatProfileTime(sec) {
    const num = Number(sec) || 0;
    if (num <= 0) return '0 мин';
    const h = Math.floor(num / 3600);
    const m = Math.floor((num % 3600) / 60);
    if (h > 0) return `${h} ч ${m} мин`;
    return `${m} мин`;
}

// Экспорт
window.openProfilePage = openProfilePage;
window.closeProfilePage = closeProfilePage;