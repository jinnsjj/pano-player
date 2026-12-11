'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');

const maxChunk = 262144;
const checkSignal = signal => { if (signal?.aborted) throw new Error('Native video stream cancelled.'); };

function runVideoProcess(executable, args, { signal, timeoutMs = 5000 } = {}) {
  checkSignal(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '', killTimer, timedOut = false, settled = false, stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      child.kill('SIGTERM');
      killTimer ??= setTimeout(() => child.kill('SIGKILL'), 2000);
      killTimer.unref();
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
    timer.unref();
    signal?.addEventListener('abort', stop, { once: true });
    const finish = error => {
      if (settled) return;
      settled = true; clearTimeout(timer); clearTimeout(killTimer);
      signal?.removeEventListener('abort', stop);
      if (error) reject(error); else resolve();
    };
    child.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
    child.once('error', error => finish(new Error(`Cannot run FFmpeg: ${error.message}`)));
    child.once('close', code => finish(signal?.aborted ? new Error('Native video stream cancelled.') : timedOut ?
      new Error('FFmpeg discovery timed out.') : code ? new Error(`FFmpeg exited ${code}: ${stderr}`) : null));
    if (signal?.aborted) stop();
  });
}

// Folders under a WinGet package root that hold ffmpeg.exe (Gyan.FFmpeg, BtbN.FFmpeg, ...).
function wingetPackageBins(root, p, readdir) {
  const bins = [];
  try {
    for (const name of readdir(root)) {
      if (!/ffmpeg/i.test(name)) continue;
      try {
        for (const build of readdir(p.join(root, name))) if (/ffmpeg/i.test(build)) bins.push(p.join(root, name, build, 'bin'));
      } catch { /* Not a folder. */ }
    }
  } catch { /* WinGet is not installed. */ }
  return bins.sort().reverse();
}

