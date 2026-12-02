# Windows Easy

**Drag any file or folder toward the edge of your screen.** A dock slides in, like an auto-hidden taskbar with macOS Dock motion. Nothing is on screen the rest of the time.

1. **Drop it on the dock.** It reads the real file and shows only what fits it. Dropping on a section's tile opens that section straight away.
2. **Pick a section, then an option.** Hover or click a section and its options slide out beside the dock. Click one to run it; the tile bounces and the dock slides away.

```
                          ┌──────────────┐ ┌──────┐
                          │ Convert to   │ │ Drop │
                          │ ▸ JPG        │ │  ⇄   │ Convert
                          │   WEBP       │ │  ▣   │ Compress
                          │   AVIF  …    │ │  ⇪   │ Share
                          └──────────────┘ │  ❐   │ Copy
                                           │  ▭   │ Organize
                                           │  ⓘ   │ Info
                                           │  🔧  │ Tools
                                           │  ↗   │ Open
                                           └──────┘▕ screen edge
```

The dock lives on the **right** edge by default; *Settings → Dock → Screen edge* (or the tray menu) moves it to the **left** or **top**.

| Section | What it offers (only what fits the file) |
|---|---|
| **Convert** | jpg, png, webp, avif, gif, tiff, bmp, ico, pdf · mp4, webm, mkv, mov, gif, mp3 · wav, flac, ogg … · pdf → png/txt/Word · md/docx/html → pdf · csv ↔ json ↔ xlsx ↔ yaml ↔ xml · images → one PDF · folder: convert everything inside |
| **Compress** | smaller image / video / audio, ZIP, 7Z, extract archives |
| **Share** | Windows Share sheet, phone via QR, WhatsApp, Telegram, Discord, Email, Bluetooth, OneDrive / Google Drive / Dropbox |
| **Copy** | the file itself, the image (paste into chats), the text, the path, the name, Base64 |
| **Organize** | move to Desktop / Documents / Downloads / Pictures / Videos / Music, duplicate, date-prefix the name, put into a new folder |
| **Info** | details (size, dimensions, length, pages…), SHA-256, MD5, Windows Properties |
| **Tools** | images: rotate, mirror, half size, fit 1080p, square, black & white, strip GPS/metadata · video: mute, rotate, 720p, thumbnail, 2× speed · audio: normalize, louder, mono, trim silence · PDF: split, rotate, reverse, cover · JSON: pretty/minify · CSV: unique rows · folders: list, find duplicates, flatten |
| **Open** | open, open with…, Explorer, Terminal here, Notepad, Print |

Everything runs locally on your PC and nothing is uploaded. Tools and conversions always write a new file next to the original (`photo (rotated).jpg`). Organize is the only section that moves or renames, and it never overwrites anything.

- **Links work too.** Drag a link out of Chrome, Edge or Firefox: save the page as PDF, download what it points to, copy it (plain, without tracking, as Markdown), share it to your phone (QR) or WhatsApp / Telegram / Email, make a QR code, or drop a shortcut on the Desktop. Things made from a link go to Downloads (or your output folder).
- The dock only appears while a **file, folder or link** is being dragged. Windows shows a drag image then, so selecting text or moving windows near the edge is left alone.
- Drag away without dropping and it slides back out. In the dock: **arrow keys** move between sections and options, **Enter** runs, **Esc** goes back or closes. Clicking elsewhere also closes it.

Other ways in, no drag needed:
- **Tray icon**: *Choose files…* (opens the dock with those files)
- **Explorer**: right-click any file, folder or folder background → **Windows Easy** (on Windows 11 under *Show more options*), or Send to → **Windows Easy**
- **Main window**: drop files on it

## Install

Download `WindowsEasy-Setup-<version>.exe` from the Releases page and run it. The installer:
- installs per-user (no admin needed);
- lets you pick the folder;
- adds Start-menu and Desktop shortcuts;
- registers a normal uninstaller under *Settings → Apps*.

Uninstalling also removes the right-click entry, the Send To entry and the start-with-Windows entry.

The installer is not code-signed. On first run, Windows SmartScreen shows *"Windows protected your PC"*: click **More info → Run anyway**.

## Develop

```bash
npm install
npm run build:helper     # compiles native/share-helper/share-helper.exe with Windows' built-in csc.exe
npm run dev              # starts in the tray
npm test                 # every converter on real files, catalog rules, phone-share server
npm run e2e              # launches the real app, drives the dock, screenshots to test/.tmp/shots
```

