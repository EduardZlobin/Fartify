// ============================================================
// js/wrapped.js — личные итоги года: истории с музыкой
// ============================================================
//
// Каждый видит только свои итоги: база отдаёт статистику лишь её владельцу.
// Чтобы сделать итоги следующего года, поменяйте WRAPPED_YEAR и WRAPPED_SINCE.

const WRAPPED_YEAR = 2026;
const WRAPPED_SINCE = '5 декабря'; // с этого дня в 2026-м записывали, кто что слушал
const WRAPPED_LOGIN_KEY = 'fartify_wrapped_after_login';

let wrapped = null; // открытый показ

// ---------- Данные ----------
async function loadWrappedStats() {
    const { data, error } = await window.supabaseClient
        .from('user_track_stats')
        .select('file, seconds_listened, first_played_at')
        .eq('user_id', currentUser.id)
        .gte('month', `${WRAPPED_YEAR}-01-01`)
        .lt('month', `${WRAPPED_YEAR + 1}-01-01`);
    if (error) throw error;

    const byFile = new Map();
    (data || []).forEach(row => {
        const t = byFile.get(row.file) || { file: row.file, seconds: 0, first: row.first_played_at };
        t.seconds += Number(row.seconds_listened) || 0;
        if (row.first_played_at < t.first) t.first = row.first_played_at;
        byFile.set(row.file, t);
    });

    const total = [...byFile.values()].reduce((sum, t) => sum + t.seconds, 0);
    const catalog = new Map();
    allAlbums.forEach(album => album.tracks.forEach(t => {
        if (!catalog.has(t.file)) catalog.set(t.file, { title: t.title.trim(), artist: album.artist, cover: resolveTrackCover(t, album), length: parseDurationToSeconds(t.duration) });
    }));

    // Удалённые и архивные треки входят в общее время, но показать их нельзя
    const tracks = [...byFile.values()]
        .filter(t => t.seconds > 0 && catalog.has(t.file))
        .map(t => ({ ...t, ...catalog.get(t.file) }))
        .sort((a, b) => b.seconds - a.seconds);

    const byArtist = new Map();
    tracks.forEach(t => {
        const a = byArtist.get(t.artist) || { name: t.artist, seconds: 0, tracks: [] };
        a.seconds += t.seconds;
        a.tracks.push(t);
        byArtist.set(t.artist, a);
    });
    const artists = [...byArtist.values()].sort((a, b) => b.seconds - a.seconds);
    artists.forEach(a => { a.photo = artistsMap[a.name]?.avatar || a.tracks[0].cover; });

    return {
        total, tracks, artists,
        catalogSize: catalog.size,
        first: [...tracks].sort((a, b) => new Date(a.first) - new Date(b.first))[0] || null
    };
}

// ---------- Слова ----------
function wrPlural(n, one, few, many) {
    const d = n % 10, h = n % 100;
    const word = h >= 11 && h <= 14 ? many : d === 1 ? one : d >= 2 && d <= 4 ? few : many;
    return `${n.toLocaleString('ru-RU')} ${word}`;
}

function wrTime(sec) {
    const min = Math.max(1, Math.round(sec / 60));
    if (min < 60) return wrPlural(min, 'минута', 'минуты', 'минут');
    return `${Math.floor(min / 60)} ч ${min % 60} мин`;
}

function wrCompareTotal(sec) {
    const hours = Math.round(sec / 3600);
    if (hours >= 24) return `Если слушать без перерыва, выйдет ${wrPlural(Math.floor(hours / 24), 'сутки', 'суток', 'суток')}${hours % 24 ? ` и ${wrPlural(hours % 24, 'час', 'часа', 'часов')}` : ''}.`;
    const films = Math.floor(sec / 5400);
    if (films >= 1) return `За это время можно посмотреть ${wrPlural(films, 'фильм', 'фильма', 'фильмов')}. Ты выбрал Fartify.`;
    return 'Это короче одного фильма. Зато теперь есть куда расти.';
}

