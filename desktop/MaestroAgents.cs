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
                "O Maestro Agents.exe precisa ficar na pasta do projeto, junto de server\\ e desktop\\lib\\.\n\n" +
                "Pasta atual: " + Root + "\n\nPara gerar de novo: npm run atalho",
                "Maestro Agents", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        CoreWebView2Environment.SetLoaderDllFolderPath(LibDir);
        Application.Run(new MainForm());
    }
}

class MainForm : Form
{
    static readonly Color Bg = Color.FromArgb(11, 11, 20);

    readonly WebView2 web = new WebView2();
    readonly string origin;
    readonly string dataDir;
    readonly string logPath;
    readonly object logLock = new object();
    StreamWriter log;
    Process server; // null when we attached to a server that was already running
    IntPtr job = IntPtr.Zero;
    bool ready;

    public MainForm()
    {
        string port = Environment.GetEnvironmentVariable("MAESTRO_PORT");
        origin = "http://127.0.0.1:" + (string.IsNullOrEmpty(port) ? "4317" : port);
        dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MaestroAgents");
        Directory.CreateDirectory(dataDir);
        logPath = Path.Combine(dataDir, "server.log");

        Text = "Maestro Agents";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Bg;
        StartPosition = FormStartPosition.CenterScreen;
        Size = new Size(1400, 900);
        MinimumSize = new Size(800, 500);
        WindowState = FormWindowState.Maximized;
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = Bg;
        Controls.Add(web);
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
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = false; // Ctrl+scroll is the canvas zoom, not the page zoom
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.IsGeneralAutofillEnabled = false;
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
        if (server != null && !server.HasExited)
        {
            int n = CountTerminals();
            if (n > 0)
            {
                string msg = (n == 1 ? "Há 1 terminal aberto. Fechar" : "Há " + n + " terminais abertos. Fechar") +
                    " o Maestro Agents encerra os agentes que estão rodando neles.\n\nFechar mesmo?";
                if (MessageBox.Show(this, msg, "Maestro Agents", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes)
                {
                    e.Cancel = true;
                    return;
                }
            }
        }
        base.OnFormClosing(e);
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        Hide();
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
        base.OnFormClosed(e);
    }

    // ---- pages shown before the app loads ----------------------------------------------------------------

    const string PageStyle =
        "<style>html,body{margin:0;height:100%;background:#0b0b14;color:#d4d4e0;font:14px 'Segoe UI',sans-serif}" +
        "body{display:grid;place-items:center}.box{text-align:center;max-width:760px;padding:24px}" +
        ".spin{width:28px;height:28px;border:3px solid #2a2a3a;border-top-color:#a78bfa;border-radius:50%;margin:0 auto 18px;animation:s .9s linear infinite}" +
        "@keyframes s{to{transform:rotate(360deg)}}h1{font-size:18px;font-weight:600;margin:0 0 10px;color:#fff}" +
        "#line{font:12px Consolas,monospace;color:#8b8ba0;white-space:pre-wrap;word-break:break-all;min-height:1.4em}" +
        ".err h1{color:#ff8fa3}pre{text-align:left;background:#14141f;border:1px solid #2a2a3a;border-radius:8px;padding:12px;" +
        "max-height:50vh;overflow:auto;font:12px Consolas,monospace;color:#d4d4e0;white-space:pre-wrap}p{color:#8b8ba0}</style>";

    void ShowLoading()
    {
        web.CoreWebView2.NavigateToString(
            "<!doctype html><html><head><meta charset='utf-8'>" + PageStyle + "</head><body><div class='box'>" +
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
            "<!doctype html><html><head><meta charset='utf-8'>" + PageStyle + "</head><body><div class='box err'>" +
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
