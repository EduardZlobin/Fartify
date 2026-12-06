// js/dashboard.js
console.log("✅ dashboard.js загружен!");

let dashboardUser = null;

// ★ ВОЗВРАЩАЕМ ФУНКЦИЮ ОТКРЫТИЯ ОКНА
function openDashboard() {
    const modal = document.getElementById('dashboard-modal');
    if (modal) modal.classList.remove('hidden');
    
    // Инициализируем проверку ролей при открытии
    initDashboardRole();

    // Если треков нет, добавляем один пустой
    const container = document.getElementById('tracks-container');
    if (container && container.children.length === 0) {
        addTrackField();
    }
}

async function initDashboardRole() {
    console.log("[dashboard] Проверка роли...");
    const form = document.getElementById('upload-release-form');
    const artistInput = document.getElementById('rel-artist');
    const artistWrapper = artistInput ? artistInput.parentElement : null;
    const adminFeatsPanel = document.getElementById('admin-feats-panel');

    if (form) form.style.display = 'none';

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

        // Создаём плашку для артиста, если её нет
        let artistLockedLabel = document.getElementById('artist-locked-label');
        if (!artistLockedLabel && artistWrapper) {
            artistLockedLabel = document.createElement('div');
            artistLockedLabel.id = 'artist-locked-label';
            artistLockedLabel.className = 'artist-locked-label';
            artistLockedLabel.style.display = 'none';
            artistWrapper.appendChild(artistLockedLabel);
        }

        if (profile.role === 'admin') {
            console.log("[dashboard] Роль: Админ");
            if (form) form.style.display = 'flex';
            
            if (artistInput) {
                artistInput.style.display = 'block';
                artistInput.readOnly = false;
                artistInput.value = '';
                artistInput.placeholder = 'Имя артиста (Вы Админ)';
                artistInput.setAttribute('required', 'true');
            }
            if (artistLockedLabel) artistLockedLabel.style.display = 'none';
            
            // Показываем панель фитов
            if (adminFeatsPanel) {
                adminFeatsPanel.style.display = 'block';
                if (typeof loadTracksForFeats === 'function') loadTracksForFeats();
            }
        } 
        else if (profile.role === 'artist' && profile.artist_id) {
            console.log("[dashboard] Роль: Артист, псевдоним:", profile.artist_id);
            if (form) form.style.display = 'flex';
            
            if (artistInput) {
                artistInput.style.display = 'none'; 
                artistInput.removeAttribute('required');
                artistInput.value = profile.artist_id; 
            }
            
            if (artistLockedLabel) {
                artistLockedLabel.style.display = 'flex';
                artistLockedLabel.innerHTML = `Выпускаете как: <span style="color:#a78bfa; margin-left: 6px;">${escapeHtml(profile.artist_id)}</span>`;
            }
            
            if (adminFeatsPanel) adminFeatsPanel.style.display = 'none';
        } 
        else {
            console.log("[dashboard] Роль: Юзер (нет прав)");
            if (form) form.style.display = 'none';
            alert("У вас нет прав на загрузку релизов.");
            document.getElementById('dashboard-modal').classList.add('hidden');
        }
    } catch (err) {
        console.error('[dashboard] Критическая ошибка:', err);
    }
}

function addTrackField() {
    const container = document.getElementById('tracks-container');
    if (!container) return;
    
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