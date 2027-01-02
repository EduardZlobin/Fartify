// ============================================================
// js/studio.js — путь трека на сайт: заявка «хочу быть артистом»,
// релизы на проверке и решения админа
// ============================================================

// Разделы кабинета. Возвращает готовый HTML, клики вешает bindStudio()
async function renderStudioSections() {
    const db = window.supabaseClient;
    const role = currentProfile.role;
    if (role === 'user') {
        const { data } = await db.from('artist_requests').select('artist_name, status').eq('user_id', currentUser.id).maybeSingle();
        return studioSection('Стать артистом', !data ? `
            <p class="ui-note">Есть своя музыка? Отправь заявку. После одобрения ты сможешь сам загружать треки с обложкой и текстом.</p>
            <form class="studio-form" id="artist-request-form">
                <input class="dash-input" name="artist" maxlength="60" minlength="2" required placeholder="Имя артиста" aria-label="Имя артиста" autocomplete="off">
                <textarea class="dash-input" name="message" maxlength="500" rows="3" placeholder="Пара слов о музыке, можно ссылку" aria-label="О музыке"></textarea>
                <button class="ui-btn ui-btn-main" type="submit">Отправить заявку</button>
            </form>` : `
            <p>${data.status === 'rejected' ? `Заявку «${escapeHtml(data.artist_name)}» отклонили.` : `Заявка «${escapeHtml(data.artist_name)}» на рассмотрении. Ответ придёт в уведомления.`}</p>
            <button class="ui-btn" type="button" data-studio="withdraw">${data.status === 'rejected' ? 'Подать новую' : 'Отозвать заявку'}</button>`);
    }

    const query = db.from('releases').select('*, tracks(*)').eq('is_archived', false).order('created_at');
    if (role === 'artist') {
        const { data } = await query.neq('status', 'published').eq('user_id', currentUser.id);
        if (!data?.length) return '';
        return studioSection('На проверке', `<ul class="studio-list">${data.map(r => `
            <li>${studioCover(r)}<div><b>${escapeHtml(r.title)}</b>
                <p class="ui-note">${r.status === 'rejected' ? `Не прошёл проверку${r.review_note ? ': ' + escapeHtml(r.review_note) : ''}. Исправь и отправь снова.` : 'Ждёт решения админа. Пока виден только тебе.'}</p>
                <button class="ui-btn" type="button" data-studio="edit" data-id="${escapeHtml(r.id)}">Редактировать</button></div></li>`).join('')}</ul>`);
    }

    const [releases, requests] = await Promise.all([
        query.eq('status', 'pending'),
        db.from('artist_requests').select('user_id, artist_name, message, profiles(username, avatar_url)').eq('status', 'pending').order('created_at'),
    ]);
    const waiting = releases.data || [], people = requests.data || [];
    const taken = name => getProfileArtistNames().some(n => n.toLowerCase() === name.trim().toLowerCase());
    return studioSection('На проверку', waiting.length + people.length ? `<ul class="studio-list">
        ${people.map(p => `
            <li data-user-id="${escapeHtml(p.user_id)}"><button type="button" class="friend-who" data-open-user="${escapeHtml(p.user_id)}" aria-label="Открыть профиль">${avatarHtml(p.profiles?.avatar_url, 56)}</button>
                <div><b>${escapeHtml(p.profiles?.username || '')} хочет стать артистом «${escapeHtml(p.artist_name)}»</b>
                ${taken(p.artist_name) ? '<p class="studio-warn">Такой артист уже есть. Если одобришь, человек сможет загружать релизы от его имени.</p>' : ''}
                ${p.message ? `<p>${escapeHtml(p.message)}</p>` : ''}
                <div class="ui-row"><button class="ui-btn ui-btn-main" type="button" data-studio="artist-yes">Сделать артистом</button><button class="ui-btn" type="button" data-studio="artist-no">Отклонить</button></div></div></li>`).join('')}
        ${waiting.map(r => `
            <li data-id="${escapeHtml(r.id)}">${studioCover(r)}<div><b>${escapeHtml(r.artist)} — ${escapeHtml(r.title)}</b>
                <ol>${[...(r.tracks || [])].sort((a, b) => (a.track_number || 0) - (b.track_number || 0)).map(t => `
                    <li><span>${escapeHtml(t.title)}</span><audio controls preload="none" src="${escapeHtml(t.file_url)}"></audio>
                    ${t.lyrics ? `<details><summary>Текст песни</summary><pre>${escapeHtml(t.lyrics)}</pre></details>` : ''}</li>`).join('') || '<li>Треков нет</li>'}</ol>
                <div class="ui-row"><button class="ui-btn ui-btn-main" type="button" data-studio="yes">Опубликовать</button><button class="ui-btn" type="button" data-studio="no">Отклонить</button></div></div></li>`).join('')}
        </ul>` : '<p class="ui-note">Новых треков и заявок нет</p>');
}

function studioSection(title, body) {
    return `<section class="profile-section" id="studio"><h2 class="profile-section-title">${title}</h2>${body}</section>`;
}
function studioCover(r) {
    return `<img class="studio-cover" src="${escapeHtml(resolveCoverUrl(r.cover_url || 'placeholder.jpg'))}" alt="" onerror="this.onerror=null;this.src='photo/placeholder.jpg'">`;
}

function bindStudio(page) {
    const box = page.querySelector('#studio');
    if (!box) return;
    const db = window.supabaseClient;

    box.querySelector('#artist-request-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const form = e.target, button = form.querySelector('button');
        button.disabled = true;
        const { error } = await db.from('artist_requests').insert({ artist_name: form.artist.value.trim(), message: form.message.value.trim() || null });
        button.disabled = false;
        if (error) { toast(error.code === '23514' ? 'В имени есть недопустимые символы' : dbErrorText(error)); return; }
        toast('Заявка отправлена');
        renderProfilePage();
    });

    // Слушаем что-то одно: пока играет трек на проверке, плеер молчит
    box.addEventListener('play', (e) => {
        audio.pause();
        box.querySelectorAll('audio').forEach(a => { if (a !== e.target) a.pause(); });
    }, true);

    box.addEventListener('click', async (e) => {
        const user = e.target.closest('[data-open-user]');
        if (user) { openUser(user.dataset.openUser); return; }
        const button = e.target.closest('[data-studio]');
        if (!button) return;
        const act = button.dataset.studio, item = button.closest('li');
        if (act === 'edit') { openDashboard({ editReleaseId: button.dataset.id }); return; }

        let request;
        if (act === 'withdraw') request = () => db.from('artist_requests').delete().eq('user_id', currentUser.id);
        else if (act === 'yes') request = () => db.rpc('review_release', { p_id: item.dataset.id, p_approve: true });
        else if (act === 'no') {
            const note = prompt('Что исправить? Артист увидит это сообщение.');
            if (note === null) return;
            request = () => db.rpc('review_release', { p_id: item.dataset.id, p_approve: false, p_note: note.slice(0, 500) });
        } else request = () => db.rpc('review_artist_request', { p_user: item.dataset.userId, p_approve: act === 'artist-yes' });

        button.disabled = true;
        const { error } = await request();
        if (error) { toast(dbErrorText(error)); button.disabled = false; return; }
        toast({ withdraw: 'Заявка убрана', yes: 'Опубликовано', no: 'Отклонено', 'artist-yes': 'Теперь это артист', 'artist-no': 'Отклонено' }[act]);
        if (act === 'yes') await refreshCatalogFromDb();
        renderProfilePage();
    });
}
