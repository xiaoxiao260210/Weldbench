using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("WeldBench Desktop")]
[assembly: System.Reflection.AssemblyProduct("WeldBench")]
[assembly: System.Reflection.AssemblyVersion("0.1.0.0")]

static class Program {
    [STAThread]
    static void Main() {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string python = Path.Combine(root, ".venv", "Scripts", "pythonw.exe");
        try {
            if (!File.Exists(python) || !File.Exists(Path.Combine(root,"weldbench","devhost.py")))
                throw new Exception("请把 WeldBench.exe 放在项目根目录，并保留 .venv、weldbench、web 和 node_modules。\n这是调试启动版，暂不支持脱离项目目录单独拷贝。");
            Process.Start(new ProcessStartInfo {
                FileName = python, Arguments = "-B -m weldbench.devhost",
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true
            });
        } catch (Exception error) {
            MessageBox.Show(error.Message,"WeldBench 启动失败",MessageBoxButtons.OK,MessageBoxIcon.Error);
        }
    }
}
