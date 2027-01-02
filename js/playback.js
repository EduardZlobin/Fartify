// ============================================================
// js/playback.js — громкость, выравнивание громкости треков,
// плавный переход и таймер сна
// ============================================================

const PLAYBACK_KEY = 'fartify_playback';
const LOUDNESS_TARGET = -15;      // LUFS. Громче — приглушаем, тише — не трогаем: усиление дало бы хрип
const SLEEP_FADE_MS = 12000;

let userVolume = 0.7;             // то, что выставил человек
let crossLevel = 1, sleepLevel = 1;
let trackLoudness = {};
let playback = { crossfade: 0, level: true, bubbles: true };
let sleepTimer = null;            // { until } или { atTrackEnd: true }

// ---------- Громкость ----------
function trackGain(file) {
    const lufs = playback.level ? trackLoudness[file] : undefined;
    return typeof lufs === 'number' ? Math.min(1, Math.pow(10, (LOUDNESS_TARGET - lufs) / 20)) : 1;
}
function applyVolume() {
    const v = userVolume * trackGain(currentTrackMeta?.file) * crossLevel * sleepLevel;
    audio.volume = Math.max(0, Math.min(1, v));
}
function setUserVolume(v) {
    userVolume = Math.max(0, Math.min(1, v));
    applyVolume();
}

function initPlayback() {
    try { Object.assign(playback, JSON.parse(localStorage.getItem(PLAYBACK_KEY)) || {}); } catch (e) {}
    fetch('loudness.json').then(r => r.json()).then(data => { trackLoudness = data; applyVolume(); }).catch(() => {});

    document.addEventListener('fartify:track', applyVolume);
    audio.addEventListener('timeupdate', () => { crossfadeTick(); sleepTick(); });
    audio.addEventListener('pause', () => { if (audio.paused) stopCrossfade(); });
    setInterval(sleepTick, 1000);

    document.getElementById('player-more-btn')?.addEventListener('click', openPlaybackSheet);
    document.getElementById('now-tools')?.addEventListener('click', (e) => {
        const tool = e.target.closest('[data-tool]')?.dataset.tool;
        const file = currentTrackMeta?.file;
        if (tool === 'sleep') openPlaybackSheet();
        else if (tool === 'together') openPartySheet();
        else if (!file) toast('Сначала включи трек');
        else if (tool === 'playlist') openAddToPlaylist(file);
        else if (tool === 'dislike') toggleDislike(file);
    });
    ['fartify:track', 'fartify:marks'].forEach(type => document.addEventListener(type, renderNowTools));
    renderNowTools();
}

function savePlayback() {
    try { localStorage.setItem(PLAYBACK_KEY, JSON.stringify(playback)); } catch (e) {}
}

function renderNowTools() {
    const box = document.getElementById('now-tools');
    if (!box) return;
    const disliked = isDisliked(currentTrackMeta?.file);
    const left = sleepText();
    box.innerHTML = [
        ['playlist', 'list', 'В плейлист', false],
        ['dislike', 'dislike', 'Не нравится', disliked],
        ['sleep', 'moon', left || 'Сон и звук', !!left],
        ['together', 'together', 'Вместе', typeof party !== 'undefined' && !!party],
    ].map(([tool, icon, text, on]) =>
        `<button type="button" class="now-tool ${on ? 'is-on' : ''}" data-tool="${tool}" aria-pressed="${on}">${uiIcon(icon, 17)}${escapeHtml(text)}</button>`).join('');
}

// ---------- Плавный переход ----------
// Конец уходящего трека доигрывает второй проигрыватель, основной в это время уже начал следующий
const tailAudio = new Audio();
let tailSrc = '', tailTimer = null, tailStarting = false;

function crossfadeTick() {
    const sec = playback.crossfade;
    if (!sec || tailTimer || tailStarting || audio.paused || !Number.isFinite(audio.duration)) return;
    if (repeat === 'one' || sleepTimer?.atTrackEnd || audio.duration < sec * 3 || partyIsGuest() || EQ.enabled) return;
    const left = audio.duration - audio.currentTime;
    if (left > sec + 5) return;

    if (tailSrc !== audio.src) {
        tailSrc = audio.src;
        tailAudio.src = audio.src;
        tailAudio.currentTime = audio.duration - sec;   // готовим заранее, чтобы не было паузы
    }
    if (left > sec || left < 0.5 || tailAudio.readyState < 3 || !getQueueTracks(1).length) return;

    const src = audio.src;
    tailStarting = true;
    tailAudio.volume = audio.volume;
    const from = audio.volume, length = left * 1000;
    tailAudio.play().then(() => {
        tailStarting = false;
        if (audio.src !== src || audio.paused) { tailAudio.pause(); return; }
        crossLevel = 0;
        const start = performance.now();
        tailTimer = setInterval(() => {
            const t = Math.min(1, (performance.now() - start) / length);
            crossLevel = Math.sin(t * Math.PI / 2);
            tailAudio.volume = Math.max(0, from * Math.cos(t * Math.PI / 2));
            applyVolume();
            if (t === 1) stopCrossfade();
        }, 50);
        nextTrack();
    }).catch(() => { tailStarting = false; });
}

