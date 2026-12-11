const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { openVideoStream, videoStreamArgs, runVideoProcess } = require('../src/video-proxy.cjs');

async function fixture(run) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'pano-native-video-'));
  const input = path.join(directory, 'original # ;.mp4');
  await fs.writeFile(input, 'original media bytes');
  try { await run({ directory, input }); }
  finally { await fs.rm(directory, { recursive: true, force: true }); }
}

function processFixture() {
  const child = new EventEmitter();
  child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.kills = [];
  child.kill = signal => { child.kills.push(signal); queueMicrotask(() => child.emit('close', null)); return true; };
  const calls = [], checks = [];
  return { child, calls, checks, options: { width: 4096, height: 4096, platform: 'darwin', env: { PATH: '/tools' },
    run: async (executable, args, options) => { checks.push({ executable, args, options }); },
    spawn: (executable, args, options) => { calls.push({ executable, args, options }); return child; } } };
}

// Windows streams resolve only after real output; this spawn writes a first fragment.
function liveSpawn(f) {
  return (executable, args, options) => {
    // A fresh process per stream: disposing a stream destroys its pipes.
    const { child } = processFixture();
    f.calls.push({ executable, args, options });
    queueMicrotask(() => child.stdout.write(Buffer.from('ftyp')));
    return child;
  };
}

test('native stream writes only stdout, preserves source timestamps and uses per-frame fragments', () => {
  const args = videoStreamArgs('/source # ;.mp4', { time: 20, width: 4096, height: 4096 });
  assert.ok(args.includes('-copyts')); assert.ok(args.includes('-noautorotate'));
  assert.equal(args[args.indexOf('-ss') + 1], '20.000000');
  assert.equal(args[args.indexOf('-seek_timestamp') + 1], '1');
  assert.ok(args.indexOf('-seek_timestamp') < args.indexOf('-ss'));
  assert.ok(args.indexOf('-noaccurate_seek') < args.indexOf('-i'));
  assert.equal(args[args.indexOf('-vf') + 1], 'trim=start=20.000000');
  assert.ok(args.indexOf('-ss') < args.indexOf('-i'));
  assert.equal(args[args.indexOf('-i') + 1], '/source # ;.mp4');
  assert.equal(args[args.indexOf('-protocol_whitelist') + 1], 'file,pipe');
  assert.ok(args.indexOf('-protocol_whitelist') < args.indexOf('-i'));
  assert.ok(args.includes('-an')); assert.ok(args.includes('-sn')); assert.ok(args.includes('-dn'));
  assert.equal(args[args.indexOf('-map') + 1], '0:v:0');
  assert.equal(args[args.indexOf('-hwaccel_output_format') + 1], 'videotoolbox_vld');
  assert.equal(args[args.indexOf('-c:v') + 1], 'h264_videotoolbox');
  assert.equal(args[args.indexOf('-bf') + 1], '0');
  assert.equal(args[args.indexOf('-realtime') + 1], '1');
  assert.equal(args[args.indexOf('-use_editlist') + 1], '1');
  assert.match(args[args.indexOf('-movflags') + 1], /delay_moov.*default_base_moof.*frag_every_frame/);
  assert.ok(!args.some(arg => /faststart|start_at_zero|libx264/.test(arg)));
  assert.equal(args.at(-1), 'pipe:1');
  const start = videoStreamArgs('/source', { time: 0, width: 4096, height: 4096 });
  assert.ok(!start.includes('-vf')); assert.ok(!start.includes('-noaccurate_seek'));
});

test('oversized or odd sources retain aspect while rendering within hardware limits', () => {
  for (const [width, height] of [[7200, 3600], [1919, 1080]]) {
    const args = videoStreamArgs('/in', { time: 0, width, height });
    assert.match(args[args.indexOf('-vf') + 1], /min\(4096,iw\).*force_original_aspect_ratio=decrease.*force_divisible_by=2/);
    assert.ok(!args.includes('-hwaccel_output_format'));
    assert.ok(!args.includes('-ss'));
  }
});

test('macOS converts Main 10 to eight-bit before VideoToolbox H.264 instead of passing GPU frames', () => {
  const args = videoStreamArgs('/in', { time: 0, width: 4096, height: 4096, highBitDepth: true });
  assert.ok(!args.includes('-hwaccel_output_format'));
  assert.equal(args[args.indexOf('-pix_fmt') + 1], 'yuv420p');
  assert.equal(args[args.indexOf('-c:v') + 1], 'h264_videotoolbox');
});

