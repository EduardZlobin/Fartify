// ============================================================
// js/utils.js — чистые функции: форматирование, экранирование, slug
// ============================================================

// ---------- SVG-иконки ----------
function getPlaySvg(size) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 21,12 5,21"/></svg>`;
}

function getPauseSvg(size) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="3" width="6" height="18" rx="0.5"/><rect x="14" y="3" width="6" height="18" rx="0.5"/></svg>`;
}

// ---------- Экранирование ----------
// Телефон, в том числе повёрнутый набок. Те же условия, что в css/mobile.css
function isPhone() {
    return window.matchMedia('(max-width: 768px), (pointer: coarse) and (max-height: 500px)').matches;
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// ---------- Время и длительность ----------
function parseDurationToSeconds(durStr) {
    if (!durStr) return 0;
    const parts = durStr.split(':').map(Number);
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
}

function formatSecondsToDuration(totalSec) {
    const mins = Math.floor(totalSec / 60);
    const secs = Math.floor(totalSec % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function getTotalDuration(tracks) {
    const totalSec = tracks.reduce((sum, t) => sum + parseDurationToSeconds(t.duration || '0:00'), 0);
    return formatSecondsToDuration(totalSec);
}

function formatTime(sec) {
    const mins = Math.floor(sec / 60) || 0;
    const secs = Math.floor(sec % 60) || 0;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

// ---------- Тип релиза ----------
function getAlbumType(count) {
    if (count === 1) return 'Сингл';
    if (count >= 2 && count <= 3) return 'Макси-сингл';
    if (count >= 4 && count <= 8) return 'EP';
    return 'Альбом';
}

// ---------- Свежий релиз ----------
function isFreshRelease(dateStr) {
    if (!dateStr) return false;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const d = new Date(dateStr);
    if (isNaN(d)) return false;
    d.setHours(0, 0, 0, 0);
    const diffDays = (today - d) / (1000 * 60 * 60 * 24);
    return diffDays >= 0 && diffDays < 10;
}

function formatReleaseDate(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr);
    if (isNaN(d)) return dateStr;
    const months = [
        'Января','Февраля','Марта','Апреля','Мая','Июня',
        'Июля','Августа','Сентября','Октября','Ноября','Декабря'
    ];
    return `${d.getDate()} ${months[d.getMonth()]}`;
}

// ---------- URL / роутинг ----------
function safeDecode(s) {
    if (typeof s !== 'string') return '';
    try { return decodeURIComponent(s); }
    catch { return s; }
}

function getRelativePath() {
    let p = window.location.pathname || '/';
    if (BASE_PATH !== '/' && p.startsWith(BASE_PATH)) {
        p = '/' + p.slice(BASE_PATH.length);
    }
    p = p.replace(/\/+$/, '') || '/';
    return p;
}

// ---------- Адреса страниц ----------
// /release/vse-grehi-eduarda-zlobina. По этим адресам лежат готовые страницы для поисковиков
// и мессенджеров, их делает tools/build-pages.py. Правила здесь и там должны совпадать.
const SLUG_LETTERS = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm',
    н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch',
    ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g'
};

function pageSlug(text) {
    return String(text || '').toLowerCase()
        .replace(/[а-яёіїєґ]/g, c => SLUG_LETTERS[c])
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'x';
}

function artistPath(name) {
    return BASE_PATH + 'Artist/' + pageSlug(name);
}

// Одно название у двух исполнителей — добавляем имя
function releaseSlug(album) {
    const slug = pageSlug(album.title);
    const twin = allAlbums.some(a => a.artist !== album.artist && pageSlug(a.title) === slug);
    return twin ? slug + '-' + pageSlug(album.artist) : slug;
}

function releasePath(album) {
    return BASE_PATH + 'release/' + releaseSlug(album);
}

// Одно название у двух разных треков — добавляем имя файла
function trackSlug(track) {
    const slug = pageSlug(track.title);
    const twin = allAlbums.some(a => a.tracks.some(t => t.file !== track.file && pageSlug(t.title) === slug));
    return twin ? slug + '-' + pageSlug(track.file.split('/').pop().replace(/\.[^.]+$/, '')) : slug;
}

// Не /track/: эти адреса перехватывает обработчик на Cloudflare и подставляет свою картинку
function trackPath(track) {
    return BASE_PATH + 'song/' + trackSlug(track);
}

// Старые ссылки с полным названием тоже работают
function findReleaseByPath(name) {
    return allAlbums.find(a => a.title === name)
        || allAlbums.find(a => releaseSlug(a) === name)
        || allAlbums.find(a => pageSlug(a.title) === name)
        || null;
}

function findArtistByPath(name) {
    const album = allAlbums.find(a => a.artist === name) || allAlbums.find(a => pageSlug(a.artist) === name);
    return album ? album.artist : null;
}

// ---------- Slug для треков ----------
function normalizeTrackSlug(str) {
    return String(str || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[_\u2010-\u2015\-]+/g, ' ')
        .replace(/[^\p{L}\p{N}\s]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function slugifyTrackTitle(title) {
    const cleaned = String(title || '')
        .normalize('NFKC')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .trim()
        .replace(/\s+/g, '_');
    return cleaned || 'track';
}

// ---------- Обрезка строк для имени файла ----------
function safeFileName(str, fallback = 'file') {
    const cleaned = String(str || '')
        .replace(/[\\/:*?"<>|]/g, '_')
        .slice(0, 60)
        .trim();
    return cleaned || fallback;
}

// ★ Универсальная функция для путей обложек
// Полная картинка: нужна только там, где обложка крупная
function resolveFullCoverUrl(path) {
    if (!path) return 'photo/placeholder.jpg';
    // Если путь начинается с http, возвращаем как есть (ссылка из БД)
    if (path.startsWith('http') || path.startsWith('data:') || path.startsWith('/')) {
        return path;
    }
    // Иначе это локальный файл
    return path.startsWith('photo/') ? path : `photo/${path}`;
}

// Уменьшенная копия локальной обложки (их делает tools/make-thumbs.py).
// Если копии нет, картинка сама переключится на полную — см. useFullCover
function resolveCoverUrl(path) {
    const full = resolveFullCoverUrl(path);
    return /^photo\/[^/]+\.(png|jpe?g)$/i.test(full)
        ? full.replace('photo/', 'photo/thumb/') + '.webp'
        : full;
}

// Не нашлась уменьшенная копия — ставим полную. false: это была не копия
function useFullCover(img) {
    const src = img.getAttribute('src') || '';
    if (!/^photo\/thumb\/.+\.webp$/.test(src)) return false;
    img.src = src.replace('photo/thumb/', 'photo/').replace(/\.webp$/, '');
    return true;
}

// Срабатывает раньше onerror самой картинки, который ставит заглушку
window.addEventListener('error', (e) => {
    if (e.target instanceof HTMLImageElement && useFullCover(e.target)) e.stopImmediatePropagation();
}, true);

// Крупная обложка: сразу показываем уменьшенную, полную подставляем, когда скачается
function showFullCover(img, path) {
    const full = resolveFullCoverUrl(path);
    const small = resolveCoverUrl(path);
    img.dataset.fullCover = full;
    img.src = small;
    if (small === full) return;
    const loader = new Image();
    loader.onload = () => {
        if (img.dataset.fullCover === full && img.getAttribute('src') === small) img.src = full;
    };
    loader.src = full;
}

// ---------- Длинный текст в карточке релиза и плейлиста ----------
// Название уменьшается, пока весь текст не поместится рядом с обложкой.
// На телефоне текст стоит под обложкой, там название занимает не больше 3 строк.
const MODAL_TITLE_MIN = 15;

function fitModalText(title) {
    const info = title.parentElement;
    const cover = info.previousElementSibling;
    if (!info.offsetWidth || !cover) return;

    title.classList.remove('is-clamped');
    title.style.fontSize = '';
    title.style.overflowWrap = 'normal';   // сначала пробуем обойтись без разрыва слов

    let size = parseFloat(getComputedStyle(title).fontSize);
    const isColumn = getComputedStyle(info.parentElement).flexDirection === 'column';
    const maxTitleHeight = size * 1.08 * 3 + 2;
    const isTooBig = () => title.scrollWidth > title.clientWidth + 1
        || (isColumn ? title.offsetHeight > maxTitleHeight : info.offsetHeight > cover.offsetHeight + 1);

    while (size > MODAL_TITLE_MIN && isTooBig()) {
        size -= 1;
        title.style.fontSize = size + 'px';
    }

    title.style.overflowWrap = '';
    if (isTooBig()) title.classList.add('is-clamped');
}

function initModalTextFit() {
    ['modal-title', 'playlist-modal-title'].forEach(id => {
        const title = document.getElementById(id);
        if (!title) return;
        const fit = () => fitModalText(title);
        new MutationObserver(fit).observe(title, { childList: true, characterData: true, subtree: true });
        // окно открылось или поменяло ширину
        let width = 0;
        new ResizeObserver(([entry]) => {
            const w = Math.round(entry.contentRect.width);
            if (w === width) return;
            width = w;
            fit();
        }).observe(title.parentElement.parentElement);
        document.fonts?.ready.then(fit);
    });
}
