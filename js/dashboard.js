// ============================================================
// js/dashboard.js — загрузка и редактирование релиза
// Разметка живого текста лежит в js/karaoke-editor.js
// ============================================================

let dashboardUser = null;
let dashboardIsAdmin = false;       // артист публикует через проверку, см. sql/community.sql
let cropperInstance = null;
let croppedBlob = null;          // новая обложка, ещё не в хранилище
let releaseCoverUrl = '';        // обложка, которая уже в хранилище
let editingReleaseId = null;
let releaseTracks = [];          // треки формы по порядку
let removedTracks = [];          // убраны из формы, но ещё есть в базе: удалятся при сохранении
let releaseDirty = false;
let trackExtrasReady = true;     // есть ли в базе поля из sql/track-lyrics.sql
let dashboardSession = 0;        // защищает от ответов базы для уже закрытой формы

const EXTRA_FIELDS = 'lyrics, live_lyrics, description, description_image';
const dash = id => document.getElementById(id);

// ---------- Открытие и закрытие ----------
async function openDashboard(opts = {}) {
    const modal = dash('dashboard-modal');
    if (!modal) return;

    const session = ++dashboardSession;
    editingReleaseId = opts.editReleaseId || null;
    resetReleaseForm();
    setFormBusy(true);
    setStatus('Загрузка…');
    modal.classList.remove('hidden');

    try {
        const profile = await loadUploaderProfile();
        const [labels, extrasReady, release] = await Promise.all([
            loadLabelNames(), checkTrackExtras(), loadEditedRelease(),
        ]);
        if (session !== dashboardSession) return;

        trackExtrasReady = extrasReady;
        dash('up-db-note').classList.toggle('hidden', extrasReady);

        const isAdmin = profile.role === 'admin';
        dashboardIsAdmin = isAdmin;
        dash('upload-release-form').querySelector('.dash-submit-btn').textContent = isAdmin ? 'Опубликовать' : release?.status === 'published' ? 'Сохранить' : 'Отправить на проверку';
        dash('rel-artist-group').classList.toggle('hidden', !isAdmin);
        if (!isAdmin) dash('rel-artist').value = profile.artist_id;

        if (release) fillReleaseForm(release);
        fillLabels(labels, release?.label);

        releaseDirty = false;
        setStatus(!isAdmin && release?.status === 'published' ? 'Новый трек, другой звук или обложка снимут релиз с сайта до проверки' : '');
        setFormBusy(false);
    } catch (err) {
        if (session !== dashboardSession) return;
        console.error('[dashboard]', err);
        setStatus(err.message || 'Не удалось открыть форму', true);
    }
}

function closeDashboard() {
    if (releaseDirty && !confirm('Закрыть без сохранения? Всё, что вы ввели, пропадёт.')) return;
    dashboardSession++;
    releaseDirty = false;
    dash('dashboard-modal').classList.add('hidden');
    resetReleaseForm();
}

function resetReleaseForm() {
    Karaoke.close();
    Karaoke.stop();
    releaseTracks.forEach(releaseObjectUrls);
    releaseTracks = [];
    removedTracks = [];
    renderRemovedNote();
    croppedBlob = null;
    releaseCoverUrl = '';
    releaseDirty = false;

    dash('upload-release-form').reset();
    dash('tracks-container').innerHTML = '';
    clearInvalid();
    showCover('');
    renderTrackTotals();
    dash('dash-title').textContent = editingReleaseId ? 'Редактирование релиза' : 'Новый релиз';
}

function setFormBusy(busy) {
    dash('upload-release-form').querySelectorAll('.up-layout, .up-footer').forEach(el => { el.inert = busy; });
}

function setStatus(text, isError = false) {
    const el = dash('up-status');
    el.textContent = text;
    el.classList.toggle('is-error', isError);
}

function markDirty() {
    releaseDirty = true;
    if (dash('up-status').classList.contains('is-error')) setStatus('');
}

function clearInvalid() {
    dash('upload-release-form').querySelectorAll('.is-invalid').forEach(el => el.classList.remove('is-invalid'));
}

// ---------- Данные из базы ----------
async function loadUploaderProfile() {
    const { data: { user } } = await window.supabaseClient.auth.getUser();
    if (!user) throw new Error('Войдите в аккаунт, чтобы загрузить релиз');
    dashboardUser = user;

    const { data: profile } = await window.supabaseClient
        .from('profiles').select('role, artist_id').eq('id', user.id).single();
    if (!profile) throw new Error('Профиль не найден');
    if (profile.role !== 'admin' && !(profile.role === 'artist' && profile.artist_id)) {
        throw new Error('У вас нет прав на загрузку релизов');
    }
    return profile;
}

async function loadLabelNames() {
    const { data, error } = await window.supabaseClient.from('labels').select('name');
    if (error) console.warn('[dashboard] лейблы:', error.message);
    return (data || []).map(l => l.name);
}

function fillLabels(names, current) {
    const all = current && !names.includes(current) ? [current, ...names] : names;
    dash('rel-label').replaceChildren(
        new Option('Без лейбла', ''),
        ...all.map(name => new Option(name, name)),
    );
    dash('rel-label').value = current || '';
}

async function checkTrackExtras() {
    const { error } = await window.supabaseClient.from('tracks').select(EXTRA_FIELDS).limit(1);
    return !(error && ['42703', 'PGRST204'].includes(error.code));   // нет такого поля
}

async function loadEditedRelease() {
    if (!editingReleaseId) return null;
    const { data, error } = await window.supabaseClient
        .from('releases').select('*, tracks(*)').eq('id', editingReleaseId).single();
    if (error || !data) throw new Error('Не удалось загрузить релиз для редактирования');
    return data;
}

function fillReleaseForm(release) {
    dash('rel-title').value = release.title || '';
    dash('rel-artist').value = release.artist || '';
    releaseCoverUrl = release.cover_url || '';
    if (releaseCoverUrl) showCover(resolveCoverUrl(releaseCoverUrl));

    (release.tracks || [])
        .sort((a, b) => (a.track_number || 0) - (b.track_number || 0))
        .forEach(t => addTrack({
            id: t.id,
            title: t.title || '',
            url: t.file_url,
            duration: t.duration || '0:00',
            lyrics: t.lyrics || '',
            live: Array.isArray(t.live_lyrics) ? t.live_lyrics : [],
            description: t.description || '',
            imageUrl: t.description_image || '',
        }));
}

// ---------- Обложка ----------
function showCover(src) {
    const img = dash('cover-preview-img');
    if (src) img.src = src;
    else img.removeAttribute('src');
    img.classList.toggle('hidden', !src);
    dash('cover-preview-area').classList.toggle('hidden', !src);
}

function setCoverFile(file) {
    croppedBlob = file;
    showCover(URL.createObjectURL(file));
    dash('cover-upload-area').classList.remove('is-invalid');
    markDirty();
}

function closeCropper() {
    dash('crop-modal').classList.add('hidden');
    cropperInstance?.destroy();
    cropperInstance = null;
}

function openCropper() {
    dash('crop-image').src = dash('cover-preview-img').src;
    dash('crop-modal').classList.remove('hidden');
    cropperInstance?.destroy();
    cropperInstance = new Cropper(dash('crop-image'), {
        aspectRatio: 1, viewMode: 1, background: false, autoCropArea: 1,
    });
}

function applyCrop() {
    cropperInstance?.getCroppedCanvas({ width: 800, height: 800, imageSmoothingQuality: 'high' })
        .toBlob(blob => {
            if (blob) setCoverFile(new File([blob], 'cover.jpg', { type: 'image/jpeg' }));
            closeCropper();
        }, 'image/jpeg', 0.9);
}

// ---------- Треки ----------
function titleFromFileName(name) {
    return name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/^\s*\d{1,2}\s*[-.)]\s*/, '').trim();
}

function isAudioFile(file) {
    return file.type.startsWith('audio/') || /\.(mp3|m4a|wav|ogg|flac|aac|opus)$/i.test(file.name);
}

function releaseObjectUrls(track) {
    [track.objectUrl, track.imageObjectUrl].forEach(url => url && URL.revokeObjectURL(url));
    track.objectUrl = track.imageObjectUrl = null;
}

async function setTrackFile(track, file) {
    if (Karaoke.isLoaded(track)) Karaoke.stop();
    if (track.objectUrl) URL.revokeObjectURL(track.objectUrl);
    track.objectUrl = null;
    track.file = file;
    track.duration = '…';
    renderTrack(track);
    const duration = await getAudioDuration(file);
    if (track.file !== file) return;
    track.duration = duration;
    renderTrack(track);
    renderTrackTotals();
}

function addAudioFiles(files) {
    const good = files.filter(isAudioFile);
    good.forEach(file => {
        const track = addTrack({ title: titleFromFileName(file.name) });
        setTrackFile(track, file);
    });
    if (good.length) {
        dash('add-track-btn').classList.remove('is-invalid');
        markDirty();
    }
    if (good.length < files.length) setStatus('Часть файлов пропущена: это не музыка', true);
}

function addTrack(data) {
    const track = {
        id: null, title: '', file: null, url: '', duration: '0:00',
        lyrics: '', live: [], description: '', imageFile: null, imageUrl: '',
        tab: null, ...data,
    };
    releaseTracks.push(track);
    track.el = createTrackCard(track);
    dash('tracks-container').appendChild(track.el);
    renderTrack(track);
    renderTrackTotals();
    return track;
}

function removeTrack(track) {
    // Трек из базы можно вернуть кнопкой, поэтому переспрашиваем только про новый
    const hasWork = track.lyrics || track.description || track.live.length;
    if (!track.id && hasWork && !confirm(`Убрать «${track.title}» из релиза вместе с текстом?`)) return;
    if (track.tab === 'karaoke') Karaoke.close();
    if (Karaoke.isLoaded(track)) Karaoke.stop();
    openTrackTab(track, null);
    releaseObjectUrls(track);
    if (track.id) removedTracks.push({ track, index: releaseTracks.indexOf(track) });
    track.el.remove();
    releaseTracks = releaseTracks.filter(t => t !== track);
    markDirty();
    renderTrackTotals();
    renderRemovedNote();
}

function restoreRemovedTracks() {
    // С конца: так номера мест снова совпадают
    removedTracks.reverse().forEach(({ track, index }) => {
        releaseTracks.splice(index, 0, track);
        dash('tracks-container').insertBefore(track.el, dash('tracks-container').children[index] || null);
        renderTrack(track);
    });
    removedTracks = [];
    markDirty();
    renderTrackTotals();
    renderRemovedNote();
}

function renderRemovedNote() {
    const names = removedTracks.map(({ track }) => `«${track.title.trim() || 'Без названия'}»`).join(', ');
    dash('up-removed').classList.toggle('hidden', !names);
    dash('up-removed-text').textContent = `При сохранении из базы насовсем ${removedTracks.length > 1 ? 'удалятся' : 'удалится'} ${names}`;
}

function renderTrackTotals() {
    const n = releaseTracks.length;
    dash('up-tracks-total').textContent = n
        ? `${getAlbumType(n)}, ${getTotalDuration(releaseTracks.map(t => ({ duration: t.duration === '…' ? '0:00' : t.duration })))}`
        : '';
    releaseTracks.forEach((track, i) => { track.el.querySelector('.up-num').textContent = i + 1; });
}

const TRACK_TABS = { lyrics: 'Текст', karaoke: 'Караоке', about: 'Описание' };

function createTrackCard(track) {
    const card = document.createElement('div');
    card.className = 'up-track';
    card.innerHTML = `
        <div class="up-track-row">
            <button type="button" class="up-grip" aria-label="Переместить трек: перетащите или нажмите стрелку вверх или вниз" title="Перетащить">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.8"/><circle cx="15" cy="6" r="1.8"/><circle cx="9" cy="12" r="1.8"/><circle cx="15" cy="12" r="1.8"/><circle cx="9" cy="18" r="1.8"/><circle cx="15" cy="18" r="1.8"/></svg>
            </button>
            <span class="up-num"></span>
            <button type="button" class="up-round up-play" aria-label="Слушать"></button>
            <input type="text" class="dash-input up-title" placeholder="Название трека" aria-label="Название трека" autocomplete="off">
            <span class="up-duration"></span>
            <button type="button" class="up-round up-remove" aria-label="Убрать трек" title="Убрать трек">&times;</button>
        </div>
        <div class="up-tabs">
            ${Object.entries(TRACK_TABS).map(([tab, name]) => `
                <button type="button" class="up-tab" data-tab="${tab}" aria-expanded="false">${name}<span class="up-tab-state"></span></button>`).join('')}
            <button type="button" class="up-replace">Заменить файл</button>
            <input type="file" class="up-replace-input" accept="audio/*,.mp3,.m4a,.wav,.ogg,.flac" hidden>
        </div>
        <div class="up-panel hidden"></div>
    `;
    const $ = sel => card.querySelector(sel);

    $('.up-title').value = track.title;
    $('.up-title').addEventListener('input', e => {
        track.title = e.target.value;
        e.target.classList.remove('is-invalid');
        markDirty();
    });
    $('.up-play').addEventListener('click', () => Karaoke.toggle(track));
    $('.up-remove').addEventListener('click', () => removeTrack(track));
    $('.up-replace').addEventListener('click', () => $('.up-replace-input').click());
    $('.up-replace-input').addEventListener('change', e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        setTrackFile(track, file);
        markDirty();
    });
    card.querySelectorAll('.up-tab').forEach(btn => {
        btn.addEventListener('click', () => openTrackTab(track, track.tab === btn.dataset.tab ? null : btn.dataset.tab));
    });
    $('.up-grip').addEventListener('pointerdown', e => startTrackDrag(e, track));
    $('.up-grip').addEventListener('keydown', e => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        moveTrack(track, releaseTracks.indexOf(track) + step);
        e.currentTarget.focus();
    });
    return card;
}

function renderTrack(track) {
    const $ = sel => track.el.querySelector(sel);
    const playing = Karaoke.isPlaying(track);
    $('.up-play').innerHTML = playing ? getPauseSvg(14) : getPlaySvg(14);
    $('.up-play').setAttribute('aria-label', playing ? 'Пауза' : 'Слушать');
    $('.up-duration').textContent = track.duration;

    const total = Karaoke.textToLines(track.lyrics).length;
    const timed = track.live.filter(line => line.time !== null).length;
    const states = {
        lyrics: track.lyrics.trim() ? '✓' : '',
        karaoke: !timed ? '' : timed >= total ? '✓' : `${timed}/${total}`,
        about: track.description.trim() || track.imageFile || track.imageUrl ? '✓' : '',
    };
    track.el.querySelectorAll('.up-tab').forEach(btn => {
        const open = btn.dataset.tab === track.tab;
        btn.classList.toggle('is-open', open);
        btn.setAttribute('aria-expanded', open);
        btn.querySelector('.up-tab-state').textContent = states[btn.dataset.tab];
    });
}

// Открыт всегда один раздел одного трека, чтобы форма не растягивалась
function openTrackTab(track, tab) {
    Karaoke.close();
    releaseTracks.forEach(t => {
        if (!t.tab) return;
        t.tab = null;
        t.el.querySelector('.up-panel').classList.add('hidden');
        t.el.querySelector('.up-panel').innerHTML = '';
        renderTrack(t);
    });
    if (!tab) return;

    track.tab = tab;
    const panel = track.el.querySelector('.up-panel');
    panel.classList.remove('hidden');
    ({ lyrics: renderLyricsTab, karaoke: renderKaraokeTab, about: renderAboutTab })[tab](panel, track);
    renderTrack(track);
    track.el.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

// ---------- Раздел «Текст» ----------
function renderLyricsTab(panel, track) {
    panel.innerHTML = `
        <textarea class="dash-input up-textarea" rows="10" placeholder="Вставьте текст песни, каждую строку с новой строки" aria-label="Текст песни"></textarea>
        <div class="up-panel-foot">
            <button type="button" class="up-btn up-to-karaoke">Сделать караоке</button>
            <button type="button" class="up-btn up-lrc">Загрузить .lrc</button>
            <input type="file" accept=".lrc,.txt" hidden>
        </div>
        <p class="up-hint" role="status">Файл .lrc уже содержит время строк, караоке из него получится сразу.</p>
    `;
    const area = panel.querySelector('textarea');
    const input = panel.querySelector('input[type="file"]');
    const hint = panel.querySelector('.up-hint');
    area.value = track.lyrics;

    const setLyrics = text => {
        const timed = Karaoke.parseLrc(text);
        if (timed) {
            track.lyrics = timed.map(line => line.text).join('\n');
            track.live = timed;
            area.value = track.lyrics;
            hint.textContent = 'Время строк найдено, караоке уже заполнено. Проверьте его на соседней вкладке.';
        } else {
            track.lyrics = text;
            track.live = Karaoke.mergeLines(text, track.live);
        }
        markDirty();
        renderTrack(track);
    };

    // Время переносим, когда правка закончена: на полуслове строки не совпадут
    area.addEventListener('input', () => {
        if (Karaoke.parseLrc(area.value)) return setLyrics(area.value);
        track.lyrics = area.value;
        markDirty();
        renderTrack(track);
    });
    area.addEventListener('change', () => setLyrics(area.value));

    panel.querySelector('.up-to-karaoke').addEventListener('click', () => openTrackTab(track, 'karaoke'));
    panel.querySelector('.up-lrc').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
        const file = input.files[0];
        input.value = '';
        if (!file) return;
        if (track.lyrics.trim() && !confirm('Заменить текущий текст текстом из файла?')) return;
        const text = await file.text();
        area.value = text;
        setLyrics(text);
    });
}

// ---------- Раздел «Караоке» ----------
function renderKaraokeTab(panel, track) {
    Karaoke.open(panel, track, {
        onChange: () => { markDirty(); renderTrack(track); },
        onInsertLine: (index, text) => {
            // Проигрыш попадает и в обычный текст, перед строкой с этим номером
            const raw = track.lyrics.split(/\r?\n/);
            let seen = 0;
            let at = raw.findIndex(line => Karaoke.textToLines(line).length && seen++ === index);
            if (at === -1) at = raw.length;
            raw.splice(at, 0, text);
            track.lyrics = raw.join('\n');
            track.live.splice(index, 0, { time: null, text });
            markDirty();
            renderKaraokeTab(panel, track);
            renderTrack(track);
        },
    });
}

// ---------- Раздел «Описание» ----------
function renderAboutTab(panel, track) {
    panel.innerHTML = `
        <div class="up-about">
            <button type="button" class="up-about-image"><img class="hidden" alt="Картинка к описанию"><span>Картинка</span></button>
            <textarea class="dash-input up-textarea" rows="6" placeholder="О чём песня, как она появилась" aria-label="Описание трека"></textarea>
        </div>
        <div class="up-panel-foot"><button type="button" class="up-btn up-about-clear">Убрать картинку</button></div>
        <p class="up-hint">Описание появится в блоке «О релизе» рядом с текстом песни, как у «Кресло/Кулачек». Картинка необязательна.</p>
        <input type="file" accept="image/*" hidden>
    `;
    const $ = sel => panel.querySelector(sel);
    const input = $('input[type="file"]');

    const renderImage = () => {
        if (track.imageFile && !track.imageObjectUrl) track.imageObjectUrl = URL.createObjectURL(track.imageFile);
        const src = track.imageObjectUrl || (track.imageUrl ? resolveCoverUrl(track.imageUrl) : '');
        if (src) $('img').src = src;
        $('img').classList.toggle('hidden', !src);
        $('.up-about-image span').classList.toggle('hidden', !!src);
        $('.up-about-clear').classList.toggle('hidden', !src);
        renderTrack(track);
    };
    const setImage = file => {
        if (track.imageObjectUrl) URL.revokeObjectURL(track.imageObjectUrl);
        track.imageObjectUrl = null;
        track.imageFile = file;
        track.imageUrl = '';
        markDirty();
        renderImage();
    };

    $('textarea').value = track.description;
    $('textarea').addEventListener('input', e => {
        track.description = e.target.value;
        markDirty();
        renderTrack(track);
    });
    $('.up-about-image').addEventListener('click', () => input.click());
    $('.up-about-clear').addEventListener('click', () => setImage(null));
    input.addEventListener('change', () => {
        if (input.files[0]) setImage(input.files[0]);
        input.value = '';
    });
    renderImage();
}

// ---------- Порядок треков ----------
function moveTrack(track, to) {
    const from = releaseTracks.indexOf(track);
    if (to < 0 || to >= releaseTracks.length || to === from) return;
    const list = dash('tracks-container');
    // Двигаем соседей, а не сам трек: иначе телефон теряет палец
    const others = releaseTracks.filter(t => t !== track);
    if (to > from) others.slice(from, to).forEach(t => list.insertBefore(t.el, track.el));
    else others.slice(to, from).reverse().forEach(t => track.el.after(t.el));
    others.splice(to, 0, track);
    releaseTracks = others;
    markDirty();
    renderTrackTotals();
}

function startTrackDrag(e, track) {
    if (e.button || releaseTracks.length < 2) return;
    e.preventDefault();
    openTrackTab(track, null);
    const scroller = dash('dashboard-modal');
    track.el.classList.add('is-dragging');

    const onMove = ev => {
        if (ev.pointerId !== e.pointerId) return;
        const target = releaseTracks.filter(t => t !== track).filter(t => {
            const box = t.el.getBoundingClientRect();
            return ev.clientY > box.top + box.height / 2;
        }).length;
        moveTrack(track, target);

        const view = scroller.getBoundingClientRect();
        if (ev.clientY < view.top + 60) scroller.scrollBy(0, -12);
        else if (ev.clientY > view.bottom - 110) scroller.scrollBy(0, 12);
    };
    const onEnd = ev => {
        if (ev.pointerId !== e.pointerId) return;
        track.el.classList.remove('is-dragging');
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onEnd);
        document.removeEventListener('pointercancel', onEnd);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onEnd);
    document.addEventListener('pointercancel', onEnd);
}

// ---------- Сохранение ----------
function validateRelease(mode) {
    clearInvalid();
    const problems = [];
    const need = (ok, el, text) => { if (!ok) { el.classList.add('is-invalid'); problems.push({ el, text }); } };

    need(croppedBlob || releaseCoverUrl, dash('cover-upload-area'), 'Добавьте обложку');
    need(dash('rel-title').value.trim(), dash('rel-title'), 'Напишите название релиза');
    need(dash('rel-artist').value.trim(), dash('rel-artist'), 'Укажите артиста');
    if (mode === 'publish') need(releaseTracks.length, dash('add-track-btn'), 'Добавьте хотя бы один трек');
    releaseTracks.forEach((track, i) => {
        need(track.title.trim(), track.el.querySelector('.up-title'), `Напишите название трека ${i + 1}`);
        need(track.file || track.url, track.el, `У трека ${i + 1} нет файла`);
    });

    if (!problems.length) return true;
    setStatus(problems[0].text, true);
    problems[0].el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    problems[0].el.focus({ preventScroll: true });
    return false;
}

async function uploadToStorage(bucket, file, fallbackExt) {
    const ext = (file.name?.match(/\.([a-z0-9]+)$/i)?.[1] || fallbackExt).toLowerCase();
    const name = `${Date.now()}_${Math.random().toString(36).substring(2, 9)}.${ext}`;
    const storage = window.supabaseClient.storage.from(bucket);
    const { error } = await storage.upload(name, file);
    if (error) throw error;
    return storage.getPublicUrl(name).data.publicUrl;
}

// Загруженное запоминаем сразу: после обрыва сети повторная попытка продолжит с того же места
async function uploadReleaseFiles() {
    if (croppedBlob) {
        setStatus('Загружаем обложку…');
        releaseCoverUrl = await uploadToStorage('covers', croppedBlob, 'jpg');
        croppedBlob = null;
    }
    for (const [i, track] of releaseTracks.entries()) {
        if (track.file) {
            setStatus(`Загружаем трек ${i + 1} из ${releaseTracks.length}…`);
            const file = track.file;
            if (track.duration === '…') track.duration = await getAudioDuration(file);
            track.url = await uploadToStorage('music', file, 'mp3');
            track.objectUrl = track.objectUrl || URL.createObjectURL(file);
            track.file = null;
        }
        if (track.imageFile && trackExtrasReady) {
            setStatus(`Загружаем картинку к треку ${i + 1}…`);
            track.imageUrl = await uploadToStorage('covers', track.imageFile, 'jpg');
            track.imageFile = null;
        }
    }
}

function trackToRow(track, number) {
    const row = {
        title: track.title.trim(),
        file_url: track.url,
        duration: track.duration,
        track_number: number,
    };
    if (!trackExtrasReady) return row;

    const live = Karaoke.mergeLines(track.lyrics, track.live);
    return {
        ...row,
        lyrics: track.lyrics.trim() || null,
        live_lyrics: live.some(line => line.time !== null) ? live : null,
        description: track.description.trim() || null,
        description_image: track.imageUrl || null,
    };
}

async function saveReleaseRow(mode) {
    const row = {
        title: dash('rel-title').value.trim(),
        artist: dash('rel-artist').value.trim(),
        cover_url: releaseCoverUrl,
        label: dash('rel-label').value,
        is_archived: mode === 'archive',
    };
    // Артисту дату ставит база, когда админ одобрит релиз
    if (mode === 'publish' && dashboardIsAdmin) row.release_date = new Date().toISOString().split('T')[0];

    const releases = window.supabaseClient.from('releases');
    const { data, error } = editingReleaseId
        ? await releases.update(row).eq('id', editingReleaseId).select().single()
        : await releases.insert({ user_id: dashboardUser.id, ...row }).select().single();
    if (error) throw error;
    editingReleaseId = data.id;
}

async function saveTrackRows() {
    for (const [i, track] of releaseTracks.entries()) {
        const row = trackToRow(track, i + 1);
        const tracks = window.supabaseClient.from('tracks');
        const { data, error } = track.id
            ? await tracks.update(row).eq('id', track.id).select('id')
            : await tracks.insert({ release_id: editingReleaseId, feat_artists: [], ...row }).select('id');
        if (error) throw error;
        if (!data.length) throw new Error(`база не разрешила изменить трек «${row.title}»`);
        track.id = data[0].id;
    }
}

// Последним шагом: если до него что-то сорвётся, треки останутся на месте
async function deleteRemovedTracks() {
    if (!removedTracks.length) return;
    const { error } = await window.supabaseClient
        .from('tracks').delete().in('id', removedTracks.map(({ track }) => track.id));
    if (error) throw error;
    removedTracks = [];
    renderRemovedNote();
}

async function saveReleaseToDb(mode) {
    if (!validateRelease(mode)) return;

    const hasExtras = releaseTracks.some(t => t.lyrics.trim() || t.description.trim() || t.imageFile);
    if (!trackExtrasReady && hasExtras
        && !confirm('В базе ещё нет полей для текстов и описаний, поэтому они не сохранятся. Сохранить релиз без них?')) return;

    Karaoke.stop();
    setFormBusy(true);
    try {
        await uploadReleaseFiles();
        setStatus('Сохраняем релиз…');
        await saveReleaseRow(mode);
        await saveTrackRows();
        await deleteRemovedTracks();

        releaseDirty = false;
        setStatus(mode === 'archive' ? 'Релиз сохранён в архив' : dashboardIsAdmin ? 'Релиз опубликован!' : 'Готово! Если нужна проверка, ответ придёт в уведомления');
        setTimeout(() => window.location.reload(), 900);
    } catch (err) {
        console.error('[dashboard]', err);
        setStatus(`Не сохранилось: ${err.message || err}. Попробуйте ещё раз, введённое на месте.`, true);
        setFormBusy(false);
    }
}

function getAudioDuration(file) {
    return new Promise(resolve => {
        const probe = new Audio();
        const url = URL.createObjectURL(file);
        const finish = value => { URL.revokeObjectURL(url); resolve(value); };
        probe.onloadedmetadata = () => finish(Number.isFinite(probe.duration) ? formatSecondsToDuration(probe.duration) : '0:00');
        probe.onerror = () => finish('0:00');
        probe.src = url;
    });
}

// ---------- Обработчики формы ----------
(function initDashboardForm() {
    const form = dash('upload-release-form');
    if (!form) return;

    form.addEventListener('submit', e => { e.preventDefault(); saveReleaseToDb('publish'); });
    dash('dash-archive-btn').addEventListener('click', () => saveReleaseToDb('archive'));
    dash('dashboard-close-btn').addEventListener('click', closeDashboard);
    dash('up-removed-undo').addEventListener('click', restoreRemovedTracks);

    ['rel-title', 'rel-artist', 'rel-label'].forEach(id => dash(id).addEventListener('input', e => {
        e.target.classList.remove('is-invalid');
        markDirty();
    }));

    const coverInput = dash('rel-cover');
    dash('cover-upload-area').addEventListener('click', () => coverInput.click());
    dash('btn-replace-cover').addEventListener('click', () => coverInput.click());
    coverInput.addEventListener('change', () => {
        if (coverInput.files[0]) setCoverFile(coverInput.files[0]);
        coverInput.value = '';
    });
    dash('btn-edit-cover').addEventListener('click', openCropper);
    dash('crop-cancel').addEventListener('click', closeCropper);
    dash('crop-save').addEventListener('click', applyCrop);

    const audioInput = dash('up-audio-input');
    dash('add-track-btn').addEventListener('click', () => audioInput.click());
    audioInput.addEventListener('change', () => {
        addAudioFiles([...audioInput.files]);
        audioInput.value = '';
    });

    // Файлы можно бросить в любое место окна: картинка станет обложкой, музыка — треками
    const modal = dash('dashboard-modal');
    const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
    modal.addEventListener('dragover', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        form.classList.add('is-dropping');
    });
    modal.addEventListener('dragleave', e => {
        if (!modal.contains(e.relatedTarget)) form.classList.remove('is-dropping');
    });
    modal.addEventListener('drop', e => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        form.classList.remove('is-dropping');
        if (form.querySelector('.up-layout').inert) return;
        const files = [...e.dataTransfer.files];
        const image = files.find(f => f.type.startsWith('image/'));
        if (image) setCoverFile(image);
        const rest = files.filter(f => !f.type.startsWith('image/'));
        if (rest.length) addAudioFiles(rest);
    });

    Karaoke.onPlayerChange(() => releaseTracks.forEach(renderTrack));

    window.addEventListener('beforeunload', e => { if (releaseDirty) e.preventDefault(); });
})();

window.openDashboard = openDashboard;
