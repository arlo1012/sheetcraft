param(
    [Parameter(Mandatory)][string]$NodePath,
    [Parameter(Mandatory)][string]$ScriptPath,
    [Parameter(Mandatory)][string]$Profile,
    [Parameter(Mandatory)][int]$Rows,
    [Parameter(Mandatory)][string]$CoreDir,
    [Parameter(Mandatory)][int]$TimeoutMs
)

$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class OfficeCapacityJob
{
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinimumWorkingSet, MaximumWorkingSet;
        public uint ActiveProcesses;
        public UIntPtr Affinity;
        public uint Priority, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IoCounters
    {
        public ulong Reads, Writes, Other, ReadBytes, WrittenBytes, OtherBytes;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits
    {
        public BasicLimits Basic;
        public IoCounters Io;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo
    {
        public uint Size;
        public string Reserved, Desktop, Title;
        public uint X, Y, Width, Height, Columns, Rows, Fill, Flags;
        public ushort ShowWindow, ReservedBytes;
        public IntPtr ReservedPointer, StandardInput, StandardOutput, StandardError;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public uint ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, uint size);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool QueryInformationJobObject(IntPtr job, int kind, out ExtendedLimits limits, uint size, out uint returned);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes,
        IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory,
        ref StartupInfo startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool GetExitCodeProcess(IntPtr process, out uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool TerminateProcess(IntPtr process, uint code);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr GetStdHandle(int descriptor);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);

    static void Check(bool ok, string action)
    {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error(), action);
    }

    // CreateProcess receives a native command line, so quote the argv without involving a shell.
    static string Quote(string argument)
    {
        var quoted = new StringBuilder("\"");
        int backslashes = 0;
        foreach (char ch in argument)
        {
            if (ch == '\\') { backslashes++; continue; }
            quoted.Append('\\', ch == '"' ? backslashes * 2 + 1 : backslashes);
            quoted.Append(ch);
            backslashes = 0;
        }
        return quoted.Append('\\', backslashes * 2).Append('"').ToString();
    }

    static IntPtr InheritableHandle(int descriptor)
    {
        IntPtr handle = GetStdHandle(descriptor);
        Check(handle != IntPtr.Zero && handle != new IntPtr(-1), "Open worker standard I/O");
        Check(SetHandleInformation(handle, 1, 1), "Inherit worker standard I/O");
        return handle;
    }

    public static int Run(string node, string[] args, uint timeout, ulong memoryLimit)
    {
        const int extendedLimitKind = 9;
        const uint processMemory = 0x100, jobMemory = 0x200, killOnClose = 0x2000;
        const uint createSuspended = 4, createNoWindow = 0x08000000;
        uint infoSize = (uint)Marshal.SizeOf(typeof(ExtendedLimits));
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        Check(job != IntPtr.Zero, "Create worker memory job");
        var child = new ProcessInfo();
        bool assigned = false;
        try
        {
            var limits = new ExtendedLimits();
            limits.Basic.Flags = processMemory | jobMemory | killOnClose;
            limits.ProcessMemory = limits.JobMemory = new UIntPtr(memoryLimit);
            Check(SetInformationJobObject(job, extendedLimitKind, ref limits, infoSize), "Set worker memory limit");
            var startup = new StartupInfo();
            startup.Size = (uint)Marshal.SizeOf(typeof(StartupInfo));
            startup.Flags = 0x100;
            startup.StandardInput = InheritableHandle(-10);
            startup.StandardOutput = InheritableHandle(-11);
            startup.StandardError = InheritableHandle(-12);
            var command = new StringBuilder(Quote(node));
            foreach (string arg in args) command.Append(' ').Append(Quote(arg));
            Check(CreateProcess(node, command, IntPtr.Zero, IntPtr.Zero, true, createSuspended | createNoWindow,
                IntPtr.Zero, null, ref startup, out child), "Create suspended worker");
            Check(AssignProcessToJobObject(job, child.Process), "Place worker under memory limit");
            assigned = true;
            Check(ResumeThread(child.Thread) != uint.MaxValue, "Start bounded worker");
            uint waited = WaitForSingleObject(child.Process, timeout);
            if (waited == 0x102) return 124;
            Check(waited == 0, "Wait for bounded worker");
            uint returned;
            if (QueryInformationJobObject(job, extendedLimitKind, out limits, infoSize, out returned))
                Console.Error.WriteLine("office-capacity:peak-commit={0}", limits.PeakProcessMemory.ToUInt64());
            uint childCode;
            Check(GetExitCodeProcess(child.Process, out childCode), "Read bounded worker exit code");
            return unchecked((int)childCode);
        }
        finally
        {
            if (!assigned && child.Process != IntPtr.Zero) TerminateProcess(child.Process, 1);
            CloseHandle(job);
            if (child.Thread != IntPtr.Zero) CloseHandle(child.Thread);
            if (child.Process != IntPtr.Zero) CloseHandle(child.Process);
        }
    }
}
'@

$workerArguments = @(
    '--max-old-space-size=1536', '--max-semi-space-size=16', '--expose-gc',
    $ScriptPath, '--worker', '--profile', $Profile, '--rows', [string]$Rows, '--core-dir', $CoreDir
)
exit [OfficeCapacityJob]::Run($NodePath, $workerArguments, $TimeoutMs, 2147483648)
