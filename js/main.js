// ============================================================
// js/main.js — точка входа: инициализация, загрузка данных, роутинг
// ============================================================

document.addEventListener('DOMContentLoaded', () => {

    // 1. Найти все DOM-элементы
    initDom();

    // 1.1 Обработчики для элементов, у которых мы убрали inline onclick (для Discord CSP)
    document.getElementById('mobile-nav-profile')?.addEventListener('click', () => {
        if (currentUser && currentProfile) openProfilePage();
        else loginWithDiscord();
    });

    // 1.15 Аккаунт, звук, комментарии, друзья
    initAccount();
    initPlayback();
    initComments();
    initNotifications();

    // 1.2 Инициализация авторизации
    authReady = initAuth();

    // 1.5 Левая панель навигации и нижнее меню на телефоне
    initSidebar();
    initMobile();
    initModalTextFit();
    // Приложение для Android открывает по любому адресу сам плеер, поэтому ссылка там не нужна
    if (window.FartifyNative) document.querySelector('.about-link')?.remove();

    // 2. Общие настройки плеера
    setUserVolume(isPhone() ? 1 : 0.7); // на телефоне громкость меняют кнопками самого телефона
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

    // 11. Загружаем данные и запускаем сайт (js/catalog.js)
    catalogReady = loadCatalog();
    initParty();
    initDiscordStatus();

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