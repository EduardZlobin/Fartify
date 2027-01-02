// ============================================================
// js/lyrics.js — текст, караоке, панель «Сейчас играет», «О релизе»
// ============================================================

function getPlaybackSource() {
    if (isGlobalShuffle) return 'Рекомендации';
    if (!currentAlbum) return 'Ничего';

    if (currentAlbum.isPlaylist) {
        return currentAlbum.playlistTitle || currentAlbum.title || 'Плейлист';
    }

    if (typeof currentAlbum.title === 'string' && currentAlbum.title.startsWith('Все треки ')) {
        return currentAlbum.title;
    }

    return currentAlbum.title || 'Релиз';
}

function updateLyricsNowPlaying(track) {
    if (!track) {
        if (lyricsContext) {
            lyricsContext.textContent = 'Ничего';
            lyricsContext.title = 'Ничего';
        }
        if (lyricsNowTitle) lyricsNowTitle.textContent = 'Название трека';
        if (lyricsNowArtist) lyricsNowArtist.textContent = 'Исполнитель';
        return;
    }

    const source = getPlaybackSource();

    if (lyricsContext) {
        lyricsContext.textContent = source;
        lyricsContext.title = source;
    }
    if (lyricsNowTitle) {
        lyricsNowTitle.textContent = track.title || 'Без названия';
        lyricsNowTitle.title = track.title || '';
    }
    if (lyricsNowArtist) {
        lyricsNowArtist.innerHTML = formatTrackArtistsHtml(
            track.file,
            track.artist || currentAlbum?.artist || 'Неизвестный исполнитель'
        );
        lyricsNowArtist.title = 'Открыть профиль';
    }
    const nowPlays = document.getElementById('lyrics-now-plays');
    if (nowPlays) {
        const count = getPlayCount(track);
        nowPlays.textContent = count ? `Прослушивания: ${count.toLocaleString('ru-RU')}` : '';
    }

    // Синхронизация сердечка в сайдбаре с избранным
    const lyricsFavBtn = document.getElementById('lyrics-fav-btn');
    if (lyricsFavBtn && track.file) {
        const isFav = isFavorite({
            file: track.file,
            title: track.title,
            artist: track.artist
        });
        lyricsFavBtn.classList.toggle('active', isFav);
        const path = lyricsFavBtn.querySelector('path');
        if (path) path.setAttribute('fill', isFav ? 'currentColor' : 'none');
    }
}

// ────────────────────────────────────────────────────────────
// Проверка: строка — «музыкальная» (только ноты и пробелы)
// ────────────────────────────────────────────────────────────
function isMusicalLine(text) {
    if (!text) return false;
    const cleaned = String(text).replace(/[\s\u00A0]/g, '');
    if (!cleaned) return false;
    return /^[♪♫♬♩♭♯🎵🎶]+$/u.test(cleaned);
}

