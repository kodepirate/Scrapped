/**
 * Scrapped - Content Script
 * Injected into the active tab to detect and collect images.
 */

(function () {
  'use strict';

  // Handle re-injection: clean up old instance
  if (window.__scrappedInjected) {
    if (window.__scrappedCleanup) window.__scrappedCleanup();
  }
  window.__scrappedInjected = true;

  const collectedImages = new Map(); // url -> { width, height }
  let isActive = false;
  let observer = null;
  let scrollHandler = null;
  let minSize = 50;

  /**
   * Extract image URL, resolve to absolute
   */
  function resolveUrl(url) {
    if (!url || url.startsWith('data:') || url.startsWith('blob:')) return null;
    try {
      return new URL(url, window.location.href).href;
    } catch {
      return null;
    }
  }

  /**
   * Extract background-image URL from CSS
   */
  function extractBgUrl(bgImage) {
    if (!bgImage || bgImage === 'none') return null;
    const match = bgImage.match(/url\(["']?(.*?)["']?\)/);
    return match ? match[1] : null;
  }

  /**
   * Check if an image meets minimum size requirements
   */
  function meetsMinSize(el) {
    const rect = el.getBoundingClientRect();
    const w = el.naturalWidth || rect.width;
    const h = el.naturalHeight || rect.height;
    return w >= minSize && h >= minSize;
  }

  /**
   * Check if a URL looks like it points to an image
   */
  function looksLikeImageUrl(url) {
    if (!url) return false;
    // Direct image extension
    if (/\.(jpg|jpeg|png|gif|webp|svg|bmp|avif|tiff|ico)(\?.*)?$/i.test(url)) return true;
    // Common image CDN / hosting patterns
    if (/\/(images?|img|photos?|pics?|uploads?|media|assets|static)\//i.test(url)) return true;
    // URL contains image-related query params
    if (/[?&](image|img|photo|pic|src|url)=/i.test(url)) return true;
    // Common image CDN domains
    if (/\.(imgur|imgbox|imgbb|postimg|ibb|cloudinary|fastly|akamai|cdn)\./i.test(url)) return true;
    // URL path segments that suggest images
    if (/\/\d+x\d+\//i.test(url)) return true;
    return false;
  }

  /**
   * Add an image URL to the collection
   */
  function addImage(url, width = 0, height = 0) {
    if (!url || collectedImages.has(url)) return;
    collectedImages.set(url, { width, height });
    sendNewImage(url, { width, height });
  }

  /**
   * Process a single element for images
   */
  function processElement(el) {
    // === <img> tags ===
    if (el.tagName === 'IMG') {
      const src = el.src || el.getAttribute('data-src') || el.getAttribute('data-lazy-src')
        || el.getAttribute('data-original') || el.getAttribute('data-full')
        || el.getAttribute('data-image') || el.getAttribute('data-hi-res');
      const imgUrl = resolveUrl(src);

      // Check if this <img> is inside an <a> tag that links to a full-size image
      const parentLink = el.closest('a[href]');
      let linkedUrl = null;

      if (parentLink) {
        const href = parentLink.getAttribute('href');
        const resolved = resolveUrl(href);
        if (resolved) {
          // Check if the link points to an image (direct file or image-like URL)
          if (looksLikeImageUrl(resolved) || parentLink.getAttribute('target') === '_blank') {
            // If the link opens in a new tab and contains an image, it's likely the full version
            linkedUrl = resolved;
          }
        }
      }

      // Prefer the linked full-size URL, fall back to img src
      const bestUrl = linkedUrl || imgUrl;
      if (bestUrl && !collectedImages.has(bestUrl)) {
        if (el.complete && el.naturalWidth > 0) {
          if (el.naturalWidth < minSize || el.naturalHeight < minSize) return;
          addImage(bestUrl, el.naturalWidth, el.naturalHeight);
        } else {
          addImage(bestUrl);
        }
      }

      // Also check srcset for high-res alternatives
      const srcset = el.getAttribute('srcset');
      if (srcset) {
        const urls = srcset.split(',').map(s => s.trim().split(/\s+/)[0]);
        urls.forEach(u => {
          const resolved = resolveUrl(u);
          if (resolved) addImage(resolved);
        });
      }
    }

    // === <picture> / <source> tags ===
    if (el.tagName === 'SOURCE') {
      const srcset = el.getAttribute('srcset');
      if (srcset) {
        const urls = srcset.split(',').map(s => s.trim().split(/\s+/)[0]);
        urls.forEach(u => {
          const resolved = resolveUrl(u);
          if (resolved) addImage(resolved);
        });
      }
    }

    // === <a> tags linking to images ===
    if (el.tagName === 'A') {
      const href = el.getAttribute('href');
      if (href) {
        const resolved = resolveUrl(href);
        if (resolved && !collectedImages.has(resolved)) {
          // Direct image link
          if (looksLikeImageUrl(resolved)) {
            addImage(resolved);
          }
          // <a> that wraps an <img> child — the link likely opens the full version
          const childImg = el.querySelector('img');
          if (childImg && resolved) {
            // Link wraps an image, so the href is likely the full-size version
            addImage(resolved);
          }
        }
      }
    }

    // === Background images ===
    try {
      const style = window.getComputedStyle(el);
      const bgUrl = extractBgUrl(style.backgroundImage);
      if (bgUrl) {
        const url = resolveUrl(bgUrl);
        if (url) addImage(url);
      }
    } catch (e) {
      // Some elements may not support getComputedStyle
    }
  }

  /**
   * Scan entire document for images
   */
  function scanDocument() {
    const allElements = document.querySelectorAll('img, [style*="background"], a, source, picture, [data-src], [data-lazy-src]');
    allElements.forEach(processElement);

    // Also scan all elements for background-image (catches dynamically styled elements)
    document.querySelectorAll('*').forEach(el => {
      try {
        const style = window.getComputedStyle(el);
        if (style.backgroundImage && style.backgroundImage !== 'none') {
          processElement(el);
        }
      } catch (e) {}
    });
  }

  /**
   * Send a newly found image to the popup
   */
  function sendNewImage(url, info) {
    chrome.runtime.sendMessage({
      type: 'NEW_IMAGE',
      url: url,
      width: info.width,
      height: info.height
    });
  }

  /**
   * Start observing for new images
   */
  function startObserving() {
    // MutationObserver for dynamically added elements
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            processElement(node);
            // Also check children
            node.querySelectorAll?.('img, [style*="background"], a, source')?.forEach(processElement);
          }
        }

        // Attribute changes (e.g., lazy-loaded src)
        if (mutation.type === 'attributes' && mutation.target.nodeType === Node.ELEMENT_NODE) {
          processElement(mutation.target);
        }
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset', 'data-src', 'data-lazy-src', 'style']
    });

    // Scroll handler to re-scan on scroll (catches lazy-loaded images)
    let scrollTimeout;
    scrollHandler = () => {
      clearTimeout(scrollTimeout);
      scrollTimeout = setTimeout(() => {
        scanDocument();
      }, 300);
    };
    window.addEventListener('scroll', scrollHandler, { passive: true });
  }

  /**
   * Stop observing
   */
  function stopObserving() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (scrollHandler) {
      window.removeEventListener('scroll', scrollHandler);
      scrollHandler = null;
    }
  }

  // Expose cleanup for re-injection
  window.__scrappedCleanup = () => {
    stopObserving();
    collectedImages.clear();
  };

  /**
   * Handle messages from popup
   */
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'START_SCRAPING') {
      minSize = msg.minSize || 50;
      isActive = true;
      collectedImages.clear();
      scanDocument();
      startObserving();
      sendResponse({ success: true, count: collectedImages.size });
    }

    if (msg.type === 'STOP_SCRAPING') {
      isActive = false;
      stopObserving();
      sendResponse({ success: true, count: collectedImages.size });
    }

    if (msg.type === 'GET_IMAGES') {
      const images = [];
      collectedImages.forEach((info, url) => {
        images.push({ url, ...info });
      });
      sendResponse({ images });
    }

    if (msg.type === 'SET_MIN_SIZE') {
      minSize = msg.minSize || 50;
      sendResponse({ success: true });
    }

    // Proxy image loading through page context (has cookies/auth)
    if (msg.type === 'FETCH_AS_DATAURL') {
      const imgEl = new Image();
      imgEl.crossOrigin = 'anonymous';
      imgEl.referrerPolicy = 'no-referrer';

      const timeout = setTimeout(() => {
        // Try without crossOrigin as fallback
        const imgEl2 = new Image();
        imgEl2.referrerPolicy = 'no-referrer';
        imgEl2.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = imgEl2.naturalWidth;
            canvas.height = imgEl2.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(imgEl2, 0, 0);
            sendResponse({ dataUrl: canvas.toDataURL('image/png'), width: imgEl2.naturalWidth, height: imgEl2.naturalHeight });
          } catch {
            sendResponse({ dataUrl: null });
          }
        };
        imgEl2.onerror = () => sendResponse({ dataUrl: null });
        imgEl2.src = msg.url;
      }, 3000);

      imgEl.onload = () => {
        clearTimeout(timeout);
        try {
          const canvas = document.createElement('canvas');
          canvas.width = imgEl.naturalWidth;
          canvas.height = imgEl.naturalHeight;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(imgEl, 0, 0);
          sendResponse({ dataUrl: canvas.toDataURL('image/png'), width: imgEl.naturalWidth, height: imgEl.naturalHeight });
        } catch {
          sendResponse({ dataUrl: null });
        }
      };
      imgEl.onerror = () => {
        clearTimeout(timeout);
        // Retry without crossOrigin
        const imgEl2 = new Image();
        imgEl2.referrerPolicy = 'no-referrer';
        imgEl2.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = imgEl2.naturalWidth;
            canvas.height = imgEl2.naturalHeight;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(imgEl2, 0, 0);
            sendResponse({ dataUrl: canvas.toDataURL('image/png'), width: imgEl2.naturalWidth, height: imgEl2.naturalHeight });
          } catch {
            sendResponse({ dataUrl: null });
          }
        };
        imgEl2.onerror = () => sendResponse({ dataUrl: null });
        imgEl2.src = msg.url;
      };
      imgEl.src = msg.url;
    }

    return true; // Keep message channel open for async response
  });
})();