## Making a GitHub release

1. Bump `"version"` in `package.json` (e.g. `npm version 1.0.1 --no-git-tag-version`).
2. `npm run dist`. It builds the installer and checksums into `dist/`:
   - `dist/WindowsEasy-Setup-<version>.exe`
   - `dist/SHA256SUMS.txt`
3. On GitHub: **Releases → Draft a new release**, tag `v<version>`, and attach both files. With the GitHub CLI that's:
   ```bash
   gh release create v1.0.0 dist/WindowsEasy-Setup-1.0.0.exe dist/SHA256SUMS.txt --title "Windows Easy 1.0.0" --notes "First release"
   ```

The build never publishes anything by itself (`publish: null` in `electron-builder.yml`).

## What converts to what

| Input | Outputs |
|---|---|
| Images: jpg, png, webp, avif, gif, tiff, bmp, svg, heic, ico | jpg, jpeg, png, webp, avif, gif, tiff, bmp, ico, pdf (+ mp4 for GIFs) |
| Video: mp4, mkv, mov, avi, webm, wmv, flv, … | mp4, webm, mkv, mov, avi, gif, mp3, wav |
| Audio: mp3, wav, aac, m4a, flac, ogg, opus, wma, … | mp3, wav, aac, m4a, flac, ogg, opus |
| PDF | png / jpg (each page), txt, **docx (editable Word)**. Scanned PDFs are read with Windows' built-in OCR |
| Markdown, txt, html, docx | pdf, html, txt, md |
| doc, odt, rtf, pptx, ppt, odp, xlsx → pdf / docx / odt | *needs [LibreOffice](https://www.libreoffice.org/) (free)* |
| csv, tsv, json, xlsx, xls, ods, yaml, xml | each other |
| zip, 7z, rar, tar, gz, … | extract, re-pack as zip / 7z |
| Folders | zip, 7z, or "convert every image/video/audio/doc inside" (mirrored copy) |
| Several images or PDFs | one combined PDF |

Outputs land next to the original (`photo.webp`, or `photo (1).webp` if that name is taken). In Settings you can send them all to one folder instead.

## Design

- **The dock is frosted glass** over a snapshot of your desktop, monochrome, following your Windows light/dark setting. So is the rest of the app: white, greys and black.
- **Motion is macOS-Dock style.** The dock glides in from the edge with a soft spring while its tiles cascade in, tiles magnify as the pointer passes over them, the chosen tile bounces like a launching app, and option panels slide out of their tile and sharpen in from a blur.
- Selection pills stretch toward their target like liquid and settle with a little wobble.
- *Settings → Liquid motion* (or Windows' own "Animation effects" setting) turns the effects off.

## How it works

```
src/main/input/globalInput.ts  low-level mouse hook (uiohook): spots a file drag, streams its position
src/main/input/win32.ts        koffi FFI: "is a shell drag image showing?", 1px cursor nudge, no DWM fade
src/main/windows/dock.ts       transparent always-on-top dock window on the chosen edge; desktop snapshot
src/renderer/dock/Dock.tsx     the dock: tiles, magnification, options panel, keyboard
src/renderer/main/liquid.ts    two-edge spring that makes selection pills stretch like liquid
src/main/engine/               conversion engine, runs in an Electron utilityProcess
src/main/share/                share targets, LAN QR server, clipboard
native/share-helper/           tiny C# exe: Explorer "Share" verb + MAPI mail with attachments
```

When a file drag starts, the desktop is snapshotted in the background (for the glass). Once the drag comes within ~56 px of the edge (only an outer screen edge, not one shared with another monitor), the dock window appears flush with that edge and nudges the cursor by one pixel so Windows hands the drag to it. On drop it gets the real paths, detects the file types and switches to choosing in place, widening only then so it never swallows drops meant for windows beside it.

## Known limits

- WhatsApp / Telegram / Discord have no "attach this file" API. The file goes on your clipboard and the app opens; press **Ctrl+V** in a chat.
- Email attaches directly in MAPI clients (classic Outlook, Thunderbird). The new Outlook app opens a blank mail with the file on the clipboard instead.
- Phone sharing needs the phone on the same Wi-Fi. Windows Firewall asks once.
- Drags from apps running *as administrator* aren't visible to a normal-privilege hook.
- Drags from apps that don't show a Windows drag image don't bring up the dock; use the right-click menu or tray instead.
- The dock is excluded from screen capture. That's how it reads the desktop behind itself.
