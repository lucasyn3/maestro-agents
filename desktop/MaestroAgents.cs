// Maestro Agents.exe: the desktop app. A native window (WebView2) showing the Maestro Agents UI, with the
// local server started hidden underneath and shut down when the window closes.
// Built by desktop/build.ps1 (`npm run atalho`); the WebView2 SDK DLLs it needs live in desktop\lib.
// C# 5 on purpose: it compiles with the csc.exe that ships with Windows (.NET Framework 4.x).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Net;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program
{
    public static string Root;
    public static string LibDir;

    [STAThread]
    static void Main()
    {
        Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        LibDir = Path.Combine(Root, "desktop", "lib");
        AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e)
        {
            string file = Path.Combine(LibDir, new AssemblyName(e.Name).Name + ".dll");
            return File.Exists(file) ? Assembly.LoadFrom(file) : null;
        };
        // The setup program looks for this name to know that Maestro is open. A second start shows the first window.
        string port = Environment.GetEnvironmentVariable("MAESTRO_PORT");
        bool first;
        using (new Mutex(true, "MaestroAgents-" + (string.IsNullOrEmpty(port) ? "4317" : port), out first))
        {
            if (first) Open();
            else ShowOther();
        }
    }

    static void ShowOther()
    {
        var me = Process.GetCurrentProcess();
        foreach (var p in Process.GetProcessesByName(me.ProcessName))
        {
            if (p.Id != me.Id && p.MainWindowHandle != IntPtr.Zero) Native.Show(p.MainWindowHandle);
        }
    }

    static void Open()
    {
        Native.EnableDpiAwareness();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Run();
    }

    // Separate method so the WebView2 assemblies load only after AssemblyResolve is in place.
    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Run()
    {
        if (!File.Exists(Path.Combine(Root, "server", "index.mjs")) || !File.Exists(Path.Combine(LibDir, "WebView2Loader.dll")))
        {
            MessageBox.Show(
                "Faltam arquivos do Maestro Agents nesta pasta:\n" + Root + "\n\nInstale de novo com o instalador.",
                "Maestro Agents", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        CoreWebView2Environment.SetLoaderDllFolderPath(LibDir);
        Application.Run(new MainForm());
    }
}

class MainForm : Form
{
    // The page tells which theme is on (web/src/theme.ts); it is kept so that the next start has the right color.
    readonly bool light;
    readonly string themePath;

    readonly WebView2 web = new WebView2();
    readonly string origin;
    readonly string dataDir;
    readonly string logPath;
    readonly object logLock = new object();
    StreamWriter log;
    Process server; // null when we attached to a server that was already running
    IntPtr job = IntPtr.Zero;
    bool ready;
    bool asking; // the page is asking whether to close
    bool sure; // and the person said yes
    bool updating; // closes to open again, updated
    NotifyIcon tray;
    CoreWebView2Notification notice;

    public MainForm()
    {
        string port = Environment.GetEnvironmentVariable("MAESTRO_PORT");
        origin = "http://127.0.0.1:" + (string.IsNullOrEmpty(port) ? "4317" : port);
        dataDir = Environment.GetEnvironmentVariable("MAESTRO_APPDATA");
        if (string.IsNullOrEmpty(dataDir)) dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MaestroAgents");
        Directory.CreateDirectory(dataDir);
        logPath = Path.Combine(dataDir, "server.log");

        themePath = Path.Combine(dataDir, "theme.txt");
        try { light = File.ReadAllText(themePath) == "light"; } catch { }
        Color bg = light ? Color.FromArgb(251, 248, 241) : Color.FromArgb(35, 34, 32);

        Text = "Maestro Agents";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = bg;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1400, 900);
        MinimumSize = new Size(800, 500);
        WindowState = FormWindowState.Maximized;
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = bg;
        Controls.Add(web);
        HandleCreated += delegate { Native.PaintTitleBar(Handle, light); };
        Load += async delegate(object sender, EventArgs e) { await Start(); };
    }

    async Task Start()
    {
        try
        {
            var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(dataDir, "WebView2"));
            await web.EnsureCoreWebView2Async(env);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            MessageBox.Show(this,
                "Falta o Microsoft Edge WebView2 Runtime. Instale em:\nhttps://go.microsoft.com/fwlink/p/?LinkId=2124703",
                "Maestro Agents", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Close();
            return;
        }

        var core = web.CoreWebView2;
        // The server only shows the interface to this window, and the page knows that it can open again by itself.
        core.Settings.UserAgent += " MaestroAgents/2";
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = false; // Ctrl+scroll is the canvas zoom, not the page zoom
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
        // A program, not a page: no reload, print or inspect, and no box or question that shows a local address.
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultScriptDialogsEnabled = false;
        core.Settings.IsSwipeNavigationEnabled = false;
        core.PermissionRequested += OnPermission;
        core.NotificationReceived += OnNotification;
        core.ContextMenuRequested += OnContextMenu;
        core.WebMessageReceived += OnPageMessage;
        // Links that leave the app open in the default browser instead of replacing the app.
        core.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            e.Handled = true;
            OpenExternal(e.Uri);
        };
        core.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs e)
        {
            if (IsAppUri(e.Uri)) return;
            e.Cancel = true;
            OpenExternal(e.Uri);
        };

        ShowLoading();
        if (!await IsUp())
        {
            if (!StartServer()) return;
            var watch = Stopwatch.StartNew();
            while (!await IsUp())
            {
                if (server.HasExited)
                {
                    ShowError("O servidor parou antes de abrir.");
                    return;
                }
                if (watch.Elapsed > TimeSpan.FromMinutes(10))
                {
                    ShowError("O servidor demorou demais para responder.");
                    return;
                }
                await Task.Delay(300);
            }
        }
        ready = true;
        core.Navigate(origin + "/");
    }

    // Maestro itself may use the microphone, the clipboard and the notices; sites opened inside it may not.
    void OnPermission(object sender, CoreWebView2PermissionRequestedEventArgs e)
    {
        bool known = e.PermissionKind == CoreWebView2PermissionKind.Microphone
            || e.PermissionKind == CoreWebView2PermissionKind.Notifications
            || e.PermissionKind == CoreWebView2PermissionKind.ClipboardRead;
        bool ours = e.Uri == origin || e.Uri.StartsWith(origin + "/", StringComparison.OrdinalIgnoreCase);
        e.State = ours && known ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny;
        e.Handled = true;
    }

    // Windows shows the notice as coming from Maestro Agents; a click brings the window back.
    void OnNotification(object sender, CoreWebView2NotificationReceivedEventArgs e)
    {
        e.Handled = true;
        if (tray == null)
        {
            tray = new NotifyIcon();
            tray.Icon = Icon;
            tray.Text = "Maestro Agents";
            EventHandler show = delegate
            {
                if (WindowState == FormWindowState.Minimized) Native.Restore(Handle);
                Activate();
            };
            tray.Click += show;
            tray.BalloonTipClicked += delegate(object s, EventArgs a)
            {
                show(s, a);
                if (notice != null) notice.ReportClicked();
                tray.Visible = false;
            };
            tray.BalloonTipClosed += delegate { tray.Visible = false; };
        }
        notice = e.Notification;
        tray.Visible = true;
        tray.ShowBalloonTip(8000, notice.Title, string.IsNullOrEmpty(notice.Body) ? " " : notice.Body, ToolTipIcon.None);
        notice.ReportShown();
    }

    // Of the browser's right-click menu, only what helps with text and images stays.
    static readonly string[] MenuKept = { "undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "selectAll", "copyImage", "saveImageAs", "copyLinkLocation" };

    void OnContextMenu(object sender, CoreWebView2ContextMenuRequestedEventArgs e)
    {
        int kept = 0;
        for (int i = e.MenuItems.Count - 1; i >= 0; i--)
        {
            if (Array.IndexOf(MenuKept, e.MenuItems[i].Name) < 0) e.MenuItems.RemoveAt(i);
            else if (e.MenuItems[i].IsEnabled) kept++;
        }
        bool useful = e.ContextMenuTarget.IsEditable || e.ContextMenuTarget.HasSelection || e.ContextMenuTarget.HasLinkUri || e.ContextMenuTarget.HasSourceUri;
        if (kept == 0 || !useful) e.Handled = true;
    }

    void OnPageMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!e.Source.StartsWith(origin + "/", StringComparison.OrdinalIgnoreCase)) return;
        string msg;
        try { msg = e.TryGetWebMessageAsString(); } catch (ArgumentException) { return; }
        if (msg == "theme:light" || msg == "theme:dark")
        {
            string theme = msg.Substring(6);
            Native.PaintTitleBar(Handle, theme == "light");
            try { File.WriteAllText(themePath, theme); } catch { }
        }
        else if (msg == "update:restart" && server != null)
        {
            updating = true;
            sure = true;
            Close();
        }
        else if (asking && msg == "close:no") asking = false;
        else if (asking && msg == "close:yes")
        {
            sure = true;
            Close();
        }
    }

    // Asks inside the page. False when the page cannot ask, for example because it has not loaded.
    async Task<bool> AskInPage(int running)
    {
        try { return await web.CoreWebView2.ExecuteScriptAsync("window.maestroClose ? maestroClose(" + running + ") : false") == "true"; }
        catch { return false; }
    }

    async void AskToClose(int running)
    {
        asking = true;
        if (ready && await AskInPage(running)) return;
        asking = false;
        if (AskInBox(running))
        {
            sure = true;
            Close();
        }
    }

    bool AskInBox(int n)
    {
        string msg = (n == 1 ? "Há 1 agente aberto. Fechar" : "Há " + n + " agentes abertos. Fechar") + " o Maestro Agents encerra o que está rodando.\n\nFechar mesmo?";
        return MessageBox.Show(this, msg, "Maestro Agents", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
    }

    bool IsAppUri(string uri)
    {
        return uri == origin || uri.StartsWith(origin + "/", StringComparison.OrdinalIgnoreCase)
            || uri.StartsWith("data:") || uri.StartsWith("about:") || uri.StartsWith("blob:");
    }

    static void OpenExternal(string uri)
    {
        if (!uri.StartsWith("http://") && !uri.StartsWith("https://") && !uri.StartsWith("mailto:")) return;
        try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); } catch { }
    }

    Task<bool> IsUp()
    {
        string url = origin + "/";
        return Task.Run(() =>
        {
            try
            {
                var req = (HttpWebRequest)WebRequest.Create(url);
                req.Timeout = 1500;
                req.Proxy = null;
                using (req.GetResponse()) return true;
            }
            catch (WebException ex) { return ex.Response != null; }
            catch { return false; }
        });
    }

    // ---- server ------------------------------------------------------------------------------------------

    bool StartServer()
    {
        string node = FindNode();
        if (node == null)
        {
            ShowError("Não achei o Node.js. Instale o Node 20 ou mais novo (https://nodejs.org) e abra de novo.");
            return false;
        }
        log = new StreamWriter(logPath, false, new UTF8Encoding(false));
        log.AutoFlush = true;

        var psi = new ProcessStartInfo(node, "scripts\\launch.mjs --no-open --exit-on-stdin-close");
        psi.WorkingDirectory = Program.Root;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true; // hidden console, inherited by npm and the terminals
        psi.RedirectStandardInput = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        psi.StandardOutputEncoding = Encoding.UTF8;
        psi.StandardErrorEncoding = Encoding.UTF8;
        server = Process.Start(psi);
        job = Native.KillOnCloseJob(server); // if this app dies, Windows takes the server and terminals with it
        server.OutputDataReceived += OnServerOutput;
        server.ErrorDataReceived += OnServerOutput;
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
        return true;
    }

    static string FindNode()
    {
        string own = Path.Combine(Program.Root, "node", "node.exe"); // put there by the setup program
        if (File.Exists(own)) return own;
        string path = Environment.GetEnvironmentVariable("PATH") ?? "";
        foreach (string dir in path.Split(';'))
        {
            try
            {
                string file = Path.Combine(dir.Trim().Trim('"'), "node.exe");
                if (File.Exists(file)) return file;
            }
            catch { }
        }
        string pf = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe");
        return File.Exists(pf) ? pf : null;
    }

    void OnServerOutput(object sender, DataReceivedEventArgs e)
    {
        if (e.Data == null) return;
        lock (logLock) { if (log != null) log.WriteLine(e.Data); }
        if (ready || e.Data.Trim().Length == 0) return;
        string line = e.Data;
        try
        {
            BeginInvoke(new Action(() =>
            {
                if (!ready && web.CoreWebView2 != null) web.CoreWebView2.ExecuteScriptAsync("window.setLine && setLine(" + JsString(line) + ")");
            }));
        }
        catch { }
    }

    // Terminals are the server's child processes (the pseudo-console hosts don't count).
    int CountTerminals()
    {
        try
        {
            int n = 0;
            using (var q = new ManagementObjectSearcher("SELECT Name FROM Win32_Process WHERE ParentProcessId = " + server.Id))
            {
                foreach (ManagementObject p in q.Get())
                {
                    string name = ((string)p["Name"] ?? "").ToLowerInvariant();
                    if (name != "conhost.exe" && name != "openconsole.exe") n++;
                }
            }
            return n;
        }
        catch { return 0; }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!sure && e.CloseReason != CloseReason.WindowsShutDown && server != null && !server.HasExited)
        {
            int n = CountTerminals();
            if (n > 0)
            {
                // Asked already and pressed again: the page may be stuck, so Windows asks.
                if (!asking || !AskInBox(n))
                {
                    e.Cancel = true;
                    if (!asking) AskToClose(n);
                    return;
                }
            }
        }
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        Hide();
        if (tray != null) tray.Dispose();
        if (server != null)
        {
            try
            {
                if (!server.HasExited)
                {
                    server.StandardInput.Close(); // launch.mjs saves the canvas and stops the terminals
                    if (!server.WaitForExit(8000)) server.Kill();
                }
            }
            catch { }
            Native.CloseJob(job);
        }
        lock (logLock) { if (log != null) { log.Dispose(); log = null; } }
        if (updating) FinishUpdate();
        base.OnFormClosed(e);
    }

    // Left running on its own: it waits for this program to be gone, updates it and opens it again.
    static void FinishUpdate()
    {
        string node = FindNode();
        if (node == null) return;
        var psi = new ProcessStartInfo(node, "scripts\\launch.mjs --after " + Process.GetCurrentProcess().Id);
        psi.WorkingDirectory = Program.Root;
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        try { Process.Start(psi); } catch { }
    }

    // ---- pages shown before the app loads ----------------------------------------------------------------

    string PageStyle()
    {
        const string css =
        "<style>html,body{margin:0;height:100%;background:#232220;color:#e2ddd2;font:14px 'Segoe UI',sans-serif}" +
        "body{display:grid;place-items:center}.box{text-align:center;max-width:760px;padding:24px}" +
        ".spin{width:28px;height:28px;border:3px solid #46433d;border-top-color:#e0845f;border-radius:50%;margin:0 auto 18px;animation:s .9s linear infinite}" +
        "@keyframes s{to{transform:rotate(360deg)}}h1{font-size:18px;font-weight:600;margin:0 0 10px;color:#fff}" +
        "#line{font:12px Consolas,monospace;color:#a09a8d;white-space:pre-wrap;word-break:break-all;min-height:1.4em}" +
        ".err h1{color:#ef7470}pre{text-align:left;background:#191816;border:1px solid #46433d;border-radius:8px;padding:12px;" +
        "max-height:50vh;overflow:auto;font:12px Consolas,monospace;color:#e2ddd2;white-space:pre-wrap}p{color:#a09a8d}</style>";
        if (!light) return css;
        return css.Replace("#232220", "#fbf8f1").Replace("#e2ddd2", "#25211b").Replace("#fff", "#25211b").Replace("#a09a8d", "#736b5d")
            .Replace("#46433d", "#ddd4c3").Replace("#e0845f", "#c45f3c").Replace("#191816", "#f4eee2").Replace("#ef7470", "#bd423e");
    }

    void ShowLoading()
    {
        web.CoreWebView2.NavigateToString(
            "<!doctype html><html><head><meta charset='utf-8'>" + PageStyle() + "</head><body><div class='box'>" +
            "<div class='spin'></div><h1>Abrindo o Maestro Agents…</h1><div id='line'></div></div>" +
            "<script>function setLine(t){document.getElementById('line').textContent=t}</script></body></html>");
    }

    void ShowError(string message)
    {
        string tail = "";
        lock (logLock)
        {
            if (log != null) log.Flush();
        }
        try
        {
            using (var fs = new FileStream(logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            using (var r = new StreamReader(fs, Encoding.UTF8))
            {
                string[] lines = r.ReadToEnd().Split('\n');
                tail = string.Join("\n", lines, Math.Max(0, lines.Length - 40), Math.Min(40, lines.Length));
            }
        }
        catch { }
        web.CoreWebView2.NavigateToString(
            "<!doctype html><html><head><meta charset='utf-8'>" + PageStyle() + "</head><body><div class='box err'>" +
            "<h1>" + Html(message) + "</h1>" + (tail.Trim().Length > 0 ? "<pre>" + Html(tail) + "</pre>" : "") +
            "<p>Log completo: " + Html(logPath) + "</p></div></body></html>");
    }

    static string Html(string s)
    {
        return s.Replace("&", "&amp;").Replace("<", "&lt;").Replace(">", "&gt;");
    }

    static string JsString(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"' || c == '\\') sb.Append('\\').Append(c);
            else if (c < ' ' || c == '<' || c > '~') sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
        }
        return sb.Append('"').ToString();
    }
}