function wrCharacter(s) {
    const song = s.tracks[0].seconds / s.total;
    const artist = s.artists[0].seconds / s.total;
    const percent = x => Math.round(x * 100) + '%';
    if (s.tracks.length >= s.catalogSize * 0.6) return ['Всеядный', `Ты послушал ${s.tracks.length} из ${s.catalogSize} треков Fartify. Мимо тебя почти ничего не прошло.`];
    if (song >= 0.35 && s.tracks.length > 1) return ['Однолюб', `${percent(song)} твоего времени забрал один трек. Остальные знали, на что шли.`];
    if (artist >= 0.7 && s.tracks.length > 3) return ['Фанат', `${percent(artist)} твоего времени звучал ${s.artists[0].name}. Это уже серьёзно.`];
    if (s.tracks.length >= 20) return ['Искатель', `${wrPlural(s.tracks.length, 'трек', 'трека', 'треков')} и ${wrPlural(s.artists.length, 'исполнитель', 'исполнителя', 'исполнителей')}. Ты не сидел на одном месте.`];
    return ['На разогреве', 'Ты только распробовал Fartify. Самое громкое впереди.'];
}

// Размер заголовка: короткое крупно, а длинное слово не вылезает за край
function wrFit(text, max) {
    const longest = Math.max(...text.split(/\s+/).map(w => w.length));
    const byLength = text.length <= 10 ? max : text.length <= 20 ? max * 0.74 : text.length <= 36 ? max * 0.54 : max * 0.42;
    return `font-size:${Math.min(byLength, 112 / longest).toFixed(1)}cqw`;
}

