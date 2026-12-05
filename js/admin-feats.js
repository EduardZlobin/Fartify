// js/admin-feats.js
// ============================================================
// Админ-панель управления фитами
// Появляется только у пользователей с ролью "admin"
// ============================================================

let __allTracksCache = null;
let __featsChanged = false;

// ─── Init: проверяем роль, инжектим ссылку в сайдбар ────────
async function initAdminFeats() {
    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (!user) { removeAdminSidebarLink(); return; }

        const { data: profile } = await window.supabaseClient
            .from('profiles')
            .select('role')
            .eq('id', user.id)
            .single();

        if (profile && profile.role === 'admin') {
            injectAdminSidebarLink();
        } else {
            removeAdminSidebarLink();
        }
    } catch (err) {
        console.warn('[admin-feats] init failed:', err);
    }
}

function injectAdminSidebarLink() {
    if (document.getElementById('admin-feats-link')) return;

    const nav = document.querySelector('.app-sidebar-nav');
    if (!nav) return;

    const link = document.createElement('a');
    link.id = 'admin-feats-link';
    link.href = '#';
    link.className = 'app-sidebar-link';
    link.title = 'Управление фитами';
    link.innerHTML = `
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
            <circle cx="9" cy="7" r="4"/>
            <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
            <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
        </svg>
        <span class="app-sidebar-link-text">Фиты</span>
    `;
    link.addEventListener('click', (e) => {
        e.preventDefault();
        openAdminFeatsModal();
    });

    nav.appendChild(link);
}

function removeAdminSidebarLink() {
    const link = document.getElementById('admin-feats-link');
    if (link) link.remove();
}

// ─── Модалка ──────────────────────────────────────────────
async function openAdminFeatsModal() {
    let modal = document.getElementById('admin-feats-modal');
    if (!modal) {
        modal = createAdminFeatsModal();
    }
    modal.classList.remove('hidden');
    __featsChanged = false;
    await loadTracksIntoAdminModal();
}

