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
let floatingStartIndex = 0;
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

    <div id="adv-gallery-controls">
        <div id="adv-btn-folder-picker">
            <span class="adv-folder-label">🖼 <span id="adv-gallery-folder-name"></span> <span id="adv-gallery-meta" style="color:#999; font-weight:normal; font-size:10px;">(0장, 0MB)</span> <i class="fa-solid fa-chevron-down" style="font-size:9px; opacity:0.6;"></i></span>

            <div id="adv-folder-picker" style="display:none;">
                <input type="text" id="adv-folder-search" placeholder="캐릭터 검색..." onclick="event.stopPropagation()">
                <div id="adv-folder-list"></div>
            </div>
        </div>

        <select class="adv-ctrl-item" id="adv-sort-select" title="정렬 및 필터">
            <option value="newest">최신순</option>
            <option value="oldest">오래된순</option>
            <option value="favorites">즐겨찾기만</option>
        </select>

        <div class="adv-perpage-wrap" title="화면 표시 장수 (자동 저장)">
            <input type="number" id="adv-grid-custom-input" min="1" max="200" value="8">
            <span class="adv-perpage-suffix">장</span>
        </div>

        <div style="margin-left:auto; display:flex; gap:6px; align-items:center;">
            <button class="adv-ctrl-item adv-text-btn" id="adv-btn-floating" title="채팅 위에 최신 이미지 1장만 작게 띄워놓는 플로팅 모드">🖼 플로팅</button>
            <button class="adv-ctrl-item adv-text-btn" id="adv-btn-select" title="다중 선택 모드"><i class="fa-solid fa-list-check"></i> 선택</button>
        </div>
    </div>

    <div id="adv-selection-actions">
        <button class="adv-ctrl-item" id="adv-btn-sel-all"><i class="fa-solid fa-check-square"></i> 전체선택 <i class="fa-solid fa-chevron-down" style="font-size:10px; margin-left:2px;"></i></button>
        <button class="adv-ctrl-item" id="adv-btn-del-sel"><i class="fa-solid fa-trash"></i> 선택삭제(<span id="adv-sel-count">0</span>)</button>
        <button class="adv-ctrl-item" id="adv-btn-save-sel"><i class="fa-solid fa-download"></i> 선택저장</button>
    </div>

    <div id="adv-gallery-container"></div>

    <!-- 플로팅 모드 전용 뷰 (이미지 1장 + 최소한의 조작부) -->
    <div id="adv-floating-view">
        <div id="adv-floating-drag-bar" title="드래그해서 창 이동"></div>
        <div id="adv-floating-grid"></div>
    </div>

    <div id="adv-pagination">
        <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-prev-page"><i class="fa-solid fa-chevron-left"></i></button>
        <input type="number" id="adv-page-input" min="1" value="1">
        <span id="adv-page-total">/ 1</span>
        <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-next-page"><i class="fa-solid fa-chevron-right"></i></button>
    </div>

    <div id="adv-resize-handle" title="드래그해서 창 크기 조절"></div>
</div>

<!-- 전체선택 세부 메뉴 팝오버 -->
<div id="adv-select-menu" class="adv-popover-menu" style="display:none;">
    <button class="adv-popover-item" data-sel-mode="page">현재 화면만</button>
    <button class="adv-popover-item" data-sel-mode="all">채팅 내 모든 이미지</button>
    <button class="adv-popover-item" data-sel-mode="favs">즐겨찾기 전체</button>
    <button class="adv-popover-item" data-sel-mode="unfavs">즐겨찾기 제외 전체</button>
</div>

