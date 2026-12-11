const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const { webcrypto: crypto } = require('node:crypto');
const { defaults, normalize } = require('../src/preferences.cjs');
const routingModule = { exports: {} };
vm.runInNewContext(buildSync({ entryPoints: [require.resolve('../media/channel-routing.js')], bundle: true,
  write: false, format: 'cjs' }).outputFiles[0].text, { module: routingModule, exports: routingModule.exports });
const { createRouting, copyRouting, validRouting } = routingModule.exports;
function setup(saved = {}, { audioSources = {}, mediaSession = false, primaryReady = true, hostMedia = true } = {}) {
  let persisted, onMap, onError, frame;
  const elements = new Map(), messages = [], listeners = {}, sourceSessions = [];
  const get = id => {
    if (!elements.has(id)) elements.set(id, {
      value: '.75', checked: true, disabled: false, paused: true, currentTime: 0, duration: 10, readyState: 4,
      audioTracks: [], selectedOptions: [], replaceChildren(...options) { this.options = options; },
      videoWidth: 960, videoHeight: 480, dataset: { defaults: JSON.stringify(defaults), preferences: JSON.stringify(normalize(saved)), session: mediaSession ? '1' : '0' }, style: { setProperty(k, v) { this[k] = v; } },
      listeners: {}, addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      fire(type, event = {}) { for (const fn of this.listeners[type] || []) fn(event); },
      width: 2048, height: 1024, clientHeight: 800,
      getContext: () => ({ clearRect() {}, putImageData() {}, save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, strokeText() {}, fillText() {} }),
      attributes: {}, setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name]; }, removeAttribute() {}, load() {}, render() {},
      parentElement: { clientWidth: 1280, getBoundingClientRect: () => ({ height: 148 }) },
      querySelectorAll() { return []; }, focus() {},
      showPopover() { this.popoverOpen = true; this.fire('toggle'); }, hidePopover() { this.popoverOpen = false; this.fire('toggle'); },
      matches(selector) { return selector === ':popover-open' && Boolean(this.popoverOpen); },
      contains(target) { return target === this; },
      getBoundingClientRect() { return { x: 100, y: 76, top: 76, bottom: 224, right: 340, width: 240, height: 148 }; },
      pause() { this.paused = true; }, play() { this.paused = false; return Promise.resolve(); },
      async seek(time) { this.currentTime = time; this.fire('seeking'); },
      useAudioSession(session) { this.audioTrackIndex = session.audioTrackIndex; this.audioTracks = session.audioTracks; this.channels = session.channels; this.fire('loadedmetadata'); },
      dispose() { this.disposed = true; },
    });
    return elements.get(id);
  };
  get('copy-time').disabled = true; get('copy-time').hidden = !hostMedia; get('copy-frame').disabled = true;
  const window = { innerWidth: 1280, innerHeight: 800, addEventListener(type, fn) { listeners[type] = fn; } };
  window.StreamPlayer = class {
    constructor(element, options) {
      if (!options.audioOnly) return element;
      const choice = audioSources[element.dataset.source];
      const session = { dataset: element.dataset, audioTrackIndex: options.audioTrackIndex ?? 0, channels: choice?.channels ?? 4,
        audioTracks: choice?.tracks ?? get('video').audioTracks,
        metadata: choice?.error ? Promise.reject(new Error(choice.error)) : choice?.metadata ?? Promise.resolve(),
        prepareError: choice?.switchError,
        time: options.time, duration: 10, endFrame: (options.time + 2) * 48000, sampleRate: 48000,
        alignAudio() {}, async play() {}, dispose() { this.disposed = true; } };
      sourceSessions.push({ session, options }); return session;
    }
  };
  window.FoaMonitor = class {
    generation = 0; ready = false;
    constructor(video, error, map) { this.video = video; onError = error; onMap = map; }
    prepare() { return this.video === get('video') ? new Promise(() => {}) : this.video.prepareError ? Promise.reject(new Error(this.video.prepareError)) : Promise.resolve(); }
    resume() { return this.prepare(); }
    reset() { this.generation++; }
    setOrder(order) { this.order = order; this.reset(); }
    setNormalization(value) { this.normalization = value; this.reset(); }
    setEnabled(value) { this.enabled = value; this.reset(); }
    setPowermap(algorithm, sources) { this.mapAlgorithm = algorithm; this.mapSources = sources; this.reset(); }
    setVolume(value) { this.volume = value; } setMode(value) { this.mode = value; }
    // Layout double: only the six-channel 5.1 choice differs from the player's derived default.
    setLayout(layout) { this.layoutChoice = layout; return true; }
    get layout() { return this.video.channels === 6 && this.layoutChoice === '5.1' ? '5.1' : undefined; }
    setMuted(value) { this.muted = value; } dispose() {} getState() { return { ready: false, mode: this.mode, volume: this.volume, muted: this.muted }; }
    setMeterEnabled(enabled) { this.meterEnabled = enabled; }
    getChannelRouting() {
      if (!validRouting(this.routing, this.video.channels || 0)) this.routing = createRouting(this.video.channels || 0);
      return copyRouting(this.routing);
    }
    setChannelRouting(value) { if (!validRouting(value, this.video.channels || 0)) return false; this.routing = copyRouting(value); this.reset(); this.resetMeter(); return true; }
    resetMeter() { this.meterData = null; }
    getMeterState() { return { data: this.meterData, active: true, status: 'ready' }; }
  };
  window.FoaView = class {
    setGridEnabled(enabled) { this.grid = enabled; }
    setOverlayLayer() {} removeOverlayLayer() {}
    setOverviewEnabled(enabled) { this.overview = enabled; }
    configure(active, hasVideo, projection, ratio = '4:3') {
      this.active = active;
      this.camera.aspect = { '16:9': 16 / 9, '4:3': 4 / 3 }[ratio];
    } mapChanged() {} sourceChanged() {} render() {} dispose() {} reset() {}
    restore({ yaw, pitch, fov }) { this.camera = { yaw, pitch, fov, aspect: 4 / 3 }; }
    getState() { return { active: this.active, grid: this.grid, overview: this.overview, ...this.camera }; }
  };
  window.PanoProjection = class {
    configure(projection, layout, rotation) { get('projected').configuration = { projection, layout, rotation }; }
    render() { return false; } dispose() {}
  };
  if (!primaryReady) { get('video').readyState = 0; get('video').metadata = Promise.resolve(); }
  vm.runInNewContext(buildSync({ entryPoints: [require.resolve('../media/player.js')], bundle: true, write: false }).outputFiles[0].text, {
    window, document: { getElementById: get, createElement: () => ({ dataset: {} }) }, performance, AbortController, crypto,
    setTimeout, clearTimeout, DOMException, File,
    ResizeObserver: class { observe() {} disconnect() {} },
    getComputedStyle: element => ({ paddingLeft: '24', paddingRight: '24', getPropertyValue: key => element.style?.[key] || '2' }),
    Option: class { constructor(text, value) { this.textContent = text; this.value = value; } },
    acquireVsCodeApi: () => ({ getState: () => saved, setState(value) { persisted = value; }, postMessage: m => messages.push(m) }),
    lucide: { createIcons() {} }, requestAnimationFrame(fn) { frame = fn; }, Uint8ClampedArray, ImageData: class {},
  });
  return { get, messages, onMap, onError, sourceSessions,
    message: data => listeners.message({ data: { session: messages.find(message => message.type === 'player-ready')?.session, ...data } }),
    dispose: () => window.__PANO_PLAYER__.dispose(),
    tick: now => frame(now), monitor: window.__PANO_PLAYER__.monitor,
    persisted: () => persisted, state: () => window.__PANO_PLAYER__.getState() };
}
test('information footer follows the active audio codec without replacing the video codec', () => {
  const s = setup(), video = s.get('video');
  Object.assign(video, { videoCodec: 'hevc', videoDecoder: 'FFmpeg/WASM', videoCodecString: 'hvc1.1.6.L93.B0',
    channels: 6, codec: 'aac', audioCodecString: 'mp4a.40.2' });
  video.fire('loadedmetadata');
  assert.match(s.get('detail').textContent, /Video: HEVC \(H.265\).*FFmpeg\/WASM.*Audio: AAC/);
  assert.equal(s.get('detail').title, 'hvc1.1.6.L93.B0 / mp4a.40.2');
  video.codec = 'opus'; video.audioCodecString = 'opus'; video.fire('loadedmetadata');
  assert.match(s.get('detail').textContent, /Video: HEVC.*Audio: Opus/);
  assert.doesNotMatch(s.get('detail').textContent, /Audio: AAC/);
});

