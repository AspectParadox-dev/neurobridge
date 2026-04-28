param(
    [string]$JsonPath = "$PSScriptRoot\pipeline_output.json"
)

Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer

# Map the app's rate (1.0 / 1.15 / 1.3) to Windows TTS rate (-10 to +10)
function Get-WindowsRate {
    param([double]$AppRate)
    if     ($AppRate -ge 1.3)  { return 4 }
    elseif ($AppRate -ge 1.15) { return 2 }
    else                       { return 0 }
}

function Speak-PipelineResult {
    param(
        [string]$SpokenText,
        [double]$Rate,
        [string]$FollowupText
    )
    $synth.Rate = Get-WindowsRate $Rate
    $synth.Speak($SpokenText)

    if ($FollowupText -ne '') {
        Start-Sleep -Milliseconds 600
        $synth.Rate = 0
        $synth.Speak($FollowupText)
    }
}

Write-Host ""
Write-Host "  NeuroBridge -- TTS Demo" -ForegroundColor Cyan
Write-Host "  ============================================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "  Reading pipeline output from: pipeline_output.json"
Write-Host ""

if (-not (Test-Path $JsonPath)) {
    Write-Host "  ERROR: pipeline_output.json not found." -ForegroundColor Red
    Write-Host "  The pipeline step may have failed. Check output above." -ForegroundColor Red
    exit 1
}

$results = Get-Content $JsonPath -Raw | ConvertFrom-Json

Write-Host "  $($results.Count) pipeline cycles captured. Playing back now." -ForegroundColor White
Write-Host ""
Write-Host "  Each entry shows the question asked, what Claude said, the"
Write-Host "  urgency level, and the followup prompt -- exactly as the"
Write-Host "  pipeline produced them."
Write-Host ""
Write-Host "  ------------------------------------------------------------"
Write-Host ""

$total = $results.Count
$i = 1

foreach ($r in $results) {
    $col = if ($r.urgency -eq 'high') { 'Red' } elseif ($r.urgency -eq 'medium') { 'Yellow' } else { 'Green' }

    Write-Host "  Run $i of $total" -ForegroundColor DarkGray
    Write-Host "  Question : $($r.question)" -ForegroundColor DarkCyan
    Write-Host "  Urgency  : $($r.urgency.ToUpper())" -ForegroundColor $col
    Write-Host "  Spoken   : $($r.spokenText)" -ForegroundColor White

    if ($r.followupText -ne '') {
        Write-Host "  Followup : $($r.followupText)" -ForegroundColor DarkGray
    }

    Write-Host ""
    Write-Host "  [ speaking... ]" -ForegroundColor DarkGray

    Speak-PipelineResult -SpokenText $r.spokenText -Rate $r.rate -FollowupText $r.followupText

    Write-Host ""

    if ($i -lt $total) {
        Write-Host "  ------------------------------------------------------------"
        Write-Host ""
        Start-Sleep -Milliseconds 1200
    }

    $i++
}

Write-Host "  ============================================================" -ForegroundColor Cyan
Write-Host "  Demo complete." -ForegroundColor Cyan
Write-Host ""