<div id="adv-lightbox">
    <div id="adv-lightbox-counter" class="adv-lb-ui"></div>
    <button class="adv-nav-btn adv-lb-ui" id="adv-nav-left"><i class="fa-solid fa-chevron-left"></i></button>

    <div id="adv-lightbox-stage">
        <div id="adv-lightbox-actions" class="adv-lb-ui">
            <button id="adv-lightbox-fav" class="adv-lb-action-btn" title="즐겨찾기"><i class="fa-regular fa-star"></i></button>
            <button id="adv-lightbox-save" class="adv-lb-action-btn" title="저장하기"><i class="fa-solid fa-download"></i></button>
            <button id="adv-lightbox-del" class="adv-lb-action-btn adv-lb-del" title="삭제하기"><i class="fa-solid fa-trash"></i></button>
        </div>
        <img id="adv-lightbox-img" src="" draggable="false">
    </div>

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
                    exitFloatingMode();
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

function getActiveFolderName() {
    if (currentFolder) return currentFolder;
    const context = getContext();
    if (context.groupId) return null;
    return context.name2 || null;
}

function applySortAndFilter() {
    const sortType = document.getElementById('adv-sort-select').value;
    if (sortType === 'favorites') {
        currentImages = originalImages.filter(src => favoriteImages.has(src));
    } else {
        currentImages = [...originalImages];
    }
    currentPage = 1;
    floatingStartIndex = 0;
    selectedImages.clear();
    document.getElementById('adv-sel-count').innerText = '0';

    if (isFloatingMode) {
        renderFloatingView();
    } else {
        renderGrid();
    }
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
        updateGalleryMeta(originalImages);

        if (originalImages.length === 0) {
            currentImages = [];
            container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">이 캐릭터 폴더에 이미지가 없습니다.</p>';
            return;
        }

        applySortAndFilter();
    } catch (e) {
        console.error('이미지 목록 조회 에러:', e);
        container.innerHTML = '<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">이미지 목록을 불러오는 중 오류가 발생했습니다.</p>';
    }
}

// 플로팅 모드 전용: 서버에서 최신 이미지 목록만 조용히 새로고침
async function refreshImagesQuietly() {
    const folder = getActiveFolderName();
    if (!folder) return false;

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
        if (!response.ok) return false;
        const files = await response.json();
        const newList = files.map(file => `user/images/${folder}/${file}`);

        const prevFirst = originalImages[0];
        const prevLen = originalImages.length;

        originalImages = newList;
        if (sortType === 'favorites') {
            currentImages = originalImages.filter(src => favoriteImages.has(src));
        } else {
            currentImages = [...originalImages];
        }
        updateGalleryMeta(originalImages);

        // 새 이미지가 생겼는지 여부 반환
        return newList.length !== prevLen || newList[0] !== prevFirst;
    } catch (e) {
        console.error('이미지 새로고침 에러:', e);
        return false;
    }
}

// N장보기에 맞춰 컬럼 수 및 카드 크기 자동 조절
function getResponsiveColumns(n, containerWidth) {
    if (n === 1) return 1;
    if (n === 2) return containerWidth < 420 ? 1 : 2;
    if (n === 3) return containerWidth < 420 ? 1 : 3;
    if (n === 4) return 2;
    if (n <= 6) return containerWidth < 500 ? 2 : 3;
    if (n <= 8) return containerWidth < 500 ? 2 : 4;
    if (n <= 12) return containerWidth < 500 ? 3 : 4;
    if (n <= 20) return containerWidth < 500 ? 3 : 5;
    return containerWidth < 500 ? 4 : Math.min(8, Math.ceil(Math.sqrt(n)));
}