test('audio readiness does not hide software HEVC loading before its first picture', () => {
  const s = setup(), video = s.get('video');
  Object.assign(video, { videoCodec: 'hevc', videoDecoder: 'FFmpeg/WASM', frames: 0 });
  video.fire('loadedmetadata'); video.fire('canplay');
  assert.equal(s.get('empty').hidden, false);
  assert.equal(s.get('status').textContent, 'Decoding HEVC video');
  assert.equal(s.get('play').disabled, false);
  video.frames = 1; video.fire('loadeddata');
  assert.equal(s.get('empty').hidden, true);
});

test('range loop shares transport seek/reset events without persisting transient selection', async () => {
  const s = setup(), video = s.get('video');
  video.currentTime = 2; s.get('loop-toggle').fire('click');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.state().loop.range.start, 0); assert.equal(s.state().loop.range.end, 10);
  assert.equal(video.currentTime, 2);
  assert.equal(s.state().loop.enabled, true); assert.equal(s.state().paused, true);
  const generation = s.state().generation;
  video.paused = false; video.currentTime = 10; video.fire('timeupdate');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(video.currentTime, 0); assert.equal(video.paused, false);
  assert.ok(s.state().generation > generation);
  s.get('seek').value = '9'; s.get('seek').fire('input');
  assert.equal(video.currentTime, 9); assert.equal(s.state().loop.enabled, true);
  s.get('volume').value = '.5'; s.get('volume').fire('input');
  assert.equal(s.persisted().loop, undefined);
  s.get('loop-toggle').fire('click'); assert.equal(s.state().loop.range, null); assert.equal(s.state().loop.enabled, false);
  assert.equal(video.currentTime, 9); assert.equal(video.paused, false);
});

test('copy snapshots a point or selected range without changing playback, selection or preferences', () => {
  const s = setup(), video = s.get('video'), button = s.get('copy-time');
  video.currentTime = 3.125; video.paused = false;
  assert.equal(button.disabled, false);
  button.fire('click');
  let request = s.messages.findLast(message => message.type === 'copy-media-time');
  assert.equal(request.playback.time, 3.125); assert.equal(request.playback.loop, undefined);
  assert.equal(video.currentTime, 3.125); assert.equal(video.paused, false); assert.equal(button.disabled, true);
  const count = s.messages.length; button.fire('click'); assert.equal(s.messages.length, count);
  s.message({ type: 'media-time-copied', session: 'stale', id: request.id }); assert.equal(button.disabled, true);
  s.message({ type: 'media-time-copied', session: request.session, id: request.id + 1 }); assert.equal(button.disabled, true);
  s.message({ type: 'media-time-copied', session: request.session, id: request.id });
  assert.equal(button.disabled, false); assert.match(s.get('copy-status').textContent, /Copied/);
  s.get('loop-toggle').fire('click');
  s.get('loop-start').fire('keydown', { key: 'ArrowRight', shiftKey: true, preventDefault() {} });
  s.get('loop-end').fire('keydown', { key: 'ArrowLeft', shiftKey: true, preventDefault() {} });
  video.currentTime = 5; const before = JSON.stringify(s.state());
  button.fire('click'); request = s.messages.findLast(message => message.type === 'copy-media-time');
  assert.equal(request.playback.time, undefined); assert.equal(request.playback.loop.start, 1); assert.equal(request.playback.loop.end, 9);
  assert.equal(JSON.stringify(s.state()), before); assert.equal(s.persisted(), undefined);
  s.message({ type: 'media-time-copied', session: request.session, id: request.id, error: 'Clipboard unavailable' });
  assert.match(s.get('copy-status').textContent, /Copy failed: Clipboard unavailable/); assert.equal(button.disabled, false);
  s.get('loop-toggle').fire('click'); button.fire('click');
  request = s.messages.findLast(message => message.type === 'copy-media-time');
  assert.equal(request.playback.time, 5); assert.equal(request.playback.loop, undefined); s.dispose();
});

