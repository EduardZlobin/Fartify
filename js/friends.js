// ============================================================
// js/friends.js — страница человека, друзья, подписка на артиста
// ============================================================

const USER_ID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
let friends = [];

function userPath(id) { return BASE_PATH + 'user/' + id; }

async function fetchFriends() {
    if (!accountUserId) { friends = []; return friends; }
    const { data, error } = await window.supabaseClient.rpc('get_friends');
    if (error) throw error;
    friends = data;
    return friends;
}

// Что играет у друга: «сейчас», если отметка свежее трёх минут
function listeningHtml(friend) {
    const track = friend.file && findTrackDataByFile(friend.file);
    if (!track) return '';
    const live = Date.now() - Date.parse(friend.played_at) < 180000;
    return `<button type="button" class="friend-track ${live ? 'is-live' : ''}" data-play="${escapeHtml(track.file)}">
        ${live ? 'Слушает' : 'Слушал'} «${escapeHtml(track.title)}»</button>`;
}

function playFileFromCatalog(file) {
    const album = allAlbums.find(a => a.tracks?.some(t => t.file === file));
    if (!album) return false;
    window.playTrack({ file }, album);
    return true;
}

// ---------- Действия ----------
async function changeFriendship(action, id) {
    const me = accountUserId;
    const table = () => window.supabaseClient.from('friendships');
    const pair = `and(requester.eq.${me},addressee.eq.${id}),and(requester.eq.${id},addressee.eq.${me})`;
    const { error } = action === 'add' ? await table().insert({ addressee: id })
        : action === 'accept' ? await table().update({ status: 'accepted' }).eq('requester', id).eq('addressee', me)
        : await table().delete().or(pair);
    if (error && error.code !== '23505') { toast(dbErrorText(error)); return false; }
    toast({ add: 'Заявка отправлена', accept: 'Теперь вы друзья', decline: 'Заявка убрана', cancel: 'Заявка отменена', remove: 'Больше не в друзьях' }[action]);
    await fetchFriends().catch(() => {});
    document.dispatchEvent(new CustomEvent('fartify:friends'));
    return true;
}

function friendButtons(id) {
    const f = friends.find(x => x.id === id);
    const btn = (action, text, main) => `<button type="button" class="ui-btn ${main ? 'ui-btn-main' : ''}" data-friend="${action}" data-id="${escapeHtml(id)}">${text}</button>`;
    if (!f) return btn('add', 'Добавить в друзья', true);
    if (f.status === 'accepted') return btn('remove', 'Убрать из друзей');
    return f.incoming ? btn('accept', 'Принять в друзья', true) + btn('decline', 'Отклонить') : btn('cancel', 'Отменить заявку');
}

// Клики внутри любого блока с друзьями
function bindFriendClicks(root) {
    root.addEventListener('click', async (e) => {
        const act = e.target.closest('[data-friend]');
        if (act) {
            if (act.dataset.friend === 'remove' && !confirm('Убрать из друзей?')) return;
            act.disabled = true;
            await changeFriendship(act.dataset.friend, act.dataset.id);
            act.disabled = false;
            return;
        }
        const play = e.target.closest('[data-play]');
        if (play) { playFileFromCatalog(play.dataset.play); return; }
        const user = e.target.closest('[data-user]');
        if (user) openUser(user.dataset.user);
    });
}