function renderGrid() {
    const container = document.getElementById('adv-gallery-container');
    if (!currentImages || currentImages.length === 0) {
        const sortType = document.getElementById('adv-sort-select').value;
        const msg = sortType === 'favorites'
            ? '즐겨찾기한 이미지가 없습니다.'
            : '표시할 이미지가 없습니다.';
        container.innerHTML = `<p style="text-align:center; padding-top:40px; color:#aaa; grid-column:1/-1;">${msg}</p>`;
        document.getElementById('adv-page-input').value = 1;
        document.getElementById('adv-page-total').textContent = '/ 1';
        return;
    }

    container.innerHTML = '';

    const totalPages = Math.ceil(currentImages.length / itemsPerPage) || 1;
    if (currentPage > totalPages) currentPage = totalPages;
    document.getElementById('adv-page-input').value = currentPage;
    document.getElementById('adv-page-input').max = totalPages;
    document.getElementById('adv-page-total').textContent = `/ ${totalPages}`;

    const startIdx = (currentPage - 1) * itemsPerPage;
    const pageImages = currentImages.slice(startIdx, startIdx + itemsPerPage);

    const cols = getResponsiveColumns(itemsPerPage, container.clientWidth || window.innerWidth);
    container.classList.toggle('single-view', itemsPerPage === 1);
    container.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;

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

            if (document.getElementById('adv-sort-select').value === 'favorites') {
                applySortAndFilter();
                return;
            }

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
// 플로팅 모드 (1장 고정)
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

    const defaultW = Math.min(Math.round(window.innerWidth * 0.45), 260);
    const defaultH = Math.min(Math.round(window.innerHeight * 0.35), 280);
    popup.style.width = `${Math.max(160, defaultW)}px`;
    popup.style.height = `${Math.max(160, defaultH)}px`;
    popup.style.left = `${Math.max(10, Math.round((window.innerWidth - Math.max(160, defaultW)) / 2))}px`;
    popup.style.top = `40px`;
    popup.style.right = 'auto';
    popup.style.bottom = 'auto';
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

function renderFloatingView() {
    const grid = document.getElementById('adv-floating-grid');
    if (!grid) return;
    grid.innerHTML = '';

    if (!currentImages || currentImages.length === 0) {
        grid.innerHTML = '<div class="adv-float-empty">표시할 이미지가 없습니다.</div>';
        return;
    }

    const total = currentImages.length;
    if (floatingStartIndex < 0) floatingStartIndex = 0;
    if (floatingStartIndex >= total) floatingStartIndex = 0;

    const imgIndex = floatingStartIndex;
    const src = currentImages[imgIndex];

    grid.style.gridTemplateColumns = '1fr';

    const cell = document.createElement('div');
    cell.className = 'adv-float-cell';

    const img = document.createElement('img');
    img.src = src;
    img.draggable = false;
    cell.appendChild(img);

    // 이미지 좌측/중앙/우측 클릭 영역 처리
    cell.addEventListener('click', async (e) => {
        e.stopPropagation();
        const rect = cell.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width;

        if (relX < 0.28) {
            // 좌측: 이전 이미지
            floatingStartIndex = (floatingStartIndex - 1 + currentImages.length) % currentImages.length;
            renderFloatingView();
        } else if (relX > 0.72) {
            // 우측: 서버에서 새 이미지 확인 후 있으면 최신 이미지(0번)로 이동, 없으면 다음 이미지
            const hasNew = await refreshImagesQuietly();
            if (hasNew && currentImages.length > 0) {
                floatingStartIndex = 0;
            } else if (currentImages.length > 0) {
                floatingStartIndex = (floatingStartIndex + 1) % currentImages.length;
            }
            renderFloatingView();
        } else {
            // 중앙: 크게보기
            currentLightboxIndex = imgIndex;
            openLightbox();
        }
    });

    grid.appendChild(cell);
}

function enterFloatingMode() {
    floatingStartIndex = 0;
    isFloatingMode = true;

    isSelectMode = false;
    document.getElementById('adv-btn-select').classList.remove('active');
    document.getElementById('adv-selection-actions').style.display = 'none';

    const popup = document.getElementById('adv-gallery-popup');
    popup.classList.add('floating');
    restoreFloatingRect(popup);
    renderFloatingView();
}

function exitFloatingMode() {
    if (!isFloatingMode) return;
    isFloatingMode = false;
    const popup = document.getElementById('adv-gallery-popup');
    popup.classList.remove('floating');
    popup.style.top = '';
    popup.style.left = '';
    popup.style.right = '';
    popup.style.bottom = '';
    popup.style.width = '';
    popup.style.height = '';
}

function makeGalleryDraggableAndResizable() {
    const popup = document.getElementById('adv-gallery-popup');
    const dragBar = document.getElementById('adv-floating-drag-bar');
    const resizeHandle = document.getElementById('adv-resize-handle');
    if (!popup || !dragBar || !resizeHandle) return;

    let isDragging = false;
    let offsetX = 0, offsetY = 0;

    function startDrag(clientX, clientY, isTouch) {
        if (!isFloatingMode) return false;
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
        let newLeft = Math.min(Math.max(clientX - offsetX, minVisible - popup.offsetWidth), maxLeft);
        let newTop = Math.min(Math.max(clientY - offsetY, 0), maxTop);
        popup.style.left = `${newLeft}px`;
        popup.style.top = `${newTop}px`;
    }

    function endDrag() {
        if (!isDragging) return;
        isDragging = false;
        document.body.style.userSelect = '';
        if (isFloatingMode) saveFloatingRect(popup);
    }

    dragBar.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (startDrag(e.clientX, e.clientY, false)) e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
    document.addEventListener('mouseup', endDrag);

    dragBar.addEventListener('touchstart', (e) => {
        if (e.touches.length !== 1) return;
        const t = e.touches[0];
        startDrag(t.clientX, t.clientY, true);
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
        if (!isDragging || e.touches.length !== 1) return;
        const t = e.touches[0];
        moveDrag(t.clientX, t.clientY);
        e.preventDefault();
    }, { passive: false });
    document.addEventListener('touchend', endDrag);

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
        const newW = Math.min(Math.max(startW + (clientX - startX), 150), window.innerWidth - 10);
        const newH = Math.min(Math.max(startH + (clientY - startY), 140), window.innerHeight - 10);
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
        if (!isFloatingMode) {
            if (document.getElementById('adv-gallery-popup').style.display === 'flex') {
                renderGrid();
            }
            return;
        }
        if (popup.style.display !== 'none') clampGalleryPosition(popup);
    });
}

// ---------------------------------------------------------------------
// 라이트박스: UI 토글, 이미지 테두리 바깥 윗줄(즐겨찾기/저장/삭제), 줌/팬
// ---------------------------------------------------------------------
function updateLightboxTransform() {
    const stage = document.getElementById('adv-lightbox-stage');
    if (stage) {
        stage.style.transform = `translate(${lbTranslateX}px, ${lbTranslateY}px) scale(${lbScale})`;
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
    if (!currentImages || currentImages.length === 0) return;
    resetLightboxZoom();
    setLightboxUiHidden(false);
    document.getElementById('adv-lightbox-img').src = currentImages[currentLightboxIndex];
    document.getElementById('adv-lightbox-counter').textContent = `${currentLightboxIndex + 1} / ${currentImages.length}`;
    updateLightboxFavBtn();
    document.getElementById('adv-lightbox').style.display = 'flex';
}

function navLightbox(dir) {
    if (!currentImages || currentImages.length === 0) return;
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
    const saveBtn = document.getElementById('adv-lightbox-save');
    const delBtn = document.getElementById('adv-lightbox-del');

    favBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const src = currentImages[currentLightboxIndex];
        if (!src) return;

        if (favoriteImages.has(src)) favoriteImages.delete(src);
        else favoriteImages.add(src);

        safeSaveSettings();
        updateLightboxFavBtn();

        if (document.getElementById('adv-sort-select').value === 'favorites') {
            applySortAndFilter();
            if (currentImages.length === 0) {
                lightbox.style.display = 'none';
                return;
            }
            if (currentLightboxIndex >= currentImages.length) currentLightboxIndex = currentImages.length - 1;
            document.getElementById('adv-lightbox-img').src = currentImages[currentLightboxIndex];
            document.getElementById('adv-lightbox-counter').textContent = `${currentLightboxIndex + 1} / ${currentImages.length}`;
            updateLightboxFavBtn();
        } else if (isFloatingMode) {
            renderFloatingView();
        } else {
            renderGrid();
        }
    });

    saveBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const src = currentImages[currentLightboxIndex];
        if (!src) return;
        const a = document.createElement('a');
        a.href = src;
        a.download = src.split('/').pop();
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
    });

    delBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const src = currentImages[currentLightboxIndex];
        if (!src) return;
        const deleted = await deleteTargetImages([src]);
        if (deleted) {
            if (currentImages.length === 0) {
                lightbox.style.display = 'none';
            } else {
                if (currentLightboxIndex >= currentImages.length) currentLightboxIndex = currentImages.length - 1;
                document.getElementById('adv-lightbox-img').src = currentImages[currentLightboxIndex];
                document.getElementById('adv-lightbox-counter').textContent = `${currentLightboxIndex + 1} / ${currentImages.length}`;
                updateLightboxFavBtn();
            }
        }
    });

    lightbox.addEventListener('wheel', (e) => {
        if (lightbox.style.display !== 'flex') return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.2 : -0.2;
        lbScale = Math.min(Math.max(lbScale + delta, 1), 5);
        if (lbScale === 1) { lbTranslateX = 0; lbTranslateY = 0; }
        updateLightboxTransform();
    }, { passive: false });

    let mouseDown = false, mouseMoved = false;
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

    document.addEventListener('mouseup', () => { mouseDown = false; });

    img.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        if (lbScale > 1) resetLightboxZoom();
        else { lbScale = 2.5; updateLightboxTransform(); }
    });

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

    lightbox.addEventListener('click', (e) => {
        if (e.target.id === 'adv-lightbox') {
            lightbox.style.display = 'none';
            resetLightboxZoom();
        }
    });

    let touchStartDist = 0, touchStartScale = 1;
    let touchStartX = 0, touchStartY = 0;
    let touchTransStartX = 0, touchTransStartY = 0;
    let isPinching = false, touchMoved = false;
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
            if (lbScale === 1) { lbTranslateX = 0; lbTranslateY = 0; }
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
            if (lbScale === 1 && Math.abs(dx) > 50) {
                navLightbox(dx < 0 ? 1 : -1);
                return;
            }
            if (!touchMoved) {
                const now = Date.now();
                if (now - lastTapTime < 260) {
                    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
                    if (lbScale > 1) resetLightboxZoom();
                    else { lbScale = 2.5; updateLightboxTransform(); }
                    lastTapTime = 0;
                } else {
                    lastTapTime = now;
                }
            }
        }
    }, { passive: true });
}

function positionPopoverNearButton(popover, btn) {
    const rect = btn.getBoundingClientRect();
    popover.style.display = 'flex';
    const popW = popover.offsetWidth || 160;
    let left = rect.left;
    if (left + popW > window.innerWidth - 8) left = window.innerWidth - popW - 8;
    if (left < 8) left = 8;
    popover.style.left = `${left}px`;
    popover.style.top = `${rect.bottom + 6}px`;
}

function bindEvents() {
    const selectMenu = document.getElementById('adv-select-menu');

    document.getElementById('adv-btn-folder-picker').addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFolderPicker();
    });

    document.getElementById('adv-btn-close').onclick = () => {
        document.getElementById('adv-gallery-popup').style.display = 'none';
        selectMenu.style.display = 'none';
        isSelectMode = false;
        document.getElementById('adv-btn-select').classList.remove('active');
        document.getElementById('adv-selection-actions').style.display = 'none';
    };

    // 플로팅 버튼 클릭 -> 바로 1장 플로팅 모드로 진입
    document.getElementById('adv-btn-floating').addEventListener('click', (e) => {
        e.stopPropagation();
        selectMenu.style.display = 'none';
        enterFloatingMode();
    });

    document.getElementById('adv-sort-select').onchange = (e) => {
        if (e.target.value === 'favorites') {
            applySortAndFilter();
        } else {
            loadCharacterFolderImages();
        }
    };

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
        selectMenu.style.display = 'none';
        selectedImages.clear();
        document.getElementById('adv-sel-count').innerText = '0';
        renderGrid();
    };

    document.getElementById('adv-btn-sel-all').addEventListener('click', (e) => {
        e.stopPropagation();
        if (selectMenu.style.display === 'flex') {
            selectMenu.style.display = 'none';
        } else {
            positionPopoverNearButton(selectMenu, e.currentTarget);
        }
    });

    selectMenu.querySelectorAll('[data-sel-mode]').forEach(item => {
        item.addEventListener('click', () => {
            const mode = item.dataset.selMode;
            selectMenu.style.display = 'none';
            selectedImages.clear();

            if (mode === 'page') {
                const startIdx = (currentPage - 1) * itemsPerPage;
                currentImages.slice(startIdx, startIdx + itemsPerPage).forEach(src => selectedImages.add(src));
            } else if (mode === 'all') {
                currentImages.forEach(src => selectedImages.add(src));
            } else if (mode === 'favs') {
                currentImages.filter(src => favoriteImages.has(src)).forEach(src => selectedImages.add(src));
            } else if (mode === 'unfavs') {
                currentImages.filter(src => !favoriteImages.has(src)).forEach(src => selectedImages.add(src));
            }

            document.getElementById('adv-sel-count').innerText = selectedImages.size;
            renderGrid();
        });
    });

    document.getElementById('adv-btn-del-sel').onclick = () => deleteTargetImages(Array.from(selectedImages));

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
        if (selectMenu.style.display === 'flex' && !selectMenu.contains(e.target) && !e.target.closest('#adv-btn-sel-all')) {
            selectMenu.style.display = 'none';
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
        toastr.warning('삭제 대상 이미지가 없습니다.');
        return false;
    }

    const favCount = targetArray.filter(src => favoriteImages.has(src)).length;
    const favLine = favCount > 0 ? `<div style="margin-top:8px; color:#ffd54f; font-weight:bold;">즐겨찾기 된 이미지 ${favCount}장이 포함되어있습니다</div>` : '';
    const message = `총 ${targetArray.length}장의 이미지를 서버에서 완전히 삭제합니다.${favLine}`;

    const confirmed = await Popup.show.confirm(message, '', {
        okButton: '삭제',
        cancelButton: '취소',
    });
    if (!confirmed) return false;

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
            favoriteImages.delete(src);
        } catch (e) {
            console.error('삭제 요청 에러:', e);
            failCount++;
        }
    }

    safeSaveSettings();
    selectedImages.clear();
    document.getElementById('adv-sel-count').innerText = '0';

    const totalPages = Math.ceil(currentImages.length / itemsPerPage) || 1;
    if (currentPage > totalPages) currentPage = totalPages;

    if (isFloatingMode) {
        renderFloatingView();
    } else {
        renderGrid();
    }
    updateGalleryMeta(originalImages);

    if (failCount > 0) {
        toastr.error(`${targetArray.length - failCount}장 삭제 완료, ${failCount}장은 실패했습니다. (콘솔 확인)`);
    } else {
        toastr.success('삭제 완료! 채팅창의 엑박을 치우려면 메시지를 새로고침/수정해야 합니다.');
    }
    return failCount < targetArray.length;
}

jQuery(function () {
    let loadedFavs = [];
    if (extension_settings && extension_settings.advGalleryFavs) {
        loadedFavs = extension_settings.advGalleryFavs;
    } else {
        loadedFavs = JSON.parse(localStorage.getItem('advGalleryFavs')) || [];
    }
    favoriteImages = new Set(loadedFavs);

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
