// Tiny Win32 bridge (koffi FFI): drag detection, cursor nudge, window/process tweaks.
import koffi from 'koffi'

const user32 = koffi.load('user32.dll')
const dwmapi = koffi.load('dwmapi.dll')
const kernel32 = koffi.load('kernel32.dll')
const POINT = koffi.struct('WE_POINT', { x: 'long', y: 'long' })
const POWER_THROTTLING = koffi.struct('WE_POWER_THROTTLING', { Version: 'uint32_t', ControlMask: 'uint32_t', StateMask: 'uint32_t' })

const FindWindowExW = user32.func('void* __stdcall FindWindowExW(void* parent, void* after, str16 cls, str16 name)')
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(void* hwnd)')
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ WE_POINT* p)')
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)')
const DwmSetWindowAttribute = dwmapi.func('long __stdcall DwmSetWindowAttribute(void* hwnd, uint32_t attr, _In_ int32_t* value, uint32_t size)')
const DWMWA_TRANSITIONS_FORCEDISABLED = 3
const OpenProcess = kernel32.func('void* __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)')
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void* h)')
const SetProcessWorkingSetSize = kernel32.func('bool __stdcall SetProcessWorkingSetSize(void* h, intptr_t min, intptr_t max)')
const GetCurrentProcess = kernel32.func('void* __stdcall GetCurrentProcess()')
const SetProcessInformation = kernel32.func('bool __stdcall SetProcessInformation(void* h, int cls, _In_ WE_POWER_THROTTLING* info, uint32_t size)')
const ProcessPowerThrottling = 4
const PROCESS_POWER_THROTTLING_EXECUTION_SPEED = 0x1
const PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION = 0x4

// ---------------------------------------------------------------- drag watching without any hook

const GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vk)')

const VK_LBUTTON = 0x01
const VK_RBUTTON = 0x02
const VK_ESCAPE = 0x1b
const down = (vk: number) => (GetAsyncKeyState(vk) & 0x8000) !== 0

/** Is a mouse button physically held right now (either one: drags can be right-button too)? */
export const mouseButtonDown = () => down(VK_LBUTTON) || down(VK_RBUTTON)
export const escapeDown = () => down(VK_ESCAPE)

/**
 * Opt this process out of Windows power throttling (EcoQoS). A tray app with no
 * visible window gets throttled on battery: its timers (the 16 ms drag tracking)
 * fire late and coarse, and the dock feels slow.
 */
export function optOutOfPowerThrottling() {
  try {
    const state = { Version: 1, ControlMask: PROCESS_POWER_THROTTLING_EXECUTION_SPEED | PROCESS_POWER_THROTTLING_IGNORE_TIMER_RESOLUTION, StateMask: 0 }
    return SetProcessInformation(GetCurrentProcess(), ProcessPowerThrottling, state, 12)
  } catch {
    return false
  }
}

const PROCESS_SET_QUOTA = 0x0100
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

/**
 * Hand a process's idle pages back to Windows (the same trim Windows does under memory
 * pressure). They sit on the standby list and fault straight back in if touched again.
 */
export function trimWorkingSet(pid: number) {
  try {
    const h = OpenProcess(PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
    if (!h) return
    SetProcessWorkingSetSize(h, -1, -1)
    CloseHandle(h)
  } catch {
    /* best effort */
  }
}

/** Turn off DWM's show/hide animation for a window so it appears on the very next frame. */
export function disableTransitions(hwnd: Buffer) {
  try {
    DwmSetWindowAttribute(koffi.decode(hwnd, 'void*'), DWMWA_TRANSITIONS_FORCEDISABLED, Int32Array.of(1), 4)
  } catch {
    /* cosmetic */
  }
}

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
 * under the cursor on mouse movement, so this makes the freshly shown dock
 * receive DragEnter (and learn the file type) even if the hand is still.
 */
export function nudgeCursor() {
  const p = { x: 0, y: 0 }
  if (!GetCursorPos(p)) return
  SetCursorPos(p.x + 1, p.y)
  setTimeout(() => SetCursorPos(p.x, p.y), 16)
}
