# PanoPlayer Reference

See the [README](../README.md) for features and screenshots.

## Install

Install from [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=shijunjie.pano-player)
or run `code --install-extension shijunjie.pano-player`. For a local package, use
**Extensions: Install from VSIX...**.

Open media with **Open With > PanoPlayer** or **PanoPlayer: Open Media**.
Requires VS Code 1.84+, a Node workspace extension host, Web Audio and WebCodecs.
Perspective, EAC, rotation and single-eye cropping require WebGL2. Bundled decoding needs no external FFmpeg or Python; optional macOS host FFmpeg enables live system-assisted HEVC playback below.

To use PanoPlayer by default for MP4 and WebM, add these associations to your settings:

```json
{
  "workbench.editorAssociations": {
    "*.mp4": "panoPlayer.player",
    "*.webm": "panoPlayer.player"
  }
}
```

## Commands

| Command Palette title | Command ID |
| --- | --- |
| PanoPlayer: Open Media | `panoPlayer.open` |
| Play with PanoPlayer | `panoPlayer.openPath` |

## Media And Audio

- Containers: MP4, WebM, MOV, MKV, WAV and FLAC. Playback depends on the contained codecs and browser support.
- FLAC uses the host WebCodecs decoder through the existing incremental demuxer, preserving source channels where the codec is supported. No additional decoder is bundled.
- MP4/AAC and WebM/Opus audio use bundled WASM decoders; WAV PCM is read incrementally. Playback does not wait for full-file decoding or transcoding.
- Mono/stereo audio passes through unchanged apart from optional channel mapping, volume and mute. Panorama and Perspective remain available; FOA processing is disabled.
- Videos without audio use a video clock and support both views, seeking and replay without initializing audio decoders or DSP.
- Four-channel input must be first-order Ambisonics, not quadraphonic speaker audio. Select WYZX (ACN) or WXYZ, and SN3D or N3D. Defaults are WYZX/SN3D; FuMa is unsupported.
- Layout is derived from the channel count: 1 Mono, 2 Stereo, 4 FOA, 6 FOA+HL (default) or 5.1, other counts Bypass. Only six channels offer a choice; it is session-local and kept across same-count audio sources.
- Monitor offers the modes the layout supports: FOA/FOA+HL Binaural, Stereo and Mono; Stereo and 5.1 Stereo and Mono; Mono sources Mono. An unavailable saved mode falls back (Binaural to Stereo) without overwriting the preference.
- Binaural monitoring follows the camera direction. Stereo Monitor stays aligned to the recording axes. Mono Monitor plays 0.5 x W in both ears for FOA (the stereo decode's level for a centred source), with FOA+HL head-locked channels summed to mono; stereo sources play (L + R) / 2.
- 5.1 uses SMPTE order (L R C LFE Ls Rs). Stereo is the ITU-R BS.775 Lo/Ro downmix (Lo = L + 0.707 C + 0.707 Ls, Ro = R + 0.707 C + 0.707 Rs, unnormalized, LFE omitted); Mono is (Lo + Ro) / 2. PowerMap and FOA settings are disabled for 5.1. WAV and FLAC can display a standalone PowerMap.
- Six channels are interpreted as **FOA+HL**: channels 1-4 are FOA; channels 5/6 are head-locked L/R, mixed unchanged into both listening modes before volume/mute. Camera rotation, channel-order selection, normalization and PowerMap affect only FOA. The meter measures the combined output. Ordinary 5.1 speaker-layout audio is not supported as surround audio.
- **Audio > Track** is one source-and-track menu showing filename, track name, language, channel count and codec. The folder button adds a host-selected WAV, FLAC, MP4, WebM, MOV or MKV audio source. Choose an original-file entry to restore its audio. Sources and selection are session-local, not saved preferences. The primary decodable track is selected initially. Channel counts other than four or six use Bypass; playback is limited to 32 channels by Web Audio, with output mapping determined by the browser and device.
- Switching prebuffers a silent audio-only decoder on the live AudioContext while the original picture and audio keep playing. Handoff trims the buffered PCM prefix to the current playback time, ramps gains over 10 ms, replaces the envelope and resets meter/PowerMap history. It does not reopen the video decoder, seek the video or clear the picture. Pausing/seeking during preparation is honored; a newer selection cancels stale work, and failures/timeouts retain the current route. This is not a sample-exact ABX switching guarantee.
- External audio uses the same time zero, without content matching or offset correction. Playback ends at the shorter duration; a source already shorter than the current playback position is rejected unless playback has ended. Returning to the original file restores its timeline. Remote extension hosts select and read files on that host using opaque IDs and the existing range bridge, without expanding webview resource roots.
- The seek bar displays source-channel peak envelopes in fixed-height adaptive rows. Background decoding retains every channel, including for sources above the playback channel limit when decoding is supported. Display amplitudes use the same square-root scale for all channels; the envelope is replaced on track changes, not on seeks.
- **Audio > Monitor > Mapper** exposes a source-sized (1-32 channel) matrix with output rows and input columns, following the matrix interaction of [REAPER's Channel Mapper](https://dlz.reaper.fm/userguide/REAPEREffectsGuide2021.pdf). Each checked connection has unity gain; empty rows output zero. Multiple connections sum without automatic attenuation, clipping protection or channel-count conversion. Direct, Silent and Custom are available for all layouts; six-channel FOA+HL also offers FOA Solo (outputs 1-4) and HL Solo (outputs 5/6). Enabled bypasses/restores the stored matrix, Reset restores enabled Direct, and Clear silences every output.
- Routing is applied in the PCM worklet after sample-rate conversion, before FOA channel-order conversion/normalization, FOA rendering, HL splitting and PowerMap capture. Matrix labels show channel numbers only, independent of the selected FOA order. WYZX/WXYZ determines how the renderer interprets the first four output slots; the last two slots of six-channel audio remain HL L/R even when FOA is silent. Live route gains transition over 5 ms without pausing, seeking, flushing PCM or changing the consumed-sample clock. Meter/PowerMap histories reset; source envelopes do not change. This is not a sample-exact ABX guarantee.
- Mapping is not saved in global preferences. Same-channel-count audio replacements inherit the current mapping at handoff, including edits made during preparation. Different channel counts reset to Direct. Closing the mapper panel does not bypass it; its summary remains beside the Mapper button. Videos with no audio disable the mapper.
- PowerMap offers PWD or MUSIC with one/two assumed sources for qualitative direction review, not calibrated measurement or source separation.

## PowerMap

The arrow beside **PowerMap** opens algorithm, MUSIC source-count and opacity controls.
PWD displays steered beam energy (`Y^T C Y`); MUSIC displays a noise-subspace
pseudo-spectrum with one or two assumed sources. This is not automatic source counting.
Both use the existing 1024-sample Hann-windowed, broadband real covariance, an
812-direction scan and a 140 x 70 display, updated every 140 ms. Input is converted
to ACN/N3D for analysis. Temporal map averaging is 0.666; switching algorithm or
source count clears the old map and averaging history without interrupting audio.

The PWD quadratic form follows the method documented in SAF's
[`generatePWDmap`](https://github.com/leomccormack/Spatial_Audio_Framework/blob/master/framework/modules/saf_sh/saf_sh.c).
This browser implementation retains its broadband covariance analysis; it does not
replicate SPARTA's frequency-band processing. Correlated or diffuse sources can
make MUSIC's assumed source count unsuitable.

## Output Meters

**Overlay > Meters** opens a movable, non-modal analysis window, approximately
240 x 164 px, with a translucent background and opaque text and bars. All metrics
remain visible; hover a readout for units, retained maxima and clipping counts.
Its visibility is
remembered; closing it stops meter DSP. It measures the final stereo playback mix
after monitoring, volume and mute, without altering the audible path.

- Peak and True Peak have separate L/R bars stacked vertically with matching origins, lengths and scales for direct comparison, plus clipped-sample counts and retained maxima. Bars attack immediately and decay with a 150 ms amplitude half-life. Markers retain maxima until reset, not the current window's peak above RMS. Clipping turns the readout and marker red.
- RMS-M and LUFS-M use 400 ms windows; LUFS-S uses 3 seconds. Statistics advance every 100 ms. RMS-I accumulates playback energy; LUFS-I applies absolute and relative gating.
- RMS sums L/R energy, matching the reference JSFX's stereo convention. It is not the arithmetic average of channel dB values. LUFS uses K-weighting; LRA uses gated short-term loudness and 10th/95th percentiles with 0.1 LU histogram bins.
- True Peak uses the reference's 32-tap sinc interpolation: 4x below 96 kHz and 2x at higher rates. This is a reconstructed-peak estimate, not a hardware output measurement.
- Values show `--` before enough samples exist. LRA requires at least 20 accepted short-term observations. Pause retains statistics; Reset, starting playback, seeking, changing monitor mode/order/normalization, or reopening the overlay clears them. Volume and mute do not erase historical peaks.

The DSP is adapted from Cockos `analysis/loudness_meter` shipped with REAPER 7.52;
the original JSFX, adapted source and LGPL license are included in the VSIX.

## Projection And View

Rotation corrects the video source clockwise by 0/90/180/270 degrees before eye selection and projection. Auto uses the resulting single-eye aspect ratio. Rotation is remembered and resets to 0; it does not rotate audio or direction overlays.

| Setting | Behavior |
| --- | --- |
| Auto (default) | Infer 180 ERP for a single-eye aspect ratio from 0.9 to 1.1; otherwise use 360 ERP |
| 360 ERP | Full panorama; non-2:1 frames are accepted and the overlay stretches to match |
| 180 ERP | Front hemisphere with a blank rear hemisphere, keeping the full 360-degree PowerMap scale |
| EAC (3x2) | FFmpeg-compatible cube layout; arbitrary face arrangements are unsupported |
| Mono / Stereo SBS / Stereo TB | Full frame / left eye / top eye; playback is monoscopic |

Auto reevaluates each file and selected stereo layout. This is a heuristic, not projection
detection; choose EAC or override ERP manually when needed.

All player settings are remembered across files and restarts in the same extension host:
projection, layout, view, camera direction/FOV, Grid/PowerMap toggles and opacities, PowerMap algorithm and MUSIC source count, Meters/PanoView visibility, monitor, channel order,
normalization, volume and mute. **Restore default settings** resets these immediately,
without seeking or pausing. Defaults include Auto, Mono, Panorama, WYZX/SN3D, Binaural,
PowerMap off (MUSIC, one source, 75% opacity when enabled), volume at 100%, unmuted, and a forward-facing 72-degree FOV.
Mono/stereo Bypass and video-only playback do not overwrite saved FOA settings. Playback
position and play/pause are not preferences. Local and remote hosts keep separate settings.

**Panorama** shows the unfolded image. **Perspective** supports dragging or arrow keys
to look around, scrolling or +/- to change FOV, and Home/Reset to face forward.
**Overlay > PanoView** toggles the panorama thumbnail in Perspective. It defaults
to on and remembers its setting across files. Like Meters, it uses a 240 px-wide
floating window with a translucent frame, a draggable title bar, arrow-key
movement, and a close button/Escape. Closing PanoView does not close Meters or
change the camera. Its image marks the current field of view; reopening while
paused refreshes the image and footprint immediately. Panorama mode hides the
window without changing its saved toggle. PowerMap updates during playback, not paused seeks.

**Grid** in the Overlay row is off by default, with 100% opacity. It adds 30-degree azimuth and elevation lines in
Panorama, Perspective and the overview. Front is 0 degrees, left is positive, right
is negative, and the back seam is +/-180 degrees. Elevation is positive above the
horizon. The grid follows the scene when turning the camera, retains full-sphere
coordinates in 180 ERP, and works independently of audio and PowerMap.

The video and transport stay fixed while the lower settings area scrolls independently.
Dragging the divider changes playback height while reserving space for settings;
double-click it to restore the automatic height.

Controls are grouped into Projection, Overlay and Audio rows. Grid, PowerMap and
Annotation each have an independent visibility checkbox and settings arrow.
Settings start collapsed and expand inline below Overlay, without changing the
checkbox or closing other expanded settings. Grid exposes opacity; PowerMap
also exposes algorithm and source count; Sources is disabled under PWD.
Escape inside a settings section collapses it and returns focus to its arrow.
The Panorama/Perspective tabs and Reset view
button sit in the transport bar. View tabs use compact icons with hover labels and
keyboard navigation. Grid and PowerMap each form a bordered control group. Controls
follow VS Code theme colors, with dark and light fallbacks.
Audio > Monitor selects WYZX/WXYZ channel order and SN3D/N3D normalization, and holds the PowerMap Show toggle, algorithm, MUSIC source count and opacity.
The footer combines video resolution, channel count, source audio sample rate and
PowerMap parameters; unavailable audio fields are omitted for video-only media.

## Remote Workspaces

For SSH or Cloud IDE, install in the remote workspace extension host and open files
stored there. Media streams through bounded reads without a separate server or port forwarding.
Startup and seeking depend on network speed; the browser must allow Web Audio, Workers,
WASM and video decoding. Browser-only vscode.dev without a remote host is unsupported.
Source media is not modified or uploaded to a third-party service.

HEVC video uses native WebCodecs when the environment supports the file's
configuration. For Main or Main 10 SDR on a trusted macOS or Windows workspace host,
an installed FFmpeg can instead decode HEVC in hardware and encode a live 8-bit H.264
stream for WebCodecs: VideoToolbox on macOS; on Windows CUDA decoding, `scale_cuda`
and NVENC, else D3D11VA decoding with AMF, Quick Sync, Media Foundation or x264.
Windows backends are chosen by a tiny probe encode (cached per extension host); a
backend that exits before producing output is replaced by the next one. Windows
discovery checks `PATH` plus the WinGet, Scoop and Chocolatey link folders, common
manual install folders and WinGet FFmpeg package folders.
This is system hardware decoding plus a lossy video transport,
not direct zero-copy HEVC presentation. Fragmented MP4 is consumed incrementally;
there is no whole-file preparation or video cache. The sequential video buffer is
bounded to 8 MiB, and demand-driven reads apply backpressure to the native process.
Seeking aborts the old stream and starts a new decoder at the original timestamp.
Source audio, tracks, timestamps, orientation and annotation coordinates are not
converted. The display bridge is limited to 4096 pixels per dimension, preserving
aspect ratio. HDR skips this conversion. No media is uploaded, no server
is started, and original files are never overwritten. Closing an editor cancels
its native decoder. The standalone web player never runs host FFmpeg.

If native streaming is unavailable or fails to open, the player loads its bundled
FFmpeg/WASM HEVC decoder. Main and Main 10 retain their decoded YUV precision on
this path. Software decoding is not guaranteed to reach real
time for large frames or high frame rates; the PCM clock buffers with slow
video instead of letting audio run ahead. The information footer shows video
codec, video decoder backend, and the currently selected audio codec. Hover the
footer for the complete codec strings.

For a production-bundle VS Code playback check, run `node build.cjs`, then
`node tests/playback-performance.cjs /absolute/path/to/video.mp4`. The harness
requires real-time media progress and at least 27 presented frames/s by default
(for a 30 fps input), verifies the audio clock and records stalls and decoder
backend. Set `PANO_PLAYBACK_MIN_FPS` for lower-frame-rate sources.
Set `PANO_PLAYBACK_MAX_FIRST_FRAME_MS=3000` to require prompt startup without a
whole-file conversion, and `PANO_PLAYBACK_INTERACTIONS=1` to check seek and pause.

## Development

```sh
git lfs install
git clone https://github.com/jinnsjj/pano-player.git
cd pano-player
git lfs pull
npm ci
npm test
npm run package
code --extensionDevelopmentPath="$PWD"
```

VSIX packages are written to `output/pano-player-<version>.vsix`.

FFmpeg/libav files use Git LFS; fetch the actual objects before building, not just pointer files.
Installed users do not need Git LFS. VSCE rewrites README image links to GitHub HTTPS URLs,
so screenshots in the extension details page require network access.

See [validation](../VALIDATION.md) for test coverage and [third-party notices](../THIRD_PARTY_NOTICES.md) for licenses.
