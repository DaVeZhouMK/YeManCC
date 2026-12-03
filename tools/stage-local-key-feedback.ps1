[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$ProgramDirectory,
    [string]$SourceDirectory = $env:YMCC_KEY_FEEDBACK_SOUND_SOURCE
)

# Keep the local source independent of the Git checkout and export workspace.
if (-not $SourceDirectory -and $env:LOCALAPPDATA) {
    $SourceDirectory = Join-Path $env:LOCALAPPDATA 'YeManCC/BuildAssets/KeyFeedback'
}

$files = @(
    'deck_ui_show_modal.wav', 'deck_ui_hide_modal.wav', 'deck_ui_navigation.wav',
    'deck_ui_into_game_detail.wav', 'deck_ui_out_of_game_detail.wav',
    'deck_ui_switch_toggle_on.wav', 'deck_ui_switch_toggle_off.wav',
    'deck_ui_slider_up.wav', 'deck_ui_slider_down.wav', 'deck_ui_tab_transition_01.wav',
    'deck_ui_default_activation.wav', 'deck_ui_side_menu_fly_in.wav',
    'deck_ui_side_menu_fly_out.wav', 'deck_ui_misc_10.wav', 'deck_ui_bumper_end_02.wav',
    'deck_ui_tile_scroll.wav'
)
$destination = Join-Path $ProgramDirectory 'sounds/key-feedback'
$missing = [System.Collections.Generic.List[string]]::new()
foreach ($name in $files) {
    if (-not $SourceDirectory) {
        $missing.Add($name)
        continue
    }
    $source = Join-Path $SourceDirectory $name
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        $missing.Add($name)
        continue
    }
    try {
        [IO.Directory]::CreateDirectory($destination) | Out-Null
        [IO.File]::Copy($source, (Join-Path $destination $name), $true)
    } catch {
        $missing.Add($name)
    }
}
Write-Output ('LOCAL_KEY_FEEDBACK_AUDIO: staged={0}/{1}' -f ($files.Count - $missing.Count), $files.Count)
if ($missing.Count) { Write-Output ('LOCAL_KEY_FEEDBACK_AUDIO_UNAVAILABLE: ' + ($missing -join ', ')) }
