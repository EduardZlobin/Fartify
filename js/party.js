// ============================================================
// js/party.js — «Слушать вместе»: у всех по ссылке играет одно и то же
//
// Ведущий рассылает, что и на какой секунде играет, остальные подстраиваются.
// Всё идёт через канал Supabase Realtime, в базу ничего не пишется.
// ============================================================

let party = null;     // { code, me, channel, people, hostId, applying, localPause }

const partyIsHost = () => !!party && party.hostId === party.me;
const partyIsGuest = () => !!party && !!party.hostId && party.hostId !== party.me;

function partyLink() { return `${window.location.origin}${BASE_PATH}?room=${party.code}`; }

function initParty() {
    document.addEventListener('fartify:track', () => {
        if (!party) return;
        if (partyIsHost()) { setTimeout(partySend, 300); return; }
        if (partyIsGuest() && !party.applying && currentTrackMeta?.file !== party.file) {
            leaveParty('Ты включил своё и вышел из комнаты');
        }
    });
    ['play', 'pause', 'seeked'].forEach(type => audio.addEventListener(type, () => {
        if (partyIsHost()) partySend();
        else if (partyIsGuest() && !party.applying) {
            if (type === 'pause' && audio.paused && !audio.ended) party.localPause = true;
            if (type === 'play') { party.localPause = false; partyAsk(); }
        }
    }));
    setInterval(() => { if (partyIsHost()) partySend(); }, 4000);

    const code = new URLSearchParams(window.location.search).get('room');
    if (code && /^[a-z0-9]{10}$/.test(code)) offerParty(code);
}

// Без нажатия браузер не даст включить звук, поэтому сначала спрашиваем
async function offerParty(code) {
    await Promise.all([catalogReady, authReady]);
    const sheet = openSheet({
        title: 'Слушать вместе',
        html: '<p>Тебя позвали в комнату. Музыка будет играть одновременно у всех, кто в ней.</p><button type="button" class="ui-btn ui-btn-main">Зайти</button>',
        onClose: () => { if (new URLSearchParams(window.location.search).has('room')) safeReplaceState(BASE_PATH); },
    });
    sheet.querySelector('.ui-btn').addEventListener('click', () => { sheet.close(); joinParty(code, false); });
}

function openPartySheet() {
    if (!party) {
        const sheet = openSheet({
            title: 'Слушать вместе',
            html: `<p>Создай комнату и скинь ссылку. У всех, кто зайдёт, будет играть то же, что и у тебя, в ту же секунду. Вход им не нужен.</p>
                <button type="button" class="ui-btn ui-btn-main">Создать комнату</button>`,
        });
        sheet.querySelector('.ui-btn').addEventListener('click', () => {
            const bytes = crypto.getRandomValues(new Uint8Array(10));
            joinParty([...bytes].map(b => (b % 36).toString(36)).join(''), true);
            openPartySheet();
        });
        return;
    }
    const sheet = openSheet({
        title: 'Слушаете вместе',
        html: `<ul class="friend-list" data-box="people"></ul>
            <div class="ui-row"><button type="button" class="ui-btn ui-btn-main" data-act="link">Скопировать ссылку</button><button type="button" class="ui-btn" data-act="leave">Выйти</button></div>
            <p class="ui-note">Музыку выбирает ведущий. Если он уйдёт, ведущим станет кто-то из оставшихся.</p>`,
        onClose: () => document.removeEventListener('fartify:party', draw),
    });
    function draw() {
        if (!party) { sheet.close(); return; }
        sheet.querySelector('[data-box="people"]').innerHTML = party.people.map(p =>
            `<li><span class="friend-who">${avatarHtml(p.avatar, 40)}<span>${escapeHtml(p.name)}${p.id === party.me ? ' (ты)' : ''}</span></span>${p.id === party.hostId ? '<span class="ui-note">Ведущий</span>' : ''}</li>`).join('')
            || '<li class="ui-note">Подключаемся…</li>';
    }
    draw();
    document.addEventListener('fartify:party', draw);
    sheet.addEventListener('click', (e) => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'link') copyText(partyLink());
        if (act === 'leave') { leaveParty('Ты вышел из комнаты'); sheet.close(); }
    });
}

