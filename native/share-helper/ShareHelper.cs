// share-helper.exe — tiny Windows shell bridge for Windows Easy.
// Built with the .NET Framework csc.exe that ships with Windows (see build.ps1).
//
//   share-helper.exe verb <canonical-verb> <file> [file…]   invoke an Explorer context-menu verb
//                                                           (Windows.ModernShare = Share sheet)
//   share-helper.exe mail <file> [file…]                    new mail with attachments (MAPI)
//
// Exit codes: 0 ok, 1 cancelled, 2 bad args, 3 verb not found, 4 MAPI unavailable, 5 error
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;

static class ShareHelper
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length < 2) return 2;
        try
        {
            switch (args[0])
            {
                case "verb":
                    {
                        var files = new string[args.Length - 2];
                        Array.Copy(args, 2, files, 0, files.Length);
                        return files.Length == 0 ? 2 : InvokeVerb(args[1], files);
                    }
                case "list": // diagnostics: print canonical verbs available for a file
                    {
                        foreach (var v in ListVerbs(args[1])) Console.WriteLine(v);
                        return 0;
                    }
                case "props":
                    return Props(args[1]);
                case "mail":
                    {
                        var files = new string[args.Length - 1];
                        Array.Copy(args, 1, files, 0, files.Length);
                        return Mail(files);
                    }
            }
        }
        catch (Exception e)
        {
            Console.Error.WriteLine(e.Message);
            return 5;
        }
        return 2;
    }

    // ------------------------------------------------------------------ shell context-menu verb

    static readonly Guid BHID_SFUIObject = new Guid("3981e225-f559-11d3-8e3a-00c04f6837d5");
    static readonly Guid IID_IContextMenu = new Guid("000214e4-0000-0000-c000-000000000046");

    static int InvokeVerb(string verb, string[] files)
    {
        var pidls = new IntPtr[files.Length];
        for (int i = 0; i < files.Length; i++)
        {
            uint attrs;
            int hr = SHParseDisplayName(System.IO.Path.GetFullPath(files[i]), IntPtr.Zero, out pidls[i], 0, out attrs);
            if (hr != 0) throw new Exception("Cannot open " + files[i]);
        }
        IShellItemArray arr;
        Marshal.ThrowExceptionForHR(SHCreateShellItemArrayFromIDLists((uint)pidls.Length, pidls, out arr));
        Guid bhid = BHID_SFUIObject, iid = IID_IContextMenu;
        IntPtr pcm;
        arr.BindToHandler(IntPtr.Zero, ref bhid, ref iid, out pcm);
        var cm = (IContextMenu)Marshal.GetObjectForIUnknown(pcm);

        // An invisible owner window at the cursor, so the share flyout opens there.
        Point cursor = Cursor.Position;
        var form = new Form
        {
            FormBorderStyle = FormBorderStyle.None,
            ShowInTaskbar = false,
            StartPosition = FormStartPosition.Manual,
            Location = new Point(cursor.X, cursor.Y),
            Size = new Size(1, 1),
            Opacity = 0.01,
            TopMost = true
        };
        int result = 0;
        form.Shown += (s, e) =>
        {
            result = RunVerb(cm, verb, form.Handle, cursor);
            if (result != 0) { form.Close(); return; }
            // Keep a message loop alive while the share UI / print dialog (often hosted
            // in this process) is open; quit once no window of ours is visible.
            var started = DateTime.Now;
            var t = new Timer { Interval = 1000 };
            t.Tick += (s2, e2) =>
            {
                double secs = (DateTime.Now - started).TotalSeconds;
                if (secs > 600 || (secs > 180 && !HasOwnDialog(form.Handle))) form.Close();
            };
            t.Start();
        };
        Application.Run(form);
        foreach (var p in pidls) ILFree(p);
        return result;
    }

    static List<string> ListVerbs(string file)
    {
        IntPtr pidl; uint attrs;
        Marshal.ThrowExceptionForHR(SHParseDisplayName(System.IO.Path.GetFullPath(file), IntPtr.Zero, out pidl, 0, out attrs));
        IShellItemArray arr;
        Marshal.ThrowExceptionForHR(SHCreateShellItemArrayFromIDLists(1, new[] { pidl }, out arr));
        Guid bhid = BHID_SFUIObject, iid = IID_IContextMenu;
        IntPtr pcm;
        arr.BindToHandler(IntPtr.Zero, ref bhid, ref iid, out pcm);
        var cm = (IContextMenu)Marshal.GetObjectForIUnknown(pcm);
        IntPtr menu = CreatePopupMenu();
        cm.QueryContextMenu(menu, 0, 1, 0x7FFF, 0x100);
        var list = new List<string>();
        IntPtr buf = Marshal.AllocHGlobal(1024);
        Action<IntPtr> walk = null;
        walk = (m) =>
        {
            int n = GetMenuItemCount(m);
            for (int i = 0; i < n; i++)
            {
                IntPtr sub = GetSubMenu(m, i);
                if (sub != IntPtr.Zero) { walk(sub); continue; }
                uint id = GetMenuItemID(m, i);
                if (id == 0xFFFFFFFF || id < 1) continue;
                for (int k = 0; k < 1024; k++) Marshal.WriteByte(buf, k, 0);
                if (cm.GetCommandString((UIntPtr)(id - 1), 4, IntPtr.Zero, buf, 500) == 0) list.Add(Marshal.PtrToStringUni(buf));
            }
        };
        walk(menu);
        Marshal.FreeHGlobal(buf);
        DestroyMenu(menu);
        ILFree(pidl);
        return list;
    }

    static int RunVerb(IContextMenu cm, string verb, IntPtr hwnd, Point pt)
    {
        IntPtr menu = CreatePopupMenu();
        const uint FIRST = 1;
        cm.QueryContextMenu(menu, 0, FIRST, 0x7FFF, 0x100 /*CMF_EXTENDEDVERBS*/);
        int id = FindVerb(cm, menu, verb, FIRST);
        var ici = new CMINVOKECOMMANDINFOEX();
        ici.cbSize = Marshal.SizeOf(typeof(CMINVOKECOMMANDINFOEX));
        ici.fMask = 0x4000 /*UNICODE*/ | 0x20000000 /*PTINVOKE*/;
        ici.hwnd = hwnd;
        ici.nShow = 1;
        ici.ptInvoke = new POINT { x = pt.X, y = pt.Y };
        IntPtr verbA = IntPtr.Zero, verbW = IntPtr.Zero;
        if (id >= 0)
        {
            ici.lpVerb = (IntPtr)(id - (int)FIRST);
            ici.lpVerbW = (IntPtr)(id - (int)FIRST);
        }
        else
        {
            verbA = Marshal.StringToHGlobalAnsi(verb);
            verbW = Marshal.StringToHGlobalUni(verb);
            ici.lpVerb = verbA;
            ici.lpVerbW = verbW;
        }
        int hr = cm.InvokeCommand(ref ici);
        if (verbA != IntPtr.Zero) Marshal.FreeHGlobal(verbA);
        if (verbW != IntPtr.Zero) Marshal.FreeHGlobal(verbW);
        DestroyMenu(menu);
        if (hr != 0) { Console.Error.WriteLine("Verb not available: " + verb + " (0x" + hr.ToString("x") + ")"); return 3; }
        return 0;
    }

    static int FindVerb(IContextMenu cm, IntPtr menu, string verb, uint first)
    {
        int n = GetMenuItemCount(menu);
        IntPtr buf = Marshal.AllocHGlobal(1024);
        try
        {
            for (int i = 0; i < n; i++)
            {
                IntPtr sub = GetSubMenu(menu, i);
                if (sub != IntPtr.Zero)
                {
                    int r = FindVerb(cm, sub, verb, first);
                    if (r >= 0) return r;
                    continue;
                }
                uint id = GetMenuItemID(menu, i);
                if (id == 0xFFFFFFFF || id < first) continue;
                for (int k = 0; k < 1024; k++) Marshal.WriteByte(buf, k, 0);
                if (cm.GetCommandString((UIntPtr)(id - first), 4 /*GCS_VERBW*/, IntPtr.Zero, buf, 500) == 0)
                {
                    string v = Marshal.PtrToStringUni(buf);
                    if (string.Equals(v, verb, StringComparison.OrdinalIgnoreCase)) return (int)id;
                }
            }
        }
        finally { Marshal.FreeHGlobal(buf); }
        return -1;
    }

    // ------------------------------------------------------------------ Properties dialog

    static int Props(string file)
    {
        // The property sheet runs on its own thread inside this process, so stay
        // alive exactly as long as it's open.
        if (!SHObjectProperties(IntPtr.Zero, 0x2 /*SHOP_FILEPATH*/, System.IO.Path.GetFullPath(file), null)) return 5;
        var start = DateTime.Now;
        bool seen = false;
        while ((DateTime.Now - start).TotalMinutes < 60)
        {
            System.Threading.Thread.Sleep(400);
            bool open = HasOwnDialog(IntPtr.Zero);
            if (open) seen = true;
            else if (seen || (DateTime.Now - start).TotalSeconds > 20) break;
        }
        return 0;
    }

    /** Any visible top-level window in this process other than `except`? */
    static bool HasOwnDialog(IntPtr except)
    {
        uint pid = (uint)System.Diagnostics.Process.GetCurrentProcess().Id;
        bool found = false;
        EnumWindows((h, l) =>
        {
            uint wp;
            GetWindowThreadProcessId(h, out wp);
            if (wp == pid && h != except && IsWindowVisible(h)) { found = true; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern bool SHObjectProperties(IntPtr hwnd, uint type, string name, string page);

    // ------------------------------------------------------------------ MAPI mail

    static int Mail(string[] files)
    {
        int size = Marshal.SizeOf(typeof(MapiFileDescW));
        IntPtr arr = Marshal.AllocHGlobal(size * files.Length);
        var names = new List<string>();
        for (int i = 0; i < files.Length; i++)
        {
            var fd = new MapiFileDescW
            {
                nPosition = -1,
                lpszPathName = System.IO.Path.GetFullPath(files[i]),
                lpszFileName = System.IO.Path.GetFileName(files[i])
            };
            names.Add(fd.lpszFileName);
            Marshal.StructureToPtr(fd, (IntPtr)(arr.ToInt64() + i * size), false);
        }
        var msg = new MapiMessageW
        {
            lpszSubject = string.Join(", ", names.ToArray()),
            lpszNoteText = "",
            nFileCount = files.Length,
            lpFiles = arr
        };
        int rc;
        try { rc = MAPISendMailW(IntPtr.Zero, IntPtr.Zero, msg, 0x1 | 0x8 /*LOGON_UI | DIALOG*/, 0); }
        catch (Exception) { rc = -1; }
        for (int i = 0; i < files.Length; i++) Marshal.DestroyStructure((IntPtr)(arr.ToInt64() + i * size), typeof(MapiFileDescW));
        Marshal.FreeHGlobal(arr);
        if (rc == 0) return 0;
        if (rc == 1) return 1; // MAPI_USER_ABORT
        Console.Error.WriteLine("MAPI error " + rc);
        return 4;
    }

    // ------------------------------------------------------------------ interop

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    static extern int SHParseDisplayName(string name, IntPtr bindCtx, out IntPtr pidl, uint sfgaoIn, out uint sfgaoOut);
    [DllImport("shell32.dll")]
    static extern int SHCreateShellItemArrayFromIDLists(uint cidl, IntPtr[] rgpidl, out IShellItemArray ppsiItemArray);
    [DllImport("shell32.dll")] static extern void ILFree(IntPtr pidl);
    [DllImport("user32.dll")] static extern IntPtr CreatePopupMenu();
    [DllImport("user32.dll")] static extern bool DestroyMenu(IntPtr h);
    [DllImport("user32.dll")] static extern int GetMenuItemCount(IntPtr h);
    [DllImport("user32.dll")] static extern uint GetMenuItemID(IntPtr h, int pos);
    [DllImport("user32.dll")] static extern IntPtr GetSubMenu(IntPtr h, int pos);
    [DllImport("mapi32.dll", CharSet = CharSet.Unicode)]
    static extern int MAPISendMailW(IntPtr session, IntPtr uiParam, MapiMessageW message, uint flags, uint reserved);

    [ComImport, Guid("b63ea76d-1f85-456f-a19c-48159efa858b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItemArray
    {
        void BindToHandler(IntPtr pbc, ref Guid bhid, ref Guid riid, out IntPtr ppvOut);
    }

    [ComImport, Guid("000214e4-0000-0000-c000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IContextMenu
    {
        [PreserveSig] int QueryContextMenu(IntPtr hmenu, uint indexMenu, uint idCmdFirst, uint idCmdLast, uint uFlags);
        [PreserveSig] int InvokeCommand(ref CMINVOKECOMMANDINFOEX pici);
        [PreserveSig] int GetCommandString(UIntPtr idCmd, uint uType, IntPtr reserved, IntPtr name, uint cch);
    }

    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int x, y; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct CMINVOKECOMMANDINFOEX
    {
        public int cbSize;
        public uint fMask;
        public IntPtr hwnd;
        public IntPtr lpVerb;
        [MarshalAs(UnmanagedType.LPStr)] public string lpParameters;
        [MarshalAs(UnmanagedType.LPStr)] public string lpDirectory;
        public int nShow;
        public uint dwHotKey;
        public IntPtr hIcon;
        [MarshalAs(UnmanagedType.LPStr)] public string lpTitle;
        public IntPtr lpVerbW;
        [MarshalAs(UnmanagedType.LPWStr)] public string lpParametersW;
        [MarshalAs(UnmanagedType.LPWStr)] public string lpDirectoryW;
        [MarshalAs(UnmanagedType.LPWStr)] public string lpTitleW;
        public POINT ptInvoke;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    class MapiMessageW
    {
        public int ulReserved;
        public string lpszSubject;
        public string lpszNoteText;
        public string lpszMessageType;
        public string lpszDateReceived;
        public string lpszConversationID;
        public int flFlags;
        public IntPtr lpOriginator;
        public int nRecipCount;
        public IntPtr lpRecips;
        public int nFileCount;
        public IntPtr lpFiles;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct MapiFileDescW
    {
        public int ulReserved;
        public int flFlags;
        public int nPosition;
        public string lpszPathName;
        public string lpszFileName;
        public IntPtr lpFileType;
    }
}
