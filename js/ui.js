// ============================================================
// js/ui.js — общие мелочи: окно-шторка, всплывающая подсказка
// ============================================================

const UI_ICONS = {
    list: '<path d="M4 6h11M4 12h11M4 18h7"/><path d="M18 13v8M14 17h8"/>',
    dislike: '<path d="M17 2v12M17 14l-5 8c-1.6 0-2.5-1-2.5-2.5V15H4.7a2.2 2.2 0 0 1-2.2-2.6l1.4-8A2.8 2.8 0 0 1 6.6 2H17M17 14h3.5V2H17"/>',
    moon: '<path d="M21 13.5A9 9 0 1 1 10.5 3a7 7 0 0 0 10.5 10.5z"/>',
    together: '<path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="2.5" y="14" width="4.5" height="7" rx="2"/><rect x="17" y="14" width="4.5" height="7" rx="2"/>',
    bell: '<path d="M18 9a6 6 0 0 0-12 0c0 6-2.5 7.5-2.5 7.5h17S18 15 18 9z"/><path d="M10 20.5a2.3 2.3 0 0 0 4 0"/>',
    sliders: '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>',
    comment: '<path d="M21 12a8 8 0 0 1-8 8H4l2-3.5A8 8 0 1 1 21 12z"/>',
};
function uiIcon(name, size = 18) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${UI_ICONS[name]}</svg>`;
}

function plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b > 1 && b < 5 ? few : many;
}

function avatarHtml(url, size = 40) {
    return `<img class="ui-avatar" src="${escapeHtml(url || 'photo/placeholder.jpg')}" alt="" width="${size}" height="${size}" onerror="this.onerror=null;this.src='photo/placeholder.jpg'">`;
}

// ---------- Подсказка внизу ----------
let toastTimer = null;
function toast(text) {
    document.querySelector('.ui-toast')?.remove();
    const el = document.createElement('div');
    el.className = 'ui-toast';
    el.setAttribute('role', 'status');
    el.textContent = text;
    (document.querySelector('dialog[open]') || document.body).appendChild(el);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.remove(), 3500);
}

// Ошибка базы человеческим языком
function dbErrorText(error) {
    if (error?.code === 'P0001') return error.message;                 // текст из нашей же проверки
    if (error?.code === '42501') return 'Сейчас это действие тебе недоступно';
    return navigator.onLine === false ? 'Нет интернета' : 'Не получилось. Попробуй ещё раз';
}

// ---------- Шторка ----------
// path — если у окна есть свой адрес (например, профиль человека)
function openSheet({ title, html = '', className = '', path = null, onClose = null }) {
    closeSheets();
    const back = window.location.pathname + window.location.search;
    const dialog = document.createElement('dialog');
    dialog.className = 'ui-sheet ' + className;
    dialog.innerHTML = `
        <div class="ui-sheet-head">
            <h2>${escapeHtml(title)}</h2>
            <button type="button" class="ui-sheet-close" aria-label="Закрыть">&times;</button>
        </div>
        <div class="ui-sheet-body">${html}</div>
    `;
    dialog.keepUrl = false;
    dialog.addEventListener('close', () => {
        dialog.remove();
        if (path && !dialog.keepUrl && window.location.pathname === path) safePushState(back === path ? BASE_PATH : back);
        onClose?.();
    });
    dialog.querySelector('.ui-sheet-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    document.body.appendChild(dialog);
    dialog.showModal();
    if (path) safePushState(path);
    return dialog;
}

// Страница сменилась: окно закрываем, адрес не трогаем
function closeSheets() {
    document.querySelectorAll('dialog.ui-sheet').forEach(d => { d.keepUrl = true; d.close(); d.remove(); });
}

// На телефоне «Сейчас играет» закрывает весь экран: убираем перед переходом
function closeNowPanelOnPhone() {
    if (window.innerWidth <= 768 && lyricsPanel.classList.contains('open')) lyricsCloseBtn.click();
}

function requireLogin(what) {
    if (currentUser && currentProfile) return true;
    const sheet = openSheet({
        title: 'Нужен вход',
        html: `<p>${escapeHtml(what)}</p><button type="button" class="ui-btn ui-btn-main">Войти через Discord</button>`,
    });
    sheet.querySelector('.ui-btn').addEventListener('click', loginWithDiscord);
    return false;
}

async function copyText(text, done = 'Ссылка скопирована') {
    try { await navigator.clipboard.writeText(text); toast(done); }
    catch (e) { window.prompt('Скопируй ссылку:', text); }
}