test('Windows NVENC keeps decoded frames on the GPU and fits them within H.264 limits', () => {
  const backend = { name: 'NVENC', decode: 'cuda', encoder: 'h264_nvenc' };
  const args = videoStreamArgs('C:\\media\\a b.mp4', { time: 12.5, width: 7200, height: 7200, highBitDepth: true, backend });
  assert.equal(args[args.indexOf('-hwaccel') + 1], 'cuda');
  assert.equal(args[args.indexOf('-hwaccel_output_format') + 1], 'cuda');
  assert.match(args[args.indexOf('-vf') + 1], /^trim=start=12\.500000,scale_cuda=w='min\(4096,iw\)'.*force_divisible_by=2:format=nv12$/);
  assert.ok(!args.includes('-pix_fmt'));
  assert.equal(args[args.indexOf('-c:v') + 1], 'h264_nvenc');
  assert.equal(args[args.indexOf('-bf') + 1], '0');
  assert.ok(!args.includes('-realtime'), 'VideoToolbox-only options must not reach other encoders');
  assert.equal(args.at(-1), 'pipe:1');
});

test('Windows fallback decodes with D3D11VA and converts to NV12 for any encoder', () => {
  for (const encoder of ['h264_amf', 'h264_qsv', 'h264_mf', 'libx264']) {
    const args = videoStreamArgs('C:\\in.mp4', { time: 0, width: 4096, height: 4096, backend: { name: 'x', decode: 'd3d11va', encoder } });
    assert.equal(args[args.indexOf('-hwaccel') + 1], 'd3d11va');
    assert.ok(!args.includes('-hwaccel_output_format'));
    assert.match(args[args.indexOf('-vf') + 1], /^scale=w='min\(4096,iw\)'/);
    assert.equal(args[args.indexOf('-pix_fmt') + 1], 'nv12');
    assert.equal(args[args.indexOf('-c:v') + 1], encoder);
  }
});

