// Tiny Win32 bridge (koffi FFI) for things the hook library can't tell us.
import koffi from 'koffi'

const user32 = koffi.load('user32.dll')
const POINT = koffi.struct('WE_POINT', { x: 'long', y: 'long' })

const FindWindowExW = user32.func('void* __stdcall FindWindowExW(void* parent, void* after, str16 cls, str16 name)')
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* hwnd)')
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ WE_POINT* p)')
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)')

/**
 * True while Windows shows a shell drag image, i.e. files (or other shell
 * data) are being dragged out of Explorer, the desktop, a browser, etc.
 * Ordinary "hold the button and scroll" (text selection, window moves)
 * never creates one, so scrolling there is left alone.
 */
export function shellDragActive(): boolean {
  let h: unknown = null
  for (let i = 0; i < 8; i++) {
    h = FindWindowExW(null, h, 'SysDragImage', null)
    if (!h) return false
    if (IsWindowVisible(h)) return true
  }
  return false
}

/**
 * Wiggle the cursor by one pixel and back. OLE only re-checks which window is
 * under the cursor on mouse movement, so this makes the freshly shown wheel
 * receive DragEnter (and learn the file type) even if the hand is still.
 */
export function nudgeCursor() {
  const p = { x: 0, y: 0 }
  if (!GetCursorPos(p)) return
  SetCursorPos(p.x + 1, p.y)
  setTimeout(() => SetCursorPos(p.x, p.y), 16)
}
