# Windows Easy

**Drag any file, then roll your scroll wheel.** A liquid wheel appears under the cursor.

1. **Inner ring: pick a section by pushing the mouse toward it.** The sections never move, so it becomes muscle memory:

   ```
        Open      Convert     Compress
        Tools        💧        Share
        Info     Organize       Copy
   ```

2. **Outer ring: the section's options pour out around it.** Scroll to move the droplet, then let go of the file on the wheel to run the option. (If you scroll before choosing a direction, Convert opens.)

| Section | What it offers (only what fits the file) |
|---|---|
| **Convert** (↑) | jpg, png, webp, avif, gif, tiff, bmp, ico, pdf · mp4, webm, mkv, mov, gif, mp3 · wav, flac, ogg … · pdf → png/txt · md/docx/html → pdf · csv ↔ json ↔ xlsx ↔ yaml ↔ xml · images → one PDF · folder: convert everything inside |
| **Compress** (↗) | smaller image / video / audio, ZIP, 7Z, extract archives |
| **Share** (→) | Windows Share sheet, phone via QR, WhatsApp, Telegram, Discord, Email, Bluetooth, OneDrive / Google Drive / Dropbox |
| **Copy** (↘) | the file itself, the image (paste into chats), the text, the path, the name, Base64 |
| **Organize** (↓) | move to Desktop / Documents / Downloads / Pictures / Videos / Music, duplicate, date-prefix the name, put into a new folder |
| **Info** (↙) | details (size, dimensions, length, pages…), SHA-256, MD5, Windows Properties |
| **Tools** (←) | images: rotate, mirror, half size, fit 1080p, square, black & white, strip GPS/metadata · video: mute, rotate, 720p, thumbnail, 2× speed · audio: normalize, louder, mono, trim silence · PDF: split, rotate, reverse, cover · JSON: pretty/minify · CSV: unique rows · folders: list, find duplicates, flatten |
| **Open** (↖) | open, open with…, Explorer, Terminal here, Notepad, Print |

Everything runs locally on your PC and nothing is uploaded. Tools and conversions always write a new file next to the original (`photo (rotated).jpg`). Organize is the only section that moves or renames, and it never overwrites anything.

- The wheel only opens while a **file** is being dragged. Windows shows a drag image then, so holding the button to select text and scrolling is left alone.
- Drag off the wheel to dismiss it, and scroll again to reopen it somewhere else. **Esc** also closes it.

Other ways in, no drag needed:
- **Tray icon**: *Choose files…*
- **Explorer**: right-click → Send to → **Windows Easy**
- **Main window**: drop files on it

## Install

Download `WindowsEasy-Setup-<version>.exe` from the Releases page and run it. The installer:
- installs per-user (no admin needed);
- lets you pick the folder;
- adds Start-menu and Desktop shortcuts;
- registers a normal uninstaller under *Settings → Apps*.

Uninstalling also removes the Send To entry and the start-with-Windows entry.

The installer is not code-signed. On first run, Windows SmartScreen shows *"Windows protected your PC"*: click **More info → Run anyway**.

## Develop

```bash
npm install
npm run build:helper     # compiles native/share-helper/share-helper.exe with Windows' built-in csc.exe
npm run dev              # starts in the tray
npm test                 # every converter on real files, catalog rules, phone-share server
npm run e2e              # launches the real app, drives the wheel, screenshots to test/.tmp/shots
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
| PDF | png / jpg (each page), txt, docx* |
| Markdown, txt, html, docx | pdf, html, txt, md |
| doc, odt, rtf, pptx, ppt, odp, xlsx → pdf / docx / odt | *needs [LibreOffice](https://www.libreoffice.org/) (free)* |
| csv, tsv, json, xlsx, xls, ods, yaml, xml | each other |
| zip, 7z, rar, tar, gz, … | extract, re-pack as zip / 7z |
| Folders | zip, 7z, or "convert every image/video/audio/doc inside" (mirrored copy) |
| Several images or PDFs | one combined PDF |

Outputs land next to the original (`photo.webp`, or `photo (1).webp` if that name is taken). In Settings you can send them all to one folder instead.

## Design

- **The wheel is the only liquid surface.** It's refractive glass over a snapshot of your desktop, and the selection is a water droplet that stretches toward the next option, wobbles when it lands and splashes tiny droplets.
- **The rest of the app is monochrome:** white, greys and black, following your Windows light/dark setting.
- **Motion is iOS 26-style.** Selection pills stretch toward their target and settle with a little wobble, switch thumbs elongate while pressed, buttons spring back, and pages sharpen in from a soft blur.
- *Settings → Liquid motion* turns the effects off.

## How it works

```
src/main/input/globalInput.ts  low-level mouse hook (uiohook): drag + scroll → open, further notches → move
src/main/input/win32.ts        koffi FFI: "is a shell drag image showing?" + 1px cursor nudge
src/main/windows/wheel.ts      transparent always-on-top wheel window at the cursor; desktop snapshot
src/renderer/wheel/glass.ts    WebGL2 shader: refractive glass ring, metaball droplet lens, ripples
src/renderer/wheel/physics.ts  droplet springs (stretch / wobble) + splash particles
src/renderer/main/liquid.ts    two-edge spring that makes selection pills stretch like liquid
src/main/engine/               conversion engine, runs in an Electron utilityProcess
src/main/share/                share targets, LAN QR server, clipboard
native/share-helper/           tiny C# exe: Explorer "Share" verb + MAPI mail with attachments
```

When the wheel appears mid-drag, it nudges the cursor by one pixel so Windows hands the drag to it. From the drag it learns the file type and fills in the Convert section. After the drop, the real files are re-checked; if the guess was wrong, the wheel reopens in place with the correct options.

## Known limits

- The first scroll notch that opens the wheel also reaches the window underneath, e.g. Explorer may scroll one step. The hook can observe the wheel but not swallow it.
- WhatsApp / Telegram / Discord have no "attach this file" API. The file goes on your clipboard and the app opens; press **Ctrl+V** in a chat.
- Email attaches directly in MAPI clients (classic Outlook, Thunderbird). The new Outlook app opens a blank mail with the file on the clipboard instead.
- Phone sharing needs the phone on the same Wi-Fi. Windows Firewall asks once.
- Drags from apps running *as administrator* aren't visible to a normal-privilege hook.
- The wheel is excluded from screen capture. That's how it reads the desktop behind itself.