test('Windows discovery finds ffmpeg.exe, probes backends in order and caches the working one', async () => {
  await fixture(async ({ input }) => {
    const f = processFixture(), probes = [];
    const options = { ...f.options, platform: 'win32', spawn: liveSpawn(f),
      env: { PATH: 'C:\\tools;relative', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' },
      run: async (executable, args) => {
        if (args[0] === '-version') { if (executable !== 'C:\\tools\\ffmpeg.exe') throw new Error('missing'); return; }
        const encoder = args[args.indexOf('-c:v') + 1]; probes.push(encoder);
        // A crashed CUDA/NVENC probe must fall through to the next backend.
        if (['h264_nvenc', 'h264_amf'].includes(encoder)) throw new Error('exited 3221225477');
      } };
    const stream = await openVideoStream(input, options);
    assert.equal(stream.backend, 'FFmpeg/D3D11VA/QSV');
    assert.deepEqual(probes, ['h264_nvenc', 'h264_amf', 'h264_qsv']);
    assert.equal(f.calls[0].executable, 'C:\\tools\\ffmpeg.exe');
    assert.equal(f.calls[0].args[f.calls[0].args.indexOf('-c:v') + 1], 'h264_qsv');
    stream.dispose();
    const again = await openVideoStream(input, options);
    assert.deepEqual(probes, ['h264_nvenc', 'h264_amf', 'h264_qsv'], 'Discovery is cached per extension host');
    again.dispose();
  });
});

test('Windows replaces a backend that dies before output with the next probed backend and remembers it', async () => {
  await fixture(async ({ input }) => {
    const calls = [], probes = [];
    // Each spawn gets its own fake process: NVENC crashes on the media, Media Foundation streams.
    const spawnFor = (executable, args, options) => {
      const f = processFixture(); calls.push({ executable, args, options, child: f.child });
      const encoder = args[args.indexOf('-c:v') + 1];
      queueMicrotask(() => {
        if (encoder === 'h264_nvenc') { f.child.stderr.write('access violation'); f.child.emit('close', 3221225477); }
        else f.child.stdout.write(Buffer.from('ftyp'));
      });
      return f.child;
    };
    const options = { width: 7200, height: 7200, platform: 'win32', env: { PATH: 'C:\\tools' }, spawn: spawnFor,
      run: async (executable, args) => {
        if (args[0] === '-version') return;
        const encoder = args[args.indexOf('-c:v') + 1]; probes.push(encoder);
        if (['h264_amf', 'h264_qsv'].includes(encoder)) throw new Error('no device');
      } };
    const stream = await openVideoStream(input, options);
    assert.equal(stream.backend, 'FFmpeg/D3D11VA/MF');
    assert.deepEqual(calls.map(call => call.args[call.args.indexOf('-c:v') + 1]), ['h264_nvenc', 'h264_mf']);
    assert.deepEqual(probes, ['h264_nvenc', 'h264_amf', 'h264_qsv', 'h264_mf']);
    assert.equal(Buffer.from((await stream.read()).data).toString(), 'ftyp');
    stream.dispose();
    const again = await openVideoStream(input, { ...options, time: 5 });
    assert.equal(again.backend, 'FFmpeg/D3D11VA/MF', 'Later streams skip the failed backend');
    assert.equal(calls.length, 3); assert.equal(probes.length, 4);
    again.dispose();
  });
});

test('Windows treats a clean exit without output as EOF and reports the last failure when no backend works', async () => {
  await fixture(async ({ input }) => {
    const quiet = processFixture();
    const base = { width: 4096, height: 4096, platform: 'win32', env: { PATH: 'C:\\tools' }, run: async () => {} };
    const eof = await openVideoStream(input, { ...base, spawn: () => {
      queueMicrotask(() => { quiet.child.stdout.end(); quiet.child.emit('close', 0); }); return quiet.child; } });
    assert.deepEqual(await eof.read(), { data: new ArrayBuffer(0), eof: true });
    eof.dispose();
    const failing = (executable, args) => {
      const f = processFixture();
      queueMicrotask(() => { f.child.stderr.write('bad ' + args[args.indexOf('-c:v') + 1]); f.child.emit('close', 1); });
      return f.child;
    };
    await assert.rejects(openVideoStream(input, { ...base, run: async () => {}, spawn: failing }),
      /D3D11VA\/x264 stream exited 1: bad libx264/);
  });
});

test('Windows reports an install hint when FFmpeg is missing or cannot encode H.264', async () => {
  await fixture(async ({ input }) => {
    const f = processFixture();
    const base = { ...f.options, platform: 'win32', env: { PATH: 'C:\\tools' } };
    await assert.rejects(openVideoStream(input, { ...base, run: async () => { throw new Error('missing'); } }),
      /FFmpeg is unavailable.*winget install Gyan\.FFmpeg/);
    await assert.rejects(openVideoStream(input, { ...base,
      run: async (executable, args) => { if (args[0] !== '-version') throw new Error('no encoder'); } }),
      /cannot encode H\.264/);
    assert.equal(f.calls.length, 0);
  });
});

test('native playback opens an owned source without creating cache or output files', async () => {
  await fixture(async ({ input, directory }) => {
    const f = processFixture();
    const stream = await openVideoStream(input, f.options);
    assert.equal(stream.backend, 'FFmpeg/VideoToolbox');
    assert.equal(f.checks.length, 1); assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].options.shell, undefined);
    assert.deepEqual(f.calls[0].options.stdio, ['ignore', 'pipe', 'pipe']);
    assert.equal(f.calls[0].args.at(-1), 'pipe:1');
    assert.deepEqual(await fs.readdir(directory), [path.basename(input)]);
    assert.equal(await fs.readFile(input, 'utf8'), 'original media bytes');
    stream.dispose();
    assert.deepEqual(f.child.kills, ['SIGTERM']);
  });
});

test('read pulls at most 256 KiB and preserves every byte before a clean EOF', async () => {
  await fixture(async ({ input }) => {
    const f = processFixture(), stream = await openVideoStream(input, f.options);
    const bytes = Buffer.alloc(600000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    f.child.stdout.write(bytes);
    f.child.stdout.end(); f.child.emit('close', 0);
    const chunks = [];
    for (;;) {
      const result = await stream.read();
      assert.ok(result.data.byteLength <= 262144);
      if (result.eof) { assert.equal(result.data.byteLength, 0); break; }
      chunks.push(Buffer.from(result.data));
    }
    assert.deepEqual(Buffer.concat(chunks), bytes);
    assert.equal((await stream.read()).eof, true);
    stream.dispose(); assert.deepEqual(f.child.kills, []);
  });
});

test('read remains pull-driven, waits for live bytes and rejects overlapping reads', async () => {
  await fixture(async ({ input }) => {
    const f = processFixture(), stream = await openVideoStream(input, f.options);
    assert.equal(f.child.stdout.listenerCount('data'), 0);
    const pending = stream.read();
    await assert.rejects(stream.read(), /one native video read/);
    f.child.stdout.write(Buffer.from('first live fragment'));
    assert.equal(Buffer.from((await pending).data).toString(), 'first live fragment');
    assert.equal(f.child.stdout.readableLength, 0);
    stream.dispose();
  });
});

test('closing or aborting rejects pending reads and suppresses late output', async () => {
  await fixture(async ({ input }) => {
    for (const aborting of [false, true]) {
      const f = processFixture(), abort = new AbortController();
      const stream = await openVideoStream(input, { ...f.options, signal: abort.signal });
      const pending = stream.read();
      const rejected = assert.rejects(pending, /closed/);
      if (aborting) abort.abort(); else stream.dispose();
      await rejected;
      stream.dispose(); f.child.emit('close', 1);
      await assert.rejects(stream.read(), /closed/);
      assert.deepEqual(f.child.kills, ['SIGTERM']);
    }
  });
});

test('native decoder failures expose bounded stderr instead of claiming successful EOF', async () => {
  await fixture(async ({ input }) => {
    const f = processFixture(), stream = await openVideoStream(input, f.options);
    f.child.stderr.write('failure'.repeat(2000));
    f.child.emit('close', 1);
    await assert.rejects(stream.read(), error => /VideoToolbox stream exited 1/.test(error.message) && error.message.length < 4100);
    stream.dispose();
    const failed = processFixture(), other = await openVideoStream(input, failed.options);
    failed.child.emit('error', new Error('spawn rejected'));
    await assert.rejects(other.read(), /Cannot start native video decoder: spawn rejected/);
    other.dispose();
  });
});

test('seek creates a new independent process while disposing the old process', async () => {
  await fixture(async ({ input }) => {
    const first = processFixture(), second = processFixture();
    const a = await openVideoStream(input, first.options);
    a.dispose();
    const b = await openVideoStream(input, { ...second.options, time: 20 });
    assert.equal(second.calls[0].args[second.calls[0].args.indexOf('-ss') + 1], '20.000000');
    first.child.emit('close', 0); second.child.stdout.write(Buffer.of(9));
    assert.deepEqual([...new Uint8Array((await b.read()).data)], [9]);
    b.dispose();
  });
});

test('unsupported hosts, missing FFmpeg, invalid resources and already-aborted calls cannot spawn playback', async () => {
  await fixture(async ({ input, directory }) => {
    const f = processFixture();
    for (const options of [{ platform: 'linux' }, { width: 0 }, { time: -1 }, { time: Infinity }]) {
      await assert.rejects(openVideoStream(input, { ...f.options, ...options }), /macOS and Windows|Invalid/);
    }
    await assert.rejects(openVideoStream('relative.mp4', f.options), /absolute/);
    await assert.rejects(openVideoStream(directory, f.options), /regular file/);
    await assert.rejects(openVideoStream(input, { ...f.options, run() { throw new Error('missing'); } }), /FFmpeg is unavailable/);
    const abort = new AbortController(); abort.abort();
    await assert.rejects(openVideoStream(input, { ...f.options, signal: abort.signal }), /cancelled/);
    assert.equal(f.calls.length, 0);
  });
});

test('runtime discovery cancels a real subprocess and bounds captured diagnostics', async () => {
  const abort = new AbortController();
  const task = runVideoProcess(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { signal: abort.signal });
  abort.abort();
  await assert.rejects(task, /cancelled/);
  await assert.rejects(runVideoProcess(process.execPath, ['-e', 'process.stderr.write("x".repeat(10000)); process.exit(2)']),
    error => error.message.length < 4100 && /exited 2/.test(error.message));
});

test('Windows discovery searches package-manager links and WinGet FFmpeg folders without PATH entries', () => {
  const { ffmpegDirectories } = require('../src/video-proxy.cjs');
  const win = path.win32.join, gyan = 'Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe';
  const local = win('C:/Users/u/AppData/Local'), packages = win(local, 'Microsoft/WinGet/Packages');
  const tree = { [packages]: [gyan, 'Git.Git_x'], [win(packages, gyan)]: ['ffmpeg-8.0-full_build', 'readme.txt'] };
  const readdir = folder => { if (!tree[folder]) throw new Error('ENOENT'); return tree[folder]; };
  const found = ffmpegDirectories({ PATH: win('C:/bin') + ';relative', LOCALAPPDATA: local, USERPROFILE: win('C:/Users/u') },
    'win32', readdir);
  assert.equal(found[0], win('C:/bin/ffmpeg.exe'));
  assert.ok(found.includes(win(local, 'Microsoft/WinGet/Links/ffmpeg.exe')));
  assert.ok(found.includes(win('C:/Users/u/scoop/shims/ffmpeg.exe')));
  assert.equal(found.at(-1), win(packages, gyan, 'ffmpeg-8.0-full_build/bin/ffmpeg.exe'));
  assert.ok(found.every(file => file.endsWith('ffmpeg.exe') && !file.startsWith('relative')));
});
