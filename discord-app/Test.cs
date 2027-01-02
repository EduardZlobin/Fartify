// Проверка в GitHub Actions: поддельный Discord и настоящий канал Fartify
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Runtime.Versioning;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

[assembly: TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]

static class Test
{
    static readonly JavaScriptSerializer json = new JavaScriptSerializer();
    static readonly List<Dictionary<string, object>> got = new List<Dictionary<string, object>>();
    static string code = Guid.NewGuid().ToString("N"), hello = "";
    static bool rejectName;
    static int failed;

    static int Main(string[] args)
    {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        new Thread(FakeDiscord) { IsBackground = true }.Start();
        var info = new ProcessStartInfo(args[0]) { UseShellExecute = false };
        info.EnvironmentVariables["FARTIFY_TEST_CODE"] = code;
        var app = Process.Start(info);
        try
        {
            // Программа подключается не мгновенно, поэтому первый раз шлём, пока не услышит
            for (int i = 0; i < 20 && got.Count == 0; i++) { Say("pc", "Болит Голова", 30, true); Thread.Sleep(3000); }
            Check("Discord получил приветствие", hello.Contains("1562086307180576838"));
            var a = Last();
            Check("трек дошёл", a != null && (string)a["details"] == "Болит Голова" && (string)a["state"] == "RadioGladoon" && (int)a["type"] == 2);
            if (a == null) return 1;
            Console.WriteLine(json.Serialize(a));
            var times = (Dictionary<string, object>)a["timestamps"];
            double position = (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - Convert.ToDouble(times["start"]);
            Check("секунда верная: " + (int)position, position > 29000 && position < 40000);
            Check("длина верная", Convert.ToDouble(times["end"]) - Convert.ToDouble(times["start"]) == 150000);
            Check("обложка и имя", ((Dictionary<string, object>)a["assets"])["large_image"].ToString().EndsWith("1.png.webp") && (string)a["name"] == "Fartify");

            int before = got.Count;
            Say("pc", "Болит Голова", 30 + (int)((position - 30000) / 1000), true); Thread.Sleep(5000);
            Check("повтор того же не шлёт", got.Count == before);
            Say("phone", "x", 1, false); Thread.Sleep(5000);
            Check("пауза другого устройства не гасит", got.Count == before);
            Say("pc", "Гоблин", 5, true); Say("pc", "Гоблин", 90, true); Thread.Sleep(6000);
            Check("новый трек одним обновлением", got.Count == before + 1 && (string)Last()["details"] == "Гоблин");
            rejectName = true;
            Say("pc", "Старый Discord", 5, true, "https://evil.example/x.png"); Thread.Sleep(7000);
            Check("старый Discord: без имени, чужая картинка выброшена", (string)Last()["details"] == "Старый Discord" && !Last().ContainsKey("name") && !Last().ContainsKey("assets"));
            Say("pc", "", 0, false); Thread.Sleep(7000);
            Check("пауза убирает статус", Last() == null);
            Check("программа жива", !app.HasExited);
        }
        finally { if (!app.HasExited) app.Kill(); }
        Console.WriteLine("Провалено: " + failed);
        return failed;
    }

    static Dictionary<string, object> Last() { lock (got) return got.Count == 0 ? null : got[got.Count - 1]; }
    static void Check(string name, bool ok) { Console.WriteLine((ok ? "OK   " : "FAIL ") + name); if (!ok) failed++; }

    static void Say(string device, string title, double time, bool playing, string cover = "https://fartify.vip/photo/thumb/1.png.webp")
    {
        var state = new { device, title, artist = "RadioGladoon", album = "Альбом", cover, url = "https://fartify.vip/song/bolit-golova", time, duration = 150, playing };
        var body = json.Serialize(new { messages = new[] { new { topic = "discord:" + code, @event = "state", payload = state, @private = false } } });
        using (var web = new WebClient())
        {
            web.Headers["apikey"] = "sb_publishable_PkYSrEObImSp5XR28_r71g_rzw2WWTh";
            web.Headers["Content-Type"] = "application/json";
            web.UploadData("https://pzcxolhvwopllmeaxvtb.supabase.co/realtime/v1/api/broadcast", Encoding.UTF8.GetBytes(body));
        }
    }

    static void FakeDiscord()
    {
        while (true)
        {
            using (var pipe = new NamedPipeServerStream("discord-ipc-0", PipeDirection.InOut, 4, PipeTransmissionMode.Byte, PipeOptions.None, 65536, 65536))
            {
                try
                {
                    pipe.WaitForConnection();
                    while (true)
                    {
                        int op;
                        string text = Read(pipe, out op);
                        if (op == 0) { hello = text; Write(pipe, 1, "{\"cmd\":\"DISPATCH\",\"evt\":\"READY\",\"data\":{\"v\":1}}"); continue; }
                        var message = (Dictionary<string, object>)json.DeserializeObject(text);
                        var activity = ((Dictionary<string, object>)message["args"])["activity"] as Dictionary<string, object>;
                        if (rejectName && activity != null && activity.ContainsKey("name"))
                        {
                            Write(pipe, 1, "{\"cmd\":\"SET_ACTIVITY\",\"evt\":\"ERROR\",\"data\":{\"code\":4000,\"message\":\"\\\"name\\\" is not allowed\"}}");
                            continue;
                        }
                        lock (got) got.Add(activity);
                        Write(pipe, 3, "{}");                 // PING посреди работы
                        Write(pipe, 1, "{\"cmd\":\"SET_ACTIVITY\",\"evt\":null,\"data\":{}}");
                        Read(pipe, out op);                    // PONG
                    }
                }
                catch (IOException) { }
            }
        }
    }

    static string Read(Stream pipe, out int op)
    {
        var head = Bytes(pipe, 8);
        op = BitConverter.ToInt32(head, 0);
        return Encoding.UTF8.GetString(Bytes(pipe, BitConverter.ToInt32(head, 4)));
    }
    static byte[] Bytes(Stream pipe, int count)
    {
        var bytes = new byte[count];
        for (int done = 0; done < count; )
        {
            int n = pipe.Read(bytes, done, count - done);
            if (n == 0) throw new IOException();
            done += n;
        }
        return bytes;
    }
    static void Write(Stream pipe, int op, string text)
    {
        var body = Encoding.UTF8.GetBytes(text);
        pipe.Write(BitConverter.GetBytes(op), 0, 4);
        pipe.Write(BitConverter.GetBytes(body.Length), 0, 4);
        pipe.Write(body, 0, body.Length);
    }
}