test('copy is unavailable before readiness, on media errors and for the browser host', () => {
  for (const options of [{ primaryReady: false }, { hostMedia: false }]) {
    const s = setup({}, options); s.get('copy-time').fire('click');
    assert.equal(s.messages.some(message => message.type === 'copy-media-time'), false); s.dispose();
  }
  const s = setup(); s.get('video').error = new Error('Decode failed'); s.get('video').fire('error');
  assert.equal(s.get('copy-time').disabled, true); s.get('copy-time').fire('click');
  assert.equal(s.messages.some(message => message.type === 'copy-media-time'), false); s.dispose();
});
test('copy image waits for readiness, reports capture failures and re-enables without touching playback', async () => {
  const pending = setup({}, { primaryReady: false });
  assert.equal(pending.get('copy-frame').disabled, true); pending.dispose();
  const s = setup(), video = s.get('video'), button = s.get('copy-frame');
  video.currentTime = 2; video.paused = false;
  assert.equal(button.disabled, false);
  // The fake stage has no canvases, so the capture fails and must say so.
  button.fire('click');
  await new Promise(setImmediate);
  assert.match(s.get('copy-status').textContent, /Image copy failed/);
  assert.equal(button.disabled, false); assert.equal(video.currentTime, 2); assert.equal(video.paused, false);
  assert.equal(s.persisted(), undefined);
  video.error = new Error('Decode failed'); video.fire('error');
  assert.equal(button.disabled, true); s.dispose();
});
test('center marker toggles, persists across views and resets without changing playback', () => {
  const s = setup(), video = s.get('video');
  assert.equal(s.get('center').checked, false);
  assert.equal(s.get('center-marker').hidden, true);
  video.currentTime = 4; video.paused = false;
  const generation = s.state().generation;
  s.get('center').checked = true; s.get('center').fire('change');
  assert.equal(s.get('center-marker').hidden, false);
  assert.equal(s.persisted().center, true);
  s.get('view-spatial').fire('click');
  assert.equal(s.get('center-marker').hidden, false);
  s.get('view-flat').fire('click');
  assert.equal(s.get('center-marker').hidden, false);
  const next = setup(s.persisted());
  assert.equal(next.get('center').checked, true);
  assert.equal(next.get('center-marker').hidden, false);
  s.get('center').checked = false; s.get('center').fire('change');
  assert.equal(s.get('center-marker').hidden, true);
  assert.equal(video.currentTime, 4); assert.equal(video.paused, false);
  assert.equal(s.state().generation, generation);
  next.get('reset-settings').fire('click');
  assert.equal(next.get('center-marker').hidden, true);
  assert.equal(normalize({ center: 'true' }).center, false);
  const rotated = setup({ center: true, view: 'spatial', yaw: Math.PI / 2, pitch: -Math.PI / 6 });
  assert.equal(rotated.get('center-angles').textContent, 'Az 90.0° · El -30.0°');
  rotated.get('view-flat').fire('click');
  assert.equal(rotated.get('center-angles').textContent, 'Az 0.0° · El 0.0°');
});
test('channel mapper presets, bypass and reset remain session-local and adapt to channel changes', () => {
  const s = setup(), video = s.get('video');
  video.channels = 6; video.fire('loadedmetadata');
  assert.equal(s.get('mapper-open').disabled, false);
  s.get('mapper-panel').hidden = true;
  s.get('mapper-open').fire('click');
  assert.equal(s.get('mapper-panel').hidden, false);
  assert.equal(s.get('mapper-open').attributes['aria-expanded'], 'true');
  s.get('mapper-preset').value = 'foa'; s.get('mapper-preset').fire('change');
  assert.equal(s.monitor.getChannelRouting().matrix[5][5], 0);
  assert.equal(s.get('mapper-summary').textContent, 'FOA Solo');
  s.get('mapper-enabled').checked = false; s.get('mapper-enabled').fire('change');
  assert.equal(s.monitor.getChannelRouting().enabled, false);
  assert.equal(s.get('mapper-summary').textContent, 'Bypassed');
  assert.ok(!s.messages.some(message => message.type === 'preferences'), 'Routing never enters cross-file preferences');
  s.get('reset-settings').fire('click');
  assert.equal(s.monitor.getChannelRouting().matrix[5][5], 1);
  s.get('mapper-preset').value = 'hl'; s.get('mapper-preset').fire('change');
  video.channels = 2; video.fire('loadedmetadata');
  assert.equal(s.get('mapper-hl').disabled, true);
  assert.equal(s.get('mapper-summary').textContent, 'Direct');
  s.get('mapper-panel').fire('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(s.get('mapper-panel').hidden, true);
  video.channels = 0; video.fire('loadedmetadata');
  assert.equal(s.get('mapper-open').disabled, true);
});
test('one audio selector combines source and track safely without persisting selection', async () => {
  const s = setup(), video = s.get('video');
  assert.equal(s.get('audio-track').options.length, 1);
  assert.match(s.get('audio-track').options[0].textContent, /No audio/);
  video.audioTracks = [
    { index: 0, name: '<Stereo>', language: 'eng', channels: 2, codec: 'aac', supported: true },
    { index: 1, name: 'FOA', language: 'und', channels: 4, codec: 'opus', supported: true },
    { index: 2, name: 'Surround', channels: 6, supported: false },
  ];
  video.audioTrackIndex = 0; video.fire('loadedmetadata');
  assert.match(s.get('audio-track').options[0].textContent, /Original media.*<Stereo>.*eng.*2ch.*aac/);
  assert.equal(s.get('audio-track').options[2].disabled, true);
  s.get('audio-track').value = '["primary",1]';
  await s.get('audio-track').listeners.change[0]();
  assert.equal(video.audioTrackIndex, 1); assert.equal(s.get('audio-track').disabled, false);
  assert.equal(s.messages.some(message => message.type === 'preferences'), false);
});
const externalSources = [
  { id: 'first', name: 'first.wav', url: 'pano-audio:first' },
  { id: 'second', name: 'second.wav', url: 'pano-audio:second' },
];
const externalTrack = (index = 0) => ({ index, channels: 4, codec: 'pcm', supported: true });
const flushSession = async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); };
const setupSession = options => setup({}, { ...options, mediaSession: true });

test('JSON audio sources populate every track while retaining video audio by default', async () => {
  const s = setupSession({ audioSources: {
    'pano-audio:first': { tracks: [externalTrack(), externalTrack(1)] },
    'pano-audio:second': { tracks: [externalTrack()] },
  } });
  const video = s.get('video'); video.audioTracks = [externalTrack()]; video.audioTrackIndex = 0;
  video.fire('loadedmetadata'); video.fire('canplay'); video.currentTime = 3;
  s.message({ type: 'media-session', sources: externalSources }); await flushSession();
  assert.equal(s.state().audioSource, 'primary'); assert.equal(video.currentTime, 3); assert.equal(video.paused, true);
  assert.equal(s.get('audio-track').options.length, 4);
  assert.match(s.get('audio-track').options[1].textContent, /first.wav/);
  assert.match(s.get('audio-track').options[3].textContent, /second.wav/);
  assert.equal(s.sourceSessions.length, 2); assert.ok(s.sourceSessions.every(({ session, options }) => session.disposed && options.deferEnvelope));
  s.message({ type: 'media-session', sources: externalSources }); await flushSession(); assert.equal(s.sourceSessions.length, 2);
  s.get('audio-track').value = '["second",0]'; await s.get('audio-track').listeners.change[0]();
  assert.equal(s.state().audioSource, 'second'); assert.equal(video.currentTime, 3);
  assert.equal(s.messages.some(message => message.type === 'preferences'), false);
  s.dispose();
});

