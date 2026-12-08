// js/dashboard.js
console.log("✅ dashboard.js загружен!");

let dashboardUser = null;
let cropperInstance = null;
let croppedBlob = null;

function openDashboard() {
    const modal = document.getElementById('dashboard-modal');
    if (modal) modal.classList.remove('hidden');
    
    initDashboardRole();
    loadLabels();

    // ★ ГАРАНТИРОВАННЫЙ СБРОС И 1 ТРЕК
    const container = document.getElementById('tracks-container');
    if (container) {
        container.innerHTML = ''; // Очищаем всё старое
        addTrackField();          // Всегда добавляем ровно один трек
    }
}

// Безопасная загрузка лейблов
async function loadLabels() {
    const select = document.getElementById('rel-label');
    if (!select) return;

    try {
        const { data, error } = await window.supabaseClient.from('labels').select('name');
        
        if (error) {
            console.error("❌ Ошибка Supabase при загрузке лейблов:", error);
            select.innerHTML = '<option value="">Ошибка БД (проверь RLS)</option>';
            return;
        }

        if (data && data.length > 0) {
            select.innerHTML = '<option value="">Без лейбла</option>';
            data.forEach(label => {
                select.innerHTML += `<option value="${label.name}">${label.name}</option>`;
            });
        } else {
            select.innerHTML = '<option value="">Нет лейблов в базе</option>';
        }
    } catch (e) {
        console.error("❌ Критическая ошибка при загрузке лейблов:", e);
        select.innerHTML = '<option value="">Ошибка сети</option>';
    }
}

async function initDashboardRole() {
    const form = document.getElementById('upload-release-form');
    const artistInput = document.getElementById('rel-artist');
    const artistWrapper = artistInput ? artistInput.parentElement : null;
    const adminFeatsPanel = document.getElementById('admin-feats-panel');

    if (form) form.style.display = 'none';

    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (!user) return;
        dashboardUser = user;

        const { data: profile } = await window.supabaseClient
            .from('profiles').select('role, artist_id').eq('id', user.id).single();

        let artistLockedLabel = document.getElementById('artist-locked-label');
        if (!artistLockedLabel && artistWrapper) {
            artistLockedLabel = document.createElement('div');
            artistLockedLabel.id = 'artist-locked-label';
            artistLockedLabel.className = 'artist-locked-label';
            artistLockedLabel.style.display = 'none';
            artistWrapper.appendChild(artistLockedLabel);
        }

        if (profile && profile.role === 'admin') {
            if (form) form.style.display = 'flex';
            if (artistInput) {
                artistInput.style.display = 'block';
                artistInput.readOnly = false;
                artistInput.value = '';
            }
            if (artistLockedLabel) artistLockedLabel.style.display = 'none';
            if (adminFeatsPanel) adminFeatsPanel.style.display = 'block';
        } 
        else if (profile && profile.role === 'artist' && profile.artist_id) {
            if (form) form.style.display = 'flex';
            if (artistInput) {
                artistInput.style.display = 'none'; 
                artistInput.value = profile.artist_id; 
            }
            if (artistLockedLabel) {
                artistLockedLabel.style.display = 'flex';
                artistLockedLabel.innerHTML = `Выпускаете как: <span style="color:#a78bfa; margin-left: 6px;">${profile.artist_id}</span>`;
            }
            if (adminFeatsPanel) adminFeatsPanel.style.display = 'none';
        } 
        else {
            if (form) form.style.display = 'none';
            alert("У вас нет прав на загрузку релизов.");
            document.getElementById('dashboard-modal').classList.add('hidden');
        }
    } catch (err) {
        console.error('[dashboard] Ошибка:', err);
    }
}

// --- ЛОГИКА ОБЛОЖКИ ---
const coverInput = document.getElementById('rel-cover');
const coverUploadArea = document.getElementById('cover-upload-area');
const coverPreviewArea = document.getElementById('cover-preview-area');
const coverPreviewImg = document.getElementById('cover-preview-img');

coverInput?.addEventListener('change', function(e) {
    const file = e.target.files[0];
    if (!file) return;

    croppedBlob = file; 

    const reader = new FileReader();
    reader.onload = (event) => {
        coverPreviewImg.src = event.target.result;
        coverUploadArea.style.display = 'none';
        coverPreviewArea.style.display = 'flex';
    };
    reader.readAsDataURL(file);
});

document.getElementById('btn-replace-cover')?.addEventListener('click', () => coverInput.click());

document.getElementById('btn-edit-cover')?.addEventListener('click', () => {
    if (!coverPreviewImg.src) return;
    document.getElementById('crop-image').src = coverPreviewImg.src;
    document.getElementById('crop-modal').classList.remove('hidden');
    
    if (cropperInstance) cropperInstance.destroy();
    cropperInstance = new Cropper(document.getElementById('crop-image'), {
        aspectRatio: 1,
        viewMode: 1,
        background: false,
        autoCropArea: 1,
    });
});

document.getElementById('crop-cancel')?.addEventListener('click', () => {
    document.getElementById('crop-modal').classList.add('hidden');
    if (cropperInstance) {
        cropperInstance.destroy();
        cropperInstance = null;
    }
});

document.getElementById('crop-save')?.addEventListener('click', () => {
    if (!cropperInstance) return;
    
    cropperInstance.getCroppedCanvas({
        width: 800,
        height: 800,
        imageSmoothingQuality: 'high',
    }).toBlob((blob) => {
        croppedBlob = new File([blob], "cover.jpg", { type: "image/jpeg" });
        coverPreviewImg.src = URL.createObjectURL(blob);
        document.getElementById('crop-modal').classList.add('hidden');
        cropperInstance.destroy();
        cropperInstance = null;
    }, 'image/jpeg', 0.9);
});

// --- ДОБАВЛЕНИЕ И УДАЛЕНИЕ ТРЕКОВ ---

// ★ Функция для пересчета номеров (1, 2, 3...) и скрытия крестика у первого
function updateTrackCounters() {
    const rows = document.querySelectorAll('.track-upload-row');
    rows.forEach((row, index) => {
        const counter = row.querySelector('.track-counter');
        if (counter) {
            counter.textContent = index + 1;
        }
        
        const btn = row.querySelector('.remove-track-btn');
        if (btn) {
            if (index === 0) btn.classList.add('hidden');
            else btn.classList.remove('hidden');
        }
    });
}

function addTrackField() {
    const container = document.getElementById('tracks-container');
    if (!container) return;
    
    const div = document.createElement('div');
    div.className = 'track-upload-row';
    
    const fileId = 'audio-' + Date.now() + Math.random().toString(36).substr(2, 5);

    div.innerHTML = `
        <span class="track-counter"></span>
        <input type="text" class="dash-input track-title" placeholder="Название трека" required>
        
        <div class="track-audio-wrap" onclick="document.getElementById('${fileId}').click()">
            <input type="file" id="${fileId}" class="track-audio" accept="audio/*" required>
            <div class="dash-file-btn">Обзор...</div>
            <span class="track-audio-name">Файл не выбран</span>
        </div>

        <button type="button" class="remove-track-btn hidden" title="Удалить трек">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
        </button>
    `;

    const fileInput = div.querySelector('.track-audio');
    const fileNameSpan = div.querySelector('.track-audio-name');
    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            fileNameSpan.textContent = e.target.files[0].name;
            fileNameSpan.style.color = '#fff';
        }
    });

    const removeBtn = div.querySelector('.remove-track-btn');
    removeBtn.addEventListener('click', () => {
        div.remove();
        updateTrackCounters(); // Пересчитываем номера после удаления
    });

    container.appendChild(div);
    updateTrackCounters(); // Обновляем при добавлении
}

document.getElementById('add-track-btn')?.addEventListener('click', addTrackField);

// --- ОТПРАВКА ФОРМЫ ---
document.getElementById('upload-release-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = e.target.querySelector('button[type="submit"]');
    
    if (!croppedBlob) {
        alert('Пожалуйста, загрузите обложку!');
        return;
    }

    submitBtn.textContent = 'Загрузка...';
    submitBtn.disabled = true;

    try {
        const title = document.getElementById('rel-title').value;
        const artist = document.getElementById('rel-artist').value; 
        const label = document.getElementById('rel-label').value;
        const todayDate = new Date().toISOString().split('T')[0];

        const coverName = `${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`;
        const { error: coverErr } = await window.supabaseClient.storage.from('covers').upload(coverName, croppedBlob);
        if (coverErr) throw coverErr;
        
        const coverUrl = window.supabaseClient.storage.from('covers').getPublicUrl(coverName).data.publicUrl;

        const { data: release, error: relErr } = await window.supabaseClient
            .from('releases')
            .insert({ user_id: dashboardUser.id, title, artist, cover_url: coverUrl, release_date: todayDate, label })
            .select().single();
        if (relErr) throw relErr;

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