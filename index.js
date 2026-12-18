import { getContext, extension_settings } from '../../../extensions.js';
import { getRequestHeaders, saveSettingsDebounced } from '../../../../script.js';
import { MEDIA_REQUEST_TYPE } from '../../../constants.js';
import { Popup } from '../../../popup.js';

let originalImages = [];
let currentImages = [];
let selectedImages = new Set();
let favoriteImages = new Set();
let isSelectMode = false;
let isSettingsOpen = false;
let isFloatingMode = false;
let isFloatingPinned = false;
let isFloatingMinimized = false;
let floatingPreMinimizeRect = null;
let floatingStartIndex = 0;
let unpinOverlayTimer = null;
let savedPinnedFloatingState = null; // 갤러리 잠시 열었다 닫을 때 복원용
let currentPage = 1;
let currentLightboxIndex = 0;
let currentFolder = null;
let allFoldersCache = null;

// 기본 커스텀 설정값
const DEFAULT_SETTINGS = {
    theme: 'dark',                    // 'dark' | 'light'
    layout: 'paged',                  // 'paged' | 'scroll'
    itemsPerPage: 8,                  // 1 ~ 200 (기본 8장)
    aspectMode: 'square',             // 'square' | 'original'
    btnOpacity: 0.45,                 // 0.15 ~ 1.0
    floatingPinEnabled: true,         // true | false
    floatingUnlockMethod: 'dblclick', // 'dblclick' (기본) | 'button'
    floatingShape: 'rounded',         // 'rounded' | 'square' | 'polaroid' | 'circle' | 'film'
    floatingNavEnabled: false,        // 좌우 클릭 이전/이후 이미지 보기 (기본 OFF)
    floatingZoomEnabled: false,       // 중앙 클릭 확대하기 (기본 OFF)
    protectFavorites: false,          // true | false
};

let settings = { ...DEFAULT_SETTINGS };

// 라이트박스 상태
let lbUiHidden = false;
let lbScale = 1;
let lbTranslateX = 0;
let lbTranslateY = 0;

function safeSaveSettings() {
    if (extension_settings) {
        extension_settings.advGalleryFavs = [...favoriteImages];
        extension_settings.advGallerySettings = { ...settings };
        extension_settings.advGalleryItemsPerPage = settings.itemsPerPage;
    }
    localStorage.setItem('advGalleryFavs', JSON.stringify([...favoriteImages]));
    localStorage.setItem('advGallerySettings', JSON.stringify(settings));
    localStorage.setItem('advGalleryItemsPerPage', String(settings.itemsPerPage));
    if (typeof saveSettingsDebounced === 'function') saveSettingsDebounced();
}

function updateFloatingPinVisibility() {
    const popup = document.getElementById('adv-gallery-popup');
    const pinBtn = document.getElementById('adv-floating-pin');
    if (!popup || !pinBtn) return;

    popup.classList.toggle('unlock-button', settings.floatingUnlockMethod === 'button');
    popup.classList.toggle('unlock-dblclick', settings.floatingUnlockMethod !== 'button');

    if (!settings.floatingPinEnabled) {
        pinBtn.style.display = 'none';
        return;
    }

    if (isFloatingPinned) {
        pinBtn.style.display = (settings.floatingUnlockMethod === 'button') ? 'flex' : 'none';
    } else {
        pinBtn.style.display = 'flex';
    }
}

function applyVisualSettings() {
    const popup = document.getElementById('adv-gallery-popup');
    const lightbox = document.getElementById('adv-lightbox');
    if (!popup) return;

    // 1. 다크/라이트 모드
    popup.classList.toggle('theme-light', settings.theme === 'light');

    // 2. 레이아웃 (페이지 넘김 vs 스크롤 보기)
    const isScroll = settings.layout === 'scroll';
    popup.classList.toggle('layout-scroll', isScroll);

    // 3. 이미지 비율 (정사각형 vs 원본)
    popup.classList.toggle('aspect-original', settings.aspectMode === 'original');

    // 4. 동그란 버튼 투명도
    popup.style.setProperty('--adv-btn-opacity', String(settings.btnOpacity));
    if (lightbox) lightbox.style.setProperty('--adv-btn-opacity', String(settings.btnOpacity));

    // 5. 플로팅 고정핀 버튼 & 해제 방식
    if (!settings.floatingPinEnabled && isFloatingPinned) {
        setFloatingPinned(false);
    }
    updateFloatingPinVisibility();

    // 6. 플로팅 창 모양
    popup.classList.remove('shape-rounded', 'shape-square', 'shape-polaroid', 'shape-circle', 'shape-film');
    popup.classList.add(`shape-${settings.floatingShape || 'rounded'}`);

    // 7. 설정 화면 내 UI 동기화
    const perPageRow = document.getElementById('adv-set-row-perpage');
    if (perPageRow) {
        perPageRow.style.display = isScroll ? 'none' : 'flex';
    }
    const unlockRow = document.getElementById('adv-set-row-unlock-method');
    if (unlockRow) {
        unlockRow.style.display = settings.floatingPinEnabled ? 'flex' : 'none';
    }
}

function setSettingsOpen(open) {
    isSettingsOpen = open;
    const popup = document.getElementById('adv-gallery-popup');
    const btn = document.getElementById('adv-btn-settings');
    if (!popup) return;

    if (open) {
        isSelectMode = false;
        document.getElementById('adv-btn-select')?.classList.remove('active');
        document.getElementById('adv-selection-actions').style.display = 'none';
        document.getElementById('adv-select-menu').style.display = 'none';
        document.getElementById('adv-folder-picker').style.display = 'none';
        syncSettingsInputs();
    }

    popup.classList.toggle('settings-open', open);
    if (btn) btn.classList.toggle('active', open);
}

function setFloatingPinned(pinned) {
    isFloatingPinned = pinned;
    const popup = document.getElementById('adv-gallery-popup');
    const pinBtn = document.getElementById('adv-floating-pin');
    const unpinOverlay = document.getElementById('adv-floating-unpin-overlay');

    if (popup) popup.classList.toggle('pinned', pinned);
    if (pinBtn) pinBtn.classList.toggle('active', pinned);
    updateFloatingPinVisibility();

    if (unpinOverlay) {
        unpinOverlay.classList.remove('show');
    }
    if (unpinOverlayTimer) {
        clearTimeout(unpinOverlayTimer);
        unpinOverlayTimer = null;
    }
}

function setFloatingMinimized(minimized) {
    const popup = document.getElementById('adv-gallery-popup');
    const minBtn = document.getElementById('adv-floating-minimize');
    if (!popup || !minBtn) return;

    if (minimized === isFloatingMinimized) return;
    isFloatingMinimized = minimized;

    if (minimized) {
        const rect = popup.getBoundingClientRect();
        floatingPreMinimizeRect = {
            top: popup.style.top || `${rect.top}px`,
            left: popup.style.left || `${rect.left}px`,
            width: popup.style.width || `${rect.width}px`,
            height: popup.style.height || `${rect.height}px`,
        };
        popup.classList.add('minimized');
        popup.style.width = '84px';
        popup.style.height = '84px';
        minBtn.classList.add('active');
        minBtn.title = '원래 크기로 복원';
        minBtn.innerHTML = '<i class="fa-solid fa-up-right-and-down-left-from-center"></i>';
        clampGalleryPosition(popup);
    } else {
        popup.classList.remove('minimized');
        if (floatingPreMinimizeRect) {
            popup.style.top = floatingPreMinimizeRect.top;
            popup.style.left = floatingPreMinimizeRect.left;
            popup.style.width = floatingPreMinimizeRect.width;
            popup.style.height = floatingPreMinimizeRect.height;
            floatingPreMinimizeRect = null;
        }
        minBtn.classList.remove('active');
        minBtn.title = '잠시 작게 줄이기';
        minBtn.innerHTML = '<i class="fa-solid fa-minus"></i>';
        clampGalleryPosition(popup);
    }
}

function showUnpinOverlayTemporarily() {
    if (!isFloatingPinned || settings.floatingUnlockMethod === 'button') return;
    const unpinOverlay = document.getElementById('adv-floating-unpin-overlay');
    if (!unpinOverlay) return;

    unpinOverlay.classList.add('show');
    if (unpinOverlayTimer) clearTimeout(unpinOverlayTimer);
    unpinOverlayTimer = setTimeout(() => {
        unpinOverlay.classList.remove('show');
        unpinOverlayTimer = null;
    }, 3000);
}

function restoreSavedPinnedFloating() {
    if (!savedPinnedFloatingState) return false;
    const state = savedPinnedFloatingState;
    savedPinnedFloatingState = null;

    currentImages = state.currentImages;
    originalImages = state.originalImages;
    currentFolder = state.currentFolder;
    floatingStartIndex = state.floatingStartIndex;

    const popup = document.getElementById('adv-gallery-popup');
    isFloatingMode = true;
    setSettingsOpen(false);
    setFloatingMinimized(false);
    popup.classList.add('floating');
    popup.style.top = state.top;
    popup.style.left = state.left;
    popup.style.width = state.width;
    popup.style.height = state.height;
    popup.style.right = 'auto';
    popup.style.bottom = 'auto';
    popup.style.display = 'flex';

    applyVisualSettings();
    setFloatingPinned(true);
    renderFloatingView();
    return true;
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

        <div style="margin-left:auto; display:flex; gap:6px; align-items:center;">
            <button class="adv-ctrl-item adv-text-btn" id="adv-btn-select" title="다중 선택 모드"><i class="fa-solid fa-list-check"></i> 선택</button>
            <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-settings" title="갤러리 설정"><i class="fa-solid fa-gear"></i></button>
        </div>
    </div>

    <div id="adv-selection-actions">
        <button class="adv-ctrl-item" id="adv-btn-sel-all"><i class="fa-solid fa-check-square"></i> 전체선택 <i class="fa-solid fa-chevron-down" style="font-size:10px; margin-left:2px;"></i></button>
        <button class="adv-ctrl-item" id="adv-btn-del-sel"><i class="fa-solid fa-trash"></i> 선택삭제(<span id="adv-sel-count">0</span>)</button>
        <button class="adv-ctrl-item" id="adv-btn-save-sel"><i class="fa-solid fa-download"></i> 선택저장</button>
    </div>

    <div id="adv-gallery-container"></div>

    <!-- 기본 창 내부 설정 화면 (크기·위치 동일) -->
    <div id="adv-settings-panel">
        <div class="adv-settings-header">
            <button id="adv-settings-back" class="adv-ctrl-item adv-text-btn" title="갤러리로 돌아가기"><i class="fa-solid fa-chevron-left"></i> 갤러리로</button>
            <span><i class="fa-solid fa-gear"></i> 갤러리 설정</span>
            <span style="width:70px;"></span>
        </div>
        <div class="adv-settings-body">
            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">테마</div>
                    <div class="adv-set-desc">갤러리 창의 배경과 글자 색상을 바꿉니다.</div>
                </div>
                <select id="adv-set-theme" class="adv-set-ctrl">
                    <option value="dark">다크모드</option>
                    <option value="light">라이트모드</option>
                </select>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">기본 보기 레이아웃</div>
                    <div class="adv-set-desc">페이지 넘김 또는 가로폭에 맞춘 세로 스크롤로 봅니다.</div>
                </div>
                <select id="adv-set-layout" class="adv-set-ctrl">
                    <option value="paged">페이지 넘김</option>
                    <option value="scroll">스크롤 보기</option>
                </select>
            </div>

            <div class="adv-set-row" id="adv-set-row-perpage">
                <div class="adv-set-info">
                    <div class="adv-set-title">페이지당 표시 장수</div>
                    <div class="adv-set-desc">페이지 넘김 모드에서 한 화면에 보일 장수입니다. (기본 8장)</div>
                </div>
                <div class="adv-set-inline">
                    <input type="number" id="adv-set-perpage" class="adv-set-ctrl" min="1" max="200" style="width:68px; text-align:center;">
                    <span style="font-size:12px; opacity:0.8;">장</span>
                </div>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">이미지 비율 맞추기</div>
                    <div class="adv-set-desc">타일을 정사각형으로 자를지, 원본 비율로 볼지 정합니다.</div>
                </div>
                <select id="adv-set-aspect" class="adv-set-ctrl">
                    <option value="square">정사각형 크롭</option>
                    <option value="original">원본 비율</option>
                </select>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">플로팅 창 모양</div>
                    <div class="adv-set-desc">플로팅으로 띄운 이미지 프레임 모양입니다. (원은 크기 조절 시 타원 변환)</div>
                </div>
                <select id="adv-set-float-shape" class="adv-set-ctrl">
                    <option value="rounded">모서리 둥근 네모</option>
                    <option value="square">각진 네모</option>
                    <option value="polaroid">폴라로이드</option>
                    <option value="circle">원 / 타원</option>
                    <option value="film">필름 프레임</option>
                </select>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">버튼 투명도</div>
                    <div class="adv-set-desc">즐겨찾기·플로팅·저장·삭제 동그란 버튼의 투명도입니다.</div>
                </div>
                <div class="adv-set-inline">
                    <input type="range" id="adv-set-opacity" min="15" max="100" step="5">
                    <span id="adv-set-opacity-val" style="font-size:12px; min-width:34px; text-align:right;">45%</span>
                </div>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">플로팅 고정핀 활성화</div>
                    <div class="adv-set-desc">켜면 고정핀으로 플로팅 창을 잠그고 다른 메뉴를 다녀와도 유지합니다.</div>
                </div>
                <label class="adv-switch">
                    <input type="checkbox" id="adv-set-pin-enabled">
                    <span class="adv-slider"></span>
                </label>
            </div>

            <div class="adv-set-row" id="adv-set-row-unlock-method">
                <div class="adv-set-info">
                    <div class="adv-set-title">플로팅 잠금 해제 방법</div>
                    <div class="adv-set-desc">더블클릭: 핀 버튼까지 숨기고 더블클릭으로 해제 (기본) / 핀 버튼: 핀 버튼만 표시</div>
                </div>
                <select id="adv-set-unlock-method" class="adv-set-ctrl">
                    <option value="dblclick">더블클릭으로 해제</option>
                    <option value="button">핀 버튼으로 해제</option>
                </select>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">플로팅 좌우 눌러서 이미지 넘기기</div>
                    <div class="adv-set-desc">플로팅 이미지의 좌/우를 눌러 이전·이후 이미지로 이동합니다. (기본 OFF)</div>
                </div>
                <label class="adv-switch">
                    <input type="checkbox" id="adv-set-float-nav">
                    <span class="adv-slider"></span>
                </label>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">플로팅 중앙 눌러서 확대하기</div>
                    <div class="adv-set-desc">플로팅 이미지의 중앙을 눌러 전체화면 라이트박스로 봅니다. (기본 OFF)</div>
                </div>
                <label class="adv-switch">
                    <input type="checkbox" id="adv-set-float-zoom">
                    <span class="adv-slider"></span>
                </label>
            </div>

            <div class="adv-set-row">
                <div class="adv-set-info">
                    <div class="adv-set-title">즐겨찾기 이미지 삭제 차단</div>
                    <div class="adv-set-desc">삭제할 때 즐겨찾기된 이미지는 자동으로 제외합니다.</div>
                </div>
                <label class="adv-switch">
                    <input type="checkbox" id="adv-set-protect-fav">
                    <span class="adv-slider"></span>
                </label>
            </div>

            <div class="adv-set-row adv-set-row-actions">
                <div class="adv-set-info">
                    <div class="adv-set-title">데이터 관리</div>
                    <div class="adv-set-desc">플로팅 창 위치·크기나 즐겨찾기 목록을 초기화합니다.</div>
                </div>
                <div class="adv-set-inline" style="flex-wrap:wrap; justify-content:flex-end;">
                    <button id="adv-set-reset-float" class="adv-set-btn">플로팅 위치 초기화</button>
                    <button id="adv-set-reset-favs" class="adv-set-btn adv-set-btn-danger">즐겨찾기 초기화</button>
                </div>
            </div>
        </div>
    </div>

    <!-- 플로팅 모드 전용 뷰 -->
    <div id="adv-floating-view">
        <div id="adv-floating-drag-bar" title="드래그해서 창 이동">
            <button id="adv-floating-minimize" title="잠시 작게 줄이기"><i class="fa-solid fa-minus"></i></button>
            <button id="adv-floating-pin" title="고정핀 (화면 잠금/해제)"><i class="fa-solid fa-thumbtack"></i></button>
        </div>
        <div id="adv-floating-grid"></div>
        <!-- 더블클릭 해제 모드일 때 중앙에 뜨는 고정 해제 버튼 -->
        <div id="adv-floating-unpin-overlay">
            <button id="adv-floating-unpin-btn"><i class="fa-solid fa-lock-open"></i> 고정 해제</button>
        </div>
    </div>

    <div id="adv-pagination">
        <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-prev-page"><i class="fa-solid fa-chevron-left"></i></button>
        <input type="number" id="adv-page-input" min="1" value="1">
        <span id="adv-page-total">/ 1</span>
        <button class="adv-ctrl-item adv-icon-btn" id="adv-btn-next-page"><i class="fa-solid fa-chevron-right"></i></button>
    </div>

    <div id="adv-resize-handle-bl" class="adv-resize-handle" title="드래그해서 창 크기 조절"></div>
    <div id="adv-resize-handle" class="adv-resize-handle" title="드래그해서 창 크기 조절"></div>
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
                    document.getElementById('extensionsMenuButton')?.click();
                    const popup = document.getElementById('adv-gallery-popup');

                    // 고정된 플로팅 이미지가 켜져 있으면 상태를 저장하고 잠시 꺼둔 뒤 갤러리 실행
                    if (isFloatingMode && isFloatingPinned) {
                        const rect = popup.getBoundingClientRect();
                        savedPinnedFloatingState = {
                            currentImages: [...currentImages],
                            originalImages: [...originalImages],
                            currentFolder,
                            floatingStartIndex,
                            top: popup.style.top || `${rect.top}px`,
                            left: popup.style.left || `${rect.left}px`,
                            width: popup.style.width || `${rect.width}px`,
                            height: popup.style.height || `${rect.height}px`,
                        };
                    } else {
                        savedPinnedFloatingState = null;
                    }

                    exitFloatingMode();
                    setSettingsOpen(false);
                    popup.style.display = 'flex';
                    currentFolder = null;
                    loadCharacterFolderImages();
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

function applySortAndFilter() {
    const sortType = document.getElementById('adv-sort-select').value;
    if (settings.layout === 'scroll') {
        currentImages = [...originalImages];
    } else if (sortType === 'favorites') {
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
    const sortOrder = (settings.layout !== 'scroll' && sortType === 'oldest') ? 'asc' : 'desc';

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

// 플로팅 모드 전용: 현재 채팅 캐릭터 폴더에서만 최신 이미지 목록 새로고침
async function refreshImagesQuietly() {
    const context = getContext();
    if (context.groupId || !context.name2) return false;
    const folder = context.name2;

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

        originalImages = newList;
        if (settings.layout !== 'scroll' && sortType === 'favorites') {
            currentImages = originalImages.filter(src => favoriteImages.has(src));
        } else {
            currentImages = [...originalImages];
        }
        updateGalleryMeta(originalImages);
        return true;
    } catch (e) {
        console.error('이미지 새로고침 에러:', e);
        return false;
    }
}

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

    const isScroll = settings.layout === 'scroll';
    const perPage = settings.itemsPerPage;
    let startIdx = 0;
    let displayImages = currentImages;

    if (isScroll) {
        container.classList.remove('single-view');
        container.style.gridTemplateColumns = '1fr';
    } else {
        const totalPages = Math.ceil(currentImages.length / perPage) || 1;
        if (currentPage > totalPages) currentPage = totalPages;
        document.getElementById('adv-page-input').value = currentPage;
        document.getElementById('adv-page-input').max = totalPages;
        document.getElementById('adv-page-total').textContent = `/ ${totalPages}`;

        startIdx = (currentPage - 1) * perPage;
        displayImages = currentImages.slice(startIdx, startIdx + perPage);

        const cols = getResponsiveColumns(perPage, container.clientWidth || window.innerWidth);
        container.classList.toggle('single-view', perPage === 1);
        container.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    }

    displayImages.forEach((src, idx) => {
        const actualIndex = startIdx + idx;
        const card = document.createElement('div');
        card.className = `adv-img-card ${selectedImages.has(src) ? 'selected' : ''}`;

        const cardActions = document.createElement('div');
        cardActions.className = 'adv-card-actions';

        const favBtn = document.createElement('button');
        const isFav = favoriteImages.has(src);
        favBtn.className = `adv-card-btn adv-btn-fav ${isFav ? 'active' : ''}`;
        favBtn.title = '즐겨찾기';
        favBtn.innerHTML = isFav ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';

        favBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();

            if (favoriteImages.has(src)) favoriteImages.delete(src);
            else favoriteImages.add(src);

            safeSaveSettings();

            if (settings.layout !== 'scroll' && document.getElementById('adv-sort-select').value === 'favorites') {
                applySortAndFilter();
                return;
            }

            const nowFav = favoriteImages.has(src);
            favBtn.classList.toggle('active', nowFav);
            favBtn.innerHTML = nowFav ? '<i class="fa-solid fa-star"></i>' : '<i class="fa-regular fa-star"></i>';
        };

        const floatBtn = document.createElement('button');
        floatBtn.className = 'adv-card-btn adv-btn-card-float';
        floatBtn.title = '이 이미지 플로팅하기';
        floatBtn.innerHTML = '<i class="fa-solid fa-up-right-from-square"></i>';

        floatBtn.onclick = (e) => {
            e.preventDefault();
            e.stopPropagation();
            enterFloatingMode(actualIndex);
        };

        cardActions.appendChild(favBtn);
        cardActions.appendChild(floatBtn);

        const img = document.createElement('img');
        img.src = src;
        img.loading = 'lazy';
        img.onerror = () => {
            originalImages = originalImages.filter(i => i !== src);
            currentImages = currentImages.filter(i => i !== src);
            card.remove();
            updateGalleryMeta(originalImages);
        };

        card.appendChild(cardActions);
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
                currentLightboxIndex = actualIndex;
                openLightbox();
            }
        };
        container.appendChild(card);
    });
}

// ---------------------------------------------------------------------
// 플로팅 모드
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
    if (floatingStartIndex >= total) floatingStartIndex = total - 1;

    const imgIndex = floatingStartIndex;
    const src = currentImages[imgIndex];

    grid.style.gridTemplateColumns = '1fr';

    const cell = document.createElement('div');
    cell.className = 'adv-float-cell';

    const img = document.createElement('img');
    img.src = src;
    img.draggable = false;
    cell.appendChild(img);

    const isOldestSort = settings.layout !== 'scroll' && document.getElementById('adv-sort-select').value === 'oldest';

    cell.addEventListener('click', async (e) => {
        if (isFloatingPinned) return;
        if (!settings.floatingNavEnabled && !settings.floatingZoomEnabled) return;

        e.stopPropagation();
        const rect = cell.getBoundingClientRect();
        const relX = (e.clientX - rect.left) / rect.width;

        if (relX < 0.28) {
            if (!settings.floatingNavEnabled) return;
            if (isOldestSort) {
                if (floatingStartIndex > 0) floatingStartIndex--;
            } else {
                if (floatingStartIndex < currentImages.length - 1) floatingStartIndex++;
            }
            renderFloatingView();
        } else if (relX > 0.72) {
            if (!settings.floatingNavEnabled) return;
            const currentSrc = currentImages[imgIndex];
            await refreshImagesQuietly();
            if (currentImages.length === 0) {
                renderFloatingView();
                return;
            }

            const newIdx = currentImages.indexOf(currentSrc);
            if (newIdx !== -1) {
                if (isOldestSort) {
                    floatingStartIndex = Math.min(newIdx + 1, currentImages.length - 1);
                } else {
                    floatingStartIndex = Math.max(newIdx - 1, 0);
                }
            } else {
                floatingStartIndex = Math.min(floatingStartIndex, currentImages.length - 1);
            }
            renderFloatingView();
        } else {
            if (!settings.floatingZoomEnabled) return;
            currentLightboxIndex = imgIndex;
            openLightbox();
        }
    });

    grid.appendChild(cell);
}

function enterFloatingMode(startIndex = 0) {
    // 새로 다른 플로팅 이미지를 띄웠으므로 기존 임시 저장된 고정 상태는 버림
    savedPinnedFloatingState = null;

    setSettingsOpen(false);
    setFloatingMinimized(false);
    floatingStartIndex = startIndex;
    isFloatingMode = true;

    isSelectMode = false;
    document.getElementById('adv-btn-select').classList.remove('active');
    document.getElementById('adv-selection-actions').style.display = 'none';

    const popup = document.getElementById('adv-gallery-popup');
    setFloatingPinned(false);
    popup.classList.add('floating');
    applyVisualSettings();
    restoreFloatingRect(popup);
    renderFloatingView();
}

function exitFloatingMode() {
    if (!isFloatingMode) return;
    isFloatingMode = false;
    setFloatingPinned(false);
    setFloatingMinimized(false);
    const popup = document.getElementById('adv-gallery-popup');
    popup.classList.remove('floating', 'pinned', 'minimized');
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
    const resizeHandleBR = document.getElementById('adv-resize-handle');
    const resizeHandleBL = document.getElementById('adv-resize-handle-bl');
    if (!popup || !dragBar || !resizeHandleBR || !resizeHandleBL) return;

    let isDragging = false;
    let offsetX = 0, offsetY = 0;

    function startDrag(clientX, clientY, target, isTouch) {
        if (!isFloatingMode || isFloatingPinned) return false;
        if (target && target.closest('#adv-floating-pin, #adv-floating-minimize')) return false;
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
        if (isFloatingMode && !isFloatingMinimized) saveFloatingRect(popup);
    }

    dragBar.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (startDrag(e.clientX, e.clientY, e.target, false)) e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => moveDrag(e.clientX, e.clientY));
    document.addEventListener('mouseup', endDrag);

    dragBar.addEventListener('touchstart', (e) => {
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

    let isResizing = false;
    let resizeCorner = 'br'; // 'br' | 'bl'
    let startW = 0, startH = 0, startX = 0, startY = 0, startLeft = 0;

    function startResize(clientX, clientY, corner) {
        if (!isFloatingMode || isFloatingPinned || isFloatingMinimized) return;
        const rect = popup.getBoundingClientRect();
        resizeCorner = corner;
        startW = rect.width;
        startH = rect.height;
        startX = clientX;
        startY = clientY;
        startLeft = rect.left;
        popup.style.left = `${rect.left}px`;
        popup.style.top = `${rect.top}px`;
        popup.style.right = 'auto';
        popup.style.bottom = 'auto';
        isResizing = true;
        document.body.style.userSelect = 'none';
    }

    function moveResize(clientX, clientY) {
        if (!isResizing) return;
        const minW = 150, maxW = window.innerWidth - 10;
        const minH = 140, maxH = window.innerHeight - 10;

        if (resizeCorner === 'br') {
            const newW = Math.min(Math.max(startW + (clientX - startX), minW), maxW);
            const newH = Math.min(Math.max(startH + (clientY - startY), minH), maxH);
            popup.style.width = `${newW}px`;
            popup.style.height = `${newH}px`;
        } else {
            const deltaX = clientX - startX;
            const rawW = startW - deltaX;
            const newW = Math.min(Math.max(rawW, minW), maxW);
            const actualDeltaW = newW - startW;
            const newLeft = startLeft - actualDeltaW;
            const newH = Math.min(Math.max(startH + (clientY - startY), minH), maxH);

            popup.style.width = `${newW}px`;
            popup.style.left = `${newLeft}px`;
            popup.style.height = `${newH}px`;
        }
    }

    function endResize() {
        if (!isResizing) return;
        isResizing = false;
        document.body.style.userSelect = '';
        if (isFloatingMode && !isFloatingMinimized) saveFloatingRect(popup);
    }

    function bindResizeHandle(handle, corner) {
        handle.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            startResize(e.clientX, e.clientY, corner);
        });
        handle.addEventListener('touchstart', (e) => {
            if (e.touches.length !== 1) return;
            e.stopPropagation();
            e.preventDefault();
            const t = e.touches[0];
            startResize(t.clientX, t.clientY, corner);
        }, { passive: false });
    }

    bindResizeHandle(resizeHandleBR, 'br');
    bindResizeHandle(resizeHandleBL, 'bl');

    document.addEventListener('mousemove', (e) => moveResize(e.clientX, e.clientY));
    document.addEventListener('mouseup', endResize);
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
// 라이트박스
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

        if (settings.layout !== 'scroll' && document.getElementById('adv-sort-select').value === 'favorites') {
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

function syncSettingsInputs() {
    document.getElementById('adv-set-theme').value = settings.theme;
    document.getElementById('adv-set-layout').value = settings.layout;
    document.getElementById('adv-set-perpage').value = settings.itemsPerPage;
    document.getElementById('adv-set-aspect').value = settings.aspectMode;
    document.getElementById('adv-set-float-shape').value = settings.floatingShape || 'rounded';
    document.getElementById('adv-set-opacity').value = Math.round(settings.btnOpacity * 100);
    document.getElementById('adv-set-opacity-val').textContent = `${Math.round(settings.btnOpacity * 100)}%`;
    document.getElementById('adv-set-pin-enabled').checked = !!settings.floatingPinEnabled;
    document.getElementById('adv-set-unlock-method').value = settings.floatingUnlockMethod || 'dblclick';
    document.getElementById('adv-set-float-nav').checked = !!settings.floatingNavEnabled;
    document.getElementById('adv-set-float-zoom').checked = !!settings.floatingZoomEnabled;
    document.getElementById('adv-set-protect-fav').checked = !!settings.protectFavorites;

    const perPageRow = document.getElementById('adv-set-row-perpage');
    if (perPageRow) perPageRow.style.display = settings.layout === 'scroll' ? 'none' : 'flex';

    const unlockRow = document.getElementById('adv-set-row-unlock-method');
    if (unlockRow) unlockRow.style.display = settings.floatingPinEnabled ? 'flex' : 'none';
}

function bindEvents() {
    const selectMenu = document.getElementById('adv-select-menu');

    document.getElementById('adv-btn-folder-picker').addEventListener('click', (e) => {
        e.stopPropagation();
        toggleFolderPicker();
    });

    document.getElementById('adv-btn-close').onclick = () => {
        document.getElementById('adv-folder-picker').style.display = 'none';
        selectMenu.style.display = 'none';
        setSettingsOpen(false);
        isSelectMode = false;
        document.getElementById('adv-btn-select').classList.remove('active');
        document.getElementById('adv-selection-actions').style.display = 'none';

        // 아까 고정된 플로팅 이미지가 임시 저장돼 있었다면(다른 이미지를 플로팅하지 않은 경우) 그대로 복원
        if (!isFloatingMode && savedPinnedFloatingState) {
            restoreSavedPinnedFloating();
            return;
        }

        document.getElementById('adv-gallery-popup').style.display = 'none';
    };

    // 기본 창 안 설정 화면 토글
    document.getElementById('adv-btn-settings').addEventListener('click', (e) => {
        e.stopPropagation();
        setSettingsOpen(!isSettingsOpen);
    });
    document.getElementById('adv-settings-back').addEventListener('click', (e) => {
        e.stopPropagation();
        setSettingsOpen(false);
    });

    // 설정 항목 이벤트
    document.getElementById('adv-set-theme').addEventListener('change', (e) => {
        settings.theme = e.target.value;
        safeSaveSettings();
        applyVisualSettings();
    });

    document.getElementById('adv-set-layout').addEventListener('change', (e) => {
        settings.layout = e.target.value;
        safeSaveSettings();
        applyVisualSettings();
        applySortAndFilter();
    });

    document.getElementById('adv-set-perpage').addEventListener('change', (e) => {
        let value = parseInt(e.target.value, 10);
        if (!value || value < 1) value = 8;
        if (value > 200) value = 200;
        settings.itemsPerPage = value;
        e.target.value = value;
        safeSaveSettings();
        currentPage = 1;
        renderGrid();
    });

    document.getElementById('adv-set-aspect').addEventListener('change', (e) => {
        settings.aspectMode = e.target.value;
        safeSaveSettings();
        applyVisualSettings();
    });

    document.getElementById('adv-set-float-shape').addEventListener('change', (e) => {
        settings.floatingShape = e.target.value;
        safeSaveSettings();
        applyVisualSettings();
    });

    document.getElementById('adv-set-opacity').addEventListener('input', (e) => {
        const pct = parseInt(e.target.value, 10);
        settings.btnOpacity = pct / 100;
        document.getElementById('adv-set-opacity-val').textContent = `${pct}%`;
        applyVisualSettings();
    });
    document.getElementById('adv-set-opacity').addEventListener('change', () => {
        safeSaveSettings();
    });

    document.getElementById('adv-set-pin-enabled').addEventListener('change', (e) => {
        settings.floatingPinEnabled = e.target.checked;
        safeSaveSettings();
        applyVisualSettings();
    });

    document.getElementById('adv-set-unlock-method').addEventListener('change', (e) => {
        settings.floatingUnlockMethod = e.target.value;
        safeSaveSettings();
        applyVisualSettings();
    });

    document.getElementById('adv-set-float-nav').addEventListener('change', (e) => {
        settings.floatingNavEnabled = e.target.checked;
        safeSaveSettings();
    });

    document.getElementById('adv-set-float-zoom').addEventListener('change', (e) => {
        settings.floatingZoomEnabled = e.target.checked;
        safeSaveSettings();
    });

    document.getElementById('adv-set-protect-fav').addEventListener('change', (e) => {
        settings.protectFavorites = e.target.checked;
        safeSaveSettings();
    });

    document.getElementById('adv-set-reset-float').addEventListener('click', () => {
        localStorage.removeItem(FLOAT_RECT_STORAGE_KEY);
        const popup = document.getElementById('adv-gallery-popup');
        if (isFloatingMode) restoreFloatingRect(popup);
        toastr.success('플로팅 창 위치와 크기가 초기화되었습니다.');
    });

    document.getElementById('adv-set-reset-favs').addEventListener('click', async () => {
        const ok = await Popup.show.confirm('저장된 모든 즐겨찾기 목록을 초기화할까요?', '', {
            okButton: '초기화',
            cancelButton: '취소',
        });
        if (!ok) return;
        favoriteImages.clear();
        safeSaveSettings();
        applySortAndFilter();
        toastr.success('즐겨찾기 목록이 초기화되었습니다.');
    });

    // 플로팅 잠시 작게 줄이기 / 복원 버튼 (고정핀과 별개)
    document.getElementById('adv-floating-minimize').addEventListener('click', (e) => {
        e.stopPropagation();
        setFloatingMinimized(!isFloatingMinimized);
    });

    // 플로팅 고정핀 버튼
    document.getElementById('adv-floating-pin').addEventListener('click', (e) => {
        if (!settings.floatingPinEnabled) return;
        e.stopPropagation();
        if (settings.floatingUnlockMethod === 'button') {
            setFloatingPinned(!isFloatingPinned);
        } else {
            setFloatingPinned(true);
        }
    });

    // 더블클릭 해제 모드
    const floatingView = document.getElementById('adv-floating-view');
    floatingView.addEventListener('dblclick', (e) => {
        if (!isFloatingMode || !isFloatingPinned || settings.floatingUnlockMethod === 'button') return;
        if (e.target.closest('#adv-floating-unpin-btn')) return;
        e.stopPropagation();
        showUnpinOverlayTemporarily();
    });

    let lastFloatTapTime = 0;
    floatingView.addEventListener('touchend', (e) => {
        if (!isFloatingMode || !isFloatingPinned || settings.floatingUnlockMethod === 'button') return;
        if (e.target.closest('#adv-floating-unpin-btn')) return;
        const now = Date.now();
        if (now - lastFloatTapTime < 280) {
            e.preventDefault();
            showUnpinOverlayTemporarily();
            lastFloatTapTime = 0;
        } else {
            lastFloatTapTime = now;
        }
    });

    // 중앙 '고정 해제' 버튼 클릭
    document.getElementById('adv-floating-unpin-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        setFloatingPinned(false);
    });

    document.getElementById('adv-sort-select').onchange = (e) => {
        if (e.target.value === 'favorites') {
            applySortAndFilter();
        } else {
            loadCharacterFolderImages();
        }
    };

    document.getElementById('adv-btn-prev-page').onclick = () => { if (currentPage > 1) { currentPage--; renderGrid(); } };
    document.getElementById('adv-btn-next-page').onclick = () => { if (currentPage < Math.ceil(currentImages.length / settings.itemsPerPage)) { currentPage++; renderGrid(); } };

    document.getElementById('adv-page-input').addEventListener('change', (e) => {
        const totalPages = Math.ceil(currentImages.length / settings.itemsPerPage) || 1;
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
                if (settings.layout === 'scroll') {
                    currentImages.forEach(src => selectedImages.add(src));
                } else {
                    const startIdx = (currentPage - 1) * settings.itemsPerPage;
                    currentImages.slice(startIdx, startIdx + settings.itemsPerPage).forEach(src => selectedImages.add(src));
                }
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
            } else if (isSettingsOpen) {
                setSettingsOpen(false);
            } else if (popupOpen && !isFloatingPinned) {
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
    let targets = [...targetArray];
    let skippedFavCount = 0;

    if (settings.protectFavorites) {
        const before = targets.length;
        targets = targets.filter(src => !favoriteImages.has(src));
        skippedFavCount = before - targets.length;
    }

    if (targets.length === 0) {
        if (skippedFavCount > 0) {
            toastr.warning('즐겨찾기 보호 설정으로 인해 삭제할 이미지가 없습니다.');
        } else {
            toastr.warning('삭제 대상 이미지가 없습니다.');
        }
        return false;
    }

    const favCount = targets.filter(src => favoriteImages.has(src)).length;
    const favLine = favCount > 0 ? `<div style="margin-top:8px; color:#ffd54f; font-weight:bold;">즐겨찾기 된 이미지 ${favCount}장이 포함되어있습니다</div>` : '';
    const skipLine = skippedFavCount > 0 ? `<div style="margin-top:6px; font-size:12px; opacity:0.8;">(즐겨찾기 ${skippedFavCount}장은 보호 설정으로 제외됨)</div>` : '';
    const message = `총 ${targets.length}장의 이미지를 서버에서 완전히 삭제합니다.${favLine}${skipLine}`;

    const confirmed = await Popup.show.confirm(message, '', {
        okButton: '삭제',
        cancelButton: '취소',
    });
    if (!confirmed) return false;

    const headers = getRequestHeaders();
    let failCount = 0;

    for (let src of targets) {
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

    const totalPages = Math.ceil(currentImages.length / settings.itemsPerPage) || 1;
    if (currentPage > totalPages) currentPage = totalPages;

    if (isFloatingMode) {
        renderFloatingView();
    } else {
        renderGrid();
    }
    updateGalleryMeta(originalImages);

    if (failCount > 0) {
        toastr.error(`${targets.length - failCount}장 삭제 완료, ${failCount}장은 실패했습니다. (콘솔 확인)`);
    } else {
        toastr.success('삭제 완료! 채팅창의 엑박을 치우려면 메시지를 새로고침/수정해야 합니다.');
    }
    return failCount < targets.length;
}

jQuery(function () {
    let loadedFavs = [];
    if (extension_settings && extension_settings.advGalleryFavs) {
        loadedFavs = extension_settings.advGalleryFavs;
    } else {
        loadedFavs = JSON.parse(localStorage.getItem('advGalleryFavs')) || [];
    }
    favoriteImages = new Set(loadedFavs);

    // 저장된 설정 불러오기 (새로고침 시 플로팅 창은 항상 닫힌 상태로 시작)
    let loadedSettings = null;
    if (extension_settings && extension_settings.advGallerySettings) {
        loadedSettings = extension_settings.advGallerySettings;
    } else {
        try {
            loadedSettings = JSON.parse(localStorage.getItem('advGallerySettings'));
        } catch (e) { /* ignore */ }
    }
    if (loadedSettings && typeof loadedSettings === 'object') {
        settings = { ...DEFAULT_SETTINGS, ...loadedSettings };
    }
    if (!settings.itemsPerPage || settings.itemsPerPage < 1 || settings.itemsPerPage > 200) {
        settings.itemsPerPage = 8;
    }

    document.body.insertAdjacentHTML('beforeend', template);
    document.body.appendChild(document.getElementById('adv-folder-picker'));

    applyVisualSettings();
    addWandMenuButtons();
    bindEvents();
    makeGalleryDraggableAndResizable();
});