function createAdminFeatsModal() {
    const modal = document.createElement('div');
    modal.id = 'admin-feats-modal';
    modal.className = 'modal hidden';
    modal.innerHTML = `
        <div class="modal-content" style="max-width: 900px; width: 95vw; position: relative; max-height: 85vh; display: flex; flex-direction: column;">
            <button type="button" id="admin-feats-close"
                    style="position: absolute; top: 14px; right: 18px; background: none; border: none; color: #fff; font-size: 28px; cursor: pointer; line-height: 1; padding: 4px 10px; z-index: 2;">&times;</button>
            
            <h2 style="margin-bottom: 6px; font-weight: 800; font-size: 22px;">🎛️ Управление фитами</h2>
            <p style="color: #888; font-size: 12px; margin-bottom: 16px;">Добавляй и удаляй фит-артистов на любой трек из базы</p>
            
            <input type="text" id="admin-feats-search"
                   placeholder="Поиск по названию, артисту или релизу..."
                   class="dash-input"
                   style="width: 100%; margin-bottom: 14px;">
            
            <div id="admin-feats-list"
                 style="flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding-right: 4px;">
                <div style="text-align: center; padding: 24px; color: #888;">Загрузка треков...</div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);

    modal.querySelector('#admin-feats-close').addEventListener('click', closeAdminFeatsModal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeAdminFeatsModal();
    });

    modal.querySelector('#admin-feats-search').addEventListener('input', (e) => {
        renderAdminFeatsList(e.target.value.trim().toLowerCase());
    });

    return modal;
}

function closeAdminFeatsModal() {
    const modal = document.getElementById('admin-feats-modal');
    if (modal) modal.classList.add('hidden');

    if (__featsChanged) {
        if (confirm('Изменения сохранены. Перезагрузить страницу, чтобы фиты обновились везде?')) {
            window.location.reload();
        }
        __featsChanged = false;
    }
}

// ─── Загрузка треков из БД ─────────────────────────────────
async function loadTracksIntoAdminModal() {
    const listEl = document.getElementById('admin-feats-list');
    if (!listEl) return;

    listEl.innerHTML = '<div style="text-align: center; padding: 24px; color: #888;">Загрузка треков...</div>';

    try {
        const { data, error } = await window.supabaseClient
            .from('tracks')
            .select('id, title, file_url, feat_artists, track_number, releases(title, artist, cover_url)');

        if (error) throw error;

        __allTracksCache = (data || []).map(t => ({
            id: t.id,
            title: t.title,
            file_url: t.file_url,
            feat_artists: Array.isArray(t.feat_artists) ? t.feat_artists : [],
            release_title: t.releases?.title || '',
            artist: t.releases?.artist || '',
            cover_url: t.releases?.cover_url || ''
        }));

        // Сортируем по артисту, потом по названию
        __allTracksCache.sort((a, b) => {
            const aa = `${a.artist} ${a.title}`.toLowerCase();
            const bb = `${b.artist} ${b.title}`.toLowerCase();
            return aa.localeCompare(bb);
        });

        renderAdminFeatsList('');
    } catch (err) {
        listEl.innerHTML = `<div style="color: #ff6b6b; padding: 20px; text-align: center;">Ошибка загрузки: ${err.message}</div>`;
    }
}

// ─── Рендер списка ─────────────────────────────────────────
function renderAdminFeatsList(query) {
    const listEl = document.getElementById('admin-feats-list');
    if (!listEl || !__allTracksCache) return;

    const filtered = query
        ? __allTracksCache.filter(t =>
            (t.title || '').toLowerCase().includes(query) ||
            (t.artist || '').toLowerCase().includes(query) ||
            (t.release_title || '').toLowerCase().includes(query)
          )
        : __allTracksCache;

    if (filtered.length === 0) {
        listEl.innerHTML = '<div style="text-align: center; padding: 24px; color: #888;">Ничего не найдено</div>';
        return;
    }

    listEl.innerHTML = '';

    filtered.forEach(track => {
        const row = document.createElement('div');
        row.style.cssText = 'padding: 12px; background: rgba(255,255,255,0.03); border-radius: 10px; border: 1px solid rgba(255,255,255,0.06);';

        const featsHTML = track.feat_artists.length > 0
            ? track.feat_artists.map(f => `
                <span style="display: inline-flex; align-items: center; gap: 4px; padding: 4px 4px 4px 10px; background: rgba(139,92,246,0.22); border-radius: 20px; font-size: 12px; margin: 0 6px 6px 0; color: #fff;">
                    ${escapeHtml(f)}
                    <button class="feat-remove-btn" data-track-id="${track.id}" data-feat="${escapeHtml(f)}"
                            style="background: none; border: none; color: #ff6b6b; cursor: pointer; font-size: 16px; line-height: 1; padding: 0 4px;">&times;</button>
                </span>
            `).join('')
            : '<span style="color: #666; font-size: 12px; font-style: italic;">Нет фитов</span>';

        row.innerHTML = `
            <div style="display: flex; gap: 12px; align-items: center;">
                <img src="${track.cover_url || 'photo/placeholder.jpg'}"
                     style="width: 42px; height: 42px; border-radius: 6px; object-fit: cover; flex-shrink: 0;"
                     onerror="this.src='photo/placeholder.jpg'">
                <div style="flex: 1; min-width: 0;">
                    <div style="font-weight: 700; color: #fff; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(track.title)}</div>
                    <div style="font-size: 12px; color: #888; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                        ${escapeHtml(track.artist)}${track.release_title ? ' · ' + escapeHtml(track.release_title) : ''}
                    </div>
                </div>
            </div>

            <div style="margin-top: 8px; display: flex; gap: 6px; flex-wrap: wrap; align-items: center;">
                ${featsHTML}
            </div>

            <div style="margin-top: 8px; display: flex; gap: 6px;">
                <input type="text" class="feat-input dash-input"
                       data-track-id="${track.id}"
                       placeholder="Имя артиста для фита..."
                       style="flex: 1; font-size: 12px;">
                <button class="feat-add-btn share-action-btn" data-track-id="${track.id}"
                        style="padding: 6px 16px; font-size: 12px; white-space: nowrap;">Добавить</button>
            </div>
        `;

        listEl.appendChild(row);
    });

    // Удаление фита
    listEl.querySelectorAll('.feat-remove-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            removeFeat(btn.dataset.trackId, btn.dataset.feat);
        });
    });

    // Добавление фита
    listEl.querySelectorAll('.feat-add-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const trackId = btn.dataset.trackId;
            const input = listEl.querySelector(`.feat-input[data-track-id="${trackId}"]`);
            const featName = (input.value || '').trim();
            if (!featName) { input.focus(); return; }
            addFeat(trackId, featName);
        });
    });

    // Enter в поле ввода
    listEl.querySelectorAll('.feat-input').forEach(input => {
        input.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                const btn = listEl.querySelector(`.feat-add-btn[data-track-id="${input.dataset.trackId}"]`);
                if (btn) btn.click();
            }
        });
    });
}

// ─── Добавить / удалить фит ────────────────────────────────
async function addFeat(trackId, featName) {
    const track = __allTracksCache.find(t => t.id === trackId);
    if (!track) return;

    if (track.feat_artists.includes(featName)) {
        alert('Этот артист уже добавлен на трек');
        return;
    }

    const newFeats = [...track.feat_artists, featName];

    try {
        const { error } = await window.supabaseClient
            .from('tracks')
            .update({ feat_artists: newFeats })
            .eq('id', trackId);

        if (error) throw error;

        track.feat_artists = newFeats;
        __featsChanged = true;
        renderAdminFeatsList(document.getElementById('admin-feats-search').value.trim().toLowerCase());
    } catch (err) {
        alert('Ошибка при добавлении: ' + err.message);
    }
}

async function removeFeat(trackId, featName) {
    const track = __allTracksCache.find(t => t.id === trackId);
    if (!track) return;

    if (!confirm(`Удалить фит "${featName}" с трека "${track.title}"?`)) return;

    const newFeats = track.feat_artists.filter(f => f !== featName);

    try {
        const { error } = await window.supabaseClient
            .from('tracks')
            .update({ feat_artists: newFeats })
            .eq('id', trackId);

        if (error) throw error;

        track.feat_artists = newFeats;
        __featsChanged = true;
        renderAdminFeatsList(document.getElementById('admin-feats-search').value.trim().toLowerCase());
    } catch (err) {
        alert('Ошибка при удалении: ' + err.message);
    }
}

// ─── Автозапуск ────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(initAdminFeats, 800);

    window.supabaseClient.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION') {
            setTimeout(initAdminFeats, 500);
        } else if (event === 'SIGNED_OUT') {
            removeAdminSidebarLink();
        }
    });
});

window.initAdminFeats = initAdminFeats;