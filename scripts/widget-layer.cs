using System;
using System.Runtime.InteropServices;
using System.Threading;

// Keep this one non-activating window below applications, without touching Explorer.
class WidgetLayer {
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr w, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr w, int cmd);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr w, uint cmd);
    static void Main(string[] args) {
        long handle; uint owner, pid;
        if(args.Length!=2 || !long.TryParse(args[0],out handle) || !uint.TryParse(args[1],out owner)) return;
        var w=new IntPtr(handle);
        IntPtr below = new IntPtr(-1);
        while(GetWindowThreadProcessId(w,out pid)!=0 && pid==owner) {
            if(IsIconic(w)) {
                ShowWindowAsync(w,4); // SW_SHOWNOACTIVATE after Show Desktop
                below = new IntPtr(-1);
            } else if(GetWindow(w,2)!=below) {
                SetWindowPos(w,new IntPtr(1),0,0,0,0,0x13);
                below=GetWindow(w,2);
            }
            Thread.Sleep(450);
        }
    }
}
