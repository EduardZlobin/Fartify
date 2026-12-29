// ============================================================
// js/karaoke-editor.js — разметка живого текста в загрузке релиза
//
// Строки караоке всегда берутся из обычного текста песни, поэтому
// слова правятся в одном месте, а здесь хранится только время.
// ============================================================

const Karaoke = (() => {
    // Человек нажимает чуть позже, чем слышит начало строки
    const REACTION_SEC = 0.15;

    // ---------- Строки и время ----------
    function isSectionLabel(line) {
        return /^\[.*\]$/.test(line);   // [припев], [куплет 1]
    }

    function textToLines(text) {
        return String(text || '').split(/\r?\n/)
            .map(line => line.trim())
            .filter(line => line && !isSectionLabel(line));
    }

    function formatTimeMark(sec) {
        const total = Math.round(sec * 100);
        const mins = Math.floor(total / 6000);
        return `${mins}:${((total % 6000) / 100).toFixed(2).padStart(5, '0')}`;
    }

    function parseTimeMark(value) {
        const m = String(value).trim().replace(',', '.').match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
        return m ? Number(m[1] || 0) * 60 + Number(m[2]) : null;
    }

    // Текст поправили — переносим время на те строки, что остались
    function mergeLines(text, old = []) {
        const next = textToLines(text).map(t => ({ time: null, text: t }));
        const n = old.length, m = next.length;

        // Наибольшая общая подпоследовательность
        const lcs = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                lcs[i][j] = old[i].text === next[j].text
                    ? lcs[i + 1][j + 1] + 1
                    : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
            }
        }

        let i = 0, j = 0, gapOld = [], gapNew = [];
        const closeGap = () => {
            // Строк столько же — значит, в них просто исправили слова
            if (gapOld.length === gapNew.length) gapNew.forEach((line, k) => { line.time = gapOld[k].time; });
            gapOld = []; gapNew = [];
        };
        while (i < n || j < m) {
            if (i < n && j < m && old[i].text === next[j].text) {
                closeGap();
                next[j++].time = old[i++].time;
            } else if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) {
                gapOld.push(old[i++]);
            } else {
                gapNew.push(next[j++]);
            }
        }
        closeGap();
        return next;
    }

    // Формат .lrc: [01:23.45] строка. Вернёт null, если это обычный текст
    function parseLrc(text) {
        const lines = [];
        let plain = 0, stamped = 0;
        String(text || '').split(/\r?\n/).forEach(raw => {
            const m = raw.trim().match(/^((?:\[\d+:\d+(?:[.:]\d+)?\]\s*)+)(.*)$/);
            if (!m) { plain += textToLines(raw).length; return; }
            stamped++;
            const words = m[2].trim() || '♪';
            if (isSectionLabel(words)) return;
            for (const mark of m[1].matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) {
                lines.push({
                    time: Number(mark[1]) * 60 + Number(`${mark[2]}.${mark[3] || 0}`),
                    text: words,
                });
            }
        });
        // Пара случайных меток в обычном тексте — ещё не .lrc
        return stamped > plain ? lines.sort((a, b) => a.time - b.time) : null;
    }

    // ---------- Прослушивание внутри формы ----------
    // Отдельный плеер, чтобы не сбивать очередь и статистику основного
    const player = new Audio();
    let playerTrack = null;
    const listeners = new Set();
    const notify = () => listeners.forEach(fn => fn());

    function srcOf(track) {
        if (track.file && !track.objectUrl) track.objectUrl = URL.createObjectURL(track.file);
        return track.objectUrl || track.url || '';
    }

    function load(track) {
        if (playerTrack === track) return;
        player.pause();
        player.src = srcOf(track);
        player.playbackRate = 1;
        playerTrack = track;
    }

    function play(track) {
        load(track);
        if (!audio.paused) {
            audio.pause();
            updatePlayPauseIcon(false);
        }
        player.play().catch(() => {});
    }

    function toggle(track) {
        if (isPlaying(track)) player.pause();
        else play(track);
    }

    function isPlaying(track) {
        return playerTrack === track && !player.paused;
    }

    function stop() {
        player.pause();
        player.removeAttribute('src');
        player.load();
        playerTrack = null;
        notify();
    }

    ['play', 'pause', 'ended', 'loadedmetadata', 'seeked'].forEach(ev => player.addEventListener(ev, notify));

    document.addEventListener('DOMContentLoaded', () => {
        document.getElementById('audio')?.addEventListener('play', () => player.pause());
    });

    // ---------- Редактор ----------
    let active = null;   // открытый редактор, ему достаются клавиши

    function close() {
        if (!active) return;
        cancelAnimationFrame(active.frame);
        listeners.delete(active.refresh);
        active = null;
    }

    function open(root, track, { onChange, onInsertLine }) {
        close();
        track.live = mergeLines(track.lyrics, track.live);
        const lines = track.live;

        if (!lines.length) {
            root.innerHTML = '<p class="up-hint">Сначала добавьте текст песни на вкладке «Текст». Каждая его строка станет строкой караоке.</p>';
            return;
        }

        root.innerHTML = `
            <p class="up-hint">Включите песню и нажимайте кнопку в тот момент, когда начинается выделенная строка.</p>
            <div class="kar-bar">
                <button type="button" class="up-round kar-play" aria-label="Слушать"></button>
                <span class="kar-now">0:00</span>
                <input type="range" class="kar-seek" min="0" max="1" step="0.01" value="0" aria-label="Место в песне">
                <select class="kar-speed" aria-label="Скорость">
                    <option value="1">1×</option><option value="0.75">0.75×</option><option value="0.5">0.5×</option>
                </select>
            </div>
            <div class="kar-lines"></div>
            <button type="button" class="kar-mark"></button>
            <div class="kar-actions">
                <button type="button" class="up-btn kar-back">Вернуться на строку</button>
                <button type="button" class="up-btn kar-note">Вставить проигрыш ♪</button>
                <button type="button" class="up-btn kar-reset">Сбросить время</button>
            </div>
            <p class="kar-status" role="status"></p>
        `;
        const $ = sel => root.querySelector(sel);
        const list = $('.kar-lines'), seek = $('.kar-seek'), mark = $('.kar-mark');

        let cursor = lines.findIndex(line => line.time === null);
        if (cursor === -1) cursor = lines.length;
        let sounding = -1;

        const rows = lines.map((line, i) => {
            const row = document.createElement('div');
            row.className = 'kar-line';
            row.innerHTML = `
                <input type="text" class="kar-time" inputmode="decimal" placeholder="–:––" aria-label="Время строки ${i + 1}">
                <button type="button" class="kar-text"></button>
                <span class="kar-nudge">
                    <button type="button" data-step="-0.1" aria-label="Раньше на 0,1 секунды">−0,1</button>
                    <button type="button" data-step="0.1" aria-label="Позже на 0,1 секунды">+0,1</button>
                </span>
            `;
            row.querySelector('.kar-text').textContent = line.text;
            row.querySelector('.kar-text').addEventListener('click', () => {
                setCursor(i);
                if (line.time !== null) jump(line.time - 1.5);
            });
            row.querySelector('.kar-time').addEventListener('change', e => {
                const raw = e.target.value.trim();
                const time = parseTimeMark(raw);
                if (!raw || time !== null) setTime(i, raw ? time : null);
                else render();
            });
            row.querySelectorAll('.kar-nudge button').forEach(btn => btn.addEventListener('click', () => {
                if (line.time !== null) setTime(i, line.time + Number(btn.dataset.step));
            }));
            list.appendChild(row);
            return row;
        });

        function setTime(i, time) {
            lines[i].time = time === null ? null : Math.round(Math.max(0, time) * 100) / 100;
            onChange();
            render();
        }

        function setCursor(i) {
            cursor = Math.max(0, Math.min(lines.length, i));
            render();
            const row = rows[Math.min(cursor, lines.length - 1)];
            list.scrollTo({ top: row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2, behavior: 'smooth' });
        }

        function jump(sec) {
            load(track);
            player.currentTime = Math.max(0, sec);
            tick();
        }

        function pressMark() {
            if (!isPlaying(track)) return play(track);
            if (cursor >= lines.length) return;
            setTime(cursor, player.currentTime - REACTION_SEC * player.playbackRate);
            setCursor(cursor + 1);
        }

        function stepBack() {
            if (!cursor) return;
            const time = lines[cursor - 1].time;
            setTime(cursor - 1, null);
            setCursor(cursor - 1);
            if (time !== null) jump(time - 3);
        }

        function render() {
            let latest = -1, wrong = 0;
            lines.forEach((line, i) => {
                const isWrong = line.time !== null && line.time < latest;
                if (isWrong) wrong++;
                if (line.time !== null) latest = Math.max(latest, line.time);
                rows[i].classList.toggle('is-next', i === cursor);
                rows[i].classList.toggle('is-wrong', isWrong);
                rows[i].classList.toggle('is-timed', line.time !== null);
                rows[i].querySelector('.kar-time').value = line.time === null ? '' : formatTimeMark(line.time);
            });

            const done = lines.filter(line => line.time !== null).length;
            $('.kar-status').textContent = wrong
                ? 'Красным отмечены строки, которые начинаются раньше предыдущей. Поправьте их время.'
                : done === lines.length
                    ? 'Готово: время есть у всех строк. Включите песню и проверьте.'
                    : `Отмечено ${done} из ${lines.length}. Пока отмечены не все, слушатели увидят обычный текст.`;
            refresh();
        }

        function refresh() {
            const playing = isPlaying(track);
            $('.kar-play').innerHTML = playing ? getPauseSvg(16) : getPlaySvg(16);
            $('.kar-play').setAttribute('aria-label', playing ? 'Пауза' : 'Слушать');
            mark.disabled = playing && cursor >= lines.length;
            mark.textContent = !playing ? 'Включить песню'
                : cursor >= lines.length ? 'Все строки отмечены' : 'Строка началась';
            tick();
            cancelAnimationFrame(active?.frame);
            if (playing && active) active.frame = requestAnimationFrame(loop);
        }

        function loop() {
            if (!active || !isPlaying(track)) return;
            tick();
            active.frame = requestAnimationFrame(loop);
        }

        function tick() {
            const now = playerTrack === track ? player.currentTime : 0;
            const total = playerTrack === track && Number.isFinite(player.duration)
                ? player.duration : parseDurationToSeconds(track.duration);
            seek.max = total || 1;
            seek.value = now;
            $('.kar-now').textContent = `${formatTime(now)} / ${formatTime(total)}`;

            let current = -1;
            if (now > 0) lines.forEach((line, i) => { if (line.time !== null && line.time <= now) current = i; });
            if (current !== sounding) {
                rows[sounding]?.classList.remove('is-now');
                rows[current]?.classList.add('is-now');
                sounding = current;
            }
        }

        $('.kar-play').addEventListener('click', () => toggle(track));
        seek.addEventListener('input', () => jump(Number(seek.value)));
        $('.kar-speed').addEventListener('change', e => { load(track); player.playbackRate = Number(e.target.value); });
        mark.addEventListener('click', pressMark);
        $('.kar-back').addEventListener('click', stepBack);
        $('.kar-reset').addEventListener('click', () => {
            if (!lines.some(line => line.time !== null)) return;
            if (!confirm('Сбросить время у всех строк?')) return;
            lines.forEach(line => { line.time = null; });
            onChange();
            jump(0);
            setCursor(0);
        });
        $('.kar-note').addEventListener('click', () => onInsertLine(cursor, '♪'));

        active = { frame: 0, refresh, pressMark, jump, stepBack, root };
        listeners.add(refresh);
        if (playerTrack === track) $('.kar-speed').value = String(player.playbackRate);
        render();
        if (cursor > 0) setCursor(cursor);
    }

    // Пробел отмечает строку, стрелки перематывают
    document.addEventListener('keydown', e => {
        if (!active || e.ctrlKey || e.metaKey || e.altKey) return;
        if (!active.root.isConnected || !active.root.offsetParent) return;
        if (e.target.matches('input, textarea, select')) return;
        // На кнопках вне редактора пробел работает как обычно
        if (e.target.closest('button') && !active.root.contains(e.target)) return;

        if (e.code === 'Space') { if (!e.repeat) active.pressMark(); }
        else if (e.code === 'ArrowLeft') active.jump(player.currentTime - 3);
        else if (e.code === 'ArrowRight') active.jump(player.currentTime + 3);
        else if (e.code === 'Backspace') active.stepBack();
        else return;
        e.preventDefault();
        e.stopPropagation();
    }, true);
    // Firefox нажимает кнопку на отпускании пробела
    document.addEventListener('keyup', e => {
        if (active && e.code === 'Space' && active.root.contains(e.target) && !e.target.matches('input, textarea, select')) e.preventDefault();
    }, true);

    return {
        textToLines, mergeLines, parseLrc, formatTimeMark, parseTimeMark,
        toggle, isPlaying, stop, open, close,
        onPlayerChange: fn => listeners.add(fn),
        isLoaded: track => playerTrack === track,
    };
})();
