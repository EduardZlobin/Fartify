// ============================================================
// js/comments.js — комментарии к секундам трека
// ============================================================

let comments = [];            // к текущему треку, по возрастанию времени
let commentsFile = '';
let commentDraft = null;      // { file, at }: трек и секунда, на которых человек начал писать
let commentLastTime = 0;
let bubbleTimer = null;

function initComments() {
    const section = document.getElementById('comments-section');
    if (!section) return; // страница из кэша, разметка ещё старая
    section.innerHTML = `
        <div class="lyrics-section-head"><div class="lyrics-section-title">Комментарии <span id="comments-count"></span></div></div>
        <form id="comment-form" class="comment-form">
            <input type="text" id="comment-input" maxlength="200" placeholder="Твой комментарий" aria-label="Комментарий" autocomplete="off">
            <button type="submit" id="comment-send">На 0:00</button>
        </form>
        <ul id="comments-list" class="comments-list"></ul>
    `;
    const bar = document.querySelector('.player .progress-track');
    bar.insertAdjacentHTML('beforeend', '<div id="comment-marks" class="comment-marks" aria-hidden="true"></div>');

    const input = document.getElementById('comment-input');
    const startDraft = () => { if (!input.value || !commentDraft) commentDraft = { file: commentsFile, at: audio.currentTime }; };
    input.addEventListener('focus', startDraft);
    input.addEventListener('input', startDraft);
    input.addEventListener('blur', () => { if (!input.value) commentDraft = null; });
    document.getElementById('comment-form').addEventListener('submit', (e) => { e.preventDefault(); sendComment(); });
    document.getElementById('comments-list').addEventListener('click', onCommentClick);

    document.addEventListener('fartify:track', () => loadComments(currentTrackMeta?.file));
    document.addEventListener('fartify:account', renderComments);
    audio.addEventListener('timeupdate', commentsTick);
    audio.addEventListener('seeked', () => { commentLastTime = audio.currentTime; });
    audio.addEventListener('loadedmetadata', renderCommentMarks);
}

async function loadComments(file) {
    if (!file || file === commentsFile) return;
    commentsFile = file;
    comments = [];
    if (!document.getElementById('comment-input').value) commentDraft = null; // недописанное останется у своего трека
    commentLastTime = 0;
    hideCommentBubble();
    renderComments();
    const { data, error } = await window.supabaseClient.from('track_comments')
        .select('id, user_id, at_second, body, created_at, profiles(username, avatar_url)')
        .eq('file', file).order('at_second').order('id').limit(500);
    if (error) { console.warn('[comments]', error.message); return; }
    if (commentsFile !== file) return;
    comments = data;
    renderComments();
}

function renderComments() {
    const list = document.getElementById('comments-list');
    document.getElementById('comments-count').textContent = comments.length || '';
    list.innerHTML = comments.length ? comments.map(c => {
        const mine = accountUserId && c.user_id === accountUserId;
        const canDelete = mine || currentProfile?.role === 'admin';
        return `
        <li data-id="${c.id}">
            <button type="button" class="comment-who" data-user="${escapeHtml(c.user_id)}" aria-label="Профиль: ${escapeHtml(c.profiles?.username || '')}">${avatarHtml(c.profiles?.avatar_url, 34)}</button>
            <div class="comment-text">
                <div><b>${escapeHtml(c.profiles?.username || 'Кто-то')}</b><button type="button" class="comment-time" data-at="${c.at_second}">${formatTime(c.at_second)}</button></div>
                <p>${escapeHtml(c.body)}</p>
            </div>
            ${canDelete ? '<button type="button" class="comment-delete" aria-label="Удалить комментарий" title="Удалить">&times;</button>' : ''}
        </li>`;
    }).join('') : '<li class="comments-empty">Пока тихо. Твой комментарий будет первым.</li>';
    renderCommentMarks();
}

function renderCommentMarks() {
    const box = document.getElementById('comment-marks');
    const length = audio.duration;
    const places = new Set(comments.map(c => Math.round(c.at_second / length * 200) / 2).filter(p => p >= 0 && p <= 100));
    box.innerHTML = [...places].map(p => `<i style="left:${p}%"></i>`).join('');
}

async function sendComment() {
    const input = document.getElementById('comment-input');
    const button = document.getElementById('comment-send');
    const body = input.value.trim(), { file, at } = commentDraft || { file: commentsFile, at: audio.currentTime };
    if (!body || !file || button.disabled) return;
    if (!requireLogin('Чтобы комментировать, войди через Discord. Так видно, кто пишет.')) return;
    button.disabled = true;
    const { data, error } = await window.supabaseClient.from('track_comments')
        .insert({ file, at_second: Math.floor(at), body }).select('id, user_id, at_second, body, created_at').single();
    button.disabled = false;
    if (error) { toast(error.code === '42501' ? 'Тебе закрыли комментарии' : dbErrorText(error)); return; }
    input.value = '';
    commentDraft = null;
    input.blur();
    if (commentsFile !== file) { toast('Отправлено к прошлому треку'); return; }
    comments.push({ ...data, profiles: { username: currentProfile.username, avatar_url: currentProfile.avatar_url } });
    comments.sort((a, b) => a.at_second - b.at_second || a.id - b.id);
    renderComments();
}

async function onCommentClick(e) {
    const who = e.target.closest('[data-user]');
    if (who) { openUser(who.dataset.user); return; }
    const time = e.target.closest('[data-at]');
    if (time) { audio.currentTime = Number(time.dataset.at); if (audio.paused) togglePlay(); return; }
    if (!e.target.closest('.comment-delete')) return;
    const id = Number(e.target.closest('li').dataset.id);
    if (!confirm('Удалить комментарий?')) return;
    const { data, error } = await window.supabaseClient.from('track_comments').delete().eq('id', id).select('id');
    if (error || !data.length) { toast(dbErrorText(error)); return; }
    comments = comments.filter(c => c.id !== id);
    renderComments();
}

function commentsTick() {
    const now = audio.currentTime;
    document.getElementById('comment-send').textContent = commentDraft && commentDraft.file !== commentsFile
        ? 'К прошлому' : 'На ' + formatTime(commentDraft?.at ?? now);
    const from = commentLastTime;
    commentLastTime = now;
    if (!playback.bubbles || now <= from || now - from > 2) return;
    const hit = comments.filter(c => c.at_second >= from && c.at_second < now).pop();
    if (hit) showCommentBubble(hit);
}

function showCommentBubble(c) {
    hideCommentBubble();
    if (document.querySelector('.wr')) return;       // итоги года смотрят без них
    const el = document.createElement('div');
    el.className = 'comment-bubble';
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML = `${avatarHtml(c.profiles?.avatar_url, 32)}<p><b>${escapeHtml(c.profiles?.username || 'Кто-то')}</b> ${escapeHtml(c.body)}</p>`;
    document.body.appendChild(el);
    bubbleTimer = setTimeout(hideCommentBubble, 4500);
}
function hideCommentBubble() {
    clearTimeout(bubbleTimer);
    document.querySelector('.comment-bubble')?.remove();
}
