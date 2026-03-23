/**
 * Scrapped - Background Service Worker
 * Handles ZIP generation, download, and panel window management.
 */

importScripts('lib/jszip.min.js');

// === Panel Window Management ===
let panelWindowId = null;

/**
 * Open the Scrapped panel as a standalone window (stays open on tab switch / minimize)
 */
chrome.action.onClicked.addListener(async () => {
  // If panel is already open, focus it
  if (panelWindowId !== null) {
    try {
      const existing = await chrome.windows.get(panelWindowId);
      if (existing) {
        await chrome.windows.update(panelWindowId, { focused: true });
        return;
      }
    } catch {
      // Window was closed, reset
      panelWindowId = null;
    }
  }

  // Get the current screen size to position in top-right
  const currentWindow = await chrome.windows.getCurrent();
  const panelWidth = 415;
  const panelHeight = 560;
  const left = (currentWindow.left + currentWindow.width) - panelWidth - 20;
  const top = currentWindow.top + 40;

  const panelWindow = await chrome.windows.create({
    url: chrome.runtime.getURL('popup.html'),
    type: 'popup',
    width: panelWidth,
    height: panelHeight,
    left: Math.max(0, left),
    top: Math.max(0, top),
    focused: true
  });

  panelWindowId = panelWindow.id;
});

// Clean up when the panel window is closed
chrome.windows.onRemoved.addListener((windowId) => {
  if (windowId === panelWindowId) {
    panelWindowId = null;
  }
});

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
      // Clean up the filename
      return lastPart.split('?')[0].substring(0, 100);
    }
  } catch {}
  const ext = getExtension(url);
  return `image_${String(index + 1).padStart(4, '0')}.${ext}`;
}

/**
 * Fetch a single image as blob with retry
 */
async function fetchImage(url, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch(url, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: {
          'Accept': 'image/*'
        }
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.arrayBuffer();
    } catch (e) {
      if (attempt === retries) {
        console.warn(`Failed to fetch ${url}:`, e.message);
        return null;
      }
      // Wait before retry
      await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
    }
  }
  return null;
}

/**
 * Create ZIP and trigger download
 */
async function createAndDownloadZip(imageUrls, tabId) {
  const zip = new JSZip();
  const imgFolder = zip.folder('scraped_images');
  const total = imageUrls.length;
  let completed = 0;
  let succeeded = 0;
  const usedNames = new Set();

  // Batch fetching (5 at a time)
  const batchSize = 5;
  for (let i = 0; i < total; i += batchSize) {
    const batch = imageUrls.slice(i, i + batchSize);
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

      // Send progress
      chrome.runtime.sendMessage({
        type: 'DOWNLOAD_PROGRESS',
        completed,
        total,
        succeeded,
        percent: Math.round((completed / total) * 100)
      });
    }
  }

  // Generate ZIP
  chrome.runtime.sendMessage({
    type: 'DOWNLOAD_PROGRESS',
    completed: total,
    total,
    succeeded,
    percent: 100,
    status: 'zipping'
  });

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 }
  });

  // Create download URL
  const reader = new FileReader();
  return new Promise((resolve) => {
    reader.onload = () => {
      const dataUrl = reader.result;
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      chrome.downloads.download({
        url: dataUrl,
        filename: `scrapped_images_${timestamp}.zip`,
        saveAs: true
      }, (downloadId) => {
        chrome.runtime.sendMessage({
          type: 'DOWNLOAD_COMPLETE',
          succeeded,
          failed: total - succeeded,
          total
        });
        resolve(downloadId);
      });
    };
    reader.readAsDataURL(blob);
  });
}

/**
 * Listen for messages
 */
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'CREATE_ZIP') {
    createAndDownloadZip(msg.urls, msg.tabId)
      .then(() => sendResponse({ success: true }))
      .catch((err) => {
        console.error('ZIP creation failed:', err);
        sendResponse({ success: false, error: err.message });
      });
    return true; // Keep channel open
  }
});