// ---------- Истории ----------
// disc — где пластинка (css/wrapped.css), label — картинка на ней, song — какой трек играет
function buildWrappedScenes(s) {
    const e = escapeHtml;
    const img = (cover, cls = '') => `<img class="${cls}" src="${resolveCoverUrl(cover)}" alt="" onerror="this.style.visibility='hidden'">`;
    const name = currentProfile?.username || '';

    if (!s.tracks.length) {
        return [{
            id: 'empty', last: true,
            html: `<h2 class="wr-title" style="font-size:12cqw">В ${WRAPPED_YEAR} мы ещё не были знакомы</h2>
                <p class="wr-text">Итоги собираются из того, что ты слушаешь, когда вошёл в аккаунт. В этом году всё запишем.</p>
                <div class="wr-actions"><button type="button" class="wr-btn" data-wr="close">Пойти слушать</button></div>`
        }];
    }

    const [top] = s.tracks;
    const [artist] = s.artists;
    const pick = i => (s.tracks[i] || top).file;
    const loops = top.length ? Math.floor(top.seconds / top.length) : 0;
    const [role, roleText] = wrCharacter(s);
    const scenes = [];

    scenes.push({
        id: 'intro', time: 6000, song: pick(1), label: currentProfile?.avatar_url || top.cover,
        html: `<p class="wr-kicker">${name ? e(name) + ', это' : 'Это'} твой год на Fartify</p>
            <h2 class="wr-year">${String(WRAPPED_YEAR).split('').map((d, i) => `<span style="--i:${i}">${d}</span>`).join('')}</h2>`
    });

    const minutes = Math.max(1, Math.round(s.total / 60));
    scenes.push({
        id: 'minutes', time: 7500, song: pick(1),
        html: `<p class="wr-kicker">Ты слушал музыку</p>
            <h2 class="wr-number" data-count="${minutes}" style="font-size:${Math.min(28, 112 / minutes.toLocaleString('ru-RU').length).toFixed(1)}cqw">${minutes.toLocaleString('ru-RU')}</h2>
            <p class="wr-unit">${wrPlural(minutes, 'минуту', 'минуты', 'минут').split(' ').pop()}</p>
            <p class="wr-text">${wrCompareTotal(s.total)}</p>
            ${WRAPPED_SINCE ? `<p class="wr-note">Считаем с ${WRAPPED_SINCE}: раньше Fartify не записывал, кто что слушал.</p>` : ''}`
    });

    if (s.tracks.length >= 6) {
        const covers = [...new Set(s.tracks.map(t => t.cover))].slice(0, 15);
        const wall = Array.from({ length: 15 }, (_, i) => covers[i % covers.length]);
        scenes.push({
            id: 'variety', time: 7000, song: pick(2),
            html: `<div class="wr-wall">${wall.map((c, i) => `<span style="--i:${i}">${img(c)}</span>`).join('')}</div>
                <div class="wr-bottom"><h2 class="wr-title" style="font-size:13cqw">${wrPlural(s.tracks.length, 'разный трек', 'разных трека', 'разных треков')}</h2>
                <p class="wr-text">и ${wrPlural(s.artists.length, 'исполнитель', 'исполнителя', 'исполнителей')}. Всего на Fartify сейчас ${wrPlural(s.catalogSize, 'трек', 'трека', 'треков')}.</p></div>`
        });
    }

    if (s.tracks.length >= 3 && s.first) {
        const day = new Date(s.first.first).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
        scenes.push({
            id: 'first', time: 6500, song: s.first.file, label: s.first.cover,
            html: `<p class="wr-kicker">${day}. Первый трек в твоей истории</p>
                <h2 class="wr-title" style="${wrFit(s.first.title, 15)}">${e(s.first.title)}</h2>
                <p class="wr-text">${e(s.first.artist)}</p>`
        });
    }

    scenes.push({
        id: 'song', time: 8500, song: top.file, label: top.cover,
        html: `<p class="wr-kicker">Главный трек года</p>
            <div class="wr-sleeve">${img(top.cover)}</div>
            <div class="wr-bottom"><h2 class="wr-title" style="${wrFit(top.title, 13)}">${e(top.title)}</h2>
            <p class="wr-text">${e(top.artist)}</p>
            <p class="wr-text wr-strong">${wrTime(top.seconds)}${loops >= 2 ? `. Это ${wrPlural(loops, 'раз', 'раза', 'раз')} подряд от начала до конца` : ''}</p></div>`
    });

    if (s.tracks.length >= 3) {
        const five = s.tracks.slice(0, 5);
        scenes.push({
            id: 'top', time: 9500, song: pick(3),
            html: `<h2 class="wr-title" style="font-size:13cqw">${five.length === 5 ? 'Топ-5 песен' : 'Твой топ'}</h2>
                <ol class="wr-list">${five.map((t, i) => `<li style="--i:${five.length - 1 - i};--w:${Math.max(8, t.seconds / top.seconds * 100).toFixed(1)}%">
                    ${img(t.cover)}<div><b>${e(t.title)}</b><span>${e(t.artist)}</span><i></i></div><em>${wrTime(t.seconds)}</em></li>`).join('')}</ol>`
        });
    }

    const other = artist.tracks.find(t => t.file !== top.file) || artist.tracks[0];
    scenes.push({
        id: 'artist', time: 8000, song: other.file, label: artist.photo,
        html: `<p class="wr-kicker">Исполнитель года</p>
            <div class="wr-bottom"><h2 class="wr-title" style="${wrFit(artist.name, 16)}">${e(artist.name)}</h2>
            <p class="wr-text wr-strong">${wrTime(artist.seconds)}, это ${Math.round(artist.seconds / s.total * 100)}% твоей музыки</p>
            ${artist.tracks.length > 1 ? `<p class="wr-text">Ты послушал ${wrPlural(artist.tracks.length, 'трек', 'трека', 'треков')} этого исполнителя</p>` : ''}</div>`
    });

    scenes.push({
        id: 'role', time: 7000, song: pick(4),
        html: `<p class="wr-kicker">Кто ты такой</p>
            <h2 class="wr-title" style="${wrFit(role, 19)}">${role}</h2>
            <p class="wr-text">${e(roleText)}</p>`
    });

    scenes.push({
        id: 'final', last: true, song: top.file, label: top.cover,
        html: `<h2 class="wr-title" style="font-size:13cqw">Твой<br>${WRAPPED_YEAR}</h2>
            <dl class="wr-sum">
                <div><dt>Музыки</dt><dd>${wrTime(s.total)}</dd></div>
                <div><dt>Исполнитель</dt><dd>${e(artist.name)}</dd></div>
                <div><dt>Песни</dt><dd>${s.tracks.slice(0, 5).map(t => `<span>${e(t.title)}</span>`).join('')}</dd></div>
            </dl>
            <div class="wr-actions">
                <button type="button" class="wr-btn" data-wr="share">Поделиться</button>
                <button type="button" class="wr-btn wr-btn-quiet" data-wr="replay">Ещё раз</button>
            </div>`
    });
    return scenes;
}