test('silent video selects the first usable external file in JSON order, skipping failed files', async () => {
  const s = setupSession({ audioSources: {
    'pano-audio:first': { error: 'Cannot read first file.' },
    'pano-audio:second': { tracks: [externalTrack()] },
  } });
  s.get('video').fire('loadedmetadata'); s.get('video').fire('canplay');
  s.message({ type: 'media-session', sources: externalSources }); await flushSession();
  assert.equal(s.state().audioSource, 'second'); assert.equal(s.get('video').paused, true);
  const failed = s.get('audio-track').options.find(option => option.textContent.includes('first.wav'));
  assert.equal(failed.disabled, true); assert.match(failed.title, /Cannot read first file/);
  assert.equal(s.get('empty').hidden, true); s.dispose();
});

test('silent-video fallback waits for the first video frame and preserves JSON source order', async () => {
  let release;
  const s = setupSession({ primaryReady: false, audioSources: {
    'pano-audio:first': { tracks: [externalTrack()], metadata: new Promise(resolve => { release = resolve; }) },
    'pano-audio:second': { tracks: [externalTrack()] },
  } });
  s.message({ type: 'media-session', sources: externalSources }); await flushSession();
  assert.equal(s.state().audioSource, 'primary', 'A faster second file cannot take precedence over the first');
  release(); await flushSession();
  assert.equal(s.state().audioSource, 'primary', 'A metadata probe cannot replace the first video canplay event');
  s.get('video').fire('loadedmetadata'); s.get('video').fire('canplay'); await flushSession();
  assert.equal(s.state().ready, true); assert.equal(s.state().audioSource, 'first'); s.dispose();
});

test('silent-video fallback continues after a decoder failure without overriding a manual selection', async () => {
  const s = setupSession({ audioSources: {
    'pano-audio:first': { tracks: [externalTrack()], switchError: 'Unsupported audio decoder.' },
    'pano-audio:second': { tracks: [externalTrack()] },
  } });
  s.message({ type: 'media-session', sources: externalSources }); await flushSession();
  assert.equal(s.state().audioSource, 'second'); assert.equal(s.state().paused, true); s.dispose();
});

test('stale JSON session responses are ignored and an empty configuration leaves silent video unchanged', async () => {
  const s = setupSession();
  s.message({ type: 'media-session', session: 'stale', sources: externalSources });
  s.message({ type: 'session-annotation', session: 'stale', error: 'Stale failure.' }); await flushSession();
  assert.equal(s.sourceSessions.length, 0); assert.equal(s.get('plugin-status').textContent, undefined);
  s.message({ type: 'media-session', sources: [] }); await flushSession();
  assert.equal(s.state().audioSource, 'primary'); assert.equal(s.state().switchingTrack, false); s.dispose();
});

test('JSON loading cannot override a manual audio selection and cancels metadata probes on close', async () => {
  let release;
  const s = setupSession({ audioSources: {
    'pano-audio:first': { tracks: [externalTrack()], metadata: new Promise(resolve => { release = resolve; }) },
    'pano-audio:second': { tracks: [externalTrack()] },
  } });
  s.get('video').fire('loadedmetadata'); s.get('video').fire('canplay');
  s.message({ type: 'media-session', sources: externalSources }); await flushSession();
  s.get('audio-track').value = '["second",0]'; await s.get('audio-track').listeners.change[0]();
  release(); await flushSession(); assert.equal(s.state().audioSource, 'second'); s.dispose();
  const closing = setupSession({ audioSources: {
    'pano-audio:first': { tracks: [externalTrack()], metadata: new Promise(() => {}) },
    'pano-audio:second': { tracks: [externalTrack()], metadata: new Promise(() => {}) },
  } });
  closing.message({ type: 'media-session', sources: externalSources }); closing.dispose(); await flushSession();
  assert.ok(closing.sourceSessions.every(({ session }) => session.disposed));
  assert.equal(closing.state().audioSource, 'primary');
});

test('optional annotation failures are visible without interrupting media', async () => {
  const s = setupSession();
  s.message({ type: 'session-annotation', error: 'Missing annotation JSON.' }); await flushSession();
  assert.match(s.get('plugin-status').textContent, /Annotation unavailable.*Missing annotation JSON/);
  s.message({ type: 'session-annotation', file: { name: 'labels.json', text: '{}' } }); await flushSession();
  assert.match(s.get('plugin-status').textContent, /No enabled plugin accepts/);
  assert.equal(s.state().audioSource, 'primary'); assert.equal(s.get('video').paused, true); s.dispose();
});
test('meter overlay independently persists, closes, resets, and displays held peaks separately from RMS', () => {
  const s = setup();
  assert.equal(s.get('meter-overlay').hidden, true);
  assert.equal(s.monitor.meterEnabled, false);
  s.get('meter').checked = true; s.get('meter').fire('change');
  assert.equal(s.persisted().meter, true); assert.equal(s.get('meter-overlay').hidden, false);
  s.monitor.meterData = { duration: 5, channels: [{ peak: -24, heldPeak: -6, truePeak: -23, heldTruePeak: 1, clips: 0, trueClips: 3 },
    { peak: -24, heldPeak: -6, truePeak: -23, heldTruePeak: -5, clips: 0, trueClips: 0 }],
    rmsMomentary: -30, rmsIntegrated: -32, lufsMomentary: -29, lufsShort: -28, lufsIntegrated: -31,
    lra: 4, lraLow: -32, lraHigh: -28 };
  s.tick(0);
  assert.equal(s.get('meter-peak-0-value').textContent, '-24.0');
  assert.equal(s.get('meter-peak-0-max').textContent, '-6.0');
  assert.equal(s.get('meter-rms-m-value').textContent, '-30.0');
  assert.equal(s.get('meter-true-0').dataset.clipping, 'true');
  assert.equal(s.get('meter-true-0-clips').textContent, '3');
  assert.equal(s.get('meter-true-0-value').title, '-23.0 dBTP, maximum 1.0 dBTP, 3 clipped samples');
  assert.equal(s.get('meter-lra-value').textContent, '4.0');
  assert.ok(parseFloat(s.get('meter-peak-0').style['--peak']) > parseFloat(s.get('meter-peak-0').style['--level']));
  s.get('meter-reset').fire('click'); s.tick(50);
  assert.equal(s.get('meter-peak-0-hold').hidden, true);
  assert.equal(s.get('meter-rms-m-value').textContent, '--');
  assert.equal(s.get('video').paused, true);
  s.get('video').channels = 0; s.get('video').fire('loadedmetadata');
  assert.equal(s.get('meter-overlay').hidden, true); assert.equal(s.get('meter').disabled, true);
  assert.equal(s.persisted().meter, true);
  s.get('video').channels = 2; s.get('video').fire('loadedmetadata');
  assert.equal(s.get('meter-overlay').hidden, false);
  s.get('meter-close').fire('click');
  assert.equal(s.get('meter-overlay').hidden, true); assert.equal(s.persisted().meter, false);
  assert.equal(s.monitor.meterEnabled, false);
  assert.equal(setup({ meter: true }).get('meter-overlay').hidden, false);
});
test('native meter help never opens on hover or focus and dismisses without closing meters', () => {
  const s = setup({ meter: true }), button = s.get('meter-help-button'), help = s.get('meter-help');
  button.fire('pointerenter'); button.fire('focus');
  assert.equal(help.matches(':popover-open'), false);
  help.showPopover();
  assert.equal(help.style.left, '100px'); assert.equal(help.style.top, '228px');
  button.fire('pointerleave'); button.fire('blur'); help.fire('pointerleave');
  assert.equal(help.popoverOpen, true);
  let prevented = false, stopped = false;
  s.get('meter-overlay').listeners.keydown.at(-1)({ key: 'Escape', preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented && stopped, true); assert.equal(help.popoverOpen, false);
  assert.equal(s.get('meter-overlay').hidden, false);
  help.showPopover();
  s.get('meter-close').fire('click'); assert.equal(help.popoverOpen, false);
  assert.equal(s.get('video').paused, true);
});
test('native controls and playback do not await a stalled DSP initializer', () => {
  const s = setup(), video = s.get('video');
  assert.equal(s.state().ready, true); assert.equal(s.state().listening.ready, false);
  assert.equal(s.get('play').disabled, false);
  s.get('play').fire('click'); assert.equal(video.paused, false);
  s.onError(new Error('Worker unavailable'));
  assert.equal(video.paused, false); assert.equal(s.get('empty').hidden, true);
  assert.match(s.get('detail').textContent, /Worker unavailable/);
  assert.ok(s.messages.every(message => message.type === 'diagnostic'));
});
test('sliders and dropdowns suppress pointer focus rings and restore keyboard focus without blurring', () => {
  const s = setup();
  for (const id of ['seek', 'volume', 'opacity', 'gridOpacity', 'projection', 'layout', 'rotation', 'mapAlgorithm', 'mapSources', 'audio-track', 'listening', 'order', 'normalization']) {
    const control = s.get(id);
    control.blur = () => { throw new Error('Pointer interaction must retain control focus'); };
    control.fire('pointerdown'); assert.equal(control.dataset.pointerFocus, '');
    control.fire('keydown'); assert.equal(control.dataset.pointerFocus, undefined);
    control.fire('pointerdown'); control.fire('blur');
    assert.equal(control.dataset.pointerFocus, undefined);
  }
});
test('panorama overview is an independent persisted overlay available in Perspective', () => {
  const s = setup({ meter: true });
  assert.equal(s.get('overview').checked, true);
  assert.equal(s.get('overview').disabled, true);
  assert.equal(s.get('overview-overlay').hidden, true);
  s.get('view-spatial').fire('click');
  assert.equal(s.get('overview').disabled, false);
  assert.equal(s.get('overview-overlay').hidden, false);
  assert.equal(s.state().view.overview, true);
  s.get('overview-close').fire('click');
  assert.equal(s.persisted().overview, false);
  assert.equal(s.get('overview').checked, false);
  assert.equal(s.state().view.overview, false);
  assert.equal(s.get('meter-overlay').hidden, false);
  assert.equal(setup(s.persisted()).get('overview-overlay').hidden, true);
  s.get('overview').checked = true; s.get('overview').fire('change');
  assert.equal(s.get('overview-overlay').hidden, false);
  s.get('view-flat').fire('click');
  assert.equal(s.get('overview-overlay').hidden, true);
  assert.equal(s.persisted().overview, true, 'View switches must not erase the toggle');
  s.get('view-spatial').fire('click');
  assert.equal(s.get('overview-overlay').hidden, false);
  const restored = setup(s.persisted());
  assert.equal(restored.get('overview-overlay').hidden, false);
  assert.equal(restored.state().view.overview, true);
  s.get('reset-settings').fire('click');
  assert.equal(s.get('overview').checked, true);
  assert.equal(s.get('overview-overlay').hidden, true, 'Default view is Panorama');
});
test('direction grid is independent of audio and PowerMap, remembered and reset in both views', () => {
  const s = setup(), video = s.get('video');
  assert.equal(s.get('grid').checked, false); assert.equal(s.get('direction-grid').hidden, true);
  video.channels = 0; video.fire('loadedmetadata');
  s.get('grid').checked = true; s.get('grid').fire('change');
  assert.equal(s.persisted().grid, true); assert.equal(s.get('direction-grid').hidden, false);
  assert.equal(s.get('enabled').checked, false);
  s.get('view-spatial').fire('click');
  assert.equal(s.get('direction-grid').hidden, true); assert.equal(s.state().view.grid, true);
  const next = setup(s.persisted());
  assert.equal(next.get('grid').checked, true); assert.equal(next.state().view.grid, true);
  next.get('view-flat').fire('click'); assert.equal(next.get('direction-grid').hidden, false);
  next.get('reset-settings').fire('click');
  assert.equal(next.get('grid').checked, false); assert.equal(next.get('direction-grid').hidden, true);
  assert.equal(next.state().view.grid, false);
});
test('level readouts follow persisted opacity and native slider input', () => {
  const s = setup({ opacity: .42 });
  assert.equal(s.get('opacity-value').textContent, '42%');
  s.get('opacity').value = '1'; s.get('opacity').fire('input');
  assert.equal(s.get('opacity-value').textContent, '100%');
  assert.equal(s.persisted().opacity, 1);
  s.get('volume').value = '.25'; s.get('volume').fire('input');
  assert.equal(s.get('volume-value').textContent, '25%');
});
test('spatial tabs and 180 ERP preserve the clock and full map domain', () => {
  const s = setup(), v = s.get('video'); v.currentTime = 4; v.paused = false;
  const before = s.state().generation;
  s.get('view-spatial').fire('click');
  assert.equal(s.state().view.active, true); assert.equal(v.hidden, true);
  assert.equal(s.get('stage').style['--video-aspect'], String(s.state().view.aspect));
  assert.equal(s.get('view-spatial').tabIndex, 0); assert.equal(s.get('view-flat').tabIndex, -1);
  s.get('view-flat').fire('click'); assert.equal(v.hidden, false);
  assert.equal(s.get('stage').style['--video-aspect'], '2');
  v.videoWidth = v.videoHeight = 480; v.fire('loadedmetadata');
  assert.equal(s.get('projection').value, 'auto'); assert.equal(s.state().projection, '180');
  assert.equal(s.get('stage').style['--video-aspect'], '2');
  assert.equal(s.get('stage').style['--video-left'], '25%');
  assert.equal(s.get('stage').style['--video-width'], '50%');
  assert.equal(v.currentTime, 4); assert.equal(v.paused, false); assert.equal(s.state().generation, before);
});
test('Perspective aspect selection drives the stage, persists, and leaves the vertical FOV unchanged', () => {
  const s = setup();
  assert.equal(s.get('perspectiveRatio').disabled, true);
  s.get('view-spatial').fire('click');
  assert.equal(s.get('perspectiveRatio').disabled, false);
  for (const [ratio, aspect] of [['16:9', 16 / 9], ['4:3', 4 / 3]]) {
    s.get('perspectiveRatio').value = ratio; s.get('perspectiveRatio').fire('change');
    assert.equal(s.get('stage').style['--video-aspect'], String(aspect));
    assert.equal(s.state().view.aspect, aspect);
    assert.equal(s.state().view.fov, 85);
    assert.equal(s.persisted().perspectiveRatio, ratio);
    const restored = setup(s.persisted());
    assert.equal(restored.get('perspectiveRatio').value, ratio);
    assert.equal(restored.get('stage').style['--video-aspect'], String(aspect));
  }
  s.get('view-flat').fire('click');
  assert.equal(s.get('stage').style['--video-aspect'], '2');
  assert.equal(s.get('perspectiveRatio').disabled, true);
  s.get('view-spatial').fire('click');
  assert.equal(s.get('stage').style['--video-aspect'], String(4 / 3));
  s.get('reset-settings').fire('click');
  assert.equal(s.get('perspectiveRatio').value, '4:3');
});

test('native metadata infers projection and preserves WAV and arbitrary aspect ratios', () => {
  for (const [width, height, projection] of [[900, 1000, '180'], [1100, 1000, '180'], [1120, 1000, '360'], [1920, 1080, '360'], [270, 480, '360'], [0, 0, '360']]) {
    const s = setup(), v = s.get('video');
    v.videoWidth = width; v.videoHeight = height; v.fire('loadedmetadata');
    assert.equal(s.get('projection').value, 'auto'); assert.equal(s.state().projection, width ? projection : 'audio');
    assert.equal(s.get('projection').disabled, width === 0);
    assert.equal(s.get('stage').style['--video-aspect'], String(width ? width / height * (projection === '180' ? 2 : 1) : 2));
    if (!width) { assert.equal(v.hidden, true); assert.match(s.get('detail').textContent, /Audio/); }
    s.get('opacity').fire('input'); assert.equal(s.persisted().projection, 'auto');
  }
});
test('non-FOA channel counts disable FOA controls while retaining Spatial view and transport', () => {
  for (const channels of [1, 2, 3, 8, 16, 32]) {
    const s = setup(), video = s.get('video');
    video.channels = channels; video.currentTime = 4; video.paused = false;
    video.fire('loadedmetadata');
    for (const id of ['enabled', 'opacity', 'order', 'normalization']) assert.equal(s.get(id).disabled, true);
    assert.equal(s.get('monitor-settings').disabled, false, 'The Monitor menu stays available for every layout');
    // Mono and stereo are layouts with their own monitor modes; other counts pass through.
    const layout = { 1: 'mono', 2: 'stereo' }[channels] ?? 'bypass';
    assert.equal(s.get('channel-layout').value, layout); assert.equal(s.get('channel-layout').disabled, true);
    assert.equal(s.get('listening').value, layout); assert.equal(s.get('listening').disabled, channels !== 2);
    assert.match(s.get('detail').textContent, { mono: /Mono/, stereo: /Stereo/, bypass: /Bypass/ }[layout]);
    assert.equal(s.get('enabled').checked, false);
    s.get('view-spatial').fire('click');
    assert.equal(s.state().view.active, true);
    assert.equal(video.currentTime, 4); assert.equal(video.paused, false);
    assert.equal(s.get('play').disabled, false);
    video.videoWidth = video.videoHeight = 0; video.fire('loadedmetadata');
    assert.equal(s.get('audio-poster').hidden, false);
    assert.equal(s.get('audio-format').textContent, channels === 1 ? 'Mono audio' : channels === 2 ? 'Stereo audio' : channels + '-channel audio');
  }
});
test('six-channel FOA+HL keeps spatial controls and reports its layout across track changes', () => {
  const s = setup({ enabled: true }), video = s.get('video');
  for (const channels of [6, 2, 4, 6]) {
    video.channels = channels; video.fire('loadedmetadata');
    for (const id of ['enabled', 'opacity', 'order', 'normalization', 'mapAlgorithm']) {
      assert.equal(s.get(id).disabled, channels === 2);
    }
    assert.equal(s.get('listening').disabled, false, 'Stereo offers Stereo and Mono');
    assert.equal(s.get('enabled').checked, channels !== 2);
    assert.equal(s.get('detail').textContent.includes('FOA+HL'), channels === 6);
    assert.equal(s.get('channel-layout').value, { 2: 'stereo', 4: 'foa', 6: 'foa-hl' }[channels]);
    assert.equal(s.get('channel-layout').disabled, channels !== 6, 'Only six channels have a layout choice');
  }
});
test('six channels can be monitored as 5.1: FOA controls and binaural are unavailable, preferences kept', () => {
  const s = setup({ enabled: true, listening: 'binaural' }), video = s.get('video');
  video.channels = 6; video.fire('loadedmetadata');
  assert.equal(s.get('channel-layout').disabled, false);
  s.get('channel-layout').value = '5.1'; s.get('channel-layout').fire('change');
  for (const id of ['enabled', 'opacity', 'order', 'normalization', 'mapAlgorithm']) assert.equal(s.get(id).disabled, true, id);
  assert.equal(s.get('enabled').checked, false); assert.equal(s.get('listening').value, 'stereo');
  assert.match(s.get('detail').textContent, /5\.1 · stereo/); assert.equal(s.get('monitor-summary').textContent, '5.1 · Stereo'); assert.doesNotMatch(s.get('detail').textContent, /MUSIC/);
  assert.equal(s.persisted()?.listening ?? 'binaural', 'binaural', 'The binaural preference survives a 5.1 session');
  s.get('channel-layout').value = 'foa-hl'; s.get('channel-layout').fire('change');
  assert.equal(s.get('enabled').checked, true); assert.equal(s.get('listening').value, 'binaural');
});
test('grid and PowerMap have independent persisted opacities and toggles', () => {
  const s = setup({ grid: true, gridOpacity: .4, opacity: .8 });
  assert.equal(s.get('gridOpacity-value').textContent, '40%');
  assert.equal(s.get('opacity-value').textContent, '80%');
  s.get('gridOpacity').value = '.2'; s.get('gridOpacity').fire('input');
  assert.equal(s.persisted().gridOpacity, .2); assert.equal(s.persisted().opacity, .8);
  s.get('enabled').checked = false; s.get('enabled').fire('change');
  assert.equal(s.get('grid').checked, true); assert.equal(s.get('direction-grid').hidden, false);
  const next = setup(s.persisted());
  assert.equal(next.get('gridOpacity-value').textContent, '20%');
  assert.equal(next.get('enabled').checked, false); assert.equal(next.get('grid').checked, true);
  next.get('reset-settings').fire('click');
  assert.equal(next.get('gridOpacity-value').textContent, '100%');
  assert.equal(next.get('opacity-value').textContent, '75%');
});
test('PowerMap method and MUSIC source count persist, reset stale maps, and keep playback and bypass settings', () => {
  const s = setup({ enabled: true }), video = s.get('video');
  video.channels = 4; video.paused = false; video.currentTime = 4; video.fire('loadedmetadata');
  const map = { generation: s.state().generation, time: 4, rgba: new Uint8ClampedArray(39200), computeMs: 1 };
  s.onMap(map);
  s.get('mapSources').value = '2'; s.get('mapSources').fire('change');
  assert.equal(s.monitor.mapSources, 2); assert.match(s.get('detail').textContent, /MUSIC.*2 sources/);
  assert.equal(s.state().mappedAt, null); s.onMap(map); assert.equal(s.state().received, 1);
  s.get('mapAlgorithm').value = 'pwd'; s.get('mapAlgorithm').fire('change');
  assert.equal(s.monitor.mapAlgorithm, 'pwd'); assert.equal(s.get('mapSources').disabled, true);
  assert.match(s.get('detail').textContent, /PWD/); assert.doesNotMatch(s.get('detail').textContent, /sources/);
  assert.equal(setup(s.persisted()).get('mapAlgorithm').value, 'pwd');
  s.get('mapAlgorithm').value = 'music'; s.get('mapAlgorithm').fire('change');
  assert.equal(s.get('mapSources').disabled, false); assert.equal(s.persisted().mapSources, 2);
  for (const channels of [0, 1, 2]) {
    video.channels = channels; video.fire('loadedmetadata');
    assert.equal(s.get('mapAlgorithm').disabled, true); assert.equal(s.get('mapSources').disabled, true);
    assert.equal(s.persisted().mapSources, 2); assert.equal(s.persisted().enabled, true);
  }
  video.channels = 4; video.fire('loadedmetadata');
  assert.equal(s.get('mapSources').disabled, false); assert.equal(s.get('enabled').checked, true);
  assert.equal(video.currentTime, 4); assert.equal(video.paused, false);
  s.get('reset-settings').fire('click');
  assert.equal(s.monitor.mapAlgorithm, 'music'); assert.equal(s.monitor.mapSources, 1);
});
test('footer combines source dimensions, channels, source sample rate and PowerMap parameters', () => {
  const s = setup(), v = s.get('video');
  v.channels = 4; v.sampleRate = 44100; v.fire('loadedmetadata');
  for (const text of ['960 × 480', '4ch', '44.1 kHz', 'MUSIC', '1 source', '140 × 70', '140 ms interval']) {
    assert.ok(s.get('detail').textContent.includes(text), text);
  }
  v.channels = 2; v.sampleRate = 48000; v.fire('loadedmetadata');
  assert.match(s.get('detail').textContent, /2ch · 48 kHz · Stereo/);
  assert.doesNotMatch(s.get('detail').textContent, /MUSIC/);
  v.channels = 0; v.sampleRate = 0; v.fire('loadedmetadata');
  assert.match(s.get('detail').textContent, /960 × 480 · No audio/);
  assert.doesNotMatch(s.get('detail').textContent, /kHz|MUSIC/);
});
test('video-only media keeps transport and Perspective, disables audio and preserves FOA preferences', () => {
  const s = setup({ listening: 'stereo', enabled: true }), video = s.get('video');
  video.channels = 0; video.fire('loadedmetadata'); video.fire('canplay');
  for (const id of ['enabled', 'opacity', 'order', 'normalization', 'listening', 'volume', 'mute']) assert.equal(s.get(id).disabled, true, id);
  assert.equal(s.get('listening').value, 'none');
  assert.equal(s.get('enabled').checked, false);
  assert.equal(s.get('play').disabled, false); assert.equal(s.get('seek').disabled, false);
  assert.match(s.get('detail').textContent, /No audio/);
  s.get('view-spatial').fire('click'); assert.equal(s.state().view.active, true);
  assert.equal(s.persisted().listening, 'stereo'); assert.equal(s.persisted().enabled, true);
  s.get('reset-settings').fire('click');
  assert.equal(s.get('listening').value, 'none'); assert.equal(s.get('mute').disabled, true);
  video.channels = 4; video.fire('loadedmetadata');
  assert.equal(s.get('listening').value, defaults.listening);
  assert.equal(s.get('enabled').checked, defaults.enabled);
  assert.equal(s.get('volume').disabled, false); assert.equal(s.get('mute').disabled, false);
});
test('EAC and single-eye ERP layouts preserve audio clock, full overlay and Spatial tabs', () => {
  const s = setup(), video = s.get('video');
  video.currentTime = 4; video.paused = false;
  const generation = s.state().generation;
  for (const [projection, layout, width, height, aspect] of [
    ['360', 'sbs', 1920, 480, 2], ['360', 'tb', 960, 960, 2],
    ['180', 'sbs', 960, 480, 2], ['180', 'tb', 480, 960, 2],
    ['eac', 'mono', 960, 540, 2], ['eac', 'sbs', 1920, 540, 2],
  ]) {
    video.videoWidth = width; video.videoHeight = height; video.fire('loadedmetadata');
    s.get('projection').value = projection; s.get('layout').value = layout; s.get('layout').fire('change');
    assert.deepEqual(s.get('projected').configuration, { projection, layout, rotation: 0 });
    assert.equal(s.get('stage').style['--video-aspect'], String(aspect));
    assert.equal(video.hidden, true); assert.equal(s.get('projected').hidden, false);
    assert.equal(s.get('overlay').hidden, false);
    s.get('view-spatial').fire('click');
    assert.equal(s.get('projected').hidden, true); assert.equal(s.state().view.active, true);
    s.get('view-flat').fire('click');
    assert.equal(video.currentTime, 4); assert.equal(video.paused, false); assert.equal(s.state().generation, generation);
  }
  s.get('projection').value = '360'; s.get('layout').value = 'mono'; s.get('layout').fire('change');
  assert.equal(video.hidden, false); assert.equal(s.get('projected').hidden, true);
});
test('seek, order change and overlay disable reject stale maps without reopening media', () => {
  const s = setup({ enabled: true }), v = s.get('video');
  const map = { generation: s.state().generation, time: 0, rgba: new Uint8ClampedArray(39200), computeMs: 1 };
  s.onMap(map); assert.equal(s.state().received, 1);
  v.fire('seeking'); s.onMap(map); assert.equal(s.state().received, 1);
  v.paused = false; v.currentTime = 4;
  s.get('order').value = 'WXYZ'; s.get('order').fire('change');
  assert.equal(v.paused, false); assert.equal(v.currentTime, 4);
  s.get('normalization').value = 'N3D'; s.get('normalization').fire('change');
  s.onMap({ ...map, generation: s.state().generation - 1 });
  assert.equal(s.state().mappedAt, null);
  assert.equal(v.paused, false); assert.equal(v.currentTime, 4);
  s.get('enabled').checked = false; s.get('enabled').fire('change');
  s.onMap({ ...map, generation: s.state().generation, time: 4 });
  assert.equal(s.state().mappedAt, null);
});
test('source rotation changes aspect before eye selection, persists and resets without touching audio or time', () => {
  const s = setup(), video = s.get('video');
  video.currentTime = 4; video.paused = false;
  const generation = s.state().generation;
  for (const rotation of ['90', '180', '270', '0']) {
    s.get('rotation').value = rotation; s.get('rotation').fire('change');
    assert.equal(s.persisted().rotation, rotation);
    assert.equal(s.get('stage').style['--video-aspect'], Number(rotation) % 180 ? '0.5' : '2');
    assert.equal(!!video.displayElement, rotation !== '0');
    if (rotation !== '0') assert.equal(s.get('projected').configuration.rotation, Number(rotation));
    assert.equal(video.currentTime, 4); assert.equal(video.paused, false);
    assert.equal(s.state().generation, generation);
  }
  s.get('rotation').value = '90'; s.get('rotation').fire('change');
  video.videoWidth = 480; video.videoHeight = 960; video.fire('loadedmetadata');
  s.get('layout').value = 'sbs'; s.get('layout').fire('change');
  assert.equal(s.state().projection, '180');
  s.get('view-spatial').fire('click');
  const next = setup(s.persisted());
  assert.equal(next.get('rotation').value, '90');
  assert.equal(next.state().view.active, true);
  next.get('video').videoWidth = next.get('video').videoHeight = 0;
  next.get('video').fire('loadedmetadata');
  assert.equal(next.get('rotation').disabled, true);
  assert.equal(next.state().preferences.rotation, '90');
  next.get('reset-settings').fire('click');
  assert.equal(next.get('rotation').value, '0');
});
test('all preferences restore across media and resetting defaults preserves the playback clock', () => {
  const chosen = { projection: '180', layout: 'tb', view: 'spatial', listening: 'stereo', order: 'WXYZ',
    normalization: 'N3D', enabled: false, opacity: .42, volume: .25, muted: true, yaw: .5, pitch: .2, fov: 90 };
  const s = setup(chosen), video = s.get('video');
  for (const key of ['projection', 'layout', 'listening', 'order', 'normalization']) assert.equal(s.get(key).value, chosen[key]);
  assert.equal(s.get('enabled').checked, false); assert.equal(s.get('opacity-value').textContent, '42%');
  assert.equal(s.get('volume-value').textContent, '25%'); assert.equal(s.state().listening.muted, true);
  assert.equal(s.state().view.yaw, .5); assert.equal(s.state().view.fov, 90);
  video.currentTime = 4; video.paused = false; video.fire('loadedmetadata');
  assert.equal(s.get('projection').value, '180');
  s.get('reset-settings').fire('click');
  assert.deepEqual(JSON.parse(JSON.stringify(s.persisted())), defaults);
  assert.equal(s.get('projection').value, 'auto'); assert.equal(s.state().projection, '360');
  assert.equal(s.state().view.active, false); assert.equal(s.state().listening.muted, false);
  assert.equal(video.currentTime, 4); assert.equal(video.paused, false);
  assert.equal(s.messages.filter(m => m.type === 'preferences').at(-1).patch.projection, 'auto');
});
test('Auto uses single-eye aspect and bypass never overwrites remembered FOA preferences', () => {
  const s = setup({ layout: 'sbs', listening: 'stereo', enabled: true }), v = s.get('video');
  assert.equal(s.state().projection, '180');
  v.channels = 2; v.fire('loadedmetadata');
  s.get('volume').value = '.2'; s.get('volume').fire('input');
  assert.equal(s.persisted().listening, 'stereo'); assert.equal(s.persisted().enabled, true);
  assert.equal(s.messages.filter(m => m.type === 'preferences').at(-1).patch.listening, undefined);
  v.channels = 4; v.fire('loadedmetadata');
  assert.equal(s.get('listening').value, 'stereo'); assert.equal(s.get('enabled').checked, true);
  s.get('layout').value = 'mono'; s.get('layout').fire('change'); assert.equal(s.state().projection, '360');
  s.get('projection').value = 'eac'; s.get('projection').fire('change');
  v.videoWidth = v.videoHeight = 480; v.fire('loadedmetadata'); assert.equal(s.state().projection, 'eac');
  s.get('projection').value = 'auto'; s.get('projection').fire('change'); assert.equal(s.state().projection, '180');
});
test('every settings control persists its change for the next media', () => {
  const s = setup();
  for (const [id, value] of Object.entries({ projection: 'eac', layout: 'tb', listening: 'stereo', order: 'WXYZ', normalization: 'N3D' })) {
    s.get(id).value = value; s.get(id).fire('change'); assert.equal(s.persisted()[id], value);
  }
  for (const [id, value] of [['opacity', .32], ['volume', .18]]) {
    s.get(id).value = String(value); s.get(id).fire('input'); assert.equal(s.persisted()[id], value);
  }
  s.get('enabled').checked = false; s.get('enabled').fire('change');
  s.get('mute').fire('click'); s.get('view-spatial').fire('click');
  const next = setup(s.persisted());
  assert.deepEqual(JSON.parse(JSON.stringify(next.state().preferences)), JSON.parse(JSON.stringify(s.persisted())));
  assert.equal(next.state().listening.muted, true); assert.equal(next.state().view.active, true);
  assert.equal(next.get('enabled').checked, false); assert.equal(next.get('projection').value, 'eac');
  next.get('video').channels = 1; next.get('video').fire('loadedmetadata'); next.get('reset-settings').fire('click');
  assert.deepEqual(JSON.parse(JSON.stringify(next.persisted())), defaults);
  assert.equal(next.get('listening').value, 'mono', 'A mono source can only be monitored in mono'); assert.equal(next.get('listening').disabled, true);
});
