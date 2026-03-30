# Scrapped — Image Scraper

<p align="center">
  <img src="icons/icon128.png" alt="Scrapped Logo" width="96" />
</p>

<p align="center">
  <strong>A powerful Chrome extension that scrapes, previews, and downloads images from any website.</strong><br>
  Scroll to discover · Select what you want · Export as ZIP
</p>
 
<p align="center">
  <img src="https://img.shields.io/badge/manifest-v3-7c3aed?style=flat-square" alt="Manifest V3" />
  <img src="https://img.shields.io/badge/version-1.1.0-10b981?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/license-MIT-64748b?style=flat-square" alt="License" />
</p>

---

## ✨ Features

| Feature | Description |
|---------|-------------|
| **Always-On-Top Panel** | Stays visible even when you switch tabs or minimize the browser |
| **Smart Detection** | Finds images in `<img>`, `<a>`, `<picture>`, `srcset`, background images, and lazy-loaded content |
| **Full-Size Priority** | Automatically prefers linked full-resolution images over thumbnails |
| **Live Scrolling** | Discovers new images in real-time as you scroll through pages |
| **Image Preview** | Double-click any image for a full-size lightbox preview |
| **Batch Download** | Select images and export them all as a single ZIP file |
| **Protected Image Proxy** | Loads referrer-protected images through the page context |
| **Size Filtering** | Filter by minimum dimensions (All, 50px+, 100px+, 200px+, 500px+) |

## 📸 How It Works

1. **Click the Scrapped icon** in the Chrome toolbar — a panel window opens
2. **Hit "Start Scraping"** — the extension scans the page for images
3. **Scroll the page** — new images are detected automatically as they load
4. **Select / deselect** images with a single click, or use **Select All / None**
5. **Double-click** any image to preview it full-size
6. **Download ZIP** — all selected images are fetched, zipped, and saved

## 🚀 Installation

### From Source (Developer Mode)

1. **Clone or download** this repository:
   ```bash
   git clone https://github.com/yourusername/scrapped.git
   ```

2. Open **Chrome** and navigate to:
   ```
   chrome://extensions
   ```

3. Enable **Developer mode** (toggle in the top-right corner)

4. Click **"Load unpacked"** and select the `scrapped` folder

5. The Scrapped icon will appear in your Chrome toolbar — you're ready to go!

## 📂 Project Structure

```
scrapped/
├── manifest.json          # Extension configuration (Manifest V3)
├── background.js          # Service worker — panel management & ZIP fallback
├── content.js             # Content script — image detection & proxy
├── popup.html             # Panel UI markup
├── popup.css              # Panel styles
├── popup.js               # Panel logic — UI, downloads, preview
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── lib/
    └── jszip.min.js       # ZIP generation library
```

## 🏗️ Architecture

```
┌─────────────────────┐     chrome.action.onClicked     ┌──────────────────┐
│   Background.js     │ ──────────────────────────────▶  │   Panel Window   │
│   (Service Worker)  │                                  │  (popup.html/js) │
│                     │  ◀─── chrome.runtime.sendMessage │                  │
└─────────────────────┘                                  └────────┬─────────┘
                                                                  │
                                                    chrome.tabs.sendMessage
                                                                  │
                                                         ┌────────▼─────────┐
                                                         │   Content.js     │
                                                         │  (Page Context)  │
                                                         │                  │
                                                         │ • Image scanning │
                                                         │ • MutationObserver│
                                                         │ • Data URL proxy │
                                                         └──────────────────┘
```

## ⚙️ Permissions

| Permission | Why It's Needed |
|-----------|-----------------|
| `activeTab` | Access the current tab to inject the content script |
| `tabs` | Query browser tabs to find the active page from the panel window |
| `scripting` | Inject the content script into web pages |
| `downloads` | Trigger ZIP file downloads |
| `<all_urls>` (host) | Fetch images cross-origin for ZIP packaging |

## 🛡️ Privacy

- **No data collection** — all processing happens locally in your browser
- **No external servers** — images are fetched directly and zipped client-side
- **No tracking** — zero analytics, telemetry, or third-party scripts

## 🔧 Technical Notes

- Built on **Manifest V3** with a background service worker
- **JSZip** handles client-side ZIP generation with DEFLATE compression
- Protected images are proxied through the content script using Canvas `toDataURL()`
- The panel window uses `chrome.windows.create({ type: 'popup' })` to persist across tab switches
- Tab detection queries only `normal` window types to avoid targeting the panel itself

## 📄 License

MIT License — feel free to use, modify, and distribute.

---

<p align="center">
  <sub>Built with ☕ and persistence</sub>
</p>
