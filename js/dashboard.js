// js/dashboard.js
console.log("✅ dashboard.js загружен!");

let dashboardUser = null;
let allTracksForFeats = [];

// Перехватываем клик по всему документу, чтобы поймать открытие модалки
document.addEventListener('click', async (e) => {
    // Если кликнули по кнопке "Загрузить релиз" (или где-то в auth.js)
    // Проверяем, не открылась ли модалка через 50мс после клика
    setTimeout(() => {
        const modal = document.getElementById('dashboard-modal');
        if (modal && !modal.classList.contains('hidden') && !modal.dataset.roleChecked) {
            modal.dataset.roleChecked = 'true'; // Защита от повторных вызовов
            initDashboardRole();
        }
    }, 50);
});

async function initDashboardRole() {
    console.log("[dashboard] Проверка роли...");
    const form = document.getElementById('upload-release-form');
    const artistInput = document.getElementById('rel-artist');
    const artistWrapper = artistInput.parentElement;
    const adminFeatsPanel = document.getElementById('admin-feats-panel');

    if (form) form.style.display = 'none'; // Прячем форму пока грузим

    try {
        const { data: { user }, error: authError } = await window.supabaseClient.auth.getUser();
        
        if (authError || !user) {
            console.error("[dashboard] Ошибка auth:", authError);
            return;
        }
        dashboardUser = user;

        const { data: profile, error: profileError } = await window.supabaseClient
            .from('profiles')
            .select('role, artist_id')
            .eq('id', user.id)
            .single();

        console.log("[dashboard] Профиль:", profile, "Ошибка:", profileError);

        if (profileError || !profile) {
            console.error("Ошибка чтения профиля. Скорее всего, RLS блокирует.");
            alert('Ошибка БД: нет доступа к профилю. Выполни SQL из инструкции.');
            return;
        }

        // Создаём плашку для артиста
        let artistLockedLabel = document.getElementById('artist-locked-label');
        if (!artistLockedLabel) {
            artistLockedLabel = document.createElement('div');
            artistLockedLabel.id = 'artist-locked-label';
            artistLockedLabel.style.cssText = 'background: rgba(139, 92, 246, 0.15); color: #fff; display: none; align-items: center; height: 42px; padding: 0 12px; border-radius: 8px; border: 1px solid rgba(139, 92, 246, 0.4); font-size: 14px; font-weight: 600;';
            artistWrapper.appendChild(artistLockedLabel);
        }

        if (profile.role === 'admin') {
            console.log("[dashboard] Роль: Админ");
            if (form) form.style.display = 'flex';
            
            artistInput.style.display = 'block';
            artistInput.readOnly = false;
            artistInput.value = '';
            artistInput.placeholder = 'Имя артиста (Вы Админ)';
            artistLockedLabel.style.display = 'none';
            
            // Показываем панель фитов
            if (adminFeatsPanel) {
                adminFeatsPanel.style.display = 'block';
                loadTracksForFeats(); // Загружаем треки из БД
            }
        } 
        else if (profile.role === 'artist' && profile.artist_id) {
            console.log("[dashboard] Роль: Артист, псевдоним:", profile.artist_id);
            if (form) form.style.display = 'flex';
            
            artistInput.style.display = 'none'; // Скрываем инпут
            artistLockedLabel.style.display = 'flex'; // Показываем плашку
            artistLockedLabel.innerHTML = `Выпускаете как: <span style="color:#a78bfa; margin-left: 6px;">${escapeHtml(profile.artist_id)}</span>`;
            
            if (adminFeatsPanel) adminFeatsPanel.style.display = 'none';
        } 
        else {
            console.log("[dashboard] Роль: Юзер (нет прав)");
            alert("У вас нет прав на загрузку релизов.");
            document.getElementById('dashboard-modal').classList.add('hidden');
        }
    } catch (err) {
        console.error('[dashboard] Критическая ошибка:', err);
    }
}

function addTrackField() {
    const container = document.getElementById('tracks-container');
    const div = document.createElement('div');
    div.className = 'track-upload-row';
    div.style.display = 'flex';
    div.style.gap = '10px';
    div.style.marginBottom = '10px';
    div.innerHTML = `
        <input type="text" class="dash-input track-title" placeholder="Название трека" required style="flex: 1;">
        <input type="file" class="dash-file track-audio" accept="audio/*" required style="flex: 1;">
    `;
    container.appendChild(div);
}

document.getElementById('add-track-btn')?.addEventListener('click', addTrackField);

