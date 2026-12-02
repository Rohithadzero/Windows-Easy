// Runs in its own Electron utilityProcess: grabs a rectangle of the screen with
// plain GDI (StretchBlt at half size) and returns it as a small JPEG, for the
// dock's frosted glass. Electron's desktopCapturer blocks the main process for
// 0.7–2.4 s per call, which froze the drag hook and made the dock late; GDI on a
// small rectangle takes a few milliseconds and never touches the main process.
import koffi from 'koffi'
import sharp from 'sharp'

export interface CaptureRequest {
  id: number
  /** physical pixels */
  x: number
  y: number
  width: number
  height: number
}
export interface CaptureReply {
  id: number
  dataUrl?: string
  error?: string
}

const user32 = koffi.load('user32.dll')
const gdi32 = koffi.load('gdi32.dll')
const GetDC = user32.func('void* __stdcall GetDC(void* hwnd)')
const ReleaseDC = user32.func('int __stdcall ReleaseDC(void* hwnd, void* hdc)')
const CreateCompatibleDC = gdi32.func('void* __stdcall CreateCompatibleDC(void* hdc)')
const CreateCompatibleBitmap = gdi32.func('void* __stdcall CreateCompatibleBitmap(void* hdc, int w, int h)')
const SelectObject = gdi32.func('void* __stdcall SelectObject(void* hdc, void* obj)')
const SetStretchBltMode = gdi32.func('int __stdcall SetStretchBltMode(void* hdc, int mode)')
const SetBrushOrgEx = gdi32.func('bool __stdcall SetBrushOrgEx(void* hdc, int x, int y, void* prev)')
const StretchBlt = gdi32.func('bool __stdcall StretchBlt(void* dst, int dx, int dy, int dw, int dh, void* src, int sx, int sy, int sw, int sh, uint32_t rop)')
const GetDIBits = gdi32.func('int __stdcall GetDIBits(void* hdc, void* bmp, uint32_t start, uint32_t lines, void* bits, void* info, uint32_t usage)')
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(void* obj)')
const DeleteDC = gdi32.func('bool __stdcall DeleteDC(void* hdc)')

const HALFTONE = 4
const SRCCOPY = 0x00cc0020
const CAPTUREBLT = 0x40000000
const DIB_RGB_COLORS = 0

/** Screen rectangle → BGRA pixels at half size (the glass blurs it anyway). */
function grab(r: CaptureRequest): { data: Buffer; width: number; height: number } {
  const w = Math.max(1, Math.round(r.width / 2))
  const h = Math.max(1, Math.round(r.height / 2))
  const screen = GetDC(null)
  const mem = CreateCompatibleDC(screen)
  const bmp = CreateCompatibleBitmap(screen, w, h)
  const old = SelectObject(mem, bmp)
  try {
    SetStretchBltMode(mem, HALFTONE)
    SetBrushOrgEx(mem, 0, 0, null)
    if (!StretchBlt(mem, 0, 0, w, h, screen, r.x, r.y, r.width, r.height, SRCCOPY | CAPTUREBLT)) throw new Error('StretchBlt failed')
    // BITMAPINFOHEADER: 32-bit, top-down (negative height), uncompressed
    const info = Buffer.alloc(44)
    info.writeUInt32LE(40, 0)
    info.writeInt32LE(w, 4)
    info.writeInt32LE(-h, 8)
    info.writeUInt16LE(1, 12)
    info.writeUInt16LE(32, 14)
    const data = Buffer.alloc(w * h * 4)
    if (!GetDIBits(mem, bmp, 0, h, data, info, DIB_RGB_COLORS)) throw new Error('GetDIBits failed')
    return { data, width: w, height: h }
  } finally {
    SelectObject(mem, old)
    DeleteObject(bmp)
    DeleteDC(mem)
    ReleaseDC(null, screen)
  }
}

const port = (process as unknown as { parentPort: Electron.ParentPort }).parentPort
port.on('message', async (e: { data: CaptureRequest }) => {
  const r = e.data
  try {
    const { data, width, height } = grab(r)
    // BGRA → RGB (swap red and blue), then a light JPEG
    const jpeg = await sharp(data, { raw: { width, height, channels: 4 } })
      .removeAlpha()
      .recomb([
        [0, 0, 1],
        [0, 1, 0],
        [1, 0, 0]
      ])
      .jpeg({ quality: 78 })
      .toBuffer()
    port.postMessage({ id: r.id, dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` } satisfies CaptureReply)
  } catch (err) {
    port.postMessage({ id: r.id, error: (err as Error).message } satisfies CaptureReply)
  }
})
