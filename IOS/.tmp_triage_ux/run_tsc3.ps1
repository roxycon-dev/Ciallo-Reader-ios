$ErrorActionPreference = "Continue"
$dir = ".tmp_triage_ux"
for ($i = 1; $i -le 3; $i++) {
  $start = Get-Date
  $stamp = $start.ToString("yyyy-MM-dd HH:mm:ss")
  Write-Output "=== RUN $i START $stamp ==="
  $out = npx tsc --noEmit 2>&1 | Out-String
  $end = Get-Date
  $out | Set-Content -Encoding utf8 "$dir/tsc_run$i.txt"
  $lineCount = ($out -split "`n" | Where-Object { $_ -match "error TS" }).Count
  Write-Output "=== RUN $i END $($end.ToString('yyyy-MM-dd HH:mm:ss')) elapsed=$([int]($end-$start).TotalSeconds)s errorLines=$lineCount exit=$LASTEXITCODE ==="
  if ($i -lt 3) { Start-Sleep -Seconds 30 }
}
Write-Output "=== TSC TRIPLE DONE $((Get-Date).ToString('yyyy-MM-dd HH:mm:ss')) ==="
