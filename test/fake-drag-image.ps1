# Test helper: shows an off-screen window of class "SysDragImage" (what Explorer,
# browsers etc. show when a drag starts) for -Ms milliseconds, from a separate
# process, so the app's drag watcher sees a real Windows "window shown" event.
param([int]$Ms = 2000)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class FakeDragImage {
  public delegate IntPtr WndProc(IntPtr h, uint m, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct WNDCLASS { public uint style; public WndProc proc; public int cls; public int wnd; public IntPtr inst; public IntPtr icon; public IntPtr cursor; public IntPtr bg; public string menu; public string name; }
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern ushort RegisterClassW(ref WNDCLASS c);
  [DllImport("user32", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string cls, string name, uint style, int x, int y, int w, int h, IntPtr parent, IntPtr menu, IntPtr inst, IntPtr param);
  [DllImport("user32")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32")] static extern bool DestroyWindow(IntPtr h);
  [DllImport("user32")] public static extern IntPtr DefWindowProcW(IntPtr h, uint m, IntPtr w, IntPtr l);
  static WndProc keep = DefWindowProcW;
  public static void Run(int ms) {
    var c = new WNDCLASS { proc = keep, name = "SysDragImage" };
    RegisterClassW(ref c);
    // WS_POPUP, tool window, never activates, parked off-screen
    IntPtr h = CreateWindowExW(0x80 | 0x08000000, "SysDragImage", "", 0x80000000, -3000, -3000, 8, 8, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
    ShowWindow(h, 8);
    System.Threading.Thread.Sleep(ms);
    DestroyWindow(h);
  }
}
'@
[FakeDragImage]::Run($Ms)