// ────────────────────────────────────────────────────────────
// Извлечение двух доминирующих цветов из обложки
// ────────────────────────────────────────────────────────────
function extractCoverColors(coverFile) {
    return new Promise((resolve) => {
        if (!coverFile) return resolve(null);

        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const S = 64;
                const c = document.createElement('canvas');
                c.width = S; c.height = S;
                const cx = c.getContext('2d');
                cx.drawImage(img, 0, 0, S, S);
                const data = cx.getImageData(0, 0, S, S).data;

                // Собираем ВСЕ пиксели с их цветовыми характеристиками
                const pixels = [];
                for (let i = 0; i < data.length; i += 4) {
                    const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
                    if (a < 200) continue;

                    const mx = Math.max(r, g, b);
                    const mn = Math.min(r, g, b);
                    const lum = (r + g + b) / 3;
                    const sat = mx === 0 ? 0 : (mx - mn) / mx;

                    // жёсткие отсечки: не берём тёмное, светлое и серое
                    if (lum < 25 || lum > 230) continue;
                    if (sat < 0.25) continue;

                    pixels.push({ r, g, b, sat, lum });
                }

                if (pixels.length === 0) return resolve(null);

                // ★ Сортируем по насыщенности × светимости
                pixels.sort((a, b) => (b.sat * b.lum) - (a.sat * a.lum));

                // ★ Берём топ-30% самых насыщенных, усредняем
                const topN = Math.max(1, Math.floor(pixels.length * 0.3));
                const top = pixels.slice(0, topN);
                let R = 0, G = 0, B = 0;
                for (const p of top) { R += p.r; G += p.g; B += p.b; }
                R = Math.round(R / top.length);
                G = Math.round(G / top.length);
                B = Math.round(B / top.length);

                const c1 = [R, G, B];

                // Второй цвет — далёкий по тону от первого
                // Берём пиксель с максимальной насыщенностью, но другой хью
                const hue1 = rgbToHueHelper(R, G, B);
                let best2 = null, bestDist = 0;
                for (const p of pixels) {
                    const h = rgbToHueHelper(p.r, p.g, p.b);
                    let d = Math.abs(h - hue1);
                    if (d > 180) d = 360 - d;
                    if (d > bestDist && p.sat > 0.4) {
                        bestDist = d;
                        best2 = [p.r, p.g, p.b];
                    }
                }
                const c2 = best2 || c1;

                resolve([c1, c2]);
            } catch (e) {
                resolve(null);
            }
        };
        img.onerror = () => { if (!useFullCover(img)) resolve(null); };
        
        // ★ ИЗМЕНЕННАЯ СТРОКА:
        img.src = resolveCoverUrl(coverFile);
    });
}

// Хелпер для hue — без привязки к визуализатору
function rgbToHueHelper(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    if (mx === mn) return 0;
    const d = mx - mn;
    let h;
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
    return h;
}

function applyCoverColorsToTextBlock(colors) {
    // ★ Пишем переменные на всю панель — тогда их подхватывают
    // очередь, текст, о релизе, контекст, полноэкранный оверлей, караоке
    const panel = document.getElementById('lyrics-panel');
    if (!panel) return;

    if (!colors) {
        panel.style.removeProperty('--lyrics-c1');
        panel.style.removeProperty('--lyrics-c2');
        return;
    }

    const [c1, c2] = colors;
    panel.style.setProperty('--lyrics-c1', `${c1[0]}, ${c1[1]}, ${c1[2]}`);
    panel.style.setProperty('--lyrics-c2', `${c2[0]}, ${c2[1]}, ${c2[2]}`);
}

// ────────────────────────────────────────────────────────────
// ★ Клик по строке караоке — переход к её таймингу
// ────────────────────────────────────────────────────────────
function seekToLyricLine(lineEl) {
    if (!lineEl) return;

    const t = parseFloat(lineEl.dataset.time);
    if (isNaN(t) || t < 0) return;
    if (!audio || !audio.src) return;

    try {
        const dur = audio.duration;
        const safe = (Number.isFinite(dur) && dur > 0)
            ? Math.min(t, Math.max(0, dur - 0.05))
            : t;

        audio.currentTime = safe;

        // Прогресс-бар и время
        if (Number.isFinite(dur) && dur > 0) {
            const percent = (safe / dur) * 100;
            progressBar.value = percent;
            progressFill.style.width = percent + '%';
        }
        if (typeof currentTimeEl !== 'undefined' && currentTimeEl) {
            currentTimeEl.textContent = formatTime(safe);
        }

        // Пересчитываем активную строку мгновенно, без ожидания timeupdate
        activeLyricIndex = -1;
        updateKaraokeLines();

        // Сохраняем новую позицию
        savePlayerState();

        // ★ Мягкая вспышка, чтобы было видно, куда перескочили
        lineEl.classList.add('just-seeked');
        setTimeout(() => lineEl.classList.remove('just-seeked'), 400);
    } catch (e) {
        console.warn('[lyrics] seek failed:', e);
    }
}

