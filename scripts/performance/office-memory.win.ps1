# Only accept process IDs from the benchmark's isolated Chromium session.
$ErrorActionPreference = "Stop"
while ($null -ne ($line = [Console]::In.ReadLine())) {
    if ($line -notmatch '^[0-9]+( [0-9]+)*$') { throw "Expected positive process IDs" }
    $privateBytes = [long]0
    $workingSet = [long]0
    $count = 0
    foreach ($id in $line.Split(" ")) {
        try { $process = [System.Diagnostics.Process]::GetProcessById([int]$id) }
        catch [System.ArgumentException] { continue }
        try {
            if ($process.ProcessName -notin @("chrome", "msedge")) { continue }
            $commit = $process.PrivateMemorySize64
            $resident = $process.WorkingSet64
            if ($commit -gt 0 -and $resident -gt 0) {
                $privateBytes += $commit
                $workingSet += $resident
                $count++
            }
        } catch [System.InvalidOperationException] {
            # The process exited after enumeration.
        } finally {
            $process.Dispose()
        }
    }
    [Console]::Out.WriteLine("$count $privateBytes $workingSet")
}