function joinParty(code, asHost) {
    leaveParty();
    const me = crypto.randomUUID();
    const channel = window.supabaseClient.channel('room:' + code, { config: { presence: { key: me }, broadcast: { self: false } } });
    const room = party = { code, me, channel, people: [], hostId: asHost ? me : null, file: null, applying: false, localPause: false, hostTimer: null };
    const track = () => channel.track({
        name: String(currentProfile?.username || 'Гость').slice(0, 40), avatar: currentProfile?.avatar_url || '', host: room.hostId === me,
    });

    channel
        .on('presence', { event: 'sync' }, () => {
            if (party !== room) return;
            room.people = Object.entries(channel.presenceState()).map(([id, [p]]) => ({
                id, name: String(p?.name || 'Гость').slice(0, 40), avatar: safeAvatar(p?.avatar), host: !!p?.host,
            })).sort((a, b) => b.host - a.host || (a.id < b.id ? -1 : 1));
            const host = room.people.find(p => p.host);
            clearTimeout(room.hostTimer);
            if (host) room.hostId = host.id;
            else if (room.people.length) {
                // Ведущий пропал. Ждём, вдруг это обрыв связи, потом передаём роль первому по списку
                room.hostTimer = setTimeout(() => {
                    if (party !== room || room.people.some(p => p.host) || room.people[0].id !== me) return;
                    room.hostId = me;
                    track();
                    toast('Теперь ведущий ты');
                    partyChanged();
                }, 4000);
            }
            partyChanged();
        })
        .on('broadcast', { event: 'state' }, ({ payload }) => { if (party === room) partyApply(payload); })
        .on('broadcast', { event: 'hello' }, () => { if (party === room && partyIsHost()) partySend(); })
        .subscribe((status) => {
            if (party !== room) return;
            if (status === 'SUBSCRIBED') { track(); if (!partyIsHost()) partyAsk(); }
            else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') toast('Связь с комнатой прервалась, подключаемся снова');
        });
    partyChanged();
}

function safeAvatar(url) { return typeof url === 'string' && /^https:\/\/cdn\.discordapp\.com\//.test(url) ? url : ''; }

function leaveParty(message) {
    if (!party) return;
    clearTimeout(party.hostTimer);
    window.supabaseClient.removeChannel(party.channel);
    party = null;
    if (message) toast(message);
    partyChanged();
}

function partyAsk() { party?.channel.send({ type: 'broadcast', event: 'hello', payload: {} }); }

function partySend() {
    if (!partyIsHost() || !currentTrackMeta?.file) return;
    party.channel.send({
        type: 'broadcast', event: 'state',
        payload: { from: party.me, file: currentTrackMeta.file, time: audio.currentTime, playing: !audio.paused },
    });
}

function partyApply(state) {
    if (!partyIsGuest() || !state || state.from !== party.hostId) return;
    const room = party;
    const { file, playing } = state;
    const time = Number(state.time);
    if (!Number.isFinite(time) || time < 0) return;
    const received = performance.now();
    const target = () => time + (playing ? (performance.now() - received) / 1000 + 0.15 : 0);

    if (currentTrackMeta?.file !== file) {
        room.applying = true;
        room.file = file;
        room.localPause = false;
        if (!playFileFromCatalog(file)) { room.applying = false; return; }
        const ready = () => {
            audio.currentTime = target();
            if (!playing) audio.pause();
            setTimeout(() => { room.applying = false; }, 300);
        };
        audio.addEventListener('loadedmetadata', ready, { once: true });
        setTimeout(() => { room.applying = false; }, 8000);
        return;
    }
    room.file = file;
    if (room.applying || audio.readyState < 1) return;
    room.applying = true;
    if (playing && audio.paused && !room.localPause) audio.play().catch(() => { room.localPause = true; toast('Нажми «играть», чтобы включить звук'); });
    if (!playing && !audio.paused) audio.pause();
    if (!room.localPause && Math.abs(audio.currentTime - target()) > (playing ? 1.2 : 0.5)) audio.currentTime = Math.min(target(), audio.duration || Infinity);
    setTimeout(() => { room.applying = false; }, 200);
}

function partyChanged() {
    let pill = document.getElementById('party-pill');
    if (!party) pill?.remove();
    else {
        if (!pill) {
            pill = document.createElement('button');
            pill.id = 'party-pill';
            pill.type = 'button';
            pill.addEventListener('click', openPartySheet);
            document.body.appendChild(pill);
        }
        pill.innerHTML = `${uiIcon('together', 17)}<span>Вместе: ${party.people.length || 1}</span>`;
    }
    renderNowTools();
    document.dispatchEvent(new CustomEvent('fartify:party'));
}