// ────────────────────────────────────────────────────────────
// Основной рендер текста трека
// ────────────────────────────────────────────────────────────
function updateLyricsPanel(track) {
    document.dispatchEvent(new CustomEvent('fartify:track'));
    const coverFile = resolveTrackCover(track, currentAlbum);
    lyricsCover.src = resolveCoverUrl(coverFile);
lyricsBackground.style.backgroundImage = `url(${resolveCoverUrl(coverFile)})`;

    // ★ Фон блока «Текст» — в цвет обложки
    extractCoverColors(coverFile).then(applyCoverColorsToTextBlock);

    currentLyricLines = [];
    activeLyricIndex = -1;

    const liveData = liveTexts[track.file];

    if (Array.isArray(liveData) && liveData.length > 0) {
        lyricsText.classList.add('karaoke');
        lyricsText.innerHTML = '';
        liveData.forEach(line => {
            const div = document.createElement('div');
            div.className = 'lyric-line';
            div.dataset.time = line.time;

            // ★ Строка-нота → особая разметка
            if (isMusicalLine(line.text)) {
                div.classList.add('is-musical');
                div.innerHTML = `
                    <span class="music-note" style="--i:0">♪</span>
                    <span class="music-note" style="--i:1">♫</span>
                    <span class="music-note" style="--i:2">♪</span>
                    <span class="music-note" style="--i:3">♬</span>
                    <span class="music-note" style="--i:4">♫</span>
                `;
            } else {
                const textSpan = document.createElement('span');
                textSpan.textContent = line.text || '';
                div.appendChild(textSpan);

                if (line.gif) {
                    const gif = document.createElement('img');
                    gif.className = 'lyric-line-gif';
                    gif.src = line.gif;
                    gif.alt = '';
                    gif.onerror = () => { gif.style.display = 'none'; };
                    div.appendChild(gif);
                }
            }

            // ★ Клик по строке — переход к её таймингу
            div.addEventListener('click', (e) => {
                e.stopPropagation();
                seekToLyricLine(div);
            });

            lyricsText.appendChild(div);
            currentLyricLines.push(div);
        });
        updateKaraokeLines();
    } else {
        lyricsText.classList.remove('karaoke');
        const text = texts[track.file] || 'Увы, Гладун забыл текст этой песни';
        const pre = document.createElement('pre');
        pre.className = 'lyrics-plain';
        pre.textContent = text;
        lyricsText.innerHTML = '';
        lyricsText.appendChild(pre);
    }

    updateReleaseInfoBlock(track);
}

// ★ Флаги управления автопрокруткой
let __lyricsAutoScrolling = false;       // идёт автопрокрутка — игнорируем события scroll
let __lyricsScrollPauseUntil = 0;        // до какого момента не автопрокручивать

// ────────────────────────────────────────────────────────────
// ★ Компенсация задержки Web Audio графа.
// audio.currentTime опережает то, что реально слышно из колонок
// на величину outputLatency. Караоке должно ориентироваться
// на звук, а не на позицию декодера.
// ────────────────────────────────────────────────────────────
function getKaraokeTime() {
    let lat = 0;

    const EQ = window.__fartifyEq;
    if (EQ && EQ.ctx && EQ.healthy) {
        const ctxLat = EQ.ctx.outputLatency;
        if (typeof ctxLat === 'number' && isFinite(ctxLat) && ctxLat > 0) {
            lat = ctxLat;
        }
    }

    // ★ Ручная поправка через консоль (если авто не справляется):
    //   localStorage.setItem('fartify_karaoke_offset', '1.7')
    //   localStorage.removeItem('fartify_karaoke_offset')
    // Знак: положительное → сдвинуть караоке позже (если оно убегает вперёд),
    //       отрицательное → сдвинуть раньше (если караоке отстаёт).
    const manual = parseFloat(localStorage.getItem('fartify_karaoke_offset') || '0');
    if (isFinite(manual)) lat += manual;

    return Math.max(0, audio.currentTime - lat);
}

