// ============================================================
// js/playlist-covers.js — рисованные обложки плейлистов
//
// Рисунок на весь квадрат в чёрно-синей гамме, название — слева снизу
// (в правом верхнем углу карточки стоит кнопка Play).
// Значение cover у плейлиста:
//   'auto' или пусто      — стиль и цвета подбираются по названию
//   'style:<стиль>:<n>'   — конкретный стиль и палитра (выбирается в редакторе)
//   всё остальное         — обычная ссылка на картинку
// ============================================================

const PLAYLIST_COVER_SIZE = 640;

// bg — фон, ink — название, a — главный синий, b — светлый, c — глубокий тон
const PLAYLIST_COVER_PALETTES = [
    { bg: '#090b10', ink: '#ffffff', a: '#3b6ae1', b: '#9dbcff', c: '#14234d' },
    { bg: '#14234d', ink: '#e9eef7', a: '#4f7df0', b: '#c9daff', c: '#23408c' },
    { bg: '#23408c', ink: '#ffffff', a: '#0b1430', b: '#e9eef7', c: '#1b3373' },
    { bg: '#cddaf3', ink: '#0b1430', a: '#3b6ae1', b: '#0b1430', c: '#b0c5ec' },
    { bg: '#11151d', ink: '#e9eef7', a: '#6f8fb8', b: '#d3e0ee', c: '#28304a' },
    { bg: '#04131d', ink: '#e9f7ff', a: '#1788bd', b: '#9bdcff', c: '#0a3145' },
    { bg: '#86a9ee', ink: '#0b1430', a: '#0b1430', b: '#eef4ff', c: '#6a90df' },
    { bg: '#000000', ink: '#ffffff', a: '#e4e9f2', b: '#3b6ae1', c: '#1b2130' }
];

// ---------- Утилиты ----------
function coverHash(str) {
    let h = 2166136261;
    for (const ch of String(str)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
    return h >>> 0;
}

// Генератор случайных чисел с зерном: одна и та же обложка всегда одинаковая
function coverRandom(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function coverCircle(ctx, x, y, r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
}

function loadCoverImage(src) {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => { if (!useFullCover(img)) resolve(null); };
        img.src = src;
    });
}

function drawCoverFill(ctx, img, x, y, w, h) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function coverRgb(hex) {
    return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

// Перекрашивает фото в два-три тона палитры. null, если фото прочитать нельзя
function duotoneCover(img, p, size) {
    if (!img) return null;
    try {
        const c = document.createElement('canvas');
        c.width = c.height = size;
        const cx = c.getContext('2d');
        drawCoverFill(cx, img, 0, 0, size, size);
        const id = cx.getImageData(0, 0, size, size), d = id.data;

        const lum = new Uint8Array(size * size), hist = new Uint32Array(256);
        for (let i = 0; i < lum.length; i++) {
            lum[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
            hist[lum[i]]++;
        }
        // растягиваем контраст, чтобы тёмные обложки тоже читались
        const level = share => {
            let sum = 0, v = 0;
            while (v < 255 && (sum += hist[v]) < lum.length * share) v++;
            return v;
        };
        const lo = level(0.03), hi = Math.max(lo + 20, level(0.97));

        // тёмное на фото остаётся тёмным и на светлых палитрах
        const tones = [p.bg, p.a, p.b].map(coverRgb)
            .sort((m, n) => (m[0] + m[1] * 2 + m[2]) - (n[0] + n[1] * 2 + n[2]));
        const map = [];
        for (let v = 0; v < 256; v++) {
            const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo))) * 2;
            const from = tones[t < 1 ? 0 : 1], to = tones[t < 1 ? 1 : 2], k = t < 1 ? t : t - 1;
            map.push(from.map((x, i) => x + (to[i] - x) * k));
        }
        for (let i = 0; i < lum.length; i++) {
            const m = map[lum[i]];
            d[i * 4] = m[0]; d[i * 4 + 1] = m[1]; d[i * 4 + 2] = m[2]; d[i * 4 + 3] = 255;
        }
        cx.putImageData(id, 0, 0);
        return c;
    } catch (e) {
        return null;
    }
}