function ffmpegDirectories(env, platform, readdir = require('node:fs').readdirSync) {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const directories = (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':').filter(entry => p.isAbsolute(entry));
  if (platform === 'win32') {
    // Common install locations, so FFmpeg installed after VS Code started (or never added to
    // PATH) is still found: WinGet, Scoop and Chocolatey links, then manual and package folders.
    if (env.LOCALAPPDATA) directories.push(p.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'));
    if (env.USERPROFILE) directories.push(p.join(env.USERPROFILE, 'scoop', 'shims'));
    directories.push(p.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey', 'bin'));
    directories.push(p.join(env.ProgramFiles || 'C:\\Program Files', 'ffmpeg', 'bin'), 'C:\\ffmpeg\\bin');
    if (env.LOCALAPPDATA) directories.push(...wingetPackageBins(p.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages'), p, readdir));
  } else directories.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin');
  return [...new Set(directories.filter(entry => p.isAbsolute(entry))
    .map(directory => p.join(directory, platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')))];
}

const installHint = platform => platform === 'win32'
  ? 'Install FFmpeg (for example `winget install Gyan.FFmpeg`) for hardware HEVC playback.'
  : 'Install FFmpeg with VideoToolbox support for native HEVC playback.';

async function findFfmpeg({ env, platform, run, signal }) {
  const deadline = Date.now() + 15000;
  for (const executable of ffmpegDirectories(env, platform)) {
    checkSignal(signal);
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try { await run(executable, ['-version'], { signal, timeoutMs: Math.min(3000, remaining) }); return executable; }
    catch { checkSignal(signal); }
  }
  throw new Error('FFmpeg is unavailable. ' + installHint(platform));
}

const encoderArgs = {
  h264_videotoolbox: ['-profile:v', 'high', '-b:v', '32M', '-bf', '0', '-g', '30', '-realtime', '1'],
  h264_nvenc: ['-preset', 'p1', '-tune', 'ull', '-profile:v', 'high', '-b:v', '32M', '-bf', '0', '-g', '30'],
  h264_amf: ['-usage', 'ultralowlatency', '-quality', 'speed', '-profile:v', 'high', '-b:v', '32M', '-bf', '0', '-g', '30'],
  h264_qsv: ['-preset', 'veryfast', '-profile:v', 'high', '-b:v', '32M', '-bf', '0', '-g', '30'],
  // Media Foundation takes no named H.264 profile; its default is High for this input.
  h264_mf: ['-hw_encoding', '1', '-scenario', 'live_streaming', '-b:v', '32M', '-bf', '0', '-g', '30'],
  libx264: ['-preset', 'ultrafast', '-tune', 'zerolatency', '-profile:v', 'high', '-b:v', '32M', '-bf', '0', '-g', '30'],
};

// Windows backends, in preference order. Each probe is a tiny real encode with the stream's own
// encoder options, so a driver, build or option that cannot run (even one that crashes) is skipped.
// Probe frames stay above NVENC's minimum encode size (about 145x49).
const probeSource = ['-f', 'lavfi', '-i', 'color=c=gray:s=320x320:r=30:d=0.2'];
const windowsBackends = [
  { name: 'NVENC', decode: 'cuda', encoder: 'h264_nvenc',
    probe: ['-init_hw_device', 'cuda=pano', '-filter_hw_device', 'pano', ...probeSource,
      '-vf', 'format=nv12,hwupload_cuda,scale_cuda=w=256:h=256:format=nv12', '-c:v', 'h264_nvenc', ...encoderArgs.h264_nvenc] },
  ...['h264_amf', 'h264_qsv', 'h264_mf', 'libx264'].map(encoder => ({
    name: 'D3D11VA/' + (encoder === 'libx264' ? 'x264' : encoder.slice(5).toUpperCase()), decode: 'd3d11va', encoder,
    probe: [...probeSource, '-vf', 'format=nv12', '-c:v', encoder, ...encoderArgs[encoder]] })),
];
const videoToolbox = { name: 'VideoToolbox', decode: 'videotoolbox', encoder: 'h264_videotoolbox' };

async function probeBackends(executable, start, { platform, run, signal }) {
  for (let index = start; index < windowsBackends.length; index++) {
    checkSignal(signal);
    try {
      await run(executable, ['-hide_banner', '-nostdin', '-v', 'error', ...windowsBackends[index].probe, '-f', 'null', '-'],
        { signal, timeoutMs: 10000 });
      return { executable, backend: windowsBackends[index], index };
    } catch { checkSignal(signal); }
  }
  throw new Error('FFmpeg cannot encode H.264 on this system. ' + installHint(platform));
}

// Discovery runs FFmpeg several times; remember the answer for this extension host.
// Keyed by the runner so injected test runners never share results.
const discoveries = new WeakMap();
function discoveryCache(options) {
  const key = options.platform + '\0' + ffmpegDirectories(options.env, options.platform).join('\0');
  let cache = discoveries.get(options.run);
  if (!cache) discoveries.set(options.run, cache = new Map());
  const remember = task => {
    cache.set(key, task);
    // Cancellation and missing installs must not be remembered; retry on the next stream.
    task.catch(() => { if (cache.get(key) === task) cache.delete(key); });
    return task;
  };
  return { current: () => cache.get(key), remember };
}
function discover(options) {
  const { current, remember } = discoveryCache(options);
  return current() ?? remember((async () => {
    const executable = await findFfmpeg(options);
    if (options.platform !== 'win32') return { executable, backend: videoToolbox };
    return probeBackends(executable, 0, options);
  })());
}
// A backend that passed its probe can still fail on real media (driver faults, decoder limits):
// later streams in this extension host skip it and use the next backend that probes successfully.
async function demote(options, failed) {
  const { current, remember } = discoveryCache(options);
  const latest = await current()?.catch(() => undefined);
  if (latest && latest.index !== failed.index) return latest;
  return remember(probeBackends(failed.executable, failed.index + 1, options));
}

const fitFilter = (scaler, extra = '') =>
  `${scaler}=w='min(4096,iw)':h='min(4096,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2${extra}`;

function videoStreamArgs(input, { time, width, height, highBitDepth = false, backend = videoToolbox }) {
  const oversized = width > 4096 || height > 4096 || width % 2 || height % 2;
  // Only VideoToolbox can pass 8-bit frames to its encoder without a conversion step.
  const gpuFrames = backend.decode === 'cuda' || (backend.decode === 'videotoolbox' && !oversized && !highBitDepth);
  const args = ['-hide_banner', '-nostdin', '-v', 'error', '-copyts', '-noautorotate'];
  if (time > 0) args.push('-seek_timestamp', '1', '-ss', time.toFixed(6), '-noaccurate_seek');
  args.push('-hwaccel', backend.decode);
  if (gpuFrames) args.push('-hwaccel_output_format', backend.decode === 'cuda' ? 'cuda' : 'videotoolbox_vld');
  args.push('-protocol_whitelist', 'file,pipe', '-i', input, '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1');
  const filters = [];
  // FFmpeg's automatic seek trimming adds input start_time even with seek_timestamp=1.
  if (time > 0) filters.push('trim=start=' + time.toFixed(6));
  // CUDA frames stay on the GPU: scale_cuda also converts Main 10 to the encoder's 8-bit NV12.
  if (backend.decode === 'cuda') filters.push(fitFilter('scale_cuda', ':format=nv12'));
  else if (!gpuFrames) filters.push(fitFilter('scale'));
  if (filters.length) args.push('-vf', filters.join(','));
  if (!gpuFrames) args.push('-pix_fmt', backend.decode === 'videotoolbox' ? 'yuv420p' : 'nv12');
  args.push('-c:v', backend.encoder, ...encoderArgs[backend.encoder],
    '-fps_mode', 'passthrough', '-avoid_negative_ts', 'disabled', '-use_editlist', '1',
    '-movflags', '+empty_moov+delay_moov+default_base_moof+frag_every_frame+skip_trailer', '-flush_packets', '1',
    '-video_track_timescale', '90000', '-f', 'mp4', 'pipe:1');
  return args;
}

async function openVideoStream(input, { time = 0, width, height, highBitDepth = false, signal, env = process.env,
  platform = process.platform, spawn: launch = spawn, run = runVideoProcess } = {}) {
  checkSignal(signal);
  if (!path.isAbsolute(input)) throw new Error('Native video requires an absolute host path.');
  if (![width, height].every(value => Number.isSafeInteger(value) && value > 0 && value <= 65536) ||
      !Number.isFinite(time) || time < 0 || time > 1e9) throw new Error('Invalid native video dimensions or seek time.');
  if (platform !== 'darwin' && platform !== 'win32') throw new Error('Native video playback is only available on macOS and Windows.');
  const source = await fs.realpath(input);
  if (!(await fs.stat(source)).isFile()) throw new Error('Native video requires a regular file.');
  const options = { env, platform, run, signal };
  let discovery = await discover(options);
  for (;;) {
    checkSignal(signal);
    const stream = startVideoProcess(launch, discovery,
      videoStreamArgs(source, { time, width, height, highBitDepth: highBitDepth === true, backend: discovery.backend }), signal);
    // macOS keeps its single backend; Windows waits for real output so a backend that dies on
    // this media (before any byte) is replaced by the next one instead of failing playback.
    // A clean exit without output (a seek at the very end) is EOF, not a backend failure.
    if (discovery.index === undefined || await stream.started || !stream.failure) return stream;
    const failure = stream.failure;
    stream.dispose();
    checkSignal(signal);
    try { discovery = await demote(options, discovery); }
    catch (error) {
      if (signal?.aborted) throw error;
      throw failure ?? error;
    }
  }
}

function startVideoProcess(launch, { executable, backend }, args, signal) {
  const child = launch(executable, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let disposed = false, finished = false, stopping = false, failure, stderr = '', pending, killTimer, settleStart;
  const started = new Promise(resolve => { settleStart = resolve; });
  const firstOutput = () => { if (child.stdout.readableLength > 0) settleStart(true); };
  const stop = () => {
    if (finished || stopping) return;
    stopping = true;
    child.kill('SIGTERM');
    killTimer ??= setTimeout(() => child.kill('SIGKILL'), 2000);
    killTimer.unref();
  };
  const settle = (error, value) => {
    const request = pending;
    if (!request) return;
    pending = undefined; clearTimeout(request.timer);
    if (error) request.reject(error); else request.resolve(value);
  };
  const pump = () => {
    if (!pending) return;
    if (disposed) { settle(new Error('Native video stream closed.')); return; }
    if (failure) { settle(failure); return; }
    const count = Math.min(maxChunk, child.stdout.readableLength);
    if (count) {
      const bytes = child.stdout.read(count);
      if (bytes?.length) {
        settle(null, { data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), eof: false });
        return;
      }
    }
    if (finished) settle(null, { data: new ArrayBuffer(0), eof: true });
    else child.stdout.read(0);
  };
  const fail = error => {
    if (disposed) return;
    failure = error; settleStart(false); pump(); stop();
  };
  child.stdout.on('readable', () => { firstOutput(); pump(); });
  child.stdout.on('end', pump);
  child.stdout.on('error', error => fail(new Error('Native video output failed: ' + error.message)));
  child.stderr.on('data', data => { stderr = (stderr + data).slice(-4000); });
  child.once('error', error => fail(new Error('Cannot start native video decoder: ' + error.message)));
  child.once('close', code => {
    finished = true; clearTimeout(killTimer);
    if (!disposed && code !== 0) failure = new Error(`Native ${backend.name} stream exited ${code}: ${stderr}`);
    firstOutput(); settleStart(false);
    pump();
  });
  const startTimer = setTimeout(() => fail(new Error('Native video decoder produced no output for 15 seconds.')), 15000);
  startTimer.unref?.();
  started.then(() => clearTimeout(startTimer));
  const dispose = () => {
    if (disposed) return;
    disposed = true; signal?.removeEventListener('abort', dispose);
    settleStart(false); settle(new Error('Native video stream closed.'));
    stop(); child.stdout.destroy(); child.stderr.destroy();
  };
  signal?.addEventListener('abort', dispose, { once: true });
  if (signal?.aborted) { dispose(); checkSignal(signal); }
  return { backend: 'FFmpeg/' + backend.name, started, get failure() { return failure; }, read() {
    if (disposed) return Promise.reject(new Error('Native video stream closed.'));
    if (pending) return Promise.reject(new Error('Only one native video read may be in flight.'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail(new Error('Native video decoder produced no output for 15 seconds.')), 15000);
      timer.unref();
      pending = { resolve, reject, timer }; pump();
    });
  }, dispose };
}

module.exports = { openVideoStream, videoStreamArgs, runVideoProcess, ffmpegDirectories };
