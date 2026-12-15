// js/dashboard.js
console.log("✅ dashboard.js загружен!");

let dashboardUser = null;
let cropperInstance = null;
let croppedBlob = null;
let editingReleaseId = null;
let editingReleaseData = null;

// ---------- Открытие дашборда ----------
async function openDashboard(opts = {}) {
    const modal = document.getElementById('dashboard-modal');
    if (!modal) return;

    editingReleaseId = opts.editReleaseId || null;

    modal.classList.remove('hidden');
    await initDashboardRole();
    await loadLabels();
    await setupDashboardTracks();

    const submitBtn = document.querySelector('#upload-release-form button[type="submit"]');
    const archiveBtn = document.getElementById('dash-archive-btn');

    if (archiveBtn) archiveBtn.style.display = 'inline-flex';

    if (editingReleaseId) {
        submitBtn.textContent = 'Опубликовать окончательно';
    } else {
        submitBtn.textContent = 'Опубликовать релиз';
    }
}

// ---------- Роли ----------
async function initDashboardRole() {
    const form = document.getElementById('upload-release-form');
    const artistInput = document.getElementById('rel-artist');

    if (form) form.style.display = 'none';

    try {
        const { data: { user } } = await window.supabaseClient.auth.getUser();
        if (!user) return;
        dashboardUser = user;

        const { data: profile } = await window.supabaseClient
            .from('profiles').select('role, artist_id').eq('id', user.id).single();

        if (!profile) {
            alert('Профиль не найден');
            return;
        }

        if (form) form.style.display = 'flex';

        if (profile.role === 'admin') {
            if (artistInput) {
                artistInput.style.display = 'block';
                artistInput.readOnly = false;
            }
        } else if (profile.role === 'artist' && profile.artist_id) {
            if (artistInput) {
                artistInput.style.display = 'none';
                artistInput.value = profile.artist_id;
            }
        } else {
            alert('У вас нет прав на загрузку релизов');
            document.getElementById('dashboard-modal').classList.add('hidden');
        }
    } catch (err) {
        console.error('[dashboard] Ошибка:', err);
    }
}

// ---------- Лейблы ----------
async function loadLabels() {
    const select = document.getElementById('rel-label');
    if (!select) return;

    try {
        const { data, error } = await window.supabaseClient.from('labels').select('name');
        if (error) {
            select.innerHTML = '<option value="">Ошибка БД</option>';
            return;
        }
        select.innerHTML = '<option value="">Без лейбла</option>';
        (data || []).forEach(l => {
            select.innerHTML += `<option value="${escapeHtml(l.name)}">${escapeHtml(l.name)}</option>`;
        });

        if (editingReleaseData && editingReleaseData.label) {
            select.value = editingReleaseData.label;
        }
    } catch (e) {
        select.innerHTML = '<option value="">Ошибка сети</option>';
    }
}

// ---------- Заполнение формы при редактировании ----------
async function setupDashboardTracks() {
    const container = document.getElementById('tracks-container');
    const titleInput = document.getElementById('rel-title');
    const artistInput = document.getElementById('rel-artist');
    const coverPreviewArea = document.getElementById('cover-preview-area');
    const coverUploadArea = document.getElementById('cover-upload-area');
    const coverPreviewImg = document.getElementById('cover-preview-img');

    if (container) container.innerHTML = '';
    editingReleaseData = null;

    if (editingReleaseId) {
        const { data, error } = await window.supabaseClient
            .from('releases')
            .select('*, tracks(*)')
            .eq('id', editingReleaseId)
            .single();

        if (error || !data) {
            alert('Не удалось загрузить релиз для редактирования');
            document.getElementById('dashboard-modal').classList.add('hidden');
            return;
        }

        editingReleaseData = data;
        if (titleInput) titleInput.value = data.title || '';
        if (artistInput) artistInput.value = data.artist || '';

        if (data.cover_url && coverPreviewImg) {
            coverPreviewImg.src = resolveCoverUrl(data.cover_url);
            coverUploadArea.style.display = 'none';
            coverPreviewArea.style.display = 'flex';
            croppedBlob = null;
        }

        (data.tracks || []).sort((a, b) => (a.track_number || 0) - (b.track_number || 0)).forEach(t => {
            addTrackField({
                title: t.title,
                file_url: t.file_url,
                duration: t.duration,
                id: t.id,
            });
        });

        if (!data.tracks || data.tracks.length === 0) {
            addTrackField();
        }
    } else {
        if (titleInput) titleInput.value = '';
        if (artistInput && currentProfile?.role === 'admin') artistInput.value = '';
        coverPreviewArea.style.display = 'none';
        coverUploadArea.style.display = 'flex';
        coverPreviewImg.src = '';
        croppedBlob = null;

        addTrackField();
    }

    updateTrackCounters();
}

// ---------- Обложка: выбор, кроппер, превью ----------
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

// ---------- Треки (drag&drop + play-кнопка) ----------
function updateTrackCounters() {
    const rows = document.querySelectorAll('.track-upload-row');
    rows.forEach((row, index) => {
        const counter = row.querySelector('.track-counter');
        if (counter) counter.textContent = index + 1;

        const removeBtn = row.querySelector('.remove-track-btn');
        if (removeBtn) {
            // Первую строку удалить нельзя. У всех остальных — можно.
            if (index === 0) removeBtn.classList.add('hidden');
            else removeBtn.classList.remove('hidden');
        }
    });
}

function addTrackField(initial = null) {
    const container = document.getElementById('tracks-container');
    if (!container) return;

    const div = document.createElement('div');
    div.className = 'track-upload-row';
    div.draggable = true;
    if (initial && initial.id) div.dataset.trackId = initial.id;

    const fileId = 'audio-' + Date.now() + Math.random().toString(36).substr(2, 5);

    div.innerHTML = `
        <span class="track-drag-handle" title="Перетащить" aria-hidden="true">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/>
                <circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/>
                <circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/>
            </svg>
        </span>
        <span class="track-counter"></span>
        <button type="button" class="track-play-btn" title="Слушать">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="5,3 21,12 5,21"/>
            </svg>
        </button>
        <input type="text" class="dash-input track-title" placeholder="Название трека" required>
        <div class="track-audio-wrap" onclick="document.getElementById('${fileId}').click()">
            <input type="file" id="${fileId}" class="track-audio" accept="audio/*">
            <div class="dash-file-btn">Обзор...</div>
            <span class="track-audio-name">Файл не выбран</span>
        </div>
        <button type="button" class="remove-track-btn hidden" title="Удалить трек">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
            </svg>
        </button>
    `;

    const titleInput = div.querySelector('.track-title');
    const fileInput = div.querySelector('.track-audio');
    const fileNameSpan = div.querySelector('.track-audio-name');
    const playBtn = div.querySelector('.track-play-btn');

    if (initial) {
        if (initial.title) titleInput.value = initial.title;
        if (initial.file_url) {
            fileNameSpan.textContent = initial.file_url.split('/').pop();
            fileNameSpan.style.color = '#fff';
            fileInput.removeAttribute('required');
            div.dataset.existingFileUrl = initial.file_url;
            div.dataset.existingDuration = initial.duration || '0:00';
        }
    } else {
        fileInput.setAttribute('required', 'true');
    }

    fileInput.addEventListener('change', (e) => {
        if (e.target.files.length > 0) {
            fileNameSpan.textContent = e.target.files[0].name;
            fileNameSpan.style.color = '#fff';
            delete div.dataset.existingFileUrl;
        }
    });

    let isPlayingThis = false;
    playBtn.addEventListener('click', () => {
        const url = div.dataset.existingFileUrl
            || (fileInput.files[0] ? URL.createObjectURL(fileInput.files[0]) : null);
        if (!url) return;

        if (isPlayingThis) {
            audio.pause();
            isPlayingThis = false;
            playBtn.classList.remove('is-playing');
            playBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 21,12 5,21"/></svg>`;
            return;
        }

        audio.pause();
        audio.src = url;
        audio.play().catch(() => {});

        document.querySelectorAll('.track-play-btn').forEach(b => {
            b.classList.remove('is-playing');
            b.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 21,12 5,21"/></svg>`;
        });

        isPlayingThis = true;
        playBtn.classList.add('is-playing');
        playBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="5" y="4" width="4" height="16" rx="1"/><rect x="15" y="4" width="4" height="16" rx="1"/></svg>`;
    });

    const removeBtn = div.querySelector('.remove-track-btn');
    removeBtn.addEventListener('click', () => {
        if (isPlayingThis) audio.pause();
        div.remove();
        updateTrackCounters();
    });

    container.appendChild(div);
    updateTrackCounters();
}

document.getElementById('add-track-btn')?.addEventListener('click', () => addTrackField());

// ---------- Drag&drop треков ----------
(function initTrackDragAndDrop() {
    const container = document.getElementById('tracks-container');
    if (!container) return;

    let dragEl = null;

    container.addEventListener('dragstart', (e) => {
        const row = e.target.closest('.track-upload-row');
        if (!row) return;
        dragEl = row;
        row.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        // firefox требует хоть какие-то данные
        try { e.dataTransfer.setData('text/plain', ''); } catch {}
    });

    container.addEventListener('dragover', (e) => {
        if (!dragEl) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';

        const afterEl = getDragAfterElement(container, e.clientY);
        if (afterEl == null) container.appendChild(dragEl);
        else if (afterEl !== dragEl) container.insertBefore(dragEl, afterEl);
    });

    container.addEventListener('drop', (e) => {
        e.preventDefault();
    });

    container.addEventListener('dragend', () => {
        if (dragEl) dragEl.classList.remove('is-dragging');
        dragEl = null;
        updateTrackCounters();
    });

    function getDragAfterElement(containerEl, y) {
        const draggableEls = [...containerEl.querySelectorAll('.track-upload-row:not(.is-dragging)')];
        return draggableEls.reduce((closest, child) => {
            const box = child.getBoundingClientRect();
            const offset = y - box.top - box.height / 2;
            if (offset < 0 && offset > closest.offset) {
                return { offset, element: child };
            }
            return closest;
        }, { offset: Number.NEGATIVE_INFINITY, element: null }).element;
    }
})();

document.getElementById('dashboard-close-btn')?.addEventListener('click', () => {
    audio.pause();
    document.querySelectorAll('.track-play-btn').forEach(b => {
        b.classList.remove('is-playing');
        b.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><polygon points="5,3 21,12 5,21"/></svg>`;
    });
});

// ---------- Общая функция сохранения релиза ----------
async function saveReleaseToDb(mode) {
    const submitBtn = document.querySelector('#upload-release-form button[type="submit"]');
    const archiveBtn = document.getElementById('dash-archive-btn');

    const title = document.getElementById('rel-title').value.trim();
    const artist = document.getElementById('rel-artist').value.trim();
    const label = document.getElementById('rel-label').value;

    if (!title || !artist) {
        alert('Заполните название релиза и имя артиста');
        return;
    }
    if (!croppedBlob && !editingReleaseData?.cover_url) {
        alert('Пожалуйста, загрузите обложку!');
        return;
    }

    submitBtn.disabled = true;
    if (archiveBtn) archiveBtn.disabled = true;

    const originalSubmitText = submitBtn.textContent;
    const originalArchiveText = archiveBtn ? archiveBtn.textContent : '';

    if (mode === 'publish') submitBtn.textContent = 'Загрузка...';
    else if (archiveBtn) archiveBtn.textContent = 'Сохранение...';

    try {
        const todayDate = new Date().toISOString().split('T')[0];

        let coverUrl = editingReleaseData?.cover_url || '';
        if (croppedBlob) {
            const coverName = `${Date.now()}_${Math.random().toString(36).substring(7)}.jpg`;
            const { error: coverErr } = await window.supabaseClient.storage
                .from('covers').upload(coverName, croppedBlob);
            if (coverErr) throw coverErr;
            coverUrl = window.supabaseClient.storage.from('covers').getPublicUrl(coverName).data.publicUrl;
        }

        let release;
        if (editingReleaseId) {
            const updateData = {
                title, artist,
                cover_url: coverUrl,
                label,
                is_archived: mode === 'archive',
            };
            if (mode === 'publish') updateData.release_date = todayDate;

            const { data: updated, error: relErr } = await window.supabaseClient
                .from('releases')
                .update(updateData)
                .eq('id', editingReleaseId)
                .select().single();
            if (relErr) throw relErr;
            release = updated;
        } else {
            const insertData = {
                user_id: dashboardUser.id,
                title, artist,
                cover_url: coverUrl,
                label,
                is_archived: mode === 'archive',
                release_date: mode === 'archive' ? null : todayDate,
            };
            const { data: created, error: relErr } = await window.supabaseClient
                .from('releases')
                .insert(insertData)
                .select().single();
            if (relErr) throw relErr;
            release = created;
        }

        const trackRows = document.querySelectorAll('.track-upload-row');
        let trackIndex = 1;

        for (const row of trackRows) {
            const trackTitle = row.querySelector('.track-title').value.trim();
            const trackFile = row.querySelector('.track-audio').files[0];
            const existingId = row.dataset.trackId;
            const existingUrl = row.dataset.existingFileUrl;

            if (!trackTitle) continue;

            let audioUrl = existingUrl;
            let duration = row.dataset.existingDuration || '0:00';

            if (trackFile) {
                const trackExt = trackFile.name.split('.').pop();
                const trackName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${trackExt}`;
                const { error: audioErr } = await window.supabaseClient.storage
                    .from('music').upload(trackName, trackFile);
                if (audioErr) throw audioErr;
                audioUrl = window.supabaseClient.storage.from('music').getPublicUrl(trackName).data.publicUrl;
                duration = await getAudioDuration(trackFile);
            }

            if (!audioUrl) continue;

            if (existingId) {
                await window.supabaseClient.from('tracks').update({
                    title: trackTitle,
                    file_url: audioUrl,
                    duration,
                    track_number: trackIndex,
                }).eq('id', existingId);
            } else {
                await window.supabaseClient.from('tracks').insert({
                    release_id: release.id,
                    title: trackTitle,
                    file_url: audioUrl,
                    duration,
                    track_number: trackIndex,
                    feat_artists: [],
                });
            }
            trackIndex++;
        }

        alert(mode === 'archive' ? 'Релиз сохранён в архив' : 'Релиз опубликован!');
        document.getElementById('dashboard-modal').classList.add('hidden');
        audio.pause();
        window.location.reload();
    } catch (err) {
        alert('Ошибка: ' + (err.message || JSON.stringify(err)));
    } finally {
        submitBtn.textContent = originalSubmitText;
        submitBtn.disabled = false;
        if (archiveBtn) {
            archiveBtn.disabled = false;
            archiveBtn.textContent = originalArchiveText || 'В архив';
        }
    }
}

document.getElementById('upload-release-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveReleaseToDb('publish');
});

document.getElementById('dash-archive-btn')?.addEventListener('click', async () => {
    const msg = editingReleaseId
        ? 'Отправить релиз в архив? Он будет виден только в вашем профиле.'
        : 'Сохранить релиз сразу в архив? Он будет виден только в вашем профиле.';

    if (!confirm(msg)) return;
    await saveReleaseToDb('archive');
});

function getAudioDuration(file) {
    return new Promise((resolve) => {
        const audioEl = new Audio();
        audioEl.src = URL.createObjectURL(file);
        audioEl.onloadedmetadata = () => {
            const mins = Math.floor(audioEl.duration / 60);
            const secs = Math.floor(audioEl.duration % 60);
            resolve(`${mins}:${secs.toString().padStart(2, '0')}`);
        };
        audioEl.onerror = () => resolve('0:00');
    });
}

window.openDashboard = openDashboard;