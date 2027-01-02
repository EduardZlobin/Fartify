// Fartify для Discord: показывает в профиле Discord, что играет на fartify.vip.
//
// Сайт сообщает, какой трек и на какой секунде играет, в закрытый канал с длинным
// случайным кодом. Программа слушает этот канал и передаёт трек в Discord на этом
// компьютере. Больше она ничего не читает и никуда не отправляет.
//
// Собирается сама: .github/workflows/discord-app.yml
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Net.WebSockets;
using System.Reflection;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Fartify для Discord")]
[assembly: AssemblyProduct("Fartify")]
[assembly: AssemblyDescription("Показывает в Discord, что ты слушаешь на Fartify")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]

static class App
{
    public const string Site = "https://fartify.vip/";
    public const string Supabase = "https://pzcxolhvwopllmeaxvtb.supabase.co";
    public const string SupabaseKey = "sb_publishable_PkYSrEObImSp5XR28_r71g_rzw2WWTh";  // открытый ключ, он и так есть на сайте
    public const string DiscordApp = "1562086307180576838";
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

    static string CodeFile
    {
        get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Fartify", "discord.txt"); }
    }

    [STAThread]
    static void Main()
    {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        // Автопроверка в GitHub Actions: без окон и без браузера
        string testCode = Environment.GetEnvironmentVariable("FARTIFY_TEST_CODE");
        if (!string.IsNullOrEmpty(testCode)) { new Link(testCode, new Presence()).Run(); return; }

        bool first;
        using (var single = new Mutex(true, "FartifyDiscord", out first))
        {
            bool isNew;
            string code = LoadCode(out isNew);
            // Второй запуск просто ещё раз открывает страницу подключения
            if (!first) { OpenPairing(code); return; }

            Application.EnableVisualStyles();
            if (isNew)
            {
                OpenPairing(code);
                var answer = MessageBox.Show(
                    "Сейчас в браузере откроется Fartify, нажми там «Подключить».\n\nЗапускать программу вместе с Windows? Тогда трек будет виден в Discord всегда, когда ты слушаешь Fartify.",
                    "Fartify для Discord", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                SetAutostart(answer == DialogResult.Yes);
            }
            else if (GetAutostart()) SetAutostart(true);   // файл могли перенести в другую папку

            Application.Run(new Tray(code));
        }
    }

    static string LoadCode(out bool isNew)
    {
        isNew = false;
        try
        {
            string saved = File.ReadAllText(CodeFile).Trim();
            if (Regex.IsMatch(saved, "^[0-9a-f]{32}$")) return saved;
        }
        catch (IOException) { }
        var bytes = new byte[16];
        using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
        string code = BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
        Directory.CreateDirectory(Path.GetDirectoryName(CodeFile));
        File.WriteAllText(CodeFile, code);
        isNew = true;
        return code;
    }

    public static void Open(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception e) { MessageBox.Show("Открой в браузере: " + url + "\n\n" + e.Message, "Fartify для Discord"); }
    }

    public static void OpenPairing(string code) { Open(Site + "?discord=" + code); }

    public static bool GetAutostart()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(RunKey)) return key != null && key.GetValue("FartifyDiscord") != null;
    }

    public static void SetAutostart(bool on)
    {
        using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (on) key.SetValue("FartifyDiscord", "\"" + Application.ExecutablePath + "\"");
            else key.DeleteValue("FartifyDiscord", false);
        }
    }
}

// ---------- Значок возле часов ----------
class Tray : ApplicationContext
{
    readonly NotifyIcon icon;
    readonly Presence presence = new Presence();

    public Tray(string code)
    {
        var link = new Link(code, presence);
        var status = new ToolStripMenuItem("") { Enabled = false };
        var autostart = new ToolStripMenuItem("Запускать вместе с Windows") { CheckOnClick = true };
        autostart.Click += delegate { App.SetAutostart(autostart.Checked); };

        var menu = new ContextMenuStrip();
        menu.Items.Add(status);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Открыть Fartify", null, delegate { App.Open(App.Site); });
        menu.Items.Add("Подключить сайт заново", null, delegate { App.OpenPairing(code); });
        menu.Items.Add(autostart);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Выход", null, delegate { ExitThread(); });
        menu.Opening += delegate
        {
            autostart.Checked = App.GetAutostart();
            status.Text = !link.Online ? "Нет связи с Fartify" : presence.Title ?? "Сейчас ничего не играет";
        };

        icon = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "Fartify для Discord", ContextMenuStrip = menu, Visible = true };
        icon.DoubleClick += delegate { App.Open(App.Site); };
        new Thread(link.Run) { IsBackground = true }.Start();
    }

    protected override void ExitThreadCore()
    {
        icon.Visible = false;
        presence.Stop();
        base.ExitThreadCore();
    }
}