// ---------- Музыка ----------
// Свой проигрыватель: итоги не попадают в статистику и не сбивают очередь
function createWrappedMusic() {
    const players = [new Audio(), new Audio()];
    players.forEach(p => { p.preload = 'auto'; p.volume = 0; });
    const loud = isPhone() ? 1 : Math.max(0.15, audio.volume);
    let active = 0, file = null, muted = false, paused = false;

    const url = f => f.startsWith('http') ? f : `music/${f}`;
    const fade = setInterval(() => players.forEach((p, i) => {
        const goal = i === active && !muted && !paused ? loud : 0;
        const next = p.volume + Math.sign(goal - p.volume) * Math.min(0.06, Math.abs(goal - p.volume));
        p.volume = Math.min(1, Math.max(0, next));
        if (!goal && p.volume < 0.01 && !p.paused) p.pause();
    }), 50);

    const start = () => players[active].play().then(() => wrapped?.showSound(!muted), err => {
        // Браузер не дал включить звук без нажатия: включим по следующему касанию
        if (err.name === 'NotAllowedError') wrapped?.showSound(false);
    });

    return {
        play(nextFile) {
            if (!nextFile || nextFile === file) { if (!paused && !muted && file) start(); return; }
            file = nextFile;
            active = 1 - active;
            const p = players[active];
            p.src = url(nextFile);
            p.volume = 0;
            // начинаем не со вступления, а с середины песни
            p.onloadedmetadata = () => { if (p.duration > 40) p.currentTime = p.duration * 0.3; };
            p.onended = () => { p.currentTime = 0; if (!paused && !muted) start(); };
            if (!paused && !muted) start();
        },
        setPaused(value) { paused = value; if (!paused && !muted && file) start(); },
        toggle() {
            muted = !muted && !players[active].paused;
            if (!muted) start();
            return !muted;
        },
        stop() { clearInterval(fade); players.forEach(p => { p.onended = p.onloadedmetadata = null; p.pause(); p.removeAttribute('src'); p.load(); }); }
    };
}

// ---------- Показ ----------
async function openWrapped() {
    if (wrapped) return;
    await authReady;
    if (!currentUser) {
        try { sessionStorage.setItem(WRAPPED_LOGIN_KEY, '1'); } catch (e) {}
        loginWithDiscord();
        return;
    }
    let stats;
    try { stats = await loadWrappedStats(); }
    catch (e) {
        console.warn('[wrapped]', e);
        alert('Итоги не загрузились. Проверь интернет и попробуй ещё раз.');
        return;
    }
    if (!wrapped) startWrapped(stats);
}

// После входа через Discord возвращаем человека к итогам (вызывается из catalog.js)
function resumeWrappedAfterLogin() {
    try {
        if (!sessionStorage.getItem(WRAPPED_LOGIN_KEY)) return;
        sessionStorage.removeItem(WRAPPED_LOGIN_KEY);
    } catch (e) { return; }
    Promise.resolve(authReady).then(() => { if (currentUser) openWrapped(); });
}