document.getElementById('upload-release-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    submitBtn.textContent = 'Загрузка...';
    submitBtn.disabled = true;

    try {
        const title = document.getElementById('rel-title').value;
        const artist = document.getElementById('rel-artist').value; 
        const date = document.getElementById('rel-date').value;
        const label = document.getElementById('rel-label').value;
        const coverFile = document.getElementById('rel-cover').files[0];

        if (!coverFile) throw new Error('Выберите обложку');
        if (!artist) throw new Error('Укажите имя артиста');

        // 1. Обложка
        const coverExt = coverFile.name.split('.').pop();
        const coverName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${coverExt}`;
        const { error: coverErr } = await window.supabaseClient.storage.from('covers').upload(coverName, coverFile);
        if (coverErr) throw coverErr;
        const coverUrl = window.supabaseClient.storage.from('covers').getPublicUrl(coverName).data.publicUrl;

        // 2. Релиз
        const { data: release, error: relErr } = await window.supabaseClient
            .from('releases')
            .insert({ user_id: dashboardUser.id, title, artist, cover_url: coverUrl, release_date: date, label })
            .select().single();
        if (relErr) throw relErr;

        // 3. Треки
        const trackRows = document.querySelectorAll('.track-upload-row');
        let trackIndex = 1;
        for (const row of trackRows) {
            const trackTitle = row.querySelector('.track-title').value;
            const trackFile = row.querySelector('.track-audio').files[0];
            if (!trackFile || !trackTitle) continue;

            const trackExt = trackFile.name.split('.').pop();
            const trackName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${trackExt}`;
            const { error: audioErr } = await window.supabaseClient.storage.from('music').upload(trackName, trackFile);
            if (audioErr) throw audioErr;

            const audioUrl = window.supabaseClient.storage.from('music').getPublicUrl(trackName).data.publicUrl;
            const duration = await getAudioDuration(trackFile);

            await window.supabaseClient.from('tracks').insert({
                release_id: release.id,
                title: trackTitle,
                file_url: audioUrl,
                duration: duration,
                track_number: trackIndex,
                feat_artists: []
            });
            trackIndex++;
        }

        alert('Релиз опубликован!');
        document.getElementById('dashboard-modal').classList.add('hidden');
        window.location.reload();
    } catch (err) {
        alert('Ошибка: ' + (err.message || JSON.stringify(err)));
    } finally {
        submitBtn.textContent = 'Опубликовать релиз';
        submitBtn.disabled = false;
    }
});

function getAudioDuration(file) {
    return new Promise((resolve) => {
        const audio = new Audio();
        audio.src = URL.createObjectURL(file);
        audio.onloadedmetadata = () => {
            const mins = Math.floor(audio.duration / 60);
            const secs = Math.floor(audio.duration % 60);
            resolve(`${mins}:${secs.toString().padStart(2, '0')}`);
        };
        audio.onerror = () => resolve('0:00');
    });
}

// ============================================================
// АДМИН-ПАНЕЛЬ ФИТОВ (встроена прямо в дашборд)
// ============================================================

function injectFeatsPanel() {
    if (document.getElementById('admin-feats-panel')) return;
    const form = document.getElementById('upload-release-form');
    if (!form) return;

    const panel = document.createElement('div');
    panel.id = 'admin-feats-panel';
    panel.style.cssText = 'display: none; border-top: 1px solid #333; margin-top: 20px; padding-top: 20px;';
    
    panel.innerHTML = `
        <h3 style="font-size: 16px; font-weight: 700; color: #ffd166; margin-bottom: 10px;">👑 Админ: Управление фитами</h3>
        <select id="feat-track-select" class="dash-input" style="width: 100%; margin-bottom: 10px; background: #1a1a24; color: #fff;">
            <option value="">Загрузка треков...</option>
        </select>
        <div style="display: flex; gap: 10px;">
            <input type="text" id="feat-artist-name" placeholder="Имя фит-артиста" class="dash-input" style="flex: 1;">
            <button type="button" id="add-feat-btn" class="share-action-btn" style="padding: 0 20px;">Добавить</button>
        </div>
    `;
    
    // Вставляем перед кнопкой отправки формы
    const submitBlock = form.querySelector('button[type="submit"]').parentElement;
    form.insertBefore(panel, submitBlock);
    
    document.getElementById('add-feat-btn').addEventListener('click', addFeatToTrack);
}

async function loadTracksForFeats() {
    const select = document.getElementById('feat-track-select');
    if (!select) return;

    try {
        const { data, error } = await window.supabaseClient
            .from('tracks')
            .select('id, title, feat_artists, releases(title, artist)')
            .order('created_at', { ascending: false });

        if (error) throw error;

        allTracksForFeats = data || [];
        select.innerHTML = '<option value="">— Выберите трек —</option>';
        
        allTracksForFeats.forEach(t => {
            const opt = document.createElement('option');
            opt.value = t.id;
            const artistName = t.releases ? t.releases.artist : 'Неизвестен';
            const featsStr = (t.feat_artists && t.feat_artists.length > 0) 
                ? ` [фиты: ${t.feat_artists.join(', ')}]` 
                : '';
            opt.textContent = `${artistName} — ${t.title}${featsStr}`;
            select.appendChild(opt);
        });
    } catch (err) {
        console.error("Ошибка загрузки треков для фитов:", err);
        select.innerHTML = '<option value="">Ошибка загрузки</option>';
    }
}

async function addFeatToTrack() {
    const select = document.getElementById('feat-track-select');
    const input = document.getElementById('feat-artist-name');
    const trackId = select.value;
    const featName = input.value.trim();

    if (!trackId) return alert('Выберите трек');
    if (!featName) return alert('Введите имя артиста');

    const track = allTracksForFeats.find(t => t.id === trackId);
    if (!track) return;

    const currentFeats = track.feat_artists || [];
    if (currentFeats.includes(featName)) return alert('Этот артист уже есть на треке');

    const newFeats = [...currentFeats, featName];

    const { error } = await window.supabaseClient
        .from('tracks')
        .update({ feat_artists: newFeats })
        .eq('id', trackId);

    if (error) {
        alert('Ошибка БД: ' + error.message);
    } else {
        alert('Фит успешно добавлен!');
        input.value = '';
        track.feat_artists = newFeats;
        
        // Обновляем текст в выпадающем списке
        const opt = select.querySelector(`option[value="${trackId}"]`);
        if (opt) {
            const artistName = track.releases ? track.releases.artist : '';
            opt.textContent = `${artistName} — ${track.title} [фиты: ${newFeats.join(', ')}]`;
        }
    }
}

// Вызываем внедрение панели при старте
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(injectFeatsPanel, 100); 
    setTimeout(addTrackField, 100);
});