// ---------- Список друзей (в кабинете и в отдельном окне) ----------
function mountFriends(box) {
    box.innerHTML = `
        <form class="friend-search"><input type="search" placeholder="Найти человека по нику" aria-label="Ник" autocomplete="off" maxlength="40"><button class="ui-btn" type="submit">Найти</button></form>
        <ul class="friend-list" data-box="found"></ul>
        <ul class="friend-list" data-box="friends"><li class="ui-note">Загружаем…</li></ul>
        <label class="ui-switch"><span><b>Показывать друзьям, что я слушаю</b><small>Видят только те, с кем вы друзья. По умолчанию выключено</small></span><input type="checkbox" ${shareListening ? 'checked' : ''}></label>
    `;
    const draw = () => {
        const list = box.querySelector('[data-box="friends"]');
        const order = f => f.status === 'pending' ? (f.incoming ? 0 : 2) : 1;
        list.innerHTML = friends.length ? [...friends].sort((a, b) => order(a) - order(b)).map(f => `
            <li>
                <button type="button" class="friend-who" data-user="${escapeHtml(f.id)}">${avatarHtml(f.avatar_url, 44)}<span>${escapeHtml(f.username)}</span></button>
                ${f.status === 'pending' ? `<span class="friend-side">${f.incoming ? friendButtons(f.id) : '<span class="ui-note">Ждёт ответа</span>'}</span>` : listeningHtml(f)}
            </li>`).join('')
            : '<li class="ui-note">Друзей пока нет. Найди по нику или скинь ссылку на свой профиль.</li>';
    };
    const refresh = async () => {
        if (!box.isConnected) { clearInterval(timer); document.removeEventListener('fartify:friends', draw); return; }
        if (document.hidden) return;
        try { await fetchFriends(); draw(); }
        catch (e) { box.querySelector('[data-box="friends"]').innerHTML = '<li class="ui-note">Не удалось загрузить друзей</li>'; }
    };
    const timer = setInterval(refresh, 30000);
    document.addEventListener('fartify:friends', draw);
    refresh();
    bindFriendClicks(box);

    box.querySelector('form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const q = box.querySelector('input[type="search"]').value.trim();
        const found = box.querySelector('[data-box="found"]');
        if (q.length < 2) { found.innerHTML = '<li class="ui-note">Напиши хотя бы две буквы</li>'; return; }
        const { data, error } = await window.supabaseClient.from('profiles').select('id, username, avatar_url')
            .ilike('username', `%${q.replace(/[\\%_]/g, '\\$&')}%`).neq('id', accountUserId).limit(10);
        found.innerHTML = error ? '<li class="ui-note">Поиск не сработал</li>' : data.length ? data.map(u => `
            <li><button type="button" class="friend-who" data-user="${escapeHtml(u.id)}">${avatarHtml(u.avatar_url, 44)}<span>${escapeHtml(u.username)}</span></button></li>`).join('')
            : '<li class="ui-note">Никого с таким ником нет</li>';
    });
    box.querySelector('input[type="checkbox"]').addEventListener('change', async (e) => {
        e.target.disabled = true;
        if (!await setShareListening(e.target.checked)) e.target.checked = !e.target.checked;
        e.target.disabled = false;
    });
}

function openFriends() {
    if (!requireLogin('Друзья появятся после входа через Discord.')) return;
    const sheet = openSheet({ title: 'Друзья', html: '<div class="friends-box"></div>' });
    mountFriends(sheet.querySelector('.friends-box'));
}

