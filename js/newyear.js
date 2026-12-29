// ============================================================
// js/newyear.js — новогодняя тема: снег, гирлянда, выключатель снега
// Скрипт только расставляет элементы. Всё движение в css/newyear.css.
// ============================================================

(function () {
    const now = new Date();
    const inSeason = now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 14);
    if (!inSeason) return;

    const root = document.documentElement;
    const SNOW_KEY = 'fartify_ny_snow';
    const rand = (min, max) => min + Math.random() * (max - min);

    // ---------- Снег ----------

    function addFlakes(layer, count, kind, size, seconds, opacity) {
        for (let i = 0; i < count; i++) {
            const t = rand(...seconds);
            const flake = document.createElement('i');
            flake.className = `ny-flake ny-flake--${kind}`;
            // Делим ширину на доли, чтобы хлопья не сбивались в кучу
            flake.style.setProperty('--x', `${((i + Math.random()) / count) * 100}%`);
            flake.style.setProperty('--s', `${rand(...size).toFixed(1)}px`);
            flake.style.setProperty('--o', rand(...opacity).toFixed(2));
            flake.style.setProperty('--t', `${t.toFixed(1)}s`);
            flake.style.setProperty('--w', `${rand(2.6, 5).toFixed(1)}s`);
            flake.style.setProperty('--drift', `${rand(-70, 70).toFixed(0)}px`);
            // Отрицательная задержка: снег сразу идёт по всему экрану
            flake.style.setProperty('--delay', `${(-Math.random() * t).toFixed(1)}s`);
            layer.appendChild(flake);
        }
    }

    function createSnow() {
        const small = window.matchMedia('(max-width: 700px)').matches;
        const back = document.createElement('div');
        const front = document.createElement('div');
        back.className = 'ny-snow ny-snow--back';
        front.className = 'ny-snow ny-snow--front';
        back.setAttribute('aria-hidden', 'true');
        front.setAttribute('aria-hidden', 'true');

        addFlakes(back, small ? 12 : 24, 'dot', [2, 4.5], [14, 24], [0.35, 0.8]);
        addFlakes(back, small ? 5 : 10, 'star', [11, 20], [11, 18], [0.45, 0.85]);
        addFlakes(front, small ? 5 : 12, 'dot', [2.5, 5], [10, 16], [0.4, 0.8]);
        addFlakes(front, small ? 2 : 5, 'soft', [16, 30], [8, 12], [0.25, 0.45]);

        document.body.append(back, front);
    }

    // ---------- Гирлянда ----------

    // Плитка 440px: два провиса по шесть лампочек. group = null рисует провод
    // и погасшие лампочки, 0..2 рисует одну из трёх групп зажжённых.
    function garlandTile(group) {
        const colors = ['#9dbcff', '#eaf1fb', '#3b6ae1', '#7fd0ff', '#c5d6ff'];
        const lit = group !== null;
        let bulbs = '';

        for (let i = 0; i < 12; i++) {
            if (lit && i % 3 !== group) continue;
            const t = ((i % 6) + 0.5) / 6;
            const x = (i < 6 ? 0 : 220) + 220 * t;
            const y = 3 + 2 * t * (1 - t) * 34;
            const tilt = (0.5 - t) * 34;
            const color = colors[i % colors.length];
            const shape = '<path d="M-2.4 4C-6 9-4.4 16 0 17.5 4.4 16 6 9 2.4 4z"';
            bulbs += `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${tilt.toFixed(1)})">` + (lit
                ? `<circle cy="11" r="15" fill="url(#g${i % colors.length})"/>${shape} fill="${color}"/><ellipse cx="-1" cy="11" rx="1.3" ry="3" fill="#fff" opacity=".85"/>`
                : `${shape} fill="${color}" opacity=".38"/><rect x="-2.6" y="-1" width="5.2" height="5.5" rx="1.2" fill="#2c3a5e"/>`) + '</g>';
        }

        const defs = lit
            ? colors.map((c, i) => `<radialGradient id="g${i}"><stop stop-color="${c}" stop-opacity=".6"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join('')
            : '';
        const wire = lit ? '' : '<path d="M0 3Q110 37 220 3Q330 37 440 3" fill="none" stroke="#2c3a5e" stroke-width="2"/>';
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="60" viewBox="0 0 440 60"><defs>${defs}</defs>${wire}${bulbs}</svg>`;
        return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    function createGarland(header) {
        const garland = document.createElement('div');
        garland.className = 'ny-garland';

        [null, 0, 1, 2].forEach((group, i) => {
            const layer = document.createElement('div');
            layer.className = `ny-garland-layer ny-garland-layer--${i}`;
            layer.style.backgroundImage = garlandTile(group);
            garland.appendChild(layer);
        });

        const ball = document.createElement('button');
        ball.type = 'button';
        ball.className = 'ny-ball';
        ball.innerHTML = `
            <svg viewBox="0 0 44 58" aria-hidden="true">
                <defs><radialGradient id="ny-ball-fill" cx=".35" cy=".3" r=".8">
                    <stop stop-color="#a9c4ff"/><stop offset=".45" stop-color="#3b6ae1"/><stop offset="1" stop-color="#14234d"/>
                </radialGradient></defs>
                <path d="M22 0v27" stroke="#8b9bbd" stroke-width="1.2"/>
                <rect x="18.5" y="25" width="7" height="5" rx="1.5" fill="#b9c7e4"/>
                <circle cx="22" cy="41" r="12" fill="url(#ny-ball-fill)"/>
                <path d="M10.6 39q5.7 5 11.4 0t11.4 0" fill="none" stroke="#eaf1fb" stroke-width="1.6"/>
            </svg>`;
        garland.appendChild(ball);

        const applySnow = (on) => {
            root.classList.toggle('ny-snow-off', !on);
            ball.title = on ? 'Выключить снег' : 'Включить снег';
            ball.setAttribute('aria-label', ball.title);
        };

        let snowOn = true;
        try { snowOn = localStorage.getItem(SNOW_KEY) !== 'off'; } catch (e) { /* хранилище недоступно */ }
        applySnow(snowOn);

        ball.addEventListener('click', () => {
            snowOn = !snowOn;
            applySnow(snowOn);
            try { localStorage.setItem(SNOW_KEY, snowOn ? 'on' : 'off'); } catch (e) { /* хранилище недоступно */ }
        });

        // Первым в шапке, чтобы результаты поиска и меню ложились поверх
        header.prepend(garland);
    }

    // ---------- Запуск ----------

    document.addEventListener('DOMContentLoaded', () => {
        root.classList.add('ny');
        createSnow();

        const header = document.querySelector('body > header');
        if (header) createGarland(header);

        const player = document.getElementById('audio');
        if (player) {
            const sync = () => root.classList.toggle('ny-playing', !player.paused);
            ['play', 'pause', 'ended'].forEach(name => player.addEventListener(name, sync));
            sync();
        }
    });
})();
