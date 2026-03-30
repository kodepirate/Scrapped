/**
 * Scrapped - Popup Script
 * Manages UI state, communicates with content script, handles ZIP download.
 */

(function () {
  'use strict';

  // === DOM Elements ===
  const startBtn = document.getElementById('startBtn');
  const stopBtn = document.getElementById('stopBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const imageCount = document.getElementById('imageCount');
  const statusBar = document.getElementById('statusBar');
  const statusText = document.getElementById('statusText');
  const imageGrid = document.getElementById('imageGrid');
  const emptyState = document.getElementById('emptyState');
  const selectAllBtn = document.getElementById('selectAllBtn');
  const deselectAllBtn = document.getElementById('deselectAllBtn');
  const downloadBtn = document.getElementById('downloadBtn');
  const selectedCount = document.getElementById('selectedCount');
  const minSizeSelect = document.getElementById('minSize');
  const progressOverlay = document.getElementById('progressOverlay');
  const progressText = document.getElementById('progressText');
  const progressBar = document.getElementById('progressBar');
  const progressPercent = document.getElementById('progressPercent');
  const previewOverlayEl = document.getElementById('previewOverlay');
  const previewImage = document.getElementById('previewImage');
  const previewClose = document.getElementById('previewClose');
  const previewInfo = document.getElementById('previewInfo');

  // === State ===
  let images = new Map(); // url -> { width, height, selected }
  let isActive = false;
  let currentTabId = null;

  // === Helpers ===
  function updateBadge() {
    const count = images.size;
    imageCount.textContent = count;
    imageCount.classList.remove('pulse');
    void imageCount.offsetWidth; // Trigger reflow
    imageCount.classList.add('pulse');
  }

  function updateSelectedCount() {
    let count = 0;
    images.forEach(img => { if (img.selected) count++; });
    selectedCount.textContent = count;
    downloadBtn.disabled = count === 0;
  }

  function setStatus(text, active = false, error = false) {
    statusText.textContent = text;
    statusBar.classList.toggle('active', active);
    statusBar.classList.toggle('error', error);
  }

  function createImageCard(url, info) {
    const card = document.createElement('div');
    card.className = 'image-card selected';
    card.dataset.url = url;

    const img = document.createElement('img');
    img.src = url;
    img.alt = 'Scraped image';
    img.loading = 'lazy';
    img.referrerPolicy = 'no-referrer';
    let retried = false;
    img.onerror = async () => {
      // Try loading through content script (has page cookies/auth) — once only
      if (!retried && currentTabId) {
        retried = true;
        try {
          const response = await chrome.tabs.sendMessage(currentTabId, {
            type: 'FETCH_AS_DATAURL',
            url: url
          });
          if (response && response.dataUrl) {
            img.src = response.dataUrl;
            return;
          }
        } catch {}
      }
      // Show placeholder if content script proxy also failed
      img.style.display = 'none';
      const placeholder = document.createElement('div');
      placeholder.className = 'img-placeholder';
      placeholder.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <rect x="3" y="5" width="18" height="14" rx="2" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"/>
        <circle cx="8.5" cy="10.5" r="2" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"/>
        <path d="M3 16L8 12L11 14L16 9L21 13" stroke="rgba(255,255,255,0.3)" stroke-width="1.5"/>
      </svg>
      <span>${url.split('/').pop().substring(0, 20)}</span>`;
      card.insertBefore(placeholder, card.firstChild);
    };

    const check = document.createElement('div');
    check.className = 'check';
    check.innerHTML = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none">
      <path d="M2 6L5 9L10 3" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;

    card.appendChild(img);
    card.appendChild(check);

    // Size label
    if (info.width && info.height) {
      const sizeLabel = document.createElement('div');
      sizeLabel.className = 'img-size';
      sizeLabel.textContent = `${info.width}×${info.height}`;
      card.appendChild(sizeLabel);
    }

    // Toggle selection on click
    card.addEventListener('click', (e) => {
      e.stopPropagation();
      const imgData = images.get(url);
      if (imgData) {
        imgData.selected = !imgData.selected;
        card.classList.toggle('selected', imgData.selected);
        updateSelectedCount();
      }
    });

    // Double-click to preview full-size
    card.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      e.preventDefault();
      openPreview(url);
    });

    return card;
  }

  function checkEmpty() {
    if (images.size === 0) {
      if (!emptyState.parentElement) {
        imageGrid.appendChild(emptyState);
      }
      emptyState.style.display = 'flex';
    } else {
      emptyState.style.display = 'none';
    }
  }

  function addImage(url, info) {
    if (images.has(url)) return;
    images.set(url, { ...info, selected: true });
    emptyState.style.display = 'none';
    const card = createImageCard(url, info);
    imageGrid.appendChild(card);
    updateBadge();
    updateSelectedCount();
  }

  // === Get current tab ===
  // When running as a panel window, we must look at normal browser windows only,
  // not the panel popup window itself.
  async function getCurrentTab() {
    // Get all normal browser windows (excludes our popup-type panel)
    const allWindows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    if (allWindows.length === 0) return null;

    // Prioritize the focused window
    const sorted = allWindows.sort((a, b) => (b.focused ? 1 : 0) - (a.focused ? 1 : 0));

    for (const win of sorted) {
      const tabs = await chrome.tabs.query({ active: true, windowId: win.id });
      const tab = tabs.find(t =>
        t.url &&
        !t.url.startsWith('chrome://') &&
        !t.url.startsWith('chrome-extension://') &&
        !t.url.startsWith('about:')
      );
      if (tab) return tab;
    }
    return null;
  }

  // === Inject content script ===
  async function injectContentScript(tabId) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js']
      });
      return true;
    } catch (e) {
      console.error('Failed to inject content script:', e);
      setStatus('Cannot access this page', false, true);
      return false;
    }
  }

  // === Start Scraping ===
  startBtn.addEventListener('click', async () => {
    const tab = await getCurrentTab();
    if (!tab) {
      setStatus('No active tab found', false, true);
      return;
    }

    // Check if tab is a valid URL (not chrome://, about://, etc.)
    if (!tab.url || tab.url.startsWith('chrome://') || tab.url.startsWith('about:') || tab.url.startsWith('chrome-extension://')) {
      setStatus('Cannot scrape this page', false, true);
      return;
    }

    currentTabId = tab.id;

    // Inject content script
    const injected = await injectContentScript(tab.id);
    if (!injected) return;

    // Start scraping in content script
    const minSize = parseInt(minSizeSelect.value) || 50;

    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: 'START_SCRAPING',
        minSize
      });

      if (response && response.success) {
        isActive = true;
        startBtn.disabled = true;
        stopBtn.disabled = false;
        setStatus(`Scraping... scroll the page to find more images`, true);

        // Get initially found images
        const imgResponse = await chrome.tabs.sendMessage(tab.id, { type: 'GET_IMAGES' });
        if (imgResponse && imgResponse.images) {
          imgResponse.images.forEach(img => addImage(img.url, img));
        }
      }
    } catch (e) {
      console.error('Failed to start scraping:', e);
      setStatus('Error starting scraper', false, true);
    }
  });

  // === Stop Scraping ===
  stopBtn.addEventListener('click', async () => {
    if (!currentTabId) return;

    try {
      await chrome.tabs.sendMessage(currentTabId, { type: 'STOP_SCRAPING' });
    } catch (e) {}

    isActive = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    setStatus(`Scraping stopped • ${images.size} images found`);
  });

  // === Min Size Change ===
  minSizeSelect.addEventListener('change', async () => {
    if (!isActive || !currentTabId) return;
    const minSize = parseInt(minSizeSelect.value) || 50;
    try {
      await chrome.tabs.sendMessage(currentTabId, {
        type: 'SET_MIN_SIZE',
        minSize
      });
    } catch (e) {}
  });

  // === Select All / Deselect All ===
  selectAllBtn.addEventListener('click', () => {
    images.forEach((img) => { img.selected = true; });
    document.querySelectorAll('.image-card').forEach(card => card.classList.add('selected'));
    updateSelectedCount();
  });

  deselectAllBtn.addEventListener('click', () => {
    images.forEach((img) => { img.selected = false; });
    document.querySelectorAll('.image-card').forEach(card => card.classList.remove('selected'));
    updateSelectedCount();
  });

  // === ZIP Download Utilities ===

  /**
   * Get file extension from URL
   */
  function getExtension(url) {
    try {
      const pathname = new URL(url).pathname;
      const ext = pathname.split('.').pop().split('?')[0].toLowerCase();
      const validExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg', 'bmp', 'avif', 'tiff', 'ico'];
      return validExts.includes(ext) ? ext : 'jpg';
    } catch {
      return 'jpg';
    }
  }

  /**
   * Get filename from URL
   */
  function getFilename(url, index) {
    try {
      const pathname = new URL(url).pathname;
      const parts = pathname.split('/');
      const lastPart = parts[parts.length - 1];
      if (lastPart && lastPart.includes('.')) {
        return lastPart.split('?')[0].substring(0, 100);
      }
    } catch {}
    const ext = getExtension(url);
    return `image_${String(index + 1).padStart(4, '0')}.${ext}`;
  }

  /**
   * Fetch a single image as ArrayBuffer with retry
   */
  async function fetchImage(url, retries = 2) {
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await fetch(url, {
          mode: 'cors',
          credentials: 'omit',
          referrerPolicy: 'no-referrer'
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        // Validate the response is actually an image
        const contentType = response.headers.get('Content-Type') || '';
        if (contentType && !contentType.startsWith('image/') && !contentType.startsWith('application/octet-stream')) {
          console.warn(`Skipping ${url}: not an image (${contentType})`);
          return null;
        }

        const buffer = await response.arrayBuffer();
        // Skip suspiciously small responses (likely error pages)
        if (buffer.byteLength < 100) {
          console.warn(`Skipping ${url}: response too small (${buffer.byteLength} bytes)`);
          return null;
        }
        return buffer;
      } catch (e) {
        if (attempt === retries) {
          console.warn(`Failed to fetch ${url}:`, e.message);
          return null;
        }
        await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
      }
    }
    return null;
  }

  // === Download ZIP (runs entirely in popup context) ===
  downloadBtn.addEventListener('click', async () => {
    const selectedUrls = [];
    images.forEach((img, url) => {
      if (img.selected) selectedUrls.push(url);
    });

    if (selectedUrls.length === 0) return;

    // Show progress overlay
    progressOverlay.classList.add('active');
    progressText.textContent = `Downloading 0 of ${selectedUrls.length} images...`;
    progressBar.style.width = '0%';
    progressPercent.textContent = '0%';
    downloadBtn.disabled = true;

    try {
      const zip = new JSZip();
      const imgFolder = zip.folder('scraped_images');
      const total = selectedUrls.length;
      let completed = 0;
      let succeeded = 0;
      const usedNames = new Set();

      // Batch fetching (5 at a time)
      const batchSize = 5;
      for (let i = 0; i < total; i += batchSize) {
        const batch = selectedUrls.slice(i, i + batchSize);
        const results = await Promise.all(
          batch.map(async (url, batchIdx) => {
            const globalIdx = i + batchIdx;
            let name = getFilename(url, globalIdx);

            // Ensure unique filenames
            let baseName = name;
            let counter = 1;
            while (usedNames.has(name)) {
              const parts = baseName.split('.');
              const ext = parts.pop();
              name = `${parts.join('.')}_${counter}.${ext}`;
              counter++;
            }
            usedNames.add(name);

            const data = await fetchImage(url);
            return { name, data };
          })
        );

        for (const { name, data } of results) {
          completed++;
          if (data) {
            imgFolder.file(name, data);
            succeeded++;
          }

          const percent = Math.round((completed / total) * 100);
          progressText.textContent = `Downloading ${completed} of ${total} images...`;
          progressBar.style.width = `${percent}%`;
          progressPercent.textContent = `${percent}%`;
        }
      }

      // Generate ZIP blob
      progressText.textContent = 'Creating ZIP file...';

      const blob = await zip.generateAsync({
        type: 'blob',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 }
      });

      // Trigger download via anchor element (works reliably in popup)
      const blobUrl = URL.createObjectURL(blob);
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `scrapped_images_${timestamp}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);

      // Clean up blob URL after a short delay
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      // Show complete
      progressText.textContent = `Done! ${succeeded} of ${total} images saved.`;
      progressBar.style.width = '100%';
      progressPercent.textContent = total - succeeded > 0
        ? `${total - succeeded} failed`
        : 'Complete!';

      setTimeout(() => {
        progressOverlay.classList.remove('active');
        downloadBtn.disabled = false;
        updateSelectedCount();
      }, 2500);

    } catch (err) {
      console.error('ZIP creation failed:', err);
      progressText.textContent = `Error: ${err.message}`;
      progressPercent.textContent = 'Failed';
      setTimeout(() => {
        progressOverlay.classList.remove('active');
        downloadBtn.disabled = false;
        updateSelectedCount();
      }, 3000);
    }
  });

  // === Listen for messages from content script ===
  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg.type === 'NEW_IMAGE') {
      addImage(msg.url, { width: msg.width, height: msg.height });
    }
  });

  // === Image Preview ===
  function openPreview(url) {
    previewImage.src = url;
    previewInfo.textContent = url.split('/').pop().substring(0, 60);
    previewOverlayEl.classList.add('active');
  }

  function closePreview() {
    previewOverlayEl.classList.remove('active');
    previewImage.src = '';
  }

  previewClose.addEventListener('click', (e) => {
    e.stopPropagation();
    closePreview();
  });

  previewOverlayEl.addEventListener('click', (e) => {
    if (e.target === previewOverlayEl) closePreview();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closePreview();
  });

  // === Refresh / Reset ===
  refreshBtn.addEventListener('click', async () => {
    // Stop scraping if currently active
    if (isActive && currentTabId) {
      try {
        await chrome.tabs.sendMessage(currentTabId, { type: 'STOP_SCRAPING' });
      } catch (e) {}
    }

    // Reset local state
    images.clear();
    updateBadge();
    updateSelectedCount();

    // Clear grid UI
    const cards = imageGrid.querySelectorAll('.image-card');
    cards.forEach(card => card.remove());
    checkEmpty();

    // Reset UI controls
    isActive = false;
    currentTabId = null;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    setStatus('Ready to scrape');
  });

  // === Init ===
  checkEmpty();
})();