// ---------- Канал с сайтом (Supabase Realtime) ----------
class Link
{
    readonly string topic;
    readonly Presence presence;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly SemaphoreSlim sending = new SemaphoreSlim(1);
    int nextRef;
    public volatile bool Online;

    public Link(string code, Presence presence)
    {
        topic = "realtime:discord:" + code;
        this.presence = presence;
    }

    public void Run()
    {
        int wait = 2;
        while (true)
        {
            try
            {
                Session().GetAwaiter().GetResult();
                wait = 2;
            }
            catch (Exception e) { Debug.WriteLine(e); Console.WriteLine("связь: " + e.Message); }
            if (Online) wait = 2;
            Online = false;
            Thread.Sleep(wait * 1000);
            wait = Math.Min(wait * 2, 60);
        }
    }

    async Task Session()
    {
        using (var stop = new CancellationTokenSource())
        using (var socket = new ClientWebSocket())
        {
            string url = App.Supabase.Replace("https://", "wss://") + "/realtime/v1/websocket?vsn=1.0.0&apikey=" + App.SupabaseKey;
            using (var connecting = new CancellationTokenSource(15000)) await socket.ConnectAsync(new Uri(url), connecting.Token);
            await Send(socket, topic, "phx_join", new { config = new { broadcast = new { self = false }, presence = new { key = "" }, postgres_changes = new object[0] } });
            var heartbeat = Heartbeat(socket, stop.Token);
            try
            {
                var buffer = new byte[16384];
                while (true)
                {
                    var text = new MemoryStream();
                    WebSocketReceiveResult part;
                    do
                    {
                        // На каждый «пульс» сервер отвечает, поэтому минута тишины значит обрыв
                        using (var silence = new CancellationTokenSource(60000)) part = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), silence.Token);
                        if (part.MessageType == WebSocketMessageType.Close) return;
                        text.Write(buffer, 0, part.Count);
                        if (text.Length > 262144) return;
                    } while (!part.EndOfMessage);
                    await Receive(socket, Encoding.UTF8.GetString(text.ToArray()));
                }
            }
            finally { stop.Cancel(); heartbeat.ContinueWith(t => t.Exception); }
        }
    }

    async Task Heartbeat(ClientWebSocket socket, CancellationToken stop)
    {
        while (true)
        {
            await Task.Delay(25000, stop);
            await Send(socket, "phoenix", "heartbeat", new { });
        }
    }

    async Task Receive(ClientWebSocket socket, string text)
    {
        var message = json.DeserializeObject(text) as Dictionary<string, object>;
        if (message == null || Get(message, "topic") as string != topic) return;
        var payload = Get(message, "payload") as Dictionary<string, object>;
        string type = Get(message, "event") as string;
        if (type == "phx_error" || type == "phx_close") throw new Exception("канал закрыт");
        if (type == "phx_reply" && !Online)
        {
            if (Get(payload, "status") as string != "ok") throw new Exception("канал не открылся");
            Online = true;
            Console.WriteLine("на связи");
            await Broadcast(socket, "hello", new { });              // пусть сайт сразу скажет, что играет
            await Alive(socket);
        }
        if (type != "broadcast" || payload == null) return;
        var data = Get(payload, "payload") as Dictionary<string, object>;
        switch (Get(payload, "event") as string)
        {
            case "state": presence.Apply(data); break;
            case "ping": await Alive(socket); break;
        }
    }

    Task Alive(ClientWebSocket socket) { return Broadcast(socket, "alive", new { version = 1, discord = Presence.DiscordIsRunning() }); }

    Task Broadcast(ClientWebSocket socket, string name, object data)
    {
        return Send(socket, topic, "broadcast", new { type = "broadcast", @event = name, payload = data });
    }

    async Task Send(ClientWebSocket socket, string to, string name, object payload)
    {
        string id = Interlocked.Increment(ref nextRef).ToString();
        string text = json.Serialize(new { topic = to, @event = name, payload, @ref = id, join_ref = "1" });
        await sending.WaitAsync();
        try { await socket.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(text)), WebSocketMessageType.Text, true, CancellationToken.None); }
        finally { sending.Release(); }
    }

    public static object Get(Dictionary<string, object> from, string key)
    {
        object value;
        return from != null && from.TryGetValue(key, out value) ? value : null;
    }
}