static class Native
{
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION info, int size);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION
    {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS
    {
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
    {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    // The title bar in the color of the side bar. Older Windows ignore what they do not know.
    public static void PaintTitleBar(IntPtr hwnd, bool light)
    {
        int dark = light ? 0 : 1;
        int caption = light ? 0xE2EDF2 : 0x181A1B; // BGR
        try
        {
            DwmSetWindowAttribute(hwnd, 20, ref dark, 4);
            DwmSetWindowAttribute(hwnd, 35, ref caption, 4);
        }
        catch { }
    }

    public static void Show(IntPtr hwnd)
    {
        if (IsIconic(hwnd)) Restore(hwnd);
        SetForegroundWindow(hwnd);
    }

    public static void Restore(IntPtr hwnd)
    {
        ShowWindow(hwnd, 9);
    }

    public static void EnableDpiAwareness()
    {
        try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } // per-monitor v2
        catch (EntryPointNotFoundException) { }
        try { SetProcessDPIAware(); } catch { }
    }

    public static IntPtr KillOnCloseJob(Process p)
    {
        try
        {
            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION)));
            AssignProcessToJobObject(job, p.Handle);
            return job;
        }
        catch { return IntPtr.Zero; }
    }

    public static void CloseJob(IntPtr job)
    {
        if (job != IntPtr.Zero) CloseHandle(job);
    }
}
