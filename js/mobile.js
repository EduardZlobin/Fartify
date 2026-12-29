// ============================================================
// js/mobile.js — нижнее меню и жесты на телефоне
// ============================================================

function initMobile() {
    initMobileNav();
    initHeroSwipe();
    initSheetSwipe();
    initLongPress();
}

// ---------- Нижнее меню ----------
function initMobileNav() {
    const go = (path) => {
        safePushState(path);
        handleRouting();
        window.scrollTo(0, 0);
    };

    document.getElementById('mobile-nav-home')?.addEventListener('click', () => go(BASE_PATH));
    document.getElementById('mobile-nav-guess')?.addEventListener('click', () => go(BASE_PATH + 'guess'));

    document.getElementById('mobile-nav-search')?.addEventListener('click', () => {
        // Открытый релиз или плейлист закрывает шапку, а в угадайке поиск выключен
        const covered = document.querySelector('.modal:not(.hidden)');
        if (covered || document.body.classList.contains('guessing-mode')) go(BASE_PATH);
        document.getElementById('search-input').focus();
    });

    // Без входа кнопка профиля ведёт в Discord, так и подпишем
    const auth = document.getElementById('auth-container');
    const label = document.querySelector('#mobile-nav-profile span');
    if (auth && label) {
        const sync = () => { label.textContent = auth.querySelector('.auth-login-btn') ? 'Войти' : 'Профиль'; };
        new MutationObserver(sync).observe(auth, { childList: true });
        sync();
    }
}

function updateMobileNav(active) {
    document.getElementById('mobile-nav-home')?.classList.toggle('active', active !== 'guess' && active !== 'profile');
    document.getElementById('mobile-nav-guess')?.classList.toggle('active', active === 'guess');
    document.getElementById('mobile-nav-profile')?.classList.toggle('active', active === 'profile');
}

// ---------- Листание афиши пальцем ----------
function initHeroSwipe() {
    const hero = document.getElementById('hero-new-release');
    if (!hero) return;
    let x = 0, y = 0;

    hero.addEventListener('touchstart', (e) => {
        x = e.touches[0].clientX;
        y = e.touches[0].clientY;
        stopHeroNewCarouselAuto();
    }, { passive: true });

    hero.addEventListener('touchend', (e) => {
        const dx = e.changedTouches[0].clientX - x;
        const dy = e.changedTouches[0].clientY - y;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
            goToHeroNewSlide(__heroNewCarouselIndex + (dx < 0 ? 1 : -1));
        }
        startHeroNewCarouselAuto();
    }, { passive: true });
}

// ---------- «Сейчас играет»: потянуть вниз, чтобы закрыть ----------
function initSheetSwipe() {
    const panel = document.getElementById('lyrics-panel');
    const content = panel?.querySelector('.lyrics-content');
    if (!content) return;
    let startY = null, shift = 0;

    const reset = () => {
        startY = null;
        shift = 0;
        panel.style.transition = '';
        panel.style.transform = '';
    };

    content.addEventListener('touchstart', (e) => {
        const canDrag = window.innerWidth <= 768
            && content.scrollTop <= 0
            && !panel.classList.contains('lyrics-fullscreen-open')
            && !e.target.closest('.lyrics-text-preview, button');
        startY = canDrag ? e.touches[0].clientY : null;
        shift = 0;
    }, { passive: true });

    content.addEventListener('touchmove', (e) => {
        if (startY === null) return;
        shift = e.touches[0].clientY - startY;
        if (shift < 0) { reset(); return; }
        if (e.cancelable) e.preventDefault();
        panel.style.transition = 'none';
        panel.style.transform = `translateY(${shift}px)`;
    }, { passive: false });

    content.addEventListener('touchend', () => {
        if (startY === null) return;
        const close = shift > 110;
        reset();
        if (close) document.getElementById('lyrics-close-btn').click();
    });
    content.addEventListener('touchcancel', reset);
}

// ---------- Долгое нажатие на трек ----------
// На Android браузер сам шлёт contextmenu, на айфоне его нет.
function initLongPress() {
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!isIOS) return;

    let timer = null, fired = false, x = 0, y = 0;

    document.addEventListener('touchstart', (e) => {
        fired = false;
        clearTimeout(timer);
        const row = e.target.closest('.track-row, .queue-item, .rec-card');
        if (!row || e.touches.length > 1) return;
        x = e.touches[0].clientX;
        y = e.touches[0].clientY;
        timer = setTimeout(() => {
            fired = true;
            row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y }));
        }, 500);
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
        const t = e.touches[0];
        if (Math.hypot(t.clientX - x, t.clientY - y) > 10) clearTimeout(timer);
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
        clearTimeout(timer);
        if (fired && e.cancelable) e.preventDefault(); // чтобы трек не включился следом
        fired = false;
    }, { passive: false });
}