function updateKaraokeLines() {
    if (!currentLyricLines.length) return;

    const t = getKaraokeTime();   // ← единственное изменение

    let newActiveIndex = -1;
    for (let i = 0; i < currentLyricLines.length; i++) {
        const lineTime = parseFloat(currentLyricLines[i].dataset.time);
        if (!isNaN(lineTime) && t >= lineTime) newActiveIndex = i;
        else break;
    }
    if (newActiveIndex === activeLyricIndex) return;

    currentLyricLines.forEach((line, i) => {
        const dist = Math.abs(i - newActiveIndex);
        line.classList.toggle('active', i === newActiveIndex);
        line.classList.toggle('past', i < newActiveIndex);
        line.classList.toggle('near', dist >= 1 && dist <= 2);
        line.classList.toggle('far', dist >= 3);
    });
    activeLyricIndex = newActiveIndex;

    if (newActiveIndex >= 0) {
        if (Date.now() < __lyricsScrollPauseUntil) return;

        const el = currentLyricLines[newActiveIndex];
        const container = el.closest('[data-lyrics-scroll]') || el.closest('.lyrics-content');
        if (!container) return;

        const targetTop = el.offsetTop - container.clientHeight / 2 + el.clientHeight / 2;

        __lyricsAutoScrolling = true;
        container.scrollTo({ top: targetTop, behavior: 'smooth' });

        clearTimeout(window.__lyricsAutoScrollTimer);
        window.__lyricsAutoScrollTimer = setTimeout(() => {
            __lyricsAutoScrolling = false;
        }, 800);
    }
}

// ---------- Текст, караоке и описание трека из базы ----------
// Складываем туда же, где лежат данные из text.json, live_text.json и release-info.json
function applyTrackExtras(dbTrack) {
    const file = dbTrack?.file_url;
    if (!file) return;

    if (dbTrack.lyrics) texts[file] = dbTrack.lyrics;

    // Караоке показываем, только когда время есть у каждой строки. Иначе — обычный текст
    const live = Array.isArray(dbTrack.live_lyrics) ? dbTrack.live_lyrics : [];
    if (live.length && live.every(line => Number.isFinite(line.time))) {
        liveTexts[file] = [...live].sort((a, b) => a.time - b.time);
    }

    if (dbTrack.description || dbTrack.description_image) {
        releaseInfo[file] = { text: dbTrack.description, image: dbTrack.description_image };
    }
}

// ---------- Блок «О релизе» ----------
function updateReleaseInfoBlock(track) {
    const block = document.getElementById('release-info-block');
    if (!block) return;

    if (!track || !track.file || !releaseInfo[track.file]) {
        block.classList.add('hidden');
        return;
    }

    const info = releaseInfo[track.file] || {};

    // Поддерживаем оба варианта: text и description
    const rawText = info.text || info.description || '';
    const hasText  = !!(rawText && String(rawText).trim());
    const hasImage = !!(info.image && String(info.image).trim());

    if (!hasImage && !hasText) {
        block.classList.add('hidden');
        return;
    }

    const imgEl  = document.getElementById('release-info-image');
    const textEl = document.getElementById('release-info-text');

    if (imgEl) {
        if (hasImage) {
            imgEl.style.display = '';
            imgEl.onerror = () => {
                imgEl.style.display = 'none';
                // Если и текста нет — скрываем весь блок
                if (!hasText) block.classList.add('hidden');
            };
            imgEl.src = resolveCoverUrl(info.image);
        } else {
            imgEl.style.display = 'none';
            imgEl.removeAttribute('src');
        }
    }

    if (textEl) {
        textEl.textContent = rawText || '';
    }

    block.classList.remove('hidden');
}

// ---------- Полноэкранный текст ----------
function openLyricsFullscreen() {
    if (!lyricsFullOverlay || !lyricsFullContent || !lyricsText) return;
    if (!lyricsPreviewParent) lyricsPreviewParent = lyricsText.parentElement;
    if (!lyricsFullContent.contains(lyricsText)) lyricsFullContent.appendChild(lyricsText);
    lyricsFullOverlay.classList.remove('hidden');
    lyricsPanel.classList.add('lyrics-fullscreen-open');
    isLyricsFullscreen = true;
    if (lyricsExpandBtn) lyricsExpandBtn.textContent = 'Свернуть';

    // Обновим цвета на лету
    if (currentTrackMeta) {
        const coverFile = resolveTrackCover(currentTrackMeta, currentAlbum);
        extractCoverColors(coverFile).then(applyCoverColorsToTextBlock);
    }

    requestAnimationFrame(() => updateKaraokeLines());
}

