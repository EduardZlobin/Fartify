// ============================================================
// js/main.js — точка входа: инициализация, загрузка данных, роутинг
// ============================================================

document.addEventListener('DOMContentLoaded', () => {

    // 1. Найти все DOM-элементы
    initDom();

    // 1.1 Обработчики для элементов, у которых мы убрали inline onclick (для Discord CSP)
    document.getElementById('dashboard-close-btn')?.addEventListener('click', () => {
        document.getElementById('dashboard-modal').classList.add('hidden');
    });

    document.getElementById('mobile-nav-home')?.addEventListener('click', () => {
        window.history.pushState({}, '', '/');
        handleRouting();
    });

    document.getElementById('mobile-nav-search')?.addEventListener('click', () => {
        document.getElementById('search-input').focus();
        window.scrollTo(0, 0);
    });

    document.getElementById('mobile-nav-guess')?.addEventListener('click', () => {
        window.history.pushState({}, '', '/guess');
        handleRouting();
    });

    document.getElementById('mobile-nav-profile')?.addEventListener('click', () => {
        if (currentUser && currentProfile) openProfilePage();
        else loginWithDiscord();
    });

    // 1.2 Инициализация авторизации
    authReady = initAuth();

    // 1.5 Левая панель навигации
    initSidebar();

    // 2. Общие настройки плеера
    audio.volume = 0.7;
    updateVolumeUI();

    // 3. Локальные данные
    loadFavorites();
    loadBlockedTracks();
    initContextMenu();

    // 4. Share feature — ДО handleRouting, чтобы window.fartifyShare был доступен
    initShareFeature();

    // 5. Эквалайзер
    initEqualizer();
    // 5.5 Полноэкранный визуализатор
    initVisualizer();

    // 6. Обработчики плеера
    setupPlayerEvents();

    // 7. Обработчики караоке и сайдбара
    setupLyricsEvents();
    setupLyricsResize();

    // 8. Обработчики очереди
    setupQueueEvents();

    // 9. Обработчики остальных секций
    setupSearchEvents();
    setupDataEvents();
    setupAlbumsEvents();
    setupArtistEvents();
    setupPlaylistEvents();
    setupRecentEvents();
    initReviewsPage();

    // 10. Начальная инициализация ?path=
    (function initPath() {
        const params = new URLSearchParams(window.location.search);
        const path = params.get('path');
        if (!path) return;

        initialPath = true;
        const cleanPath = String(path).replace(/^\/+/, '');
        if (!cleanPath) return;

        let target = '/' + cleanPath;
        if (BASE_PATH !== '/' && !target.startsWith(BASE_PATH)) {
            target = BASE_PATH.replace(/\/$/, '') + target;
        }
        safeReplaceState(target);
    })();

    // 11. Загружаем данные и запускаем сайт
    Promise.all([
        fetch('data.json').then(r => r.json()),
        fetch('artists.json').then(r => r.json()).catch(() => []),
        fetch('text.json').then(r => r.json()).catch(() => []),
        fetch('track-covers.json').then(r => r.json()).catch(() => []),
        fetch('critics.json').then(r => r.json()).catch(() => []),
        fetch('artist-of-year.json').then(r => r.json()).catch(() => null),
        fetch('live_text.json').then(r => r.json()).catch(() => ({})),
        fetch('release-info.json').then(r => r.json()).catch(() => ({})),
        fetch('custom-playlists.json').then(r => r.json()).catch(() => []),
        fetch('feats.json').then(r => r.json()).catch(() => ({}))
    ])
    .then(async ([albumsData, artistsData, textData, trackCoverData, critics, aoyData, liveData, releaseInfoData, customPlaylistsData, featsDataRaw]) => {

        let baseAlbums = albumsData || [];

        // ★ Подгружаем релизы из Supabase (ТОЛЬКО НЕ АРХИВНЫЕ)
        try {
            if (window.supabaseClient) {
                const { data: dbReleases, error } = await window.supabaseClient
                    .from('releases')
                    .select('*, tracks(*)')
                    .eq('is_archived', false)
                    .order('created_at', { ascending: false });

                if (!error && dbReleases) {
                    const formattedDbAlbums = dbReleases.map(rel => ({
                        title: rel.title,
                        artist: rel.artist,
                        cover: rel.cover_url,
                        date: rel.release_date,
                        label: rel.label,
                        tracks: (rel.tracks || []).map(t => ({
                            file: t.file_url,
                            title: t.title,
                            duration: t.duration,
                            plays: "0",
                            feat_artists: t.feat_artists || []
                        }))
                    }));

                    baseAlbums = [...formattedDbAlbums, ...albumsData];
                }
            }
        } catch (e) {
            console.warn("Не удалось загрузить релизы из БД:", e);
        }

        allAlbums = baseAlbums;

        artistsMap = {};
        if (Array.isArray(artistsData)) artistsData.forEach(a => { artistsMap[a.name] = a; });

        texts = {};
        if (Array.isArray(textData)) textData.forEach(t => { texts[t.file] = t.text; });

        trackCovers = {};
        if (Array.isArray(trackCoverData)) trackCoverData.forEach(t => { trackCovers[t.file] = t.cover; });

        criticsData = critics || [];
        liveTexts = liveData || {};
        releaseInfo = releaseInfoData || {};
        featsData = featsDataRaw || {};

        try {
            buildCustomPlaylists(customPlaylistsData);
        } catch (e) { console.error('Ошибка кастомных плейлистов:', e); }

                // ★ Подгружаем плейлисты, созданные через админку
        try {
            const { data: dbPlaylists, error: plErr } = await window.supabaseClient
                .from('playlists')
                .select('*, playlist_tracks(*)')
                .order('created_at', { ascending: false });

            if (!plErr && Array.isArray(dbPlaylists)) {
                dbPlaylists.forEach(pl => {
                    const tracks = (pl.playlist_tracks || [])
                        .sort((a, b) => (a.position || 0) - (b.position || 0))
                        .map(t => {
                            const info = findTrackDataByFile(t.track_file);
                            return {
                                file: t.track_file,
                                title: t.track_title || (info && info.title) || t.track_file,
                                artist: t.track_artist || (info && info.artist) || '',
                                cover: t.track_cover || (info && info.cover) || 'placeholder.jpg',
                                albumTitle: (info && info.albumTitle) || '',
                                duration: (info && info.duration) || '0:00',
                                plays: '',
                            };
                        });
                    customPlaylists.push({
                        id: pl.id,
                        title: pl.title,
                        cover: pl.cover_url || 'photo/placeholder.jpg',
                        description: pl.description || '',
                        tracks,
                    });
                });
                if (typeof renderCustomPlaylists === 'function') renderCustomPlaylists();
            }
        } catch (e) {
            console.warn('Не удалось загрузить плейлисты из БД:', e);
        }

        try {
            if (typeof loadPlayCounts === 'function') {
                await loadPlayCounts();
            }
        } catch (e) { console.warn('Статистика не загрузилась:', e); }

        // Рендер секций
        try { buildUniqueArtists(allAlbums); } catch (e) { console.error('buildUniqueArtists:', e); }
        try { buildPlaylists(); } catch (e) { console.error('buildPlaylists:', e); }

        try {
            setupForYouSort();
            renderAlbums(sortAlbums(allAlbums, currentForYouSort));
        } catch (e) { console.error('renderAlbums (Для вас):', e); }

        try { generateAutoPlaylists(); } catch (e) { console.error('generateAutoPlaylists:', e); }
        try { renderRecent(); } catch (e) { console.error('renderRecent:', e); }
        try { renderArtistOfYear(aoyData); } catch (e) { console.error('renderArtistOfYear:', e); }
        try { renderNewReleases(); } catch (e) { console.error('renderNewReleases:', e); }

        callFitAfterRender();

        // Роутинг
        try {
            handleRouting();
            goToSlide(currentSlide);
            startCarouselAuto();
            updatePlaybackUI();
        } catch (e) { console.error('Routing error:', e); }

        if (!initialPath && (getRelativePath() === '/' || getRelativePath() === '/profile' || getRelativePath() === BASE_PATH.replace(/\/$/, ''))) {
            restorePlayerFromState();
        }

        try { tryHandleShareParams(); } catch (e) { console.error('share params:', e); }
        try { loadSponsorsFromJson(); } catch (e) { console.error('sponsors:', e); }
    })
    .catch(err => console.error('КРИТИЧЕСКАЯ ОШИБКА ЗАГРУЗКИ ДАННЫХ:', err));

    // 12. Клик по <a> — перехват внутренних ссылок
    document.addEventListener('click', function(e) {
        if (e.defaultPrevented) return;
        if (e.button !== 0) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;

        const target = e.target.closest('a');
        if (!target) return;

        const tgt = target.getAttribute('target');
        if (tgt && tgt !== '_self') return;
        if (target.hasAttribute('download')) return;
        if (target.dataset.noRouter === '1') return;

        const href = target.getAttribute('href');
        if (!href) return;
        if (href.startsWith('#')) return;
        if (/^(mailto:|tel:|javascript:)/i.test(href)) return;

        let url;
        try { url = new URL(href, window.location.origin); }
        catch { return; }
        if (url.origin !== window.location.origin) return;

        e.preventDefault();

        const targetPath = url.pathname + url.search;
        const currentFull = window.location.pathname + window.location.search;
        if (targetPath === currentFull) return;

        previousPath = currentFull;

        if (safePushState(targetPath)) {
            handleRouting();
        }
    });

    // 13. popstate — кнопка назад/вперёд
    window.addEventListener('popstate', function() {
        if (window.__popstateTimer) clearTimeout(window.__popstateTimer);
        window.__popstateTimer = setTimeout(handleRouting, 0);
    });

    window.addEventListener('popstate', () => updateSidebarActive());

    // 14. Публичный API для внешнего кода
    window.playTrack = (track, album) => {
        clearManualContext();
        stopGlobalShuffle();
        currentAlbum = album;
        const index = album.tracks.findIndex(t => t.file === track.file);
        if (index !== -1) playTrackByIndex(index);
    };

    // 15. Глобальный перехватчик кликов по именам артистов
    document.addEventListener('click', handleArtistLinkClick, true);
});