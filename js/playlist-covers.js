// ============================================================
// js/playlist-covers.js — рисованные обложки плейлистов
//
// Обложка — это плакат на canvas: рисунок + название плейлиста.
// Значение cover у плейлиста:
//   'auto' или пусто      — стиль и цвета подбираются по названию
//   'style:<стиль>:<n>'   — конкретный стиль и палитра (выбирается в редакторе)
//   всё остальное         — обычная ссылка на картинку
// ============================================================

const PLAYLIST_COVER_SIZE = 640;
const PLAYLIST_COVER_ART_H = 420;   // высота рисунка, остальное — под название

const PLAYLIST_COVER_PALETTES = [
    { bg: '#f2e8d5', ink: '#1b1a17', a: '#e4442b', b: '#f2a71b', c: '#1f6f78' },
    { bg: '#15324a', ink: '#f6ead2', a: '#ff6b3d', b: '#f7c548', c: '#4fb0a5' },
    { bg: '#e9452f', ink: '#fff3df', a: '#1c1a1a', b: '#ffc93c', c: '#f7d9c4' },
    { bg: '#1f4d3a', ink: '#f3ecd8', a: '#f08a4b', b: '#d8e06a', c: '#8cc7a1' },
    { bg: '#f5c32c', ink: '#1d1b19', a: '#e23e57', b: '#1d5c96', c: '#fff4d6' },
    { bg: '#17171a', ink: '#f4f0e6', a: '#d7ff3e', b: '#ff5a36', c: '#6a7b8c' },
    { bg: '#bfd8e6', ink: '#18222d', a: '#d9472b', b: '#21466b', c: '#f8efdc' },
    { bg: '#5b1a2b', ink: '#fbe6d0', a: '#ff8552', b: '#f2b5a7', c: '#e0c36a' }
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
        img.onerror = () => resolve(null);
        img.src = src;
    });
}

function drawCoverFill(ctx, img, x, y, w, h) {
    const scale = Math.max(w / img.width, h / img.height);
    const dw = img.width * scale, dh = img.height * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

// ---------- Рисунки (область W × H) ----------
const PLAYLIST_COVER_STYLES = {

    // Пластинка с обложкой первого трека в центре
    vinyl: {
        label: 'Пластинка',
        usesPhoto: true,
        draw(ctx, W, H, p, rnd, photo) {
            ctx.fillStyle = p.a;
            ctx.fillRect(0, 0, W, H);
            const left = rnd() < 0.5;
            const x = left ? W * 0.36 : W * 0.64, y = H * 0.56, R = 270;
            ctx.fillStyle = p.b;
            ctx.fillRect(left ? W * 0.68 : 0, 0, W * 0.32, H);
            coverCircle(ctx, x, y, R, '#141313');
            ctx.lineWidth = 1.5;
            for (let r = 122; r < R - 6; r += 7) {
                ctx.strokeStyle = `rgba(255,255,255,${0.05 + rnd() * 0.12})`;
                ctx.beginPath();
                ctx.arc(x, y, r, 0, Math.PI * 2);
                ctx.stroke();
            }
            // блики на дорожках
            ctx.fillStyle = 'rgba(255,255,255,0.10)';
            [-0.95, -0.95 + Math.PI].forEach(ang => {
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.arc(x, y, R - 6, ang - 0.16, ang + 0.16);
                ctx.fill();
            });
            coverCircle(ctx, x, y, 112, p.c);
            if (photo) {
                ctx.save();
                ctx.beginPath();
                ctx.arc(x, y, 104, 0, Math.PI * 2);
                ctx.clip();
                drawCoverFill(ctx, photo, x - 104, y - 104, 208, 208);
                ctx.restore();
            }
            coverCircle(ctx, x, y, 11, p.a);
        }
    },

    // Обложка трека, отпечатанная крупным растром
    print: {
        label: 'Растр',
        usesPhoto: true,
        draw(ctx, W, H, p, rnd, photo) {
            ctx.fillStyle = p.b;
            ctx.fillRect(0, 0, W, H);
            coverCircle(ctx, W * (0.3 + rnd() * 0.4), H * 0.52, 190, p.a);
            const step = 11, cols = Math.ceil(W / step) + 1, rows = Math.ceil(H / step) + 1;
            let lum = null;
            if (photo) {
                try {
                    const c = document.createElement('canvas');
                    c.width = cols; c.height = rows;
                    const cx = c.getContext('2d');
                    drawCoverFill(cx, photo, 0, 0, cols, rows);
                    const d = cx.getImageData(0, 0, cols, rows).data;
                    lum = [];
                    for (let i = 0; i < d.length; i += 4) {
                        lum.push((d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255);
                    }
                    // растягиваем контраст, чтобы тёмные обложки тоже читались
                    const sorted = [...lum].sort((m, n) => m - n);
                    const lo = sorted[Math.floor(sorted.length * 0.05)];
                    const hi = sorted[Math.floor(sorted.length * 0.95)];
                    lum = lum.map(v => Math.min(1, Math.max(0, (v - lo) / Math.max(0.05, hi - lo))));
                } catch (e) { lum = null; }
            }
            ctx.fillStyle = '#171614';
            for (let r = 0; r < rows; r++) {
                for (let c = 0; c < cols; c++) {
                    const v = lum ? 1 - lum[r * cols + c] : (r / rows);
                    const rad = Math.sqrt(v) * step * 0.68;
                    if (rad < 0.8) continue;
                    ctx.beginPath();
                    ctx.arc(c * step + (r % 2 ? step / 2 : 0), r * step, rad, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
        }
    },

    // Волны
    waves: {
        label: 'Волны',
        draw(ctx, W, H, p, rnd) {
            ctx.fillStyle = p.c;
            ctx.fillRect(0, 0, W, H);
            coverCircle(ctx, W * (0.25 + rnd() * 0.5), H * 0.34, 105, p.b);
            const colors = [p.a, p.ink, p.b, p.a, p.bg];
            const ph = rnd() * 6, f = 0.008 + rnd() * 0.005;
            colors.forEach((color, i) => {
                const base = H * 0.40 + i * 58;
                ctx.fillStyle = color;
                ctx.beginPath();
                ctx.moveTo(0, H);
                for (let x = 0; x <= W; x += 8) {
                    ctx.lineTo(x, base + Math.sin(x * f + ph + i * 0.75) * (46 - i * 5)
                        + Math.sin(x * f * 2.3 + ph * 2 + i) * 9);
                }
                ctx.lineTo(W, H);
                ctx.fill();
            });
        }
    },

    // Вырезки из цветной бумаги
    paper: {
        label: 'Вырезки',
        draw(ctx, W, H, p, rnd) {
            const cols = 3, cw = W / cols, colors = [p.a, p.b, p.c];
            const shift = Math.floor(rnd() * 3);
            for (let i = 0; i < cols; i++) {
                ctx.fillStyle = colors[(i + shift) % 3];
                ctx.fillRect(i * cw, 0, cw + 1, H);
                const leaf = colors[(i + shift + 1) % 3];
                // ветка: стебель и листья
                ctx.save();
                ctx.translate(i * cw + cw / 2, H + 10);
                ctx.rotate((rnd() - 0.5) * 0.22);
                ctx.fillStyle = i === 1 ? p.ink : leaf;
                ctx.fillRect(-6, -H * 0.9, 12, H * 0.9);
                const n = 5 + Math.floor(rnd() * 2);
                for (let k = 0; k < n; k++) {
                    const y = -70 - k * (H * 0.8 / n), len = 88 - k * 7;
                    [-1, 1].forEach(side => {
                        const up = 34 + rnd() * 22;
                        ctx.beginPath();
                        ctx.moveTo(0, y + 14);
                        ctx.bezierCurveTo(side * len * 0.4, y + 22, side * len, y - up * 0.3, side * len, y - up);
                        ctx.bezierCurveTo(side * len * 0.55, y - up, side * 8, y - 24, 0, y - 10);
                        ctx.fill();
                    });
                }
                ctx.restore();
            }
        }
    },

    // Плитка из четвертей круга
    tiles: {
        label: 'Плитка',
        draw(ctx, W, H, p, rnd) {
            const s = W / 6, colors = [p.a, p.b, p.c, p.ink, p.bg];
            for (let y = 0; y < H; y += s) {
                for (let x = 0; x < W - 1; x += s) {
                    const i = Math.floor(rnd() * 5), j = (i + 1 + Math.floor(rnd() * 4)) % 5;
                    ctx.fillStyle = colors[i];
                    ctx.fillRect(x, y, s + 1, s + 1);
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(x, y, s + 1, s + 1);
                    ctx.clip();
                    if (rnd() < 0.2) {
                        coverCircle(ctx, x + s / 2, y + s / 2, s * 0.36, colors[j]);
                    } else {
                        const cx = x + (rnd() < 0.5 ? 0 : s), cy = y + (rnd() < 0.5 ? 0 : s);
                        coverCircle(ctx, cx, cy, s, colors[j]);
                        if (rnd() < 0.45) coverCircle(ctx, cx, cy, s * 0.5, colors[i]);
                    }
                    ctx.restore();
                }
            }
        }
    },

    // Лучи
    rays: {
        label: 'Лучи',
        draw(ctx, W, H, p, rnd) {
            ctx.fillStyle = p.b;
            ctx.fillRect(0, 0, W, H);
            const x = W * (0.3 + rnd() * 0.4), y = H, n = 26, off = rnd();
            ctx.fillStyle = p.a;
            for (let i = 0; i < n; i += 2) {
                const a1 = Math.PI + (i + off) * Math.PI / n * 1.04;
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.lineTo(x + Math.cos(a1) * 1000, y + Math.sin(a1) * 1000);
                ctx.lineTo(x + Math.cos(a1 + Math.PI / n) * 1000, y + Math.sin(a1 + Math.PI / n) * 1000);
                ctx.fill();
            }
            [[230, p.ink], [182, p.c], [134, p.a], [86, p.bg]]
                .forEach(([r, color]) => coverCircle(ctx, x, y, r, color));
        }
    },

    // Сердце — «Избранное»
    heart: {
        label: 'Сердце',
        draw(ctx, W, H, p, rnd) {
            ctx.fillStyle = p.b;
            ctx.fillRect(0, 0, W, H);
            const heart = (scale, color) => {
                ctx.save();
                ctx.translate(W / 2, H * 0.53);
                ctx.rotate(-0.12 + rnd() * 0.05);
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
            [[3.5, p.c], [2.75, p.a], [2.05, p.ink], [1.4, p.b], [0.75, p.a]]
                .forEach(([s, color]) => heart(s, color));
        }
    }
};

// ---------- Название ----------
let coverFontPromise = null;
function loadCoverFont() {
    if (!coverFontPromise) {
        coverFontPromise = document.fonts
            ? document.fonts.load('40px "Dela Gothic One"', 'Aя').catch(() => null)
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

function drawCoverTitle(ctx, title, y, h, W, color) {
    const pad = 34, maxW = W - pad * 2;
    const words = String(title || 'Плейлист').trim().split(/\s+/);
    let size = 104, lines = [];
    for (; size >= 26; size -= 3) {
        ctx.font = `400 ${size}px "Dela Gothic One", "Arial Black", Inter, sans-serif`;
        lines = wrapCoverTitle(ctx, words, maxW);
        const fitsW = lines.every(l => ctx.measureText(l).width <= maxW);
        if (fitsW && lines.length <= 3 && lines.length * size * 1.08 <= h - 44) break;
    }
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    const lh = size * 1.08, top = y + (h - lines.length * lh) / 2;
    lines.slice(0, 5).forEach((l, i) => ctx.fillText(l, pad, top + lh * (i + 0.5), maxW));
}

// ---------- Бумажное зерно ----------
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
            data.data[i + 3] = rnd() * 26;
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
    const track = def.usesPhoto
        ? (pl.tracks || []).find(t => t && t.cover && t.cover !== 'placeholder.jpg')
        : null;
    const photoUrl = track ? resolveCoverUrl(track.cover) : '';

    const key = [style, palette, pl.title, photoUrl].join('|');
    if (!playlistCoverCache.has(key)) {
        // в редакторе название меняется на каждую букву — не копим картинки
        if (playlistCoverCache.size > 80) playlistCoverCache.clear();
        playlistCoverCache.set(key,
            drawPlaylistCover(def, PLAYLIST_COVER_PALETTES[palette], pl.title, photoUrl)
                .catch(e => {
                    console.warn('[playlist-covers]', e);
                    return 'photo/placeholder.jpg';
                }));
    }
    return playlistCoverCache.get(key);
}

async function drawPlaylistCover(def, palette, title, photoUrl) {
    const [photo] = await Promise.all([
        photoUrl ? loadCoverImage(photoUrl) : null,
        loadCoverFont()
    ]);
    const S = PLAYLIST_COVER_SIZE, H = PLAYLIST_COVER_ART_H;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = S;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, S, S);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, S, H);
    ctx.clip();
    def.draw(ctx, S, H, palette, coverRandom(coverHash(title || '')), photo);
    ctx.restore();

    drawCoverTitle(ctx, title, H, S - H, S, palette.ink);
    drawCoverGrain(ctx, S);
    return canvas.toDataURL('image/jpeg', 0.88);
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