// Гасит рисунок под названием: оно читается на любой обложке
function coverTitleScrim(ctx, S, top, bg) {
    const [r, g, b] = coverRgb(bg);
    const from = Math.max(0, top - 150);
    const grad = ctx.createLinearGradient(0, from, 0, S);
    const solid = (top - 12 - from) / (S - from);
    grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
    grad.addColorStop(solid, `rgba(${r},${g},${b},0.9)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},1)`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, from, S, S - from);
}

// ---------- Рисунки (квадрат S × S, фон уже залит) ----------
// photos — сколько обложек треков нужно рисунку
const PLAYLIST_COVER_STYLES = {

    print: {
        label: 'Фото',
        photos: 1,
        draw(ctx, S, p, rnd, photos) {
            const img = duotoneCover(photos[0], p, S);
            if (!img) return PLAYLIST_COVER_STYLES.paper.draw(ctx, S, p, rnd);
            ctx.drawImage(img, 0, 0);
        }
    },

    tiles: {
        label: 'Коллаж',
        photos: 4,
        draw(ctx, S, p, rnd, photos) {
            const imgs = photos.map(x => duotoneCover(x, p, 320)).filter(Boolean);
            if (!imgs.length) return PLAYLIST_COVER_STYLES.paper.draw(ctx, S, p, rnd);
            // наклонная стена обложек, уходящая за край
            ctx.save();
            ctx.translate(S * 0.5, S * 0.30);
            ctx.rotate(-0.21);
            const cell = 236, gap = 14;
            for (let y = -1; y <= 1; y++) {
                for (let x = -2; x <= 2; x++) {
                    const i = Math.abs(x + 2 + (y + 1) * 3) % imgs.length;
                    ctx.drawImage(imgs[i], x * (cell + gap) - cell / 2 + (y % 2) * cell * 0.4,
                        y * (cell + gap) - cell / 2, cell, cell);
                }
            }
            ctx.restore();
        }
    },

    vinyl: {
        label: 'Пластинка',
        photos: 1,
        draw(ctx, S, p, rnd, photos) {
            const x = S * 0.44, y = S * 0.33, R = 350;
            coverCircle(ctx, x, y, R, p.c);
            ctx.strokeStyle = p.a;
            for (let r = 168; r < R - 4; r += 12) {
                ctx.globalAlpha = 0.25 + rnd() * 0.75;
                ctx.lineWidth = rnd() < 0.2 ? 5 : 2;
                const start = rnd() * Math.PI * 2;
                ctx.beginPath();
                ctx.arc(x, y, r, start, start + Math.PI * (0.9 + rnd() * 1.1));
                ctx.stroke();
            }
            ctx.globalAlpha = 1;
            const img = duotoneCover(photos[0], p, 300);
            coverCircle(ctx, x, y, 146, p.a);
            if (img) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(x, y, 146, 0, Math.PI * 2);
                ctx.clip();
                ctx.drawImage(img, x - 150, y - 150);
                ctx.restore();
            }
            coverCircle(ctx, x, y, 13, p.bg);
        }
    },

    // Рельеф из звуковых линий
    waves: {
        label: 'Сигнал',
        draw(ctx, S, p, rnd) {
            const mid = S * (0.42 + rnd() * 0.24), rows = 25;
            ctx.lineJoin = 'round';
            for (let i = 0; i < rows; i++) {
                const y = S * 0.20 + i * 17;
                const peaks = Array.from({ length: 5 }, () => ({
                    x: mid + (rnd() - 0.5) * 270, w: 16 + rnd() * 34, h: 22 + rnd() * 78
                }));
                ctx.beginPath();
                ctx.moveTo(-10, S + 10);
                for (let x = -10; x <= S + 10; x += 5) {
                    let h = Math.sin(x * 0.05 + i * 1.7) * 2;
                    peaks.forEach(k => { h += k.h * Math.exp(-((x - k.x) ** 2) / (2 * k.w * k.w)); });
                    ctx.lineTo(x, y - h);
                }
                ctx.lineTo(S + 10, S + 10);
                ctx.fillStyle = p.bg;
                ctx.fill();
                ctx.strokeStyle = i % 6 === 2 ? p.b : p.a;
                ctx.lineWidth = 3;
                ctx.stroke();
            }
        }
    },

    // Столбики эквалайзера
    rays: {
        label: 'Эквалайзер',
        draw(ctx, S, p, rnd) {
            const n = 13, gap = 14, w = (S - gap * (n + 1)) / n, ph = rnd() * 6, y = S * 0.33;
            const accent = 2 + Math.floor(rnd() * (n - 5));
            for (let i = 0; i < n; i++) {
                const k = 0.5 + 0.5 * Math.sin(i * 0.8 + ph);
                const h = S * (0.10 + k * 0.30 + rnd() * 0.12), x = gap + i * (w + gap);
                const bar = (height, color) => {
                    ctx.fillStyle = color;
                    ctx.beginPath();
                    ctx.roundRect(x, y - height / 2, w, height, w / 2);
                    ctx.fill();
                };
                bar(h + 60 + rnd() * 60, p.c);
                bar(h, i === accent ? p.b : p.a);
            }
        }
    },

    // Толстые дуги
    paper: {
        label: 'Орбиты',
        draw(ctx, S, p, rnd) {
            const x = rnd() < 0.5 ? S * 0.12 : S * 0.88, y = S * 0.02;
            const colors = [p.c, p.a, p.c, p.b, p.a, p.c];
            ctx.lineWidth = 52;
            ctx.lineCap = 'round';
            colors.forEach((color, i) => {
                const start = Math.PI * (rnd() * 0.45 - 0.1), len = Math.PI * (0.35 + rnd() * 0.6);
                ctx.strokeStyle = color;
                ctx.beginPath();
                ctx.arc(x, y, 92 + i * 66, start, start + len);
                ctx.stroke();
            });
            coverCircle(ctx, x, y, 44, p.b);
        }
    },

    heart: {
        label: 'Сердце',
        draw(ctx, S, p) {
            const heart = (scale, color) => {
                ctx.save();
                ctx.translate(S * 0.46, S * 0.36);
                ctx.rotate(-0.16);
                ctx.scale(scale, scale);
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(0, 95);
                ctx.bezierCurveTo(-45, 55, -112, 15, -112, -38);
                ctx.bezierCurveTo(-112, -102, -30, -112, 0, -52);
                ctx.bezierCurveTo(30, -112, 112, -102, 112, -38);
                ctx.bezierCurveTo(112, 15, 45, 55, 0, 95);
                ctx.fill();
                ctx.restore();
            };
            heart(2.75, p.c);
            heart(2.1, p.a);
            heart(1.45, p.bg);
            heart(0.8, p.b);
        }
    }
};

// ---------- Название ----------
let coverFontPromise = null;
function loadCoverFont() {
    if (!coverFontPromise) {
        coverFontPromise = document.fonts
            ? document.fonts.load('700 40px "Golos Text"', 'Aя').catch(() => null)
            : Promise.resolve();
    }
    return coverFontPromise;
}

function wrapCoverTitle(ctx, words, maxW) {
    const lines = [];
    words.forEach(word => {
        const last = lines[lines.length - 1];
        if (last !== undefined && ctx.measureText(last + ' ' + word).width <= maxW) {
            lines[lines.length - 1] = last + ' ' + word;
        } else {
            lines.push(word);
        }
    });
    return lines;
}

function drawCoverTitle(ctx, title, S, palette) {
    const pad = 40, maxW = S - pad * 2, maxH = S * 0.42;
    const words = String(title || 'Плейлист').trim().split(/\s+/);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '-2px';
    let size = 104, lines = [];
    for (; size >= 34; size -= 2) {
        ctx.font = `700 ${size}px "Golos Text", Inter, system-ui, sans-serif`;
        lines = wrapCoverTitle(ctx, words, maxW);
        const fitsW = lines.every(l => ctx.measureText(l).width <= maxW);
        if (fitsW && lines.length <= 3 && lines.length * size <= maxH) break;
    }
    lines = lines.slice(0, 5);
    coverTitleScrim(ctx, S, S - pad - lines.length * size, palette.bg);
    ctx.fillStyle = palette.ink;
    ctx.textBaseline = 'alphabetic';
    lines.forEach((l, i) => ctx.fillText(l, pad, S - pad - 8 - (lines.length - 1 - i) * size, maxW));
}