function startWrapped(stats) {
    const scenes = buildWrappedScenes(stats);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const resumePlayer = !audio.paused;
    const focusBack = document.activeElement;
    if (resumePlayer) audio.pause();

    const icon = d => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
    const ICONS = {
        pause: icon('<path d="M8 5v14M16 5v14"/>'), play: icon('<path d="M7 4.5v15l12-7.5z"/>'),
        sound: icon('<path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>'),
        mute: icon('<path d="M11 5 6 9H3v6h3l5 4z"/><path d="m16 9.5 5 5m0-5-5 5"/>'), close: icon('<path d="M6 6l12 12M18 6 6 18"/>'),
        prev: icon('<path d="m15 5-7 7 7 7"/>'), next: icon('<path d="m9 5 7 7-7 7"/>')
    };

    const root = document.createElement('div');
    root.className = 'wr';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', `Итоги ${WRAPPED_YEAR} года`);
    root.innerHTML = `
        <button type="button" class="wr-side" data-wr="prev" aria-label="Назад">${ICONS.prev}</button>
        <div class="wr-stage" tabindex="-1">
            <div class="wr-disc" aria-hidden="true"><div class="wr-vinyl"><div class="wr-label"></div></div></div>
            <div class="wr-scene" aria-live="polite"></div>
            <div class="wr-top">
                <div class="wr-bars" aria-hidden="true">${scenes.map(() => '<span><i></i></span>').join('')}</div>
                <div class="wr-tools">
                    <span class="wr-brand">Fartify ${WRAPPED_YEAR}</span>
                    <button type="button" data-wr="pause" aria-label="Пауза">${ICONS.pause}</button>
                    <button type="button" data-wr="sound" aria-label="Выключить звук">${ICONS.sound}</button>
                    <button type="button" data-wr="close" aria-label="Закрыть">${ICONS.close}</button>
                </div>
            </div>
        </div>
        <button type="button" class="wr-side" data-wr="next" aria-label="Дальше">${ICONS.next}</button>`;
    document.body.appendChild(root);
    document.body.classList.add('wr-open');

    const stage = root.querySelector('.wr-stage');
    const box = root.querySelector('.wr-scene');
    const label = root.querySelector('.wr-label');
    const bars = [...root.querySelectorAll('.wr-bars i')];
    const button = name => root.querySelector(`.wr-tools [data-wr="${name}"]`);

    let index = -1, elapsed = 0, last = 0, frame = 0;
    let stopped = false;  // нажали паузу
    let held = false;     // держат палец
    const music = createWrappedMusic();

    const isPaused = () => stopped || held || document.hidden;
    const sync = () => {
        root.classList.toggle('is-paused', isPaused());
        music.setPaused(isPaused());
        button('pause').innerHTML = stopped ? ICONS.play : ICONS.pause;
        button('pause').setAttribute('aria-label', stopped ? 'Продолжить' : 'Пауза');
    };

    function show(i) {
        if (i < 0) i = 0;
        if (i >= scenes.length) return;
        index = i;
        elapsed = 0;
        const scene = scenes[i];
        stage.dataset.scene = scene.id;
        if (scene.label) {
            const src = resolveCoverUrl(scene.label);
            if (label.dataset.src !== src) {
                label.dataset.src = src;
                const pic = new Image();
                pic.alt = '';
                pic.onerror = () => pic.remove();
                pic.src = src;
                label.appendChild(pic);
                while (label.children.length > 2) label.firstChild.remove();
            }
        }
        box.innerHTML = `<div class="wr-page">${scene.html}</div>`;
        bars.forEach((bar, n) => { bar.style.transform = `scaleX(${n < i || (n === i && scene.last) ? 1 : 0})`; });
        root.querySelector('.wr-side[data-wr="prev"]').disabled = i === 0;
        root.querySelector('.wr-side[data-wr="next"]').disabled = i === scenes.length - 1;
        music.play(scene.song);

        const number = box.querySelector('[data-count]');
        if (number && !calm) {
            const goal = Number(number.dataset.count);
            const begin = performance.now();
            const tick = now => {
                if (!number.isConnected) return;
                const p = Math.min(1, Math.max(0, now - begin - 300) / 1900);
                number.textContent = Math.round(goal * (1 - Math.pow(1 - p, 4))).toLocaleString('ru-RU');
                if (p < 1) requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
        }
    }

    function loop(now) {
        const delta = Math.min(100, now - last);
        last = now;
        const scene = scenes[index];
        if (!isPaused() && !scene.last) {
            elapsed += delta;
            bars[index].style.transform = `scaleX(${Math.min(1, elapsed / scene.time)})`;
            if (elapsed >= scene.time) show(index + 1);
        }
        frame = requestAnimationFrame(loop);
    }

    function close(fromHistory = false) {
        if (!wrapped) return;
        wrapped = null;
        cancelAnimationFrame(frame);
        music.stop();
        window.removeEventListener('popstate', onBack, true);
        window.removeEventListener('keydown', onKey, true);
        document.removeEventListener('visibilitychange', sync);
        root.remove();
        document.body.classList.remove('wr-open');
        if (!fromHistory) {
            // убираем запись, которую добавили при открытии, и не даём роутеру перерисовать страницу
            window.addEventListener('popstate', ev => ev.stopImmediatePropagation(), { capture: true, once: true });
            window.history.back();
        }
        if (resumePlayer) audio.play().catch(() => {});
        focusBack?.focus?.({ preventScroll: true });
    }

    const actions = {
        close: () => close(),
        prev: () => show(elapsed > 1500 && index > 0 && !scenes[index].last ? index : index - 1),
        next: () => show(index + 1),
        replay: () => show(0),
        pause: () => { stopped = !stopped; sync(); },
        sound: () => wrapped.showSound(music.toggle()),
        share: btn => shareWrapped(stats, btn)
    };

    root.addEventListener('click', ev => {
        const btn = ev.target.closest('[data-wr]');
        if (btn) actions[btn.dataset.wr](btn);
    });

    // Касание слева — назад, справа — дальше, удержание — пауза
    let downAt = 0;
    stage.addEventListener('pointerdown', ev => {
        if (ev.button || ev.target.closest('button')) return;
        downAt = performance.now();
        held = true;
        sync();
    });
    const release = ev => {
        if (!held) return;
        held = false;
        sync();
        if (ev.type !== 'pointerup' || performance.now() - downAt > 280) return;
        const r = stage.getBoundingClientRect();
        if (ev.clientX < r.left || ev.clientX > r.right) return;
        actions[(ev.clientX - r.left) / r.width < 0.33 ? 'prev' : 'next']();
    };
    root.addEventListener('pointerup', release);
    root.addEventListener('pointercancel', release);
    root.addEventListener('pointerleave', release);
    root.addEventListener('contextmenu', ev => ev.preventDefault());

    function onKey(ev) {
        ev.stopPropagation(); // горячие клавиши плеера сейчас не нужны
        if (ev.key === 'Tab') {
            const all = [...root.querySelectorAll('button:not(:disabled)')].filter(b => b.offsetParent);
            const at = all.indexOf(document.activeElement);
            ev.preventDefault();
            all[(at + (ev.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
            return;
        }
        const onButton = ev.target.closest?.('button');
        const key = { Escape: 'close', ArrowLeft: 'prev', ArrowRight: 'next', ' ': onButton ? null : 'pause', m: 'sound', ь: 'sound' }[ev.key];
        if (!key) return;
        ev.preventDefault();
        actions[key]();
    }
    function onBack(ev) { ev.stopImmediatePropagation(); close(true); }

    wrapped = {
        close,
        showSound(on) {
            button('sound').innerHTML = on ? ICONS.sound : ICONS.mute;
            button('sound').setAttribute('aria-label', on ? 'Выключить звук' : 'Включить звук');
        }
    };
    window.history.pushState({ wrapped: true }, '', location.href); // «Назад» на телефоне закроет истории
    window.addEventListener('popstate', onBack, true);
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', sync);

    stage.focus({ preventScroll: true });
    show(0);
    last = performance.now();
    frame = requestAnimationFrame(loop);
}

// ---------- Картинка с итогами ----------
async function drawWrappedCard(s) {
    const W = 1080, H = 1920;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const c = canvas.getContext('2d');
    try { await Promise.all([document.fonts.load('60px "Dela Gothic One"', 'Аa'), document.fonts.load('600 40px "Golos Text"', 'Аa')]); } catch (e) {}
    const load = cover => new Promise(done => {
        const pic = new Image();
        pic.crossOrigin = 'anonymous';
        pic.onload = () => done(pic);
        pic.onerror = () => done(null);
        pic.src = new URL(resolveFullCoverUrl(cover), document.baseURI).href;
    });
    const top = s.tracks.slice(0, 5);
    const [main, ...covers] = await Promise.all([load(s.artists[0].photo), ...top.map(t => load(t.cover))]);
    const square = (pic, x, y, size) => {
        if (!pic) return;
        const side = Math.min(pic.width, pic.height);
        c.drawImage(pic, (pic.width - side) / 2, (pic.height - side) / 2, side, side, x, y, size, size);
    };
    const line = (text, x, y, font, color, max = W - x - 80) => {
        c.font = font;
        c.fillStyle = color;
        let t = String(text);
        if (c.measureText(t).width > max) { while (t && c.measureText(t + '…').width > max) t = t.slice(0, -1); t = t.trim() + '…'; }
        c.fillText(t, x, y);
    };
    const display = size => `${size}px "Dela Gothic One", sans-serif`;
    const body = (size, weight = 600) => `${weight} ${size}px "Golos Text", sans-serif`;

    c.fillStyle = '#3b6ae1';
    c.fillRect(0, 0, W, H);

    // пластинка с исполнителем года
    const x = 820, y = 470, r = 560;
    c.fillStyle = '#05070b';
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.strokeStyle = '#1b2130';
    c.lineWidth = 2;
    for (let i = 250; i < r; i += 12) { c.beginPath(); c.arc(x, y, i, 0, 7); c.stroke(); }
    c.save();
    c.beginPath(); c.arc(x, y, 235, 0, 7); c.clip();
    c.fillStyle = '#9dbcff';
    c.fillRect(x - 235, y - 235, 470, 470);
    square(main, x - 235, y - 235, 470);
    c.restore();
    c.fillStyle = '#3b6ae1';
    c.beginPath(); c.arc(x, y, 20, 0, 7); c.fill();

    line('Мой', 80, 190, display(96), '#f5f8ff');
    line(WRAPPED_YEAR, 80, 320, display(132), '#f5f8ff');
    c.fillStyle = '#090b10';
    c.fillRect(0, 960, W, H - 960);
    line(wrTime(s.total), 80, 1090, display(78), '#9dbcff');
    line('музыки на Fartify', 80, 1144, body(36), '#f5f8ff');
    line('Исполнитель года', 80, 1232, body(32, 500), '#a0abbf');
    line(s.artists[0].name, 80, 1292, display(50), '#f5f8ff');
    top.forEach((t, i) => {
        const rowY = 1340 + i * 96;
        square(covers[i], 80, rowY, 78);
        line(t.title, 184, rowY + 36, body(36, 700), '#f5f8ff');
        line(t.artist, 184, rowY + 70, body(28, 500), '#a0abbf');
    });
    line('fartify.vip', 80, 1872, display(38), '#9dbcff');
    return new Promise(done => canvas.toBlob(done, 'image/png'));
}

async function shareWrapped(stats, btn) {
    btn.disabled = true;
    try {
        const blob = await drawWrappedCard(stats);
        const file = new File([blob], `fartify-${WRAPPED_YEAR}.png`, { type: 'image/png' });
        if (isPhone() && navigator.canShare?.({ files: [file] })) {
            try { await navigator.share({ files: [file] }); return; }
            catch (e) { if (e.name === 'AbortError') return; }
        }
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 20000);
        btn.textContent = 'Картинка сохранена';
    } catch (e) {
        console.warn('[wrapped] картинка:', e);
        btn.textContent = 'Не получилось, попробуй ещё раз';
    } finally { btn.disabled = false; }
}

// ---------- Карточка в личном кабинете ----------
function renderWrappedCardHTML() {
    return `
        <section class="profile-section">
            <button type="button" class="wr-card" id="profile-wrapped">
                <span class="wr-card-disc" aria-hidden="true"></span>
                <span class="wr-card-title">Итоги ${WRAPPED_YEAR}</span>
                <span class="wr-card-text">Твои песни, исполнитель и часы за год. Видишь их только ты.</span>
                <span class="wr-card-go">Смотреть</span>
            </button>
        </section>`;
}