function closeLyricsFullscreen() {
    if (!lyricsFullOverlay || !lyricsText) return;
    if (lyricsPreviewParent && !lyricsPreviewParent.contains(lyricsText)) lyricsPreviewParent.appendChild(lyricsText);
    lyricsFullOverlay.classList.add('hidden');
    lyricsPanel.classList.remove('lyrics-fullscreen-open');
    isLyricsFullscreen = false;
    if (lyricsExpandBtn) lyricsExpandBtn.textContent = 'Развернуть';
    requestAnimationFrame(() => updateKaraokeLines());
}

// ---------- Resize сайдбара ----------
function setupLyricsResize() {
    const resizer = document.getElementById('lyrics-resizer');
    if (!resizer) return;

    const BASE_WIDTH = 350;
    const MIN_WIDTH = Math.round(BASE_WIDTH * 0.8);
    const MAX_WIDTH = Math.round(BASE_WIDTH * 1.5);
    const LS_KEY = 'fartify_lyrics_width';

    let saved = parseInt(localStorage.getItem(LS_KEY), 10);
    if (isNaN(saved)) saved = BASE_WIDTH;
    saved = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, saved));

    function applyWidth(w) {
        document.documentElement.style.setProperty('--lyrics-width', w + 'px');
    }
    applyWidth(saved);

    let isDragging = false, startX = 0, startWidth = 0;

    function getCurrentWidth() {
        const v = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--lyrics-width'), 10);
        return isNaN(v) ? BASE_WIDTH : v;
    }

    function beginDrag(clientX) {
        isDragging = true; startX = clientX; startWidth = getCurrentWidth();
        resizer.classList.add('active');
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'ew-resize';
    }

    function doDrag(clientX) {
        if (!isDragging) return;
        let newWidth = startWidth - (clientX - startX);
        newWidth = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, newWidth));
        applyWidth(newWidth);
    }

    function endDrag() {
        if (!isDragging) return;
        isDragging = false;
        resizer.classList.remove('active');
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        localStorage.setItem(LS_KEY, getCurrentWidth());
    }

    resizer.addEventListener('mousedown', (e) => { e.preventDefault(); beginDrag(e.clientX); });
    document.addEventListener('mousemove', (e) => doDrag(e.clientX));
    document.addEventListener('mouseup', endDrag);

    resizer.addEventListener('touchstart', (e) => { e.preventDefault(); beginDrag(e.touches[0].clientX); }, { passive: false });
    document.addEventListener('touchmove', (e) => { if (!isDragging) return; doDrag(e.touches[0].clientX); }, { passive: true });
    document.addEventListener('touchend', endDrag);
}

// ---------- Обработчики ----------
function setupLyricsEvents() {
    lyricsBtn.addEventListener('click', () => {
        const willOpen = !lyricsPanel.classList.contains('open');
        lyricsPanel.classList.toggle('open', willOpen);
        document.body.classList.toggle('lyrics-open', willOpen);

        if (willOpen) {
            queueExpanded = false;
            renderQueue();
        }

        if (!willOpen && isLyricsFullscreen) closeLyricsFullscreen();
    });

    lyricsCloseBtn.addEventListener('click', () => {
        if (isLyricsFullscreen) closeLyricsFullscreen();
        lyricsPanel.classList.remove('open');
        document.body.classList.remove('lyrics-open');
    });

    if (lyricsExpandBtn) {
        lyricsExpandBtn.addEventListener('click', () => {
            if (isLyricsFullscreen) closeLyricsFullscreen();
            else openLyricsFullscreen();
        });
    }

    if (lyricsFullClose) lyricsFullClose.addEventListener('click', closeLyricsFullscreen);
    if (lyricsFullOverlay) lyricsFullOverlay.addEventListener('click', (e) => {
        if (e.target === lyricsFullOverlay) closeLyricsFullscreen();
    });

    if (lyricsNowArtist) {
        lyricsNowArtist.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();

            // 1. Клик по конкретному имени в панели
            const link = e.target.closest('.artist-inline-link');
            if (link) {
                const name = link.dataset.artist;
                if (!name) return;

                if (isLyricsFullscreen) closeLyricsFullscreen();

                // Закрываем панель, чтобы не мешала профилю
                lyricsPanel.classList.remove('open');
                document.body.classList.remove('lyrics-open');

                stopGlobalShuffle();
                showArtistPage(name);
                return;
            }

            // 2. Клик по пустому месту — открываем основного артиста
            const artist = (currentTrackMeta && currentTrackMeta.artist)
                || (currentAlbum && currentAlbum.artist);
            if (!artist) return;

            if (isLyricsFullscreen) closeLyricsFullscreen();
            lyricsPanel.classList.remove('open');
            document.body.classList.remove('lyrics-open');

            stopGlobalShuffle();
            showArtistPage(artist);
        });
    }

    lyricsCover.addEventListener('click', () => {
        if (!lyricsCover.src) return;
        imageModalImg.src = lyricsCover.src;
        imageModal.classList.remove('hidden');
    });

    const releaseInfoImage = document.getElementById('release-info-image');
    if (releaseInfoImage) {
        releaseInfoImage.addEventListener('click', () => {
            if (!releaseInfoImage.src) return;
            if (releaseInfoImage.style.display === 'none') return;
            imageModalImg.src = releaseInfoImage.src;
            imageModal.classList.remove('hidden');
        });
    }

    // Кнопка «В избранное» в сайдбаре
    const lyricsFavBtn = document.getElementById('lyrics-fav-btn');
    if (lyricsFavBtn) {
        lyricsFavBtn.addEventListener('click', () => {
            if (!currentTrackMeta) return;
            const trackWithMeta = {
                file: currentTrackMeta.file,
                title: currentTrackMeta.title,
                artist: currentTrackMeta.artist,
                cover: resolveTrackCover(currentTrackMeta, currentAlbum),
                albumTitle: currentTrackMeta.albumTitle,
                duration: currentTrackMeta.duration,
                plays: currentTrackMeta.plays
            };
            toggleFavorite(trackWithMeta);
        });
    }

    // Кнопка «Поделиться» в сайдбаре
    const lyricsShareBtn = document.getElementById('lyrics-share-btn');
    if (lyricsShareBtn) {
        lyricsShareBtn.addEventListener('click', () => {
            if (!currentTrackMeta) return;
            if (window.fartifyShare && typeof window.fartifyShare.track === 'function') {
                window.fartifyShare.track(currentTrackMeta, currentAlbum);
            }
        });
    }

        // ★ Пауза автопрокрутки при ручном скролле превью
    const previewEl = document.getElementById('lyrics-text-preview');
    if (previewEl) {
        previewEl.addEventListener('scroll', () => {
            // Игнорируем события, если это наша же автопрокрутка
            if (__lyricsAutoScrolling) return;
            // 8 секунд тишины — пользователь читает
            __lyricsScrollPauseUntil = Date.now() + 8000;
        }, { passive: true });
    }

    // То же для полноэкранного режима
    if (lyricsFullContent) {
        lyricsFullContent.addEventListener('scroll', () => {
            if (__lyricsAutoScrolling) return;
            __lyricsScrollPauseUntil = Date.now() + 8000;
        }, { passive: true });
    }
        // ★ Мобильный интерфейс: клик по левой части плеера открывает текст
    const playerLeft = document.querySelector('.player-left');
    if (playerLeft) {
        playerLeft.addEventListener('click', (e) => {
            if (window.innerWidth <= 768) {
                if (e.target.closest('#player-favorite-btn')) return;

                const willOpen = !lyricsPanel.classList.contains('open');
                lyricsPanel.classList.toggle('open', willOpen);
                document.body.classList.toggle('lyrics-open', willOpen);

                if (willOpen) {
                    queueExpanded = false;
                    renderQueue();
                }
            }
        });
    }
}