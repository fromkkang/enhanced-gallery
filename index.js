import { getContext, extension_settings } from '../../../extensions.js';
import { getRequestHeaders, saveSettingsDebounced } from '../../../../script.js';
import { MEDIA_REQUEST_TYPE } from '../../../constants.js';
import { Popup } from '../../../popup.js';

let originalImages = [];
let currentImages = [];
let selectedImages = new Set();
let favoriteImages = new Set();
let isSelectMode = false;
let isFloatingMode = false;
let currentPage = 1;
let itemsPerPage = 8;
let currentLightboxIndex = 0;
let currentFolder = null;
let allFoldersCache = null;

// 라이트박스 상태
let lbUiHidden = false;
let lbScale = 1;
let lbTranslateX = 0;
let lbTranslateY = 0;

function safeSaveSettings() {
    if (extension_settings) {
        extension_settings.advGalleryFavs = [...favoriteImages];
        extension_settings.advGalleryItemsPerPage = itemsPerPage;
    }
    localStorage.setItem('advGalleryFavs', JSON.stringify([...favoriteImages]));
    localStorage.setItem('advGalleryItemsPerPage', String(itemsPerPage));
    if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
}

const template = `
<div id="adv-gallery-popup">
    <button id="adv-btn-close" title="닫기"><i class="fa-solid fa-xmark"></i></button>

    <div id="adv-gallery-controls" title="플로팅 모드에서 빈 공간을 드래그하면 창을 옮길 수 있어요 (더블클릭: 위치 초기화)">
        <div id="adv-btn-folder-picker" style="position:relative; font-weight:bold; color:var(--SmartThemeBodyColor); padding:5px 10px; background:rgba(255,255,255,0.05); border-radius:5px; cursor:pointer;">
            <span class="adv-folder-label">🖼 <span id="adv-gallery-folder-name"></span> <span id="adv-gallery-meta" style="color:#999; font-weight:normal; font-size:10px;">(0장, 0MB)</span> <i class="fa-solid fa-chevron-down" style="font-size:9px; opacity:0.6;"></i></span>

            <div id="adv-folder-picker" style="display:none;">
                <input type="text" id="adv-folder-search" placeholder="캐릭터 검색..." onclick="event.stopPropagation()">
                <div id="adv-folder-list"></div>
            </div>
        </div>

        <select class="adv-ctrl-item" id="adv-sort-select" title="정렬">
            <option value="newest">최신순</option>
            <option value="oldest">오래된순</option>
        </select>

        <div class="adv-perpage-wrap" title="화면 표시 장수 (자동 저장)">
            <input type="number" id="adv-grid-custom-input" min="1" max="200" value="8">
            <span class="adv-perpage-suffix">장</span>
        </div>

        <div style="margin-left:auto; display:flex; gap:8px;">
            <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-floating" title="플로팅 모드 (창 크기/위치 조절)"><i class="fa-solid fa-up-right-from-square"></i></button>
            <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-select" title="다중 선택 모드"><i class="fa-solid fa-list-check"></i></button>
        </div>
    </div>

    <div id="adv-selection-actions">
        <button class="adv-ctrl-item" id="adv-btn-sel-all"><i class="fa-solid fa-check-square"></i> 전체선택</button>
        <button class="adv-ctrl-item" id="adv-btn-del-sel"><i class="fa-solid fa-trash"></i> 선택삭제(<span id="adv-sel-count">0</span>)</button>
        <button class="adv-ctrl-item" id="adv-btn-del-unsel" title="즐겨찾기(별) 표시하지 않은 이미지만 전부 삭제합니다"><i class="fa-solid fa-star"></i> 즐겨찾기 제외 삭제</button>
        <button class="adv-ctrl-item" id="adv-btn-save-sel"><i class="fa-solid fa-download"></i> 선택저장</button>
    </div>

    <div id="adv-gallery-container"></div>

    <div id="adv-pagination">
        <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-prev-page"><i class="fa-solid fa-chevron-left"></i></button>
        <input type="number" id="adv-page-input" min="1" value="1">
        <span id="adv-page-total">/ 1</span>
        <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-next-page"><i class="fa-solid fa-chevron-right"></i></button>
    </div>

    <div id="adv-resize-handle" title="드래그해서 창 크기 조절"></div>
</div>

<div id="adv-lightbox">
    <button id="adv-lightbox-fav" class="adv-lb-ui" title="즐겨찾기"><i class="fa-regular fa-star"></i></button>
    <div id="adv-lightbox-counter" class="adv-lb-ui"></div>
    <button class="adv-nav-btn adv-lb-ui" id="adv-nav-left"><i class="fa-solid fa-chevron-left"></i></button>
    <img id="adv-lightbox-img" src="" draggable="false">
    <button class="adv-nav-btn adv-lb-ui" id="adv-nav-right"><i class="fa-solid fa-chevron-right"></i></button>
</div>
`;

function addWandMenuButtons() {
    const initInterval = setInterval(() => {
        const menu = document.getElementById('extensionsMenu');
        if (menu) {
            if (!document.getElementById('adv-gallery-menu-btn')) {
                const btn = document.createElement('div');
                btn.id = 'adv-gallery-menu-btn';
                btn.className = 'list-group-item flex-container flexGap5';
                btn.innerHTML = '<div class="fa-solid fa-images extensionsMenuExtensionButton"></div><span>갤러리</span>';

                btn.addEventListener('click', function () {
                    document.getElementById('adv-gallery-popup').style.display = 'flex';
                    currentFolder = null;
                    loadCharacterFolderImages();
                    document.getElementById('extensionsMenuButton')?.click();
                });
                menu.appendChild(btn);
            }
            clearInterval(initInterval);
        }
    }, 500);
}

async function updateGalleryMeta(images) {
    const metaSpan = document.getElementById('adv-gallery-meta');
    if (!metaSpan) return;

    if (images.length === 0) {
        metaSpan.textContent = '(0장, 0MB)';
        return;
    }

    metaSpan.textContent = `(${images.length}장, 계산 중...)`;

    let totalSize = 0;
    const chunkSize = 20;
    try {
        for (let i = 0; i < images.length; i += chunkSize) {
            const chunk = images.slice(i, i + chunkSize);
            await Promise.all(chunk.map(async (src) => {
                try {
                    const res = await fetch(src, { method: 'HEAD' });
                    const size = res.headers.get('content-length');
                    if (size) totalSize += parseInt(size, 10);
                } catch (e) { /* skip unreadable entries */ }
            }));
        }
        const mb = (totalSize / (1024 * 1024)).toFixed(1);
        metaSpan.textContent = `(${images.length}장, ${mb}MB)`;
    } catch (e) {
        metaSpan.textContent = `(${images.length}장, 용량 계산 실패)`;
    }
}

async function fetchFolderList() {
    if (allFoldersCache) return allFoldersCache;
    try {
        const res = await fetch('/api/images/folders', {
            method: 'POST',
            headers: getRequestHeaders({ omitContentType: true }),
        });
        if (!res.ok) return [];
        allFoldersCache = await res.json();
        return allFoldersCache;
    } catch (e) {
        console.error('폴더 목록 조회 실패:', e);
        return [];
    }
}

async function hideIfEmptyFolder(folder, itemEl) {
    try {
        const res = await fetch('/api/images/list', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                folder: folder,
                sortField: 'date',
                sortOrder: 'desc',
                type: MEDIA_REQUEST_TYPE.IMAGE,
            }),
        });
        if (!res.ok) return;
        const files = await res.json();
        if (files.length === 0) itemEl.remove();
    } catch (e) {
        // 확인 실패 시엔 그냥 보이는 채로 둠
    }
}

function renderFolderList(filtered) {
    const listEl = document.getElementById('adv-folder-list');
    listEl.innerHTML = '';

    const homeItem = document.createElement('div');
    homeItem.className = 'adv-folder-item';
    homeItem.innerHTML = '🏠 현재 캐릭터로';
    homeItem.onclick = () => {
        currentFolder = null;
        document.getElementById('adv-folder-picker').style.display = 'none';
        loadCharacterFolderImages();
    };
    listEl.appendChild(homeItem);

    if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:8px; opacity:0.6; font-size:12px;';
        empty.textContent = '검색 결과 없음';
        listEl.appendChild(empty);
        return;
    }

    filtered.forEach(folder => {
        const item = document.createElement('div');
        item.className = 'adv-folder-item';
        item.textContent = folder;
        item.onclick = () => {
            currentFolder = folder;
            document.getElementById('adv-folder-picker').style.display = 'none';
            loadCharacterFolderImages();
        };
        listEl.appendChild(item);
        hideIfEmptyFolder(folder, item);
    });
}

async function toggleFolderPicker() {
    const picker = document.getElementById('adv-folder-picker');
    const isOpen = picker.style.display === 'block';
    if (isOpen) {
        picker.style.display = 'none';
        return;
    }

    const btnRect = document.getElementById('adv-btn-folder-picker').getBoundingClientRect();
    picker.style.top = `${btnRect.bottom + 6}px`;
    picker.style.left = `${btnRect.left}px`;
    picker.style.display = 'block';

    const listEl = document.getElementById('adv-folder-list');
    listEl.innerHTML = '<div style="padding:8px; opacity:0.6; font-size:12px;">불러오는 중...</div>';

    const folders = await fetchFolderList();
    renderFolderList(folders);

    const searchInput = document.getElementById('adv-folder-search');
    searchInput.value = '';
    searchInput.oninput = (e) => {
        const term = e.target.value.toLowerCase();
        renderFolderList(folders.filter(f => f.toLowerCase().includes(term)));
    };
}

async function loadCharacterFolderImages() {
    const container = document.getElementById('adv-gallery-container');
    const context = getContext();

    let folder = currentFolder;

    if (!folder) {
        if (context.groupId) {
            originalImages = [];
            currentImages = [];
            container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">그룹 채팅에서는 아직 지원되지 않습니다. 🖼 버튼으로 캐릭터를 직접 선택해주세요.</p>';
            updateGalleryMeta(originalImages);
            return;
        }
        folder = context.name2;
    }

    if (!folder) {
        originalImages = [];
        currentImages = [];
        container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">캐릭터를 먼저 선택해주세요.</p>';
        updateGalleryMeta(originalImages);
        return;
    }

    const folderNameEl = document.getElementById('adv-gallery-folder-name');
    if (folderNameEl) folderNameEl.textContent = folder;

    container.innerHTML = '<div class="adv-spinner" style="grid-column:1/-1;"></div>';

    const sortType = document.getElementById('adv-sort-select').value;
    const sortOrder = sortType === 'oldest' ? 'asc' : 'desc';

    try {
        const response = await fetch('/api/images/list', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                folder: folder,
                sortField: 'date',
                sortOrder: sortOrder,
                type: MEDIA_REQUEST_TYPE.IMAGE,
            }),
        });

        if (!response.ok) {
            const errText = await response.text();
            console.error('이미지 목록 조회 실패:', response.status, errText);
            container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">이미지 목록을 불러오지 못했습니다. (콘솔 확인)</p>';
            originalImages = [];
            currentImages = [];
            updateGalleryMeta(originalImages);
            return;
        }

        const files = await response.json();
        originalImages = files.map(file => `user/images/${folder}/${file}`);
        currentImages = [...originalImages];
        updateGalleryMeta(originalImages);

        currentPage = 1;
        selectedImages.clear();
        document.getElementById('adv-sel-count').innerText = '0';

        if (originalImages.length === 0) {
            container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">이 캐릭터 폴더에 이미지가 없습니다.</p>';
            return;
        }

        renderGrid();
    } catch (e) {
        console.error('이미지 목록 조회 에러:', e);
        container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">이미지 목록을 불러오는 중 오류가 발생했습니다.</p>';
    }
}

function computeTileMinSize(n) {
    if (n <= 4) return 180;
    if (n <= 8) return 140;
    if (n <= 20) return 105;
    return Math.max(70, Math.floor(650 / Math.sqrt(n)));
}

function renderGrid() {
    const container = document.getElementById('adv-gallery-container');
    if (!currentImages || currentImages.length === 0) return;

    container.innerHTML = '';
    container.style.setProperty('--tile-min', computeTileMinSize(itemsPerPage) + 'px');

    const totalPages = Math.ceil(currentImages.length / itemsPerPage) || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    document.getElementById('adv-page-input').value = currentPage;
    document.getElementById('adv-page-input').max = totalPages;
    document.getElementById('adv-page-total').textContent = `/ ${totalPages}`;

    const startIdx = (currentPage - 1) * itemsPerPage;
    const pageImages = currentImages.slice(startIdx, startIdx + itemsPerPage);

    pageImages.forEach((src, idx) => {
        const card = document.createElement('div');
        card.className = `adv-img-card ${selectedImages.has(src) ? 'selected' : ''}`;

        const favBtn = document.createElement('button');
        const isFav = favoriteImages.has(src);
        favBtn.className = `adv-btn-fav ${isFav ? 'active' : ''}`;
        favBtn.innerHTML = isFav ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';

        favBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (favoriteImages.has(src)) favoriteImages.delete(src);
            else favoriteImages.add(src);

            safeSaveSettings();

            const nowFav = favoriteImages.has(src);
            favBtn.classList.toggle('active', nowFav);
            favBtn.innerHTML = nowFav ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
        };

        const img = document.createElement('img');
        img.src = src;
        img.onerror = () => {
            originalImages = originalImages.filter(i => i !== src);
            currentImages = currentImages.filter(i => i !== src);
            card.remove();
            updateGalleryMeta(originalImages);
        };

        card.appendChild(favBtn);
        card.appendChild(img);

        card.onclick = () => {
            if (isSelectMode) {
                if (selectedImages.has(src)) {
                    selectedImages.delete(src);
                } else {
                    selectedImages.add(src);
                }
                document.getElementById('adv-sel-count').innerText = selectedImages.size;
                renderGrid();
            } else {
                currentLightboxIndex = startIdx + idx;
                openLightbox();
            }
        };
        container.appendChild(card);
    });
}

// ---------------------------------------------------------------------
// 플로팅 모드: 창 이동 & 크기 조절 (PC + 모바일 터치 지원)
// ---------------------------------------------------------------------
const FLOAT_RECT_STORAGE_KEY = 'advGalleryFloatRect';

function saveFloatingRect(popup) {
    try {
        localStorage.setItem(FLOAT_RECT_STORAGE_KEY, JSON.stringify({
            top: popup.style.top,
            left: popup.style.left,
            width: popup.style.width,
            height: popup.style.height,
        }));
    } catch (e) { /* ignore */ }
}

function restoreFloatingRect(popup) {
    try {
        const raw = localStorage.getItem(FLOAT_RECT_STORAGE_KEY);
        if (raw) {
            const saved = JSON.parse(raw);
            if (saved.width) popup.style.width = saved.width;
            if (saved.height) popup.style.height = saved.height;
            if (saved.left) popup.style.left = saved.left;
            if (saved.top) popup.style.top = saved.top;
            popup.style.right = 'auto';
            popup.style.bottom = 'auto';
            clampGalleryPosition(popup);
            return;
        }
    } catch (e) { /* ignore */ }

    const defaultW = Math.min(Math.round(window.innerWidth * 0.72), 680);
    const defaultH = Math.min(Math.round(window.innerHeight * 0.6), 520);
    popup.style.width = `${defaultW}px`;
    popup.style.height = `${defaultH}px`;
    popup.style.left = `${Math.max(10, Math.round((window.innerWidth - defaultW) / 2))}px`;
    popup.style.top = `${Math.max(10, Math.round((window.innerHeight - defaultH) / 2))}px`;
    popup.style.right = 'auto';
    popup.style.bottom = 'auto';
}

function resetGalleryPosition(popup) {
    popup.style.top = '';
    popup.style.left = '';
    popup.style.right = '';
    popup.style.bottom = '';
    popup.style.width = '';
    popup.style.height = '';
    if (isFloatingMode) {
        try { localStorage.removeItem(FLOAT_RECT_STORAGE_KEY); } catch (e) { /* ignore */ }
        restoreFloatingRect(popup);
    }
}

function clampGalleryPosition(popup) {
    const minVisible = 60;
    const rect = popup.getBoundingClientRect();
    const maxLeft = window.innerWidth - minVisible;
    const maxTop = window.innerHeight - 40;

    let left = Math.min(rect.left, maxLeft);
    let top = Math.min(rect.top, maxTop);
    left = Math.max(left, minVisible - rect.width);
    top = Math.max(top, 0);

    popup.style.left = `${left}px`;
    popup.style.top = `${top}px`;
}

function toggleFloatingMode() {
    const popup = document.getElementById('adv-gallery-popup');
    const btn = document.getElementById('adv-btn-floating');
    isFloatingMode = !isFloatingMode;

    popup.classList.toggle('floating', isFloatingMode);
    btn.classList.toggle('active', isFloatingMode);

    if (isFloatingMode) {
        restoreFloatingRect(popup);
    } else {
        popup.style.top = '';
        popup.style.left = '';
        popup.style.right = '';
        popup.style.bottom = '';
        popup.style.width = '';
        popup.style.height = '';
    }
}

function makeGalleryDraggableAndResizable() {
    const popup = document.getElementById('adv-gallery-popup');
    const handle = document.getElementById('adv-gallery-controls');
    const resizeHandle = document.getElementById('adv-resize-handle');
    if (!popup || !handle || !resizeHandle) return;

    // 1) 헤더 드래그 이동 (PC + 모바일 터치)
    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;

    function startDrag(clientX, clientY, target, isTouch) {
        if (!isFloatingMode) return false;
        if (target.closest('button, input, select, a, #adv-btn-folder-picker')) return false;

        const rect = popup.getBoundingClientRect();
        offsetX = clientX - rect.left;
        offsetY = clientY - rect.top;

        popup.style.left = `${rect.left}px`;
        popup.style.top = `${rect.top}px`;
        popup.style.right = 'auto';
        popup.style.bottom = 'auto';

        isDragging = true;
        if (!isTouch) document.body.style.userSelect = 'none';
        return true;
    }

    function moveDrag(clientX, clientY) {
        if (!isDragging) return;
        const minVisible = 60;
        const maxLeft = window.innerWidth - minVisible;
        const maxTop = window.innerHeight - 40;

        let newLeft = clientX - offsetX;
        let newTop = clientY - offsetY;

        newLeft = Math.min(Math.max(newLeft, minVisible - popup.offsetWidth), maxLeft);
        newTop = Math.min(Math.max(newTop, 0), maxTop);

        popup.style.left = `${newLeft}px`;
        popup.style.top = `${newTop}px`;
    }

    function endDrag() {
        if (!isDragging) return;
        isDragging = false;
        document.body.style.userSelect = '';
        if (isFloatingMode) saveFloatingRect(popup);
    }

    handle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (startDrag(e.clientX, e.clientY, e.target, false)) e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
    document.addEventListener('mouseup', endDrag);

    handle.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        startDrag(t.clientX, t.clientY, e.target, true);
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
        if (!isDragging || e.touches.length !== 1) return;
        const t = e.touches[0];
        moveDrag(t.clientX, t.clientY);
        e.preventDefault();
    }, { passive: false });
    document.addEventListener('touchend', endDrag);

    handle.addEventListener('dblclick', (e) => {
        if (!isFloatingMode) return;
        if (e.target.closest('button, input, select, a, #adv-btn-folder-picker')) return;
        resetGalleryPosition(popup);
    });

    // 2) 우하단 리사이즈 핸들 (플로팅 모드 전용, PC + 모바일 터치)
    let isResizing = false;
    let startW = 0, startH = 0, startX = 0, startY = 0;

    function startResize(clientX, clientY) {
        if (!isFloatingMode) return;
        const rect = popup.getBoundingClientRect();
        startW = rect.width;
        startH = rect.height;
        startX = clientX;
        startY = clientY;
        isResizing = true;
        document.body.style.userSelect = 'none';
    }

    function moveResize(clientX, clientY) {
        if (!isResizing) return;
        const minW = 240;
        const minH = 260;
        const maxW = window.innerWidth - 10;
        const maxH = window.innerHeight - 10;

        const newW = Math.min(Math.max(startW + (clientX - startX), minW), maxW);
        const newH = Math.min(Math.max(startH + (clientY - startY), minH), maxH);

        popup.style.width = `${newW}px`;
        popup.style.height = `${newH}px`;
    }

    function endResize() {
        if (!isResizing) return;
        isResizing = false;
        document.body.style.userSelect = '';
        if (isFloatingMode) saveFloatingRect(popup);
    }

    resizeHandle.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        startResize(e.clientX, e.clientY);
    });
    document.addEventListener('mousemove', (e) => moveResize(e.clientX, e.clientY));
    document.addEventListener('mouseup', endResize);

    resizeHandle.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        e.stopPropagation();
        e.preventDefault();
        const t = e.touches[0];
        startResize(t.clientX, t.clientY);
    }, { passive: false });
    document.addEventListener('touchmove', (e) => {
        if (!isResizing || e.touches.length !== 1) return;
        const t = e.touches[0];
        moveResize(t.clientX, t.clientY);
        e.preventDefault();
    }, { passive: false });
    document.addEventListener('touchend', endResize);

    window.addEventListener('resize', () => {
        if (!isFloatingMode || popup.style.display === 'none') return;
        clampGalleryPosition(popup);
    });
}

// ---------------------------------------------------------------------
// 라이트박스: UI 토글, 좌상단 즐겨찾기, 확대/축소 & 팬(PC+모바일)
// ---------------------------------------------------------------------
function updateLightboxTransform() {
    const img = document.getElementById('adv-lightbox-img');
    if (img) {
        img.style.transform = `translate(${lbTranslateX}px, ${lbTranslateY}px) scale(${lbScale})`;
    }
}

function resetLightboxZoom() {
    lbScale = 1;
    lbTranslateX = 0;
    lbTranslateY = 0;
    updateLightboxTransform();
}

function setLightboxUiHidden(hidden) {
    lbUiHidden = hidden;
    const lightbox = document.getElementById('adv-lightbox');
    if (lightbox) lightbox.classList.toggle('ui-hidden', lbUiHidden);
}

function updateLightboxFavBtn() {
    const favBtn = document.getElementById('adv-lightbox-fav');
    if (!favBtn) return;
    const src = currentImages[currentLightboxIndex];
    const isFav = favoriteImages.has(src);
    favBtn.classList.toggle('active', isFav);
    favBtn.innerHTML = isFav ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
}

function openLightbox() {
    resetLightboxZoom();
    setLightboxUiHidden(false);
    document.getElementById('adv-lightbox-img').src = currentImages[currentLightboxIndex];
    document.getElementById('adv-lightbox-counter').textContent = `${currentLightboxIndex + 1} / ${currentImages.length}`;
    updateLightboxFavBtn();
    document.getElementById('adv-lightbox').style.display = 'flex';
}

function navLightbox(dir) {
    resetLightboxZoom();
    currentLightboxIndex += dir;
    if (currentLightboxIndex < 0) currentLightboxIndex = currentImages.length - 1;
    if (currentLightboxIndex >= currentImages.length) currentLightboxIndex = 0;
    document.getElementById('adv-lightbox-img').src = currentImages[currentLightboxIndex];
    document.getElementById('adv-lightbox-counter').textContent = `${currentLightboxIndex + 1} / ${currentImages.length}`;
    updateLightboxFavBtn();
}

function setupLightboxInteractions() {
    const lightbox = document.getElementById('adv-lightbox');
    const img = document.getElementById('adv-lightbox-img');
    const favBtn = document.getElementById('adv-lightbox-fav');

    // 라이트박스 좌측 상단 즐겨찾기 버튼
    favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const src = currentImages[currentLightboxIndex];
        if (!src) return;

        if (favoriteImages.has(src)) favoriteImages.delete(src);
        else favoriteImages.add(src);

        safeSaveSettings();
        updateLightboxFavBtn();
        renderGrid();
    });

    // PC 마우스 휠 확대/축소
    lightbox.addEventListener('wheel', (e) => {
        if (lightbox.style.display !== 'flex') return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.2 : -0.2;
        lbScale = Math.min(Math.max(lbScale + delta, 1), 5);
        if (lbScale === 1) {
            lbTranslateX = 0;
            lbTranslateY = 0;
        }
        updateLightboxTransform();
    }, { passive: false });

    // PC 마우스 드래그 이동(확대 시) & 클릭(UI 토글)
    let mouseDown = false;
    let mouseMoved = false;
    let mouseStartX = 0, mouseStartY = 0;
    let startTransX = 0, startTransY = 0;

    img.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        mouseDown = true;
        mouseMoved = false;
        mouseStartX = e.clientX;
        mouseStartY = e.clientY;
        startTransX = lbTranslateX;
        startTransY = lbTranslateY;
    });

    document.addEventListener('mousemove', (e) => {
        if (!mouseDown) return;
        const dx = e.clientX - mouseStartX;
        const dy = e.clientY - mouseStartY;
        if (Math.abs(dx) > 5 || Math.abs(dy) > 5) mouseMoved = true;

        if (lbScale > 1) {
            lbTranslateX = startTransX + dx;
            lbTranslateY = startTransY + dy;
            updateLightboxTransform();
        }
    });

    document.addEventListener('mouseup', () => {
        mouseDown = false;
    });

    // 더블클릭(PC): 1배 <-> 2.5배
    img.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (lbScale > 1) resetLightboxZoom();
        else {
            lbScale = 2.5;
            updateLightboxTransform();
        }
    });

    // 이미지 클릭 시 중간 UI(화살표/즐겨찾기/카운터) 토글 (단일 클릭과 더블클릭 구분)
    let clickTimer = null;
    img.addEventListener('click', (e) => {
        e.stopPropagation();
        if (mouseMoved) return;
        if (clickTimer) {
            clearTimeout(clickTimer);
            clickTimer = null;
            return;
        }
        clickTimer = setTimeout(() => {
            clickTimer = null;
            setLightboxUiHidden(!lbUiHidden);
        }, 200);
    });

    // 배경 클릭 시 닫기
    lightbox.addEventListener('click', (e) => {
        if (e.target.id === 'adv-lightbox') {
            lightbox.style.display = 'none';
            resetLightboxZoom();
        }
    });

    // 모바일 핀치 줌 / 확대 드래그 / 스와이프 넘기기 / 더블탭 줌
    let touchStartDist = 0;
    let touchStartScale = 1;
    let touchStartX = 0, touchStartY = 0;
    let touchTransStartX = 0, touchTransStartY = 0;
    let isPinching = false;
    let touchMoved = false;
    let lastTapTime = 0;

    function getTouchDist(t1, t2) {
        return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
    }

    lightbox.addEventListener('touchstart', (e) => {
        if (e.target.closest('.adv-lb-ui')) return;
        touchMoved = false;

        if (e.touches.length === 2) {
            isPinching = true;
            touchStartDist = getTouchDist(e.touches[0], e.touches[1]);
            touchStartScale = lbScale;
        } else if (e.touches.length === 1) {
            isPinching = false;
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
            touchTransStartX = lbTranslateX;
            touchTransStartY = lbTranslateY;
        }
    }, { passive: true });

    lightbox.addEventListener('touchmove', (e) => {
        if (e.target.closest('.adv-lb-ui')) return;

        if (e.touches.length === 2 && isPinching && touchStartDist > 0) {
            e.preventDefault();
            touchMoved = true;
            const dist = getTouchDist(e.touches[0], e.touches[1]);
            lbScale = Math.min(Math.max(touchStartScale * (dist / touchStartDist), 1), 5);
            if (lbScale === 1) {
                lbTranslateX = 0;
                lbTranslateY = 0;
            }
            updateLightboxTransform();
        } else if (e.touches.length === 1 && !isPinching) {
            const dx = e.touches[0].clientX - touchStartX;
            const dy = e.touches[0].clientY - touchStartY;
            if (Math.abs(dx) > 8 || Math.abs(dy) > 8) touchMoved = true;

            if (lbScale > 1) {
                e.preventDefault();
                lbTranslateX = touchTransStartX + dx;
                lbTranslateY = touchTransStartY + dy;
                updateLightboxTransform();
            }
        }
    }, { passive: false });

    lightbox.addEventListener('touchend', (e) => {
        if (e.target.closest('.adv-lb-ui')) return;

        if (isPinching && e.touches.length < 2) {
            isPinching = false;
            return;
        }

        if (e.changedTouches.length === 1 && !isPinching) {
            const dx = e.changedTouches[0].clientX - touchStartX;

            // 확대 안 된 상태에서 좌우 스와이프 -> 이전/다음 사진
            if (lbScale === 1 && Math.abs(dx) > 50) {
                navLightbox(dx < 0 ? 1 : -1);
                return;
            }

            // 탭(이동 거의 없음) -> 더블탭 시 줌 토글, 아니면 mouse click 이벤트로 UI 토글 처리
            if (!touchMoved) {
                const now = Date.now();
                if (now - lastTapTime < 260) {
                    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
                    if (lbScale > 1) resetLightboxZoom();
                    else {
                        lbScale = 2.5;
                        updateLightboxTransform();
                    }
                    lastTapTime = 0;
                } else {
                    lastTapTime = now;
                }
            }
        }
    }, { passive: true });
}

function bindEvents() {
    document.getElementById('adv-btn-folder-picker').addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFolderPicker();
    });

    document.getElementById('adv-btn-close').onclick = () => {
        document.getElementById('adv-gallery-popup').style.display = 'none';
        isSelectMode = false;
        document.getElementById('adv-btn-select').classList.remove('active');
        document.getElementById('adv-selection-actions').style.display = 'none';
    };

    document.getElementById('adv-btn-floating').onclick = () => toggleFloatingMode();

    document.getElementById('adv-sort-select').onchange = () => {
        loadCharacterFolderImages();
    };

    // N장보기 숫자 입력 시 자동 저장
    const perPageInput = document.getElementById('adv-grid-custom-input');
    const applyPerPage = (val) => {
        let value = parseInt(val, 10);
        if (!value || value < 1) value = 1;
        if (value > 200) value = 200;
        itemsPerPage = value;
        perPageInput.value = value;
        safeSaveSettings();
        currentPage = 1;
        renderGrid();
    };
    perPageInput.addEventListener('change', (e) => applyPerPage(e.target.value));
    perPageInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            applyPerPage(e.target.value);
            e.target.blur();
        }
    });

    document.getElementById('adv-btn-prev-page').onclick = () => { if (currentPage > 1) { currentPage--; renderGrid(); } };
    document.getElementById('adv-btn-next-page').onclick = () => { if (currentPage < Math.ceil(currentImages.length / itemsPerPage)) { currentPage++; renderGrid(); } };

    document.getElementById('adv-page-input').addEventListener('change', (e) => {
        const totalPages = Math.ceil(currentImages.length / itemsPerPage) || 1;
        let target = parseInt(e.target.value, 10) || 1;
        target = Math.min(Math.max(target, 1), totalPages);
        currentPage = target;
        renderGrid();
    });

    document.getElementById('adv-btn-select').onclick = (e) => {
        isSelectMode = !isSelectMode;
        e.currentTarget.classList.toggle('active', isSelectMode);
        document.getElementById('adv-selection-actions').style.display = isSelectMode ? 'flex' : 'none';
        selectedImages.clear();
        document.getElementById('adv-sel-count').innerText = '0';
        renderGrid();
    };

    document.getElementById('adv-btn-sel-all').onclick = () => {
        currentImages.forEach(src => selectedImages.add(src));
        document.getElementById('adv-sel-count').innerText = selectedImages.size;
        renderGrid();
    };

    document.getElementById('adv-btn-del-sel').onclick = () => deleteTargetImages(Array.from(selectedImages));

    document.getElementById('adv-btn-del-unsel').onclick = () => {
        const toDelete = currentImages.filter(src => !favoriteImages.has(src));
        deleteTargetImages(toDelete);
    };

    document.getElementById('adv-btn-save-sel').onclick = () => {
        if (selectedImages.size === 0) { toastr.warning('저장할 이미지를 선택해주세요.'); return; }
        selectedImages.forEach(src => {
            const a = document.createElement('a');
            a.href = src;
            a.download = src.split('/').pop();
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        });
    };

    document.getElementById('adv-nav-left').onclick = (e) => { e.stopPropagation(); navLightbox(-1); };
    document.getElementById('adv-nav-right').onclick = (e) => { e.stopPropagation(); navLightbox(1); };

    document.addEventListener('mousedown', (e) => {
        const picker = document.getElementById('adv-folder-picker');
        const pickerBtn = document.getElementById('adv-btn-folder-picker');
        if (picker.style.display === 'block' && !picker.contains(e.target) && !pickerBtn.contains(e.target)) {
            picker.style.display = 'none';
        }
    });

    setupLightboxInteractions();

    document.addEventListener('keydown', (e) => {
        const lightbox = document.getElementById('adv-lightbox');
        const lightboxOpen = lightbox.style.display === 'flex';
        const popupOpen = document.getElementById('adv-gallery-popup').style.display === 'flex';

        if (e.key === 'Escape') {
            if (lightboxOpen) {
                lightbox.style.display = 'none';
                resetLightboxZoom();
            } else if (popupOpen) {
                document.getElementById('adv-btn-close').click();
            }
        } else if (lightboxOpen && e.key === 'ArrowLeft') {
            navLightbox(-1);
        } else if (lightboxOpen && e.key === 'ArrowRight') {
            navLightbox(1);
        }
    });
}

async function deleteTargetImages(targetArray) {
    if (targetArray.length === 0) {
        toastr.warning('삭제 대상 이미지가 없습니다. (모두 즐겨찾기로 보호되어 있을 수 있습니다.)');
        return;
    }

    const confirmed = await Popup.show.confirm(`총 ${targetArray.length}장의 이미지를 서버에서 완전히 삭제합니다. 진행할까요?`, '이미지 삭제');
    if (!confirmed) return;

    const headers = getRequestHeaders();

    let failCount = 0;

    for (let src of targetArray) {
        try {
            const res = await fetch('/api/images/delete', {
                method: 'POST',
                headers: headers,
                body: JSON.stringify({ path: src })
            });
            if (!res.ok) {
                const errText = await res.text();
                console.error('삭제 실패:', src, res.status, errText);
                failCount++;
                continue;
            }
            originalImages = originalImages.filter(img => img !== src);
            currentImages = currentImages.filter(img => img !== src);
        } catch (e) {
            console.error('삭제 요청 에러:', e);
            failCount++;
        }
    }

    selectedImages.clear();
    document.getElementById('adv-sel-count').innerText = '0';

    const totalPages = Math.ceil(currentImages.length / itemsPerPage) || 1;
    if (currentPage > totalPages) currentPage = totalPages;

    renderGrid();
    updateGalleryMeta(originalImages);

    if (failCount > 0) {
        toastr.error(`${targetArray.length - failCount}장 삭제 완료, ${failCount}장은 실패했습니다. (콘솔 확인)`);
    } else {
        toastr.success('삭제 완료! 채팅창의 엑박을 치우려면 메시지를 새로고침/수정해야 합니다.');
    }
}

jQuery(function () {
    let loadedFavs = [];
    if (extension_settings && extension_settings.advGalleryFavs) {
        loadedFavs = extension_settings.advGalleryFavs;
    } else {
        loadedFavs = JSON.parse(localStorage.getItem('advGalleryFavs')) || [];
    }
    favoriteImages = new Set(loadedFavs);

    // 저장된 N장보기 기본값 불러오기 (없으면 8)
    let savedPerPage = 8;
    if (extension_settings && extension_settings.advGalleryItemsPerPage) {
        savedPerPage = parseInt(extension_settings.advGalleryItemsPerPage, 10);
    } else {
        const localPerPage = parseInt(localStorage.getItem('advGalleryItemsPerPage'), 10);
        if (!isNaN(localPerPage)) savedPerPage = localPerPage;
    }
    if (savedPerPage >= 1 && savedPerPage <= 200) itemsPerPage = savedPerPage;

    document.body.insertAdjacentHTML('beforeend', template);
    document.body.appendChild(document.getElementById('adv-folder-picker'));

    const perPageInput = document.getElementById('adv-grid-custom-input');
    if (perPageInput) perPageInput.value = itemsPerPage;

    addWandMenuButtons();
    bindEvents();
    makeGalleryDraggableAndResizable();
});