// ---------- Discord на этом компьютере ----------
class Track
{
    public string Device, Title, Artist, Album, Cover, Url;
    public long Start, End;

    public bool Same(Track other)
    {
        return other != null && Title == other.Title && Artist == other.Artist && Cover == other.Cover && Url == other.Url
            && Math.Abs(Start - other.Start) < 2000 && Math.Abs(End - other.End) < 2500;
    }
}

class Presence
{
    const int SilenceMs = 45000;       // сайт пишет раз в 15 секунд: замолчал — значит закрыли
    const int MinGapMs = 4000;         // Discord принимает не больше 5 обновлений за 20 секунд

    readonly object sync = new object();
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly Thread thread;
    Track wanted, shown;
    long heardAt, sentAt = -MinGapMs, nextConnectAt;
    bool stopping, plain;
    NamedPipeClientStream pipe;

    public Presence()
    {
        thread = new Thread(Loop) { IsBackground = true };
        thread.Start();
    }

    public string Title
    {
        get { lock (sync) return wanted == null ? null : Cut(wanted.Artist + " — " + wanted.Title, 60); }
    }

    public static bool DiscordIsRunning()
    {
        return Pipes().Length > 0;
    }

    // Список читаем, а не пробуем открыть: так Discord не видит лишних подключений
    static string[] Pipes()
    {
        try { return Directory.GetFiles(@"\\.\pipe\", "discord-ipc-*"); }
        catch (Exception) { return new string[0]; }
    }

    // ---------- Что сказал сайт ----------
    public void Apply(Dictionary<string, object> data)
    {
        if (data == null) return;
        string device = Text(data, "device", 40);
        lock (sync)
        {
            if (!Equals(Link.Get(data, "playing"), true))
            {
                // Пауза на одном устройстве не гасит музыку на другом
                if (wanted != null && wanted.Device == device) wanted = null;
                return;
            }
            double time = Number(data, "time"), duration = Number(data, "duration");
            string title = Text(data, "title", 128), url = Text(data, "url", 300), cover = Text(data, "cover", 250);
            if (title == "") return;
            long start = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - (long)(time * 1000);
            wanted = new Track
            {
                Device = device, Title = title, Artist = Text(data, "artist", 128), Album = Text(data, "album", 128),
                Url = url.StartsWith(App.Site) ? url : App.Site,
                Cover = cover.StartsWith(App.Site) || cover.StartsWith(App.Supabase + "/storage/") ? cover : "",
                Start = start, End = duration > 0 ? start + (long)(duration * 1000) : 0,
            };
            heardAt = clock.ElapsedMilliseconds;
        }
    }

    static string Text(Dictionary<string, object> data, string key, int max)
    {
        return Cut(((Link.Get(data, key) as string) ?? "").Trim(), max);
    }
    static string Cut(string text, int max) { return text.Length <= max ? text : text.Substring(0, max - 1) + "…"; }
    static double Number(Dictionary<string, object> data, string key)
    {
        try { return Math.Max(0, Math.Min(36000, Convert.ToDouble(Link.Get(data, key)))); }
        catch (Exception) { return 0; }
    }

    // ---------- Передача в Discord ----------
    void Loop()
    {
        while (true)
        {
            Track target;
            bool stop;
            lock (sync)
            {
                if (wanted != null && clock.ElapsedMilliseconds - heardAt > SilenceMs) wanted = null;
                target = wanted;
                stop = stopping;
            }
            try { Step(stop ? null : target, stop); }
            catch (Exception e) { Console.WriteLine("discord: " + e.Message); Disconnect(); }
            if (stop) { Disconnect(); return; }
            Thread.Sleep(300);
        }
    }

    void Step(Track target, bool now)
    {
        if (pipe != null && !pipe.IsConnected) Disconnect();
        if (target == null ? shown == null : target.Same(shown)) return;
        if (!now && clock.ElapsedMilliseconds - sentAt < MinGapMs) return;
        if (pipe == null && !Connect()) return;
        sentAt = clock.ElapsedMilliseconds;
        string error = SetActivity(target);
        if (error != null && !plain) { plain = true; error = SetActivity(target); }   // старый Discord не знает новых полей
        if (error != null) Console.WriteLine("discord отказал: " + error);
        shown = target;
    }

    bool Connect()
    {
        if (clock.ElapsedMilliseconds < nextConnectAt) return false;
        nextConnectAt = clock.ElapsedMilliseconds + 10000;
        foreach (string path in Pipes())
        {
            string name = path.Substring(path.LastIndexOf('\\') + 1);
            try
            {
                pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
                pipe.Connect(1000);
                Write(0, new Dictionary<string, object> { { "v", 1 }, { "client_id", App.DiscordApp } });
                if (Read() != null) { Console.WriteLine("discord подключён"); return true; }
            }
            catch (Exception e) { Console.WriteLine(name + ": " + e.Message); }
            Disconnect();
        }
        return false;
    }

    void Disconnect()
    {
        if (pipe != null) pipe.Dispose();
        pipe = null;
        shown = null;
    }

    string SetActivity(Track t)
    {
        Dictionary<string, object> activity = null;
        if (t != null)
        {
            var times = new Dictionary<string, object> { { "start", t.Start } };
            if (t.End > 0) times["end"] = t.End;
            activity = new Dictionary<string, object>
            {
                { "type", 2 },                                       // «Слушает»
                { "details", Pad(t.Title) },
                { "timestamps", times },
                { "buttons", new[] { new Dictionary<string, object> { { "label", "Слушать на Fartify" }, { "url", t.Url } } } },
            };
            if (t.Artist != "") activity["state"] = Pad(t.Artist);
            if (t.Cover != "")
            {
                var assets = new Dictionary<string, object> { { "large_image", t.Cover } };
                if (t.Album != "") assets["large_text"] = Pad(t.Album);
                activity["assets"] = assets;
            }
            if (!plain) activity["name"] = "Fartify";
        }
        var args = new Dictionary<string, object> { { "pid", Process.GetCurrentProcess().Id }, { "activity", activity } };
        Write(1, new Dictionary<string, object> { { "cmd", "SET_ACTIVITY" }, { "args", args }, { "nonce", Guid.NewGuid().ToString() } });
        var reply = Read();
        if (reply == null) throw new IOException("нет ответа");
        if (Link.Get(reply, "evt") as string != "ERROR") return null;
        return (Link.Get(Link.Get(reply, "data") as Dictionary<string, object>, "message") as string) ?? "ошибка";
    }

    static string Pad(string text) { return text.Length < 2 ? text + "\u2800" : text; }      // короче двух знаков Discord не берёт

    void Write(int op, object data)
    {
        byte[] body = Encoding.UTF8.GetBytes(json.Serialize(data));
        var packet = new byte[8 + body.Length];
        BitConverter.GetBytes(op).CopyTo(packet, 0);
        BitConverter.GetBytes(body.Length).CopyTo(packet, 4);
        body.CopyTo(packet, 8);
        if (!pipe.WriteAsync(packet, 0, packet.Length).Wait(3000)) throw new IOException("Discord не отвечает");
    }

    Dictionary<string, object> Read()
    {
        while (true)
        {
            byte[] head = ReadBytes(8);
            int op = BitConverter.ToInt32(head, 0), length = BitConverter.ToInt32(head, 4);
            if (length < 0 || length > 1048576) throw new IOException("странный ответ");
            var data = json.DeserializeObject(Encoding.UTF8.GetString(ReadBytes(length))) as Dictionary<string, object>;
            if (op == 3) { Write(4, data); continue; }
            return op == 1 ? data : null;
        }
    }

    byte[] ReadBytes(int count)
    {
        var bytes = new byte[count];
        for (int done = 0; done < count; )
        {
            var read = pipe.ReadAsync(bytes, done, count - done);
            if (!read.Wait(5000) || read.Result == 0) throw new IOException("Discord закрыл связь");
            done += read.Result;
        }
        return bytes;
    }

    public void Stop()
    {
        lock (sync) stopping = true;
        thread.Join(4000);
    }
}