function stopCrossfade() {
    if (!tailTimer) return;
    clearInterval(tailTimer);
    tailTimer = null;
    tailAudio.pause();
    crossLevel = 1;
    applyVolume();
}

// ---------- Таймер сна ----------
function setSleep(value) {
    sleepTimer = value === 'track' ? { atTrackEnd: true } : value ? { until: Date.now() + value * 60000 } : null;
    sleepLevel = 1;
    applyVolume();
    renderNowTools();
}
function sleepText() {
    if (!sleepTimer) return '';
    if (sleepTimer.atTrackEnd) return 'До конца трека';
    return `Ещё ${Math.max(1, Math.ceil((sleepTimer.until - Date.now()) / 60000))} мин`;
}
let sleepShown = '';
function sleepTick() {
    if (!sleepTimer?.until) return;
    const left = sleepTimer.until - Date.now();
    if (left <= 0) {
        audio.pause();
        setSleep(null);
        return;
    }
    if (left < SLEEP_FADE_MS) { sleepLevel = left / SLEEP_FADE_MS; applyVolume(); }
    if (sleepText() !== sleepShown) { sleepShown = sleepText(); renderNowTools(); }
}

// Трек доиграл: надо ли остановиться вместо перехода к следующему
function stopsAtTrackEnd() {
    if (partyIsGuest()) return true;                 // что дальше, решает ведущий
    if (!sleepTimer?.atTrackEnd) return false;
    setSleep(null);
    updatePlayPauseIcon(false);
    updatePlaybackUI();
    return true;
}

// ---------- Окно настроек ----------
function openPlaybackSheet() {
    const choice = (name, items, current) => items.map(([value, label]) =>
        `<button type="button" class="ui-chip ${String(value) === String(current) ? 'is-on' : ''}" data-${name}="${value}">${label}</button>`).join('');
    const sheet = openSheet({
        title: 'Сон и звук',
        html: `
            <section><h3>Таймер сна</h3><div class="ui-chips" data-box="sleep"></div><p class="ui-note" data-box="sleep-note"></p></section>
            <section><h3>Плавный переход между треками</h3><div class="ui-chips" data-box="cross"></div>
                <p class="ui-note">Конец одного трека плавно перетекает в начало следующего.${isPhone() ? '' : ' Пока включён эквалайзер, переход не работает.'}</p></section>
            <label class="ui-switch"><span><b>Одинаковая громкость</b><small>Слишком громкие треки станут тише остальных</small></span><input type="checkbox" data-set="level" ${playback.level ? 'checked' : ''}></label>
            <label class="ui-switch"><span><b>Комментарии всплывают</b><small>Появляются над плеером в ту секунду, к которой написаны</small></span><input type="checkbox" data-set="bubbles" ${playback.bubbles ? 'checked' : ''}></label>
        `,
    });
    const draw = () => {
        const now = !sleepTimer ? 0 : sleepTimer.atTrackEnd ? 'track' : '';
        sheet.querySelector('[data-box="sleep"]').innerHTML = choice('sleep', [[0, 'Выкл'], [15, '15 мин'], [30, '30 мин'], [45, '45 мин'], [60, '1 час'], ['track', 'До конца трека']], now);
        sheet.querySelector('[data-box="sleep-note"]').textContent = sleepTimer?.until
            ? `Музыка плавно стихнет в ${new Date(sleepTimer.until).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : '';
        sheet.querySelector('[data-box="cross"]').innerHTML = choice('cross', [[0, 'Выкл'], [3, '3 сек'], [6, '6 сек'], [10, '10 сек']], playback.crossfade);
    };
    draw();
    sheet.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-sleep], [data-cross]');
        if (!btn) return;
        if (btn.dataset.sleep) setSleep(btn.dataset.sleep === 'track' ? 'track' : Number(btn.dataset.sleep));
        else { playback.crossfade = Number(btn.dataset.cross); savePlayback(); }
        draw();
    });
    sheet.addEventListener('change', (e) => {
        const key = e.target.dataset.set;
        if (!key) return;
        playback[key] = e.target.checked;
        savePlayback();
        applyVolume();
    });
}