// ---------- Лёгкое зерно ----------
let coverGrainTile = null;
function drawCoverGrain(ctx, size) {
    if (!coverGrainTile) {
        coverGrainTile = document.createElement('canvas');
        coverGrainTile.width = coverGrainTile.height = 160;
        const g = coverGrainTile.getContext('2d');
        const data = g.createImageData(160, 160);
        const rnd = coverRandom(7);
        for (let i = 0; i < data.data.length; i += 4) {
            data.data[i] = data.data[i + 1] = data.data[i + 2] = rnd() < 0.5 ? 0 : 255;
            data.data[i + 3] = rnd() * 14;
        }
        g.putImageData(data, 0, 0);
    }
    ctx.fillStyle = ctx.createPattern(coverGrainTile, 'repeat');
    ctx.fillRect(0, 0, size, size);
}

// ---------- Публичные функции ----------
function isGeneratedCover(cover) {
    return !cover || cover === 'auto' || cover.startsWith('style:')
        || cover === 'placeholder.jpg' || cover === 'photo/placeholder.jpg';
}

// Какой стиль и палитра достанутся плейлисту
function getPlaylistCoverSpec(cover, title) {
    const hash = coverHash(title || '');
    const [, styleRaw, palRaw] = String(cover || '').startsWith('style:') ? cover.split(':') : [];
    const autoStyles = Object.keys(PLAYLIST_COVER_STYLES).filter(s => s !== 'heart');
    const style = Object.prototype.hasOwnProperty.call(PLAYLIST_COVER_STYLES, styleRaw || '')
        ? styleRaw
        : autoStyles[hash % autoStyles.length];
    const pal = parseInt(palRaw, 10);
    const palette = PLAYLIST_COVER_PALETTES[pal]
        ? pal
        : (hash >>> 8) % PLAYLIST_COVER_PALETTES.length;
    return { style, palette };
}

const playlistCoverCache = new Map();

// Возвращает Promise со ссылкой на картинку. Никогда не падает.
function getPlaylistCoverUrl(pl) {
    const cover = pl.cover || '';
    if (!isGeneratedCover(cover)) return Promise.resolve(resolveCoverPath(cover));

    const { style, palette } = getPlaylistCoverSpec(cover, pl.title);
    const def = PLAYLIST_COVER_STYLES[style];
    const photoUrls = def.photos
        ? [...new Set((pl.tracks || [])
            .map(t => t && t.cover)
            .filter(c => c && c !== 'placeholder.jpg'))]
            .slice(0, def.photos).map(resolveCoverUrl)
        : [];

    const key = [style, palette, pl.title, ...photoUrls].join('|');
    if (!playlistCoverCache.has(key)) {
        // в редакторе название меняется на каждую букву — не копим картинки
        if (playlistCoverCache.size > 80) playlistCoverCache.clear();
        playlistCoverCache.set(key,
            drawPlaylistCover(def, PLAYLIST_COVER_PALETTES[palette], pl.title, photoUrls)
                .catch(e => {
                    console.warn('[playlist-covers]', e);
                    return 'photo/placeholder.jpg';
                }));
    }
    return playlistCoverCache.get(key);
}

async function drawPlaylistCover(def, palette, title, photoUrls) {
    const [photos] = await Promise.all([
        Promise.all(photoUrls.map(loadCoverImage)),
        loadCoverFont()
    ]);
    const S = PLAYLIST_COVER_SIZE;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, S, S);
    ctx.save();
    def.draw(ctx, S, palette, coverRandom(coverHash(title || '')), photos.filter(Boolean));
    ctx.restore();

    drawCoverTitle(ctx, title, S, palette);
    drawCoverGrain(ctx, S);
    return canvas.toDataURL('image/jpeg', 0.9);
}

// Ставит обложку в <img>; если за время отрисовки картинку сменили — не трогает
function applyPlaylistCover(img, pl) {
    if (!img) return;
    const token = String((Number(img.dataset.coverToken) || 0) + 1);
    img.dataset.coverToken = token;
    getPlaylistCoverUrl(pl).then(url => {
        if (img.dataset.coverToken === token) img.src = url;
    });
}