// ---------- Страница человека ----------
async function openUser(id) {
    if (!USER_ID_RE.test(id)) return;
    await authReady;
    const sheet = openSheet({ title: 'Профиль', html: '<p class="ui-note">Загружаем…</p>', path: userPath(id), className: 'user-sheet' });
    const body = sheet.querySelector('.ui-sheet-body');
    const isMe = id === accountUserId;
    const isAdmin = currentProfile?.role === 'admin';
    const db = window.supabaseClient;
    const [profile, lists, ban] = await Promise.all([
        db.from('profiles').select('id, username, avatar_url, role, artist_id').eq('id', id).maybeSingle(),
        db.from('playlists').select('*, playlist_tracks(*)').eq('created_by', id).eq('is_public', true).eq('featured', false).order('created_at', { ascending: false }),
        isAdmin ? db.from('bans').select('reason').eq('user_id', id).maybeSingle() : {},
        fetchFriends().catch(() => {}),
        catalogReady,
    ]);
    if (!sheet.isConnected) return;
    const user = profile.data;
    if (!user) { body.innerHTML = `<p>${profile.error ? 'Не удалось загрузить профиль' : 'Такого человека нет'}</p>`; return; }

    const playlists = (lists.data || []).map(dbPlaylistToCard).filter(p => p.tracks.length);
    let taste = null, banned = !!ban.data;
    const draw = () => {
        const friend = friends.find(f => f.id === id && f.status === 'accepted');
        body.innerHTML = `
            <div class="user-head">${avatarHtml(user.avatar_url, 96)}
                <div><h3>${escapeHtml(user.username || 'Пользователь')}</h3>
                ${user.role !== 'user' ? `<span class="profile-role-badge ${user.role === 'admin' ? 'admin' : ''}">${user.role === 'admin' ? 'АДМИН' : 'АРТИСТ'}</span>` : ''}
                ${user.artist_id && findArtistByPath(pageSlug(user.artist_id)) ? `<button type="button" class="ui-link" data-artist-page>${escapeHtml(user.artist_id)}</button>` : ''}</div>
            </div>
            ${friend ? `${listeningHtml(friend)}${taste === null ? '' : `<div class="user-taste"><b>${taste}%</b><span>${taste >= 70 ? 'Вы слушаете почти одно и то же' : taste >= 35 ? 'Вкусы во многом совпадают' : 'Вкусы совсем разные'}</span></div>`}` : ''}
            <div class="ui-row">
                ${isMe ? '' : accountUserId ? friendButtons(id) : ''}
                <button type="button" class="ui-btn" data-act="link">Скопировать ссылку</button>
                ${isAdmin && !isMe && user.role !== 'admin' ? `<button type="button" class="ui-btn ui-btn-danger" data-act="ban">${banned ? 'Разбанить' : 'Забанить'}</button><button type="button" class="ui-btn" data-act="wipe">Удалить его комментарии</button>` : ''}
            </div>
            <h3>Плейлисты</h3>
            ${playlists.length ? `<div class="user-playlists">${playlists.map((p, i) => `
                <button type="button" data-list="${i}"><img alt=""><b>${escapeHtml(p.title)}</b><small>${p.tracks.length} ${plural(p.tracks.length, 'трек', 'трека', 'треков')}</small></button>`).join('')}</div>`
                : '<p class="ui-note">Открытых плейлистов нет</p>'}
        `;
        body.querySelectorAll('[data-list] img').forEach((img, i) => applyPlaylistCover(img, playlists[i]));
    };
    draw();
    document.addEventListener('fartify:friends', draw);
    sheet.addEventListener('close', () => document.removeEventListener('fartify:friends', draw));
    bindFriendClicks(body);
    if (!isMe && friends.some(f => f.id === id && f.status === 'accepted')) {
        db.rpc('get_taste_match', { p_user: id }).then(({ data }) => { taste = data ?? null; if (sheet.isConnected) draw(); });
    }

    body.addEventListener('click', async (e) => {
        const list = e.target.closest('[data-list]');
        if (list) { const p = playlists[list.dataset.list]; closeSheets(); openCustomPlaylistModal(p); return; }
        if (e.target.closest('[data-artist-page]')) { closeSheets(); closeNowPanelOnPhone(); showArtistPage(user.artist_id); return; }
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'link') copyText(window.location.origin + userPath(id));
        if (act === 'ban') {
            if (!banned && !confirm(`Забанить ${user.username}? Он не сможет комментировать, создавать плейлисты и добавляться в друзья.`)) return;
            const { error } = banned ? await db.from('bans').delete().eq('user_id', id) : await db.from('bans').insert({ user_id: id });
            if (error) { toast(dbErrorText(error)); return; }
            banned = !banned;
            toast(banned ? 'Забанен' : 'Бан снят');
            draw();
        }
        if (act === 'wipe') {
            if (!confirm(`Удалить все комментарии ${user.username}? Вернуть их не получится.`)) return;
            const { data, error } = await db.from('track_comments').delete().eq('user_id', id).select('id');
            toast(error ? dbErrorText(error) : `Удалено: ${data.length}`);
            comments = comments.filter(c => c.user_id !== id);
            renderComments();
        }
    });
}

// ---------- Подписка на артиста ----------
let followedArtists = new Set();
document.addEventListener('fartify:account', async (e) => {
    followedArtists = new Set();
    friends = [];
    if (e.detail) {
        const { data } = await window.supabaseClient.from('artist_follows').select('artist').eq('user_id', e.detail);
        if (accountUserId === e.detail) followedArtists = new Set((data || []).map(r => r.artist));
    }
    if (!artistPage.classList.contains('hidden')) renderFollowButton(artistNameElem.textContent);
});

let followToken = 0;
async function renderFollowButton(artist) {
    const box = document.getElementById('artist-follow');
    if (!box) return;
    const token = ++followToken;
    const on = followedArtists.has(artist);
    box.innerHTML = `<button type="button" class="ui-btn ${on ? '' : 'ui-btn-main'}" aria-pressed="${on}">${on ? 'Вы подписаны' : 'Подписаться'}</button><span class="ui-note"></span>`;
    box.querySelector('button').onclick = async (e) => {
        if (!requireLogin('Подпишись на артиста, и мы скажем, когда у него выйдет новый релиз.')) return;
        e.target.disabled = true;
        const table = window.supabaseClient.from('artist_follows');
        const { error } = on ? await table.delete().eq('user_id', accountUserId).eq('artist', artist) : await table.insert({ artist });
        if (error && error.code !== '23505') { toast(dbErrorText(error)); e.target.disabled = false; return; }
        if (on) followedArtists.delete(artist); else followedArtists.add(artist);
        toast(on ? 'Подписка отменена' : 'О новых релизах придёт уведомление');
        renderFollowButton(artist);
    };
    const { data } = await window.supabaseClient.rpc('get_artist_followers', { p_artist: artist });
    if (token === followToken && data) box.querySelector('.ui-note').textContent = `${data} ${plural(data, 'подписчик', 'подписчика', 'подписчиков')}`;
}
