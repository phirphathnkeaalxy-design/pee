const MANUAL_PDF_URL = './assets/soulin-manual.pdf';
const PDF_WORKER_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const ebookState = {
    pdfDoc: null,
    pageFlip: null,
    totalPages: 0,
    currentPage: 1,
    aspectRatio: 16 / 9,
    isSpreadMode: false,
    zoomLevel: 100,
    lastStageWidth: 0,
    lastStageHeight: 0,
    renderedPages: new Set(),
    renderedThumbs: new Set(),
    renderQueue: Promise.resolve()
};

function getEbookEl(elId) {
    return document.getElementById(elId);
}

function setEbookProgress(percentVal, statusLabel) {
    const barEl = getEbookEl('ebook-progress-bar');
    const txtEl = getEbookEl('ebook-progress-text');
    if (barEl) barEl.style.width = `${Math.min(100, Math.max(5, percentVal))}%`;
    if (txtEl && statusLabel) txtEl.textContent = statusLabel;
}

function showEbookError(detailMessage) {
    const loadEl = getEbookEl('ebook-loading');
    const errEl = getEbookEl('ebook-error');
    const detailEl = getEbookEl('ebook-error-detail');
    if (loadEl) loadEl.classList.add('hidden');
    if (detailEl && detailMessage) detailEl.textContent = detailMessage;
    if (errEl) errEl.classList.remove('hidden');
}

function hideEbookLoading() {
    const loadEl = getEbookEl('ebook-loading');
    if (loadEl) loadEl.classList.add('hidden');
}

function computeBookDimensions(aspectRatio, isSpreadMode) {
    const stageEl = getEbookEl('ebook-stage-shell');
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    const hPad = isMobile ? 16 : 96;
    const availW = stageEl ? Math.max(260, stageEl.clientWidth - hPad) : 960;
    const availH = stageEl ? Math.max(180, stageEl.clientHeight - 36) : 540;
    const targetSingleW = isSpreadMode ? Math.floor(availW / 2) : availW;
    let pageW = Math.min(targetSingleW, 1120);
    let pageH = Math.round(pageW / aspectRatio);
    if (pageH > availH) {
        pageH = availH;
        pageW = Math.round(pageH * aspectRatio);
    }
    return { pageW: Math.max(240, pageW), pageH: Math.max(135, pageH) };
}

function buildPageSlotElement(pageNum) {
    const pageWrap = document.createElement('div');
    pageWrap.className = 'ebook-page flex flex-col items-center justify-center';
    pageWrap.dataset.pageNum = String(pageNum);

    const canvasEl = document.createElement('canvas');
    canvasEl.id = `ebook-canvas-${pageNum}`;
    canvasEl.className = 'w-full h-full';

    const numBadge = document.createElement('span');
    numBadge.className = 'absolute bottom-2 right-3 px-2 py-0.5 rounded bg-black/45 text-white text-[10px] font-medium pointer-events-none';
    numBadge.textContent = `${pageNum}`;

    pageWrap.appendChild(canvasEl);
    pageWrap.appendChild(numBadge);
    return pageWrap;
}

function buildThumbCardElement(pageNum) {
    const btnEl = document.createElement('button');
    btnEl.type = 'button';
    btnEl.id = `ebook-thumb-btn-${pageNum}`;
    btnEl.className = 'flex-shrink-0 rounded-xl p-1 border border-white/15 bg-white/5 hover:border-emerald-400 transition-all text-center space-y-1';
    btnEl.onclick = () => flipToPageNumber(pageNum);

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.id = `ebook-thumb-canvas-${pageNum}`;
    thumbCanvas.className = 'h-16 w-auto rounded-lg bg-white/10 block mx-auto';

    const labelEl = document.createElement('span');
    labelEl.className = 'block text-[10px] text-emerald-100/80 font-medium';
    labelEl.textContent = `หน้า ${pageNum}`;

    btnEl.appendChild(thumbCanvas);
    btnEl.appendChild(labelEl);
    return btnEl;
}

async function renderPdfPageIntoCanvas(pageNum, canvasEl, targetPixelWidth) {
    const pdfPage = await ebookState.pdfDoc.getPage(pageNum);
    const baseViewport = pdfPage.getViewport({ scale: 1 });
    const renderScale = targetPixelWidth / baseViewport.width;
    const viewport = pdfPage.getViewport({ scale: renderScale });

    canvasEl.width = Math.round(viewport.width);
    canvasEl.height = Math.round(viewport.height);
    const ctx = canvasEl.getContext('2d', { alpha: false });
    await pdfPage.render({ canvasContext: ctx, viewport }).promise;
}

function enqueuePageRender(pageNum) {
    if (ebookState.renderedPages.has(pageNum)) return ebookState.renderQueue;
    ebookState.renderedPages.add(pageNum);
    ebookState.renderQueue = ebookState.renderQueue.then(async () => {
        const canvasEl = getEbookEl(`ebook-canvas-${pageNum}`);
        if (canvasEl) await renderPdfPageIntoCanvas(pageNum, canvasEl, 1440);
        const thumbCanvas = getEbookEl(`ebook-thumb-canvas-${pageNum}`);
        if (thumbCanvas && !ebookState.renderedThumbs.has(pageNum)) {
            ebookState.renderedThumbs.add(pageNum);
            await renderPdfPageIntoCanvas(pageNum, thumbCanvas, 220);
        }
    }).catch(err => console.error(`Page ${pageNum} render error:`, err));
    return ebookState.renderQueue;
}

function renderSurroundingPages(centerPage) {
    const candidates = [centerPage, centerPage + 1, centerPage - 1, centerPage + 2];
    candidates.forEach(num => {
        if (num >= 1 && num <= ebookState.totalPages) enqueuePageRender(num);
    });
}

function renderRemainingPagesInBackground() {
    for (let idx = 1; idx <= ebookState.totalPages; idx += 1) {
        enqueuePageRender(idx);
    }
}

function setNavButtonsDisabled(buttonIds, isDisabled) {
    buttonIds.forEach(id => {
        const btn = getEbookEl(id);
        if (btn) btn.disabled = isDisabled;
    });
}

function isAtFinalBookView(curr, total) {
    const isLandscape = Boolean(ebookState.pageFlip && ebookState.pageFlip.getOrientation() === 'landscape');
    return isLandscape ? (curr + 1 >= total) : (curr >= total);
}

function syncEbookNavigationUi() {
    const curr = ebookState.currentPage;
    const total = ebookState.totalPages;
    const currEl = getEbookEl('ebook-page-current');
    const totalEl = getEbookEl('ebook-page-total');
    const sliderEl = getEbookEl('ebook-page-slider');
    if (currEl) currEl.textContent = String(curr);
    if (totalEl) totalEl.textContent = String(total);
    if (sliderEl) {
        sliderEl.max = String(Math.max(1, total));
        sliderEl.value = String(curr);
    }
    setNavButtonsDisabled(['btn-first-page', 'btn-prev-page', 'btn-prev-side'], curr <= 1);
    setNavButtonsDisabled(['btn-next-page', 'btn-last-page', 'btn-next-side'], isAtFinalBookView(curr, total));
}

function flipNextPage() {
    renderSurroundingPages(Math.min(ebookState.totalPages, ebookState.currentPage + 1));
    if (ebookState.pageFlip) {
        ebookState.pageFlip.flipNext('top');
        return;
    }
    flipToPageNumber(ebookState.currentPage + 1);
}

function flipPrevPage() {
    renderSurroundingPages(Math.max(1, ebookState.currentPage - 1));
    if (ebookState.pageFlip) {
        ebookState.pageFlip.flipPrev('top');
        return;
    }
    flipToPageNumber(ebookState.currentPage - 1);
}

function flipToPageNumber(targetPage) {
    const clamped = Math.max(1, Math.min(ebookState.totalPages, Number(targetPage) || 1));
    ebookState.currentPage = clamped;
    renderSurroundingPages(clamped);
    if (ebookState.pageFlip) {
        ebookState.pageFlip.turnToPage(clamped - 1);
    }
    syncEbookNavigationUi();
}

function recreateFlipbookHost() {
    if (ebookState.pageFlip) {
        ebookState.pageFlip.destroy();
        ebookState.pageFlip = null;
    }
    const zoomWrap = getEbookEl('ebook-zoom-wrap');
    if (!zoomWrap) return getEbookEl('ebook-flipbook');
    zoomWrap.innerHTML = '';
    const freshBookEl = document.createElement('div');
    freshBookEl.id = 'ebook-flipbook';
    freshBookEl.className = 'mx-auto shadow-2xl rounded-xl';
    zoomWrap.appendChild(freshBookEl);
    return freshBookEl;
}

function recordStageSnapshot() {
    const stageEl = getEbookEl('ebook-stage-shell');
    if (!stageEl) return;
    ebookState.lastStageWidth = stageEl.clientWidth;
    ebookState.lastStageHeight = stageEl.clientHeight;
}

function mountPageFlipInstance(startPage) {
    if (!window.St || !window.St.PageFlip) return;
    const bookEl = recreateFlipbookHost();
    if (!bookEl) return;

    ebookState.renderedPages.clear();
    recordStageSnapshot();
    const effectiveSpread = ebookState.isSpreadMode && (typeof window === 'undefined' || window.innerWidth >= 768);
    const { pageW, pageH } = computeBookDimensions(ebookState.aspectRatio, effectiveSpread);
    bookEl.style.width = `${effectiveSpread ? pageW * 2 : pageW}px`;
    bookEl.style.height = `${pageH}px`;
    for (let idx = 1; idx <= ebookState.totalPages; idx += 1) {
        bookEl.appendChild(buildPageSlotElement(idx));
    }

    const pageFlip = new window.St.PageFlip(bookEl, {
        width: pageW,
        height: pageH,
        size: 'fixed',
        minWidth: 240,
        maxWidth: 1200,
        minHeight: 135,
        maxHeight: 720,
        showCover: false,
        usePortrait: !effectiveSpread,
        drawShadow: true,
        maxShadowOpacity: 0.45,
        flippingTime: 550,
        startPage: Math.max(0, startPage - 1),
        mobileScrollSupport: false
    });

    pageFlip.loadFromHTML(bookEl.querySelectorAll('.ebook-page'));
    pageFlip.on('flip', (evt) => {
        ebookState.currentPage = Number(evt.data) + 1;
        renderSurroundingPages(ebookState.currentPage);
        syncEbookNavigationUi();
    });
    ebookState.pageFlip = pageFlip;
}

function populateThumbnailsDrawer() {
    const listEl = getEbookEl('ebook-thumbs-list');
    if (!listEl) return;
    listEl.innerHTML = '';
    for (let idx = 1; idx <= ebookState.totalPages; idx += 1) {
        listEl.appendChild(buildThumbCardElement(idx));
    }
}

function updateZoomLevel(delta) {
    ebookState.zoomLevel = Math.max(80, Math.min(150, ebookState.zoomLevel + delta));
    const wrapEl = getEbookEl('ebook-zoom-wrap');
    const labelEl = getEbookEl('ebook-zoom-label');
    if (wrapEl) wrapEl.style.transform = `scale(${ebookState.zoomLevel / 100})`;
    if (labelEl) labelEl.textContent = `${ebookState.zoomLevel}%`;
}

function toggleSpreadMode() {
    ebookState.isSpreadMode = !ebookState.isSpreadMode;
    const btnEl = getEbookEl('btn-toggle-spread');
    const labelSpan = btnEl ? btnEl.querySelector('span') : null;
    if (labelSpan) labelSpan.textContent = ebookState.isSpreadMode ? '1 หน้าเดี่ยว' : '2 หน้าคู่';
    mountPageFlipInstance(ebookState.currentPage);
    renderSurroundingPages(ebookState.currentPage);
    renderRemainingPagesInBackground();
    syncEbookNavigationUi();
}

function toggleThumbnailsDrawer() {
    const drawerEl = getEbookEl('ebook-thumbs-drawer');
    if (drawerEl) drawerEl.classList.toggle('hidden');
}

function toggleFullscreenMode() {
    if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(err => console.warn('Fullscreen request failed:', err));
        return;
    }
    document.exitFullscreen().catch(err => console.warn('Fullscreen exit failed:', err));
}

function handleEbookKeydown(keyEvt) {
    if (keyEvt.key === 'ArrowRight') flipNextPage();
    else if (keyEvt.key === 'ArrowLeft') flipPrevPage();
    else if (keyEvt.key === 'Home') flipToPageNumber(1);
    else if (keyEvt.key === 'End') flipToPageNumber(ebookState.totalPages);
}

function hasStageSizeChanged() {
    const stageEl = getEbookEl('ebook-stage-shell');
    if (!stageEl) return false;
    const dx = Math.abs(stageEl.clientWidth - ebookState.lastStageWidth);
    const dy = Math.abs(stageEl.clientHeight - ebookState.lastStageHeight);
    return dx >= 20 || dy >= 20;
}

function scheduleResizeRemount() {
    if (ebookState.resizeTimer) clearTimeout(ebookState.resizeTimer);
    ebookState.resizeTimer = setTimeout(() => {
        if (!ebookState.pdfDoc || !hasStageSizeChanged()) return;
        mountPageFlipInstance(ebookState.currentPage);
        renderSurroundingPages(ebookState.currentPage);
        renderRemainingPagesInBackground();
        syncEbookNavigationUi();
    }, 250);
}

function bindEbookControls() {
    const clickBind = (id, handler) => {
        const el = getEbookEl(id);
        if (el) el.addEventListener('click', handler);
    };
    clickBind('btn-first-page', () => flipToPageNumber(1));
    clickBind('btn-prev-page', flipPrevPage);
    clickBind('btn-prev-side', flipPrevPage);
    clickBind('btn-next-page', flipNextPage);
    clickBind('btn-next-side', flipNextPage);
    clickBind('btn-last-page', () => flipToPageNumber(ebookState.totalPages));
    clickBind('btn-zoom-out', () => updateZoomLevel(-10));
    clickBind('btn-zoom-in', () => updateZoomLevel(10));
    clickBind('btn-toggle-spread', toggleSpreadMode);
    clickBind('btn-toggle-thumbs', toggleThumbnailsDrawer);
    clickBind('btn-fullscreen', toggleFullscreenMode);

    const sliderEl = getEbookEl('ebook-page-slider');
    if (sliderEl) sliderEl.addEventListener('input', evt => flipToPageNumber(evt.target.value));
    document.addEventListener('keydown', handleEbookKeydown);
    window.addEventListener('resize', scheduleResizeRemount);
}

async function loadPdfDocumentWithFallback(pdfUrl) {
    if (!window.pdfjsLib) throw new Error('ไม่สามารถโหลด PDF.js ได้');
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDF_WORKER_URL;
    try {
        return await window.pdfjsLib.getDocument({ url: pdfUrl }).promise;
    } catch (workerErr) {
        console.warn('PDF worker fallback:', workerErr);
        return await window.pdfjsLib.getDocument({ url: pdfUrl, disableWorker: true }).promise;
    }
}

async function initManualEbookReader() {
    bindEbookControls();
    setEbookProgress(20, 'กำลังโหลดไฟล์คู่มือ PDF...');
    try {
        ebookState.pdfDoc = await loadPdfDocumentWithFallback(MANUAL_PDF_URL);
        ebookState.totalPages = ebookState.pdfDoc.numPages || 1;
        const firstPage = await ebookState.pdfDoc.getPage(1);
        const vp = firstPage.getViewport({ scale: 1 });
        ebookState.aspectRatio = vp.width / vp.height;

        setEbookProgress(60, 'กำลังจัดหน้าหนังสือ E-Book...');
        populateThumbnailsDrawer();
        mountPageFlipInstance(1);
        syncEbookNavigationUi();

        await enqueuePageRender(1);
        setEbookProgress(100, 'พร้อมอ่านแล้วค่ะ');
        hideEbookLoading();
        renderRemainingPagesInBackground();
    } catch (initErr) {
        console.error('E-Book init failed:', initErr);
        showEbookError(initErr.message || 'ไม่สามารถโหลดไฟล์คู่มือได้');
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', initManualEbookReader);
}
