/* global acquireVsCodeApi, lucide */
import { drawDirectionGrid } from './direction-grid.js';
import { MeterOverlay } from './meter.js';
import { FloatingOverlay } from './floating-overlay.js';
import { attachEnvelope } from './envelope.js';
import { perspectiveAspects } from './view-settings.js';
import { attachViewportResize } from './viewport-resize.js';
import { AudioSwitcher } from './audio-switch.js';
import { ChannelMapper } from './channel-mapper.js';
import { createRouting } from './channel-routing.js';
import { attachLoopRange } from './loop-range.js';
import { PlayerPlugins } from './plugins.js';
import { codecInfo } from './codec-info.js';
import { attachOverlayDisclosure } from './overlay-controls.js';
import { attachFileDrop } from './file-drop.js';
import { attachTrackMenu } from './track-menu.js';
import { copyStageImage } from './frame-capture.js';
import { layoutLabels, layoutsFor, defaultLayout, isFoaLayout, modesFor, effectiveMode } from './audio-layout.js';
(() => {
  'use strict';
  const hostApi = acquireVsCodeApi();
  const $ = id => document.getElementById(id);
  const sources = new Map([['primary', { id: 'primary', name: $('video').dataset.title || 'Original media',
    url: $('video').dataset.source, file: hostApi.file }]]);
  const api = { file: hostApi.file, setState: value => hostApi.setState(value), postMessage: value => hostApi.postMessage(value),
    mediaSourceId: url => [...sources.values()].find(source => source.url === url)?.id };
  const disposeViewportResize = attachViewportResize($('stage'), $('viewport-resize'), $('player-layout'), $('transport'), $('playback-viewport'));
  const video = new window.StreamPlayer($('video'), api); const canvas = $('overlay');
  attachEnvelope(video, $('seek-envelope'));
  const loop = attachLoopRange(video, { seek: $('seek'), track: $('seek-track'), selection: $('loop-selection'),
    start: $('loop-start'), end: $('loop-end'), toggle: $('loop-toggle'), readout: $('loop-time') },
  error => { $('detail').textContent = error.message; });
  const ctx = canvas.getContext('2d');
  const defaults = JSON.parse(video.dataset.defaults);
  let preferences = JSON.parse(video.dataset.preferences);
  const stats = { received: 0, discarded: 0, computeMs: 0, firstFrameMs: null, canPlayMs: null, stalls: 0 };
  let monitor = new window.FoaMonitor(video, processingError, acceptMap);
  const meters = new MeterOverlay(monitor, enabled => persist({ meter: enabled }));
  const overview = new FloatingOverlay('overview', enabled => {
    persist({ overview: enabled }); view?.setOverviewEnabled(enabled && overview.available);
  });
  let view; let viewMode = 'flat'; let viewLoading;
  let projector; let projectionLoading; let projectionRequest = 0;
  let ready = false; let mappedAt = null; let lastMap; let processingIssue = false; let disposed = false;
  let resolvePlaybackReady;
  const playbackReady = new Promise(resolve => { resolvePlaybackReady = resolve; });
  let switchingTrack = false;
  let audioSource = 'primary', switchRequest = 0, trackMenu;
  let sessionReceived = false, pluginsReady;
  const mediaSession = crypto.randomUUID();
  let copyRequest = 0, copyTimer, copyingFrame = false;
  const audioProbes = new Set();
  const mapper = new ChannelMapper(() => monitor, () => { lastMap = null; clear(); });
  const audioSwitcher = new AudioSwitcher(video, api, {
    monitor: () => monitor, settings: () => preferences, onError: processingError, onMap: acceptMap,
    tracks(source, tracks) { source.tracks = tracks; metadata(); },
    commit(next, source) {
      monitor = next; meters.monitor = next;
      if (view) view.monitor = next;
      audioSource = source.id; processingIssue = false; lastMap = null; clear();
    },
  });
  let hasVideo = true; let sourceAspect = 2; let mediaDetail = 'Native media';
  const plugins = new PlayerPlugins({ getState: pluginState, getView: () => view, stage: $('stage'), panels: $('plugin-panels'), overlays: $('overlay-options'), sidebar: $('plugin-sidebar'),
    selectJsonFile: hostApi.openFiles ? undefined : () => fileInputs.selectJsonFile(),
    projectionUrl: video.dataset.view, icons, onError(message) { $('plugin-status').textContent = message; $('plugin-status').hidden = false; } });
  function pluginState() {
    const projection = effectiveProjection(), spatial = viewMode === 'spatial';
    const fov = view?.camera.fov ?? preferences.fov, aspect = view?.camera.aspect ?? perspectiveAspects[preferences.perspectiveRatio];
    const horizontalFov = 2 * Math.atan(Math.tan(fov * Math.PI / 360) * aspect) * 180 / Math.PI;
    const width = $('stage').clientWidth;
    return { time: video.currentTime, duration: video.duration, paused: video.paused, hasVideo,
      width: video.videoWidth, height: video.videoHeight, projection, layout: $('layout').value, rotation: Number($('rotation').value),
      viewMode, yaw: view?.yaw ?? 0, pitch: view?.pitch ?? 0, fov, aspect, viewportWidth: width,
      sourceDisplayWidth: spatial ? width * (projection === '180' ? 180 : 360) / horizontalFov : width * (projection === '180' ? .5 : 1) };
  }
  $('projection').disabled = $('layout').disabled = $('rotation').disabled = true;
  function level(id) { $(id + '-value').textContent = Math.round(Number($(id).value) * 100) + '%'; }
  function icons() { lucide.createIcons(); }
  function icon(button, name, label) { button.innerHTML = '<i data-lucide="' + name + '" aria-hidden="true"></i>'; button.setAttribute('aria-label', label); button.setAttribute('title', label); icons(); }
  function diagnostic(text) { api.postMessage({ type: 'diagnostic', text }); }
  function clear() { ctx.clearRect(0, 0, 140, 70); mappedAt = null; view?.mapChanged(); }
  function reset() { monitor.reset(); lastMap = null; clear(); }
  function updateGrid() {
    const enabled = $('grid').checked;
    drawDirectionGrid($('direction-grid'), enabled, Number($('gridOpacity').value));
    $('direction-grid').hidden = !enabled || viewMode === 'spatial';
    view?.setGridEnabled(enabled);
  }
  function updateCenter() {
    $('center-marker').hidden = !preferences.center;
    const degrees = radians => (Math.round(radians * 180 / Math.PI * 10) / 10 || 0).toFixed(1) + '°';
    const spatial = viewMode === 'spatial';
    $('center-angles').textContent = 'Az ' + degrees(spatial ? preferences.yaw : 0) + ' · El ' + degrees(spatial ? preferences.pitch : 0);
  }
  function persist(patch) {
    preferences = { ...preferences, ...patch };
    api.setState(preferences);
    api.postMessage({ type: 'preferences', patch });
  }
  function eyeAspect() {
    const aspect = Number($('rotation').value) % 180 ? 1 / sourceAspect : sourceAspect;
    return aspect * ($('layout').value === 'sbs' ? .5 : $('layout').value === 'tb' ? 2 : 1);
  }
  function effectiveProjection() {
    return $('projection').value === 'auto' ? (hasVideo && eyeAspect() >= .9 && eyeAspect() <= 1.1 ? '180' : '360') : $('projection').value;
  }
  function applyPreferences() {
    for (const id of ['projection', 'layout', 'rotation', 'perspectiveRatio', 'listening', 'order', 'normalization', 'opacity', 'gridOpacity', 'volume', 'mapAlgorithm', 'mapSources']) $(id).value = preferences[id];
    $('enabled').checked = preferences.enabled;
    $('center').checked = preferences.center;
    updateCenter();
    $('grid').checked = preferences.grid; updateGrid();
    meters.setEnabled(preferences.meter);
    overview.setEnabled(preferences.overview);
    monitor.setMode(preferences.listening); monitor.setOrder(preferences.order);
    monitor.setNormalization(preferences.normalization); monitor.setEnabled(preferences.enabled);
    monitorSummary();
    monitor.setPowermap(preferences.mapAlgorithm, preferences.mapSources); updateMapControls();
    lastMap = null; clear();
    monitor.setVolume(preferences.volume); monitor.setMuted(preferences.muted);
    icon($('mute'), preferences.muted ? 'volume-x' : 'volume-2', preferences.muted ? 'Unmute' : 'Mute');
    level('opacity'); level('gridOpacity'); level('volume');
    view?.restore(preferences);
    void selectView(preferences.view);
    if (video.readyState >= 1) metadata(); else void selectProjection();
    draw();
  }
  function layoutProjection() {
    const spatial = viewMode === 'spatial';
    for (const mode of ['flat', 'spatial']) {
      $('view-' + mode).setAttribute('aria-selected', String(mode === viewMode));
      $('view-' + mode).tabIndex = mode === viewMode ? 0 : -1;
    }
    $('stage').setAttribute('role', 'tabpanel');
    $('stage').setAttribute('aria-labelledby', 'view-' + viewMode);
    const projection = effectiveProjection();
    const halfSphere = hasVideo && projection === '180';
    const style = $('stage').style;
    style.setProperty('--video-aspect', String(spatial ? perspectiveAspects[preferences.perspectiveRatio] ?? perspectiveAspects['4:3'] : hasVideo ? projection === 'eac' ? 2 : eyeAspect() * (halfSphere ? 2 : 1) : 2));
    style.setProperty('--video-left', halfSphere ? '25%' : '0%');
    style.setProperty('--video-width', halfSphere ? '50%' : '100%');
    video.hidden = !hasVideo || spatial || !!video.displayElement; canvas.hidden = spatial;
    $('projected').hidden = !hasVideo || spatial || !video.displayElement;
    $('direction-grid').hidden = spatial || !$('grid').checked;
    $('reset-view').disabled = !spatial;
    $('perspectiveRatio').disabled = !spatial;
    overview.setAvailable(spatial && !!view);
    view?.setOverviewEnabled(overview.enabled && overview.available);
    view?.configure(spatial, hasVideo, projection, preferences.perspectiveRatio);
    plugins.frame();
    updateCenter();
  }
  function renderProjection() {
    if (video.displayElement && projector?.render(video.frames)) view?.sourceChanged();
  }
  async function selectProjection() {
    const request = ++projectionRequest;
    try {
      const transformed = hasVideo && (effectiveProjection() === 'eac' || $('layout').value !== 'mono' || $('rotation').value !== '0');
      if (transformed && !projector) {
        if (!window.PanoProjection) await (projectionLoading ||= import(new URL('projection.js', video.dataset.view).href));
        if (request !== projectionRequest) return;
        projector = new window.PanoProjection($('projected'), video.element);
      }
      video.displayElement = transformed ? $('projected') : undefined;
      if (transformed) { projector.configure(effectiveProjection(), $('layout').value, Number($('rotation').value)); projector.render(video.frames); }
      layoutProjection();
    } catch (error) {
      if (request !== projectionRequest) return;
      projector?.dispose(); projector = undefined; projectionLoading = undefined;
      video.displayElement = undefined; $('projection').value = '360'; $('layout').value = 'mono'; $('rotation').value = '0';
      layoutProjection(); $('detail').textContent = 'Projection unavailable: ' + error.message;
      diagnostic('Projection: ' + error.message);
    }
  }
  function draw() {
    ctx.clearRect(0, 0, 140, 70);
    if (!lastMap || !$('enabled').checked) { view?.mapChanged(); return; }
    const rgba = new Uint8ClampedArray(lastMap);
    const opacity = Number($('opacity').value);
    for (let i = 3; i < rgba.length; i += 4) rgba[i] *= opacity;
    ctx.putImageData(new ImageData(rgba, 140, 70), 0, 0);
    view?.mapChanged();
  }
  function acceptMap(data) {
    if (data.generation !== monitor.generation || !$('enabled').checked || Math.abs(video.currentTime - data.time) > .28
        || (mappedAt !== null && data.time < mappedAt)) { stats.discarded++; return; }
    if (data.rgba.length !== 140 * 70 * 4) return;
    processingIssue = false;
    mappedAt = data.time; lastMap = data.rgba; draw(); stats.received++; stats.computeMs = data.computeMs;
    updateDetail();
  }
  function format(time) {
    const t = Math.max(0, Math.floor(Number.isFinite(time) ? time : 0));
    return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  }
  function transport() {
    $('time').textContent = format(video.currentTime) + ' / ' + format(video.duration);
    $('seek').value = video.currentTime;
    $('seek').max = Number.isFinite(video.duration) ? video.duration : 0;
    $('seek').disabled = !Number.isFinite(video.duration) || video.duration <= 0;
    $('copy-time').disabled = !ready || !!video.error || $('seek').disabled || !!copyTimer;
    $('copy-frame').disabled = !ready || !!video.error || copyingFrame;
  }
  function copyStatus(message) {
    $('copy-status').textContent = message; $('copy-status').hidden = false;
  }
  $('copy-time').addEventListener('click', () => {
    if (disposed || $('copy-time').hidden || $('copy-time').disabled) return;
    const range = loop.getState().range;
    const playback = range ? { loop: range } : { time: video.currentTime };
    const id = ++copyRequest;
    copyTimer = setTimeout(() => {
      copyTimer = undefined; copyRequest++; transport();
      copyStatus('Copy timed out. Try again.');
    }, 10000);
    transport(); copyStatus('Copying path and time...');
    api.postMessage({ type: 'copy-media-time', session: mediaSession, id, playback });
  });
  // Copies the stage exactly as shown: video (or Perspective) plus PowerMap, grid, plugin layers and Center.
  $('copy-frame').addEventListener('click', async () => {
    if (disposed || $('copy-frame').disabled) return;
    copyingFrame = true; transport(); copyStatus('Copying image...');
    try {
      const { width, height } = await copyStageImage($('stage'), { view, spatial: viewMode === 'spatial' });
      if (!disposed) copyStatus(`Copied ${width} × ${height} image at ${format(video.currentTime)} to clipboard.`);
    } catch (error) {
      if (!disposed) copyStatus(/not focused/i.test(error?.message) ? 'Image copy needs the player to have focus. Click the player and try again.'
        : 'Image copy failed: ' + (error?.message || error));
    } finally { copyingFrame = false; if (!disposed) transport(); }
  });
  function updateClock() {
    transport();
    updateDetail();
    if (mappedAt !== null && Math.abs(video.currentTime - mappedAt) > .28) { clear(); lastMap = null; }
  }
  // Before metadata the channel count is unknown; like the monitor, assume FOA until then.
  const currentLayout = () => monitor.layout ?? (video.channels == null ? 'foa' : defaultLayout(video.channels));
  // Layout, Monitor, FOA and PowerMap controls follow the effective channel layout.
  function applyLayoutControls() {
    const noAudio = video.channels === 0, layouts = monitor.getLayouts?.() ?? layoutsFor(video.channels);
    const layout = noAudio ? 'none' : currentLayout(), foa = isFoaLayout(layout), modes = modesFor(layout);
    $('channel-layout').replaceChildren(...layouts.map(id => new Option(layoutLabels[id], id)));
    $('channel-layout').value = layout;
    $('channel-layout').disabled = layouts.length < 2;
    for (const id of ['binaural', 'stereo', 'mono']) {
      const option = $('listening').querySelector?.(`option[value="${id}"]`);
      if (option) option.hidden = !modes.includes(id);
    }
    $('bypass-option').hidden = layout !== 'bypass';
    $('no-audio-option').hidden = !noAudio;
    $('listening').value = noAudio ? 'none' : effectiveMode(layout, preferences.listening);
    $('listening').disabled = modes.length < 2;
    for (const id of ['enabled', 'opacity', 'order', 'normalization']) $(id).disabled = !foa;
    $('monitor-settings').disabled = noAudio;
    $('enabled').checked = foa && preferences.enabled; monitor.enabled = foa && preferences.enabled;
    if (!foa) { clear(); lastMap = null; }
    updateMapControls(); monitorSummary();
    $('audio-format').textContent = { mono: 'Mono audio', stereo: 'Stereo audio', '5.1': '5.1 audio' }[layout] ?? video.channels + '-channel audio';
    $('audio-poster').hidden = hasVideo || foa;
  }
  function updateDetail() {
    if (processingIssue) return;
    const items = [mediaDetail, ...codecInfo(video)];
    if (video.channels === 0) items.push('No audio');
    else {
      if (video.channels) items.push(video.channels + 'ch');
      if (video.sampleRate > 0) items.push((video.sampleRate / 1000) + ' kHz');
      const layout = currentLayout();
      if (layout === 'bypass') items.push('Bypass');
      else if (!isFoaLayout(layout)) {
        // e.g. "Stereo", "Stereo · mono", "5.1 · stereo": the monitor mode is shown when it differs from the layout.
        const mode = effectiveMode(layout, preferences.listening);
        items.push(layoutLabels[layout]); if (mode !== layout) items.push(mode);
      }
      else {
        if (layout === 'foa-hl') items.push('FOA+HL');
        items.push(monitor.order + ' / ' + monitor.normalization, monitor.ready ? monitor.mode : 'initializing spatial audio');
        items.push('PowerMap' + ($('enabled').checked ? '' : ' off') + ': ' + preferences.mapAlgorithm.toUpperCase());
        if (preferences.mapAlgorithm === 'music') items.push(preferences.mapSources + (preferences.mapSources === 1 ? ' source' : ' sources'));
        items.push('140 × 70', '140 ms interval');
        if (stats.received && $('enabled').checked) items.push(stats.computeMs.toFixed(1) + ' ms DSP');
      }
    }
    const text = items.join(' · ');
    if ($('detail').textContent !== text) $('detail').textContent = text;
    $('detail').title = [video.videoCodecString, video.channels > 0 && video.audioCodecString].filter(Boolean).join(' / ');
  }
  function tick(now) {
    if (disposed) return;
    video.render();
    renderProjection();
    plugins.frame();
    meters.render(now);
    if (!video.paused) { updateClock(); view?.render(); }
    requestAnimationFrame(tick);
  }
  function processingError(error) {
    processingIssue = true;
    clear(); lastMap = null;
    $('detail').textContent = error.message;
    diagnostic('DSP: ' + error.message);
  }
  function metadata() {
    sources.get(audioSource).tracks = video.audioTracks;
    const options = [];
    for (const source of sources.values()) {
      for (const track of source.tracks || []) {
        const label = [source.name, String(track.index + 1), track.name, track.language === 'und' ? '' : track.language,
          track.channels + 'ch', track.codec, track.supported ? '' : 'unsupported'].filter(Boolean).join(' / ');
        const option = new Option(label, JSON.stringify([source.id, track.index]));
        option.disabled = !track.supported; options.push(option);
      }
      if (!source.tracks?.length) {
        const label = source.error ? 'Unavailable' : source.tracks ? 'No audio' : 'Loading';
        const option = new Option(source.name + ' / ' + label, JSON.stringify([source.id, null]));
        option.disabled = source.id !== 'primary'; option.title = source.error || '';
        options.push(option);
      }
    }
    $('audio-track').replaceChildren(...options);
    $('audio-track').value = JSON.stringify([audioSource, video.audioTrackIndex >= 0 ? video.audioTrackIndex : null]);
    $('audio-track').title = $('audio-track').selectedOptions[0]?.textContent ?? '';
    $('audio-track').disabled = $('audio-open').disabled = !ready;
    trackMenu?.sync();
    const noAudio = video.channels === 0;
    $('volume').disabled = $('mute').disabled = noAudio;
    meters.setAvailable(!noAudio);
    mapper.sync();
    hasVideo = video.videoWidth > 0 && video.videoHeight > 0;
    applyLayoutControls();
    sourceAspect = hasVideo ? video.videoWidth / video.videoHeight : 2;
    $('projection').disabled = $('layout').disabled = $('rotation').disabled = !hasVideo;
    mediaDetail = hasVideo ? video.videoWidth + ' × ' + video.videoHeight : 'Audio';
    updateDetail();
    void selectProjection(); transport();
  }
  function firstFrame() {
    renderProjection(); if (!video.displayElement) view?.sourceChanged();
    $('empty').hidden = true;
    if (stats.firstFrameMs === null) { stats.firstFrameMs = performance.now(); diagnostic('First decoded frame: ' + stats.firstFrameMs.toFixed(1) + ' ms'); }
  }
  function canPlay() {
    ready = true;
    resolvePlaybackReady();
    const waitingForHevc = hasVideo && video.videoDecoder === 'FFmpeg/WASM' && !video.frames;
    $('empty').hidden = !waitingForHevc;
    if (waitingForHevc) $('status').textContent = 'Decoding HEVC video';
    $('audio-track').disabled = $('audio-open').disabled = false;
    trackMenu?.sync();
    $('play').disabled = false; $('mute').disabled = video.channels === 0; transport();
    if (stats.canPlayMs === null) { stats.canPlayMs = performance.now(); diagnostic('Streaming canplay: ' + stats.canPlayMs.toFixed(1) + ' ms'); }
  }
  video.addEventListener('loadedmetadata', metadata);
  video.addEventListener('loadeddata', firstFrame);
  video.addEventListener('canplay', canPlay);
  video.addEventListener('durationchange', transport);
  function mediaError() {
    ready = false; reset();
    resolvePlaybackReady();
    mapper.sync();
    $('audio-track').disabled = $('audio-open').disabled = true;
    trackMenu?.sync();
    const message = 'Playback failed: ' + (video.error?.message || 'codec or resource unavailable');
    $('empty').hidden = false; $('status').textContent = message; $('retry').hidden = false;
    transport();
    diagnostic(message);
  }
  video.addEventListener('error', mediaError);
  video.addEventListener('seeking', reset);
  video.addEventListener('seeked', transport);
  video.addEventListener('play', () => { icon($('play'), 'pause', 'Pause'); });
  video.addEventListener('timeupdate', updateClock);
  function playbackReport() {
    const q = video.getVideoPlaybackQuality?.();
    diagnostic('Playback: ' + JSON.stringify({ ...stats, currentTime: video.currentTime,
      channels: monitor.channelCount, totalFrames: q?.totalVideoFrames, droppedFrames: q?.droppedVideoFrames }));
  }
  video.addEventListener('pause', () => { icon($('play'), 'play', 'Play'); playbackReport(); });
  video.addEventListener('waiting', () => { if (video.currentTime > 0) stats.stalls++; });
  video.addEventListener('ended', () => { icon($('play'), 'play', 'Play'); transport(); });
  $('play').disabled = $('mute').disabled = false;
  $('play').addEventListener('click', () => {
    if (!video.paused) video.pause();
    else {
      // Resume AudioContext in the gesture; PCM starts as soon as the first bounded chunk is ready.
      void monitor.resume().catch(processingError);
      void video.play().catch(error => { $('detail').textContent = error.message; });
    }
  });
  for (const id of ['seek', 'volume', 'opacity', 'gridOpacity', 'projection', 'layout', 'rotation', 'perspectiveRatio', 'mapAlgorithm', 'mapSources', 'audio-track', 'listening', 'order', 'normalization']) {
    const control = $(id);
    control.addEventListener('pointerdown', () => { control.dataset.pointerFocus = ''; });
    for (const type of ['keydown', 'blur']) control.addEventListener(type, () => { delete control.dataset.pointerFocus; });
  }
  $('volume').addEventListener('input', () => { monitor.setVolume(Number($('volume').value)); level('volume'); persist({ volume: Number($('volume').value) }); });
  $('mute').addEventListener('click', () => {
    monitor.setMuted(!monitor.muted);
    icon($('mute'), monitor.muted ? 'volume-x' : 'volume-2', monitor.muted ? 'Unmute' : 'Mute');
    persist({ muted: monitor.muted });
  });
  $('listening').addEventListener('change', () => { monitor.setMode($('listening').value); persist({ listening: $('listening').value }); updateDetail(); });
  async function switchAudio(source, index) {
    if (!source) return;
    const request = ++switchRequest;
    switchingTrack = true;
    $('audio-switch-status').hidden = false;
    $('audio-switch-status').textContent = 'Loading audio: ' + source.name;
    $('audio-options').setAttribute('aria-busy', 'true');
    try {
      await audioSwitcher.select(source, index);
      $('retry').hidden = true; updateDetail();
      if (request === switchRequest) $('audio-switch-status').hidden = true;
      return true;
    } catch (error) {
      if (request === switchRequest && !disposed) {
        $('audio-switch-status').textContent = 'Audio unchanged: ' + error.message;
        metadata();
      }
      return false;
    }
    finally {
      if (request === switchRequest) {
        switchingTrack = false; $('audio-options').setAttribute('aria-busy', 'false'); transport();
      }
    }
  }
  async function probeAudio(source) {
    const element = document.createElement('canvas');
    Object.assign(element.dataset, video.dataset, { source: source.url });
    const session = new window.StreamPlayer(element, { ...api, audioOnly: true, deferEnvelope: true });
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 20000);
    const probe = { dispose() { clearTimeout(timer); abort.abort(); session.dispose(); } };
    audioProbes.add(probe);
    try {
      await audioSwitcher.wait(session.metadata, abort.signal);
      if (disposed) return;
      source.tracks = session.audioTracks;
      source.defaultTrackIndex = session.audioTrackIndex;
      if (!source.tracks?.some(track => track.supported)) throw new Error('No supported audio track.');
    } catch (error) {
      if (!disposed) {
        source.tracks = []; source.error = abort.signal.aborted ? 'Reading audio metadata timed out.' : error.message;
      }
    } finally {
      probe.dispose(); audioProbes.delete(probe);
      if (!disposed) metadata();
    }
  }
  async function loadSessionSources(descriptors) {
    const added = [];
    for (const source of descriptors || []) {
      if (!source?.id || source.id === 'primary' || sources.has(source.id)) continue;
      sources.set(source.id, { ...source }); added.push(sources.get(source.id));
    }
    metadata();
    // Bound concurrent decoder/host reads; unselected files never start PCM or envelope playback.
    await Promise.all([0, 1].map(async start => {
      for (let index = start; index < added.length && !disposed; index += 2) {
        const source = added[index];
        await probeAudio(source);
      }
    }));
    await video.metadata;
    if (disposed || switchRequest !== 0 || sources.get('primary').tracks?.length) return;
    // Do not replace silent audio before the primary video has emitted its first canplay.
    await playbackReady; await monitor.initialized;
    let expectedRequest = 0;
    for (const source of added) {
      if (disposed || !ready || video.error || switchRequest !== expectedRequest) break;
      if (source.error) continue;
      const playable = track => track.supported && track.channels > 0 && track.channels <= 32;
      const track = source.tracks?.find(track => track.index === source.defaultTrackIndex && playable(track)) || source.tracks?.find(playable);
      if (!track) continue;
      const changed = await switchAudio(source, track.index);
      expectedRequest++;
      if (changed) break;
    }
  }
  async function loadSessionAnnotation(data) {
    await pluginsReady;
    if (disposed) return;
    try {
      if (data.error) throw new Error(data.error);
      if (!plugins.dropFiles([new File([data.file.text], data.file.name, { type: 'application/json' })])) {
        throw new Error('No enabled plugin accepts this annotation file.');
      }
    } catch (error) {
      $('plugin-status').textContent = 'Annotation unavailable: ' + error.message; $('plugin-status').hidden = false;
    }
  }
  $('audio-track').addEventListener('change', () => {
    const [sourceId, index] = JSON.parse($('audio-track').value);
    return switchAudio(sources.get(sourceId), index ?? undefined);
  });
  // Registered after the player's handler: rows set the select's value and fire 'change'.
  trackMenu = attachTrackMenu({ select: $('audio-track'), toggle: $('audio-track-toggle'),
    current: $('audio-track-current'), list: $('audio-track-list') });
  $('audio-open').addEventListener('click', () => api.postMessage({ type: 'select-audio' }));
  $('enabled').addEventListener('change', () => { monitor.setEnabled($('enabled').checked); lastMap = null; clear(); persist({ enabled: $('enabled').checked }); updateDetail(); });
  function updateMapControls() {
    $('mapAlgorithm').disabled = !isFoaLayout(currentLayout());
    $('mapSources').disabled = $('mapAlgorithm').disabled || $('mapAlgorithm').value !== 'music';
  }
  for (const id of ['mapAlgorithm', 'mapSources']) $(id).addEventListener('change', () => {
    const mapAlgorithm = $('mapAlgorithm').value, mapSources = Number($('mapSources').value);
    monitor.setPowermap(mapAlgorithm, mapSources); lastMap = null; clear();
    persist({ mapAlgorithm, mapSources }); updateMapControls(); updateDetail();
  });
  const disposeOverlayControls = ['grid', 'monitor'].map(id => attachOverlayDisclosure($(id + '-settings'), $(id + '-menu')));
  $('opacity').addEventListener('input', () => { level('opacity'); persist({ opacity: Number($('opacity').value) }); draw(); });
  $('projection').addEventListener('change', () => { persist({ projection: $('projection').value }); void selectProjection(); });
  $('layout').addEventListener('change', () => { persist({ layout: $('layout').value }); void selectProjection(); });
  $('rotation').addEventListener('change', () => { persist({ rotation: $('rotation').value }); void selectProjection(); });
  $('perspectiveRatio').addEventListener('change', () => {
    const ratio = $('perspectiveRatio').value;
    if (!Object.hasOwn(perspectiveAspects, ratio)) return;
    persist({ perspectiveRatio: ratio }); layoutProjection();
  });
  $('grid').addEventListener('change', () => { persist({ grid: $('grid').checked }); updateGrid(); });
  $('center').addEventListener('change', () => {
    persist({ center: $('center').checked }); updateCenter();
  });
  $('gridOpacity').addEventListener('input', () => { level('gridOpacity'); persist({ gridOpacity: Number($('gridOpacity').value) }); updateGrid(); });
  async function selectView(mode) {
    viewMode = mode;
    try {
      if (mode === 'spatial' && !view) {
        if (!window.FoaView) await (viewLoading ||= import(video.dataset.view));
        if (disposed || viewMode !== 'spatial') return;
        view = new window.FoaView($('spatial'), video, canvas, monitor, $('direction-grid'), $('overview-content'));
        view.setGridEnabled($('grid').checked);
        view.restore(preferences);
        view.onChange = camera => { persist(camera); updateCenter(); };
      }
      layoutProjection();
    } catch (error) {
      view?.dispose(); view = undefined; viewLoading = undefined; viewMode = 'flat'; $('spatial').hidden = true;
      layoutProjection(); $('detail').textContent = 'Perspective view unavailable: ' + error.message;
    }
  }
  for (const mode of ['flat', 'spatial']) {
    $('view-' + mode).addEventListener('click', () => { persist({ view: mode }); void selectView(mode); });
    $('view-' + mode).addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 'flat' : event.key === 'End' ? 'spatial' : mode === 'flat' ? 'spatial' : 'flat';
      persist({ view: next }); void selectView(next); $('view-' + next).focus();
    });
  }
  $('reset-view').addEventListener('click', () => view?.reset());
  $('reset-settings').addEventListener('click', () => {
    monitor.setChannelRouting(createRouting(video.channels));
    persist({ ...defaults }); applyPreferences();
  });
  // The Monitor button summarises its menu, e.g. "FOA+HL · Binaural · PowerMap" or "5.1 · Mono".
  function monitorSummary() {
    if (video.channels === 0) { $('monitor-summary').textContent = 'No audio'; return; }
    const layout = currentLayout(), mode = effectiveMode(layout, preferences.listening);
    const modeLabel = { binaural: 'Binaural', stereo: 'Stereo', mono: 'Mono' }[mode];
    $('monitor-summary').textContent = [layoutLabels[layout], modeLabel !== layoutLabels[layout] && modeLabel,
      isFoaLayout(layout) && $('enabled').checked && 'PowerMap'].filter(Boolean).join(' · ');
  }
  for (const id of ['listening', 'enabled']) $(id).addEventListener('change', monitorSummary);
  $('channel-layout').addEventListener('change', () => {
    if (monitor.setLayout?.($('channel-layout').value) === false) return;
    lastMap = null; clear(); applyLayoutControls(); updateDetail();
  });
  $('order').addEventListener('change', () => { monitor.setOrder($('order').value); lastMap = null; clear(); persist({ order: $('order').value }); updateDetail(); mapper.sync(); });
  $('normalization').addEventListener('change', () => {
    monitor.setNormalization($('normalization').value); lastMap = null; clear(); updateClock();
    persist({ normalization: $('normalization').value });
  });
  $('retry').addEventListener('click', () => location.reload());
  const fileInputs = attachFileDrop(window, {
    openFiles(files) {
      $('plugin-status').hidden = true;
      if (hostApi.openFiles) hostApi.openFiles(files);
      else plugins.dropFiles(files);
    },
    postMessage: hostApi.openFiles ? undefined : message => api.postMessage(message),
    onError(message) { $('plugin-status').textContent = message; $('plugin-status').hidden = false; },
  });
  window.addEventListener('message', ({ data }) => {
    if (disposed) return;
    if (data?.type === 'suspend') video.pause();
    if (data?.type === 'media-session' && data.session === mediaSession && !sessionReceived) {
      sessionReceived = true;
      void loadSessionSources(data.sources).catch(error => {
        if (!disposed) { $('audio-switch-status').hidden = false; $('audio-switch-status').textContent = error.message; }
      });
    }
    if (data?.type === 'media-time-copied' && data.session === mediaSession && data.id === copyRequest && copyTimer) {
      clearTimeout(copyTimer); copyTimer = undefined; transport();
      copyStatus(data.error ? 'Copy failed: ' + data.error : 'Copied path and time to clipboard.');
    }
    if (data?.type === 'session-annotation' && data.session === mediaSession) void loadSessionAnnotation(data);
    if (data?.type === 'audio-source' && data.source?.id && data.source.id !== 'primary') {
      sources.set(data.source.id, { ...sources.get(data.source.id), ...data.source });
      metadata();
      void switchAudio(sources.get(data.source.id));
    }
    if (data?.type === 'audio-source-error') {
      $('audio-switch-status').hidden = false; $('audio-switch-status').textContent = data.message;
    }
  });
  function dispose() {
    if (disposed) return;
    disposed = true; audioSwitcher.cancel(); loop.dispose(); disposeViewportResize(); fileInputs.dispose(); projectionRequest++;
    clearTimeout(copyTimer);
    resolvePlaybackReady();
    for (const probe of audioProbes) probe.dispose();
    audioProbes.clear();
    disposePluginSubscription?.(); plugins.dispose();
    for (const dispose of disposeOverlayControls) dispose();
    projector?.dispose(); view?.dispose(); monitor.dispose(); video.dispose();
  }
  window.addEventListener('pagehide', dispose);
  window.__PANO_PLAYER__ = { get monitor() { return monitor; }, dispose, dropFiles: files => plugins.dropFiles(files), get view() { return view; }, getState: () => ({
    ...stats, ready, generation: monitor.generation, currentTime: video.currentTime, paused: video.paused, mappedAt,
    audioTracks: video.audioTracks, audioTrackIndex: video.audioTrackIndex, audioSource, switchingTrack,
    loop: loop.getState(),
    plugins: plugins.snapshot(),
    projection: hasVideo ? effectiveProjection() : 'audio', projectionMode: $('projection').value, preferences: { ...preferences }, layout: $('layout').value, listening: monitor.getState(), view: view?.getState(),
    videoQuality: (() => { const q = video.getVideoPlaybackQuality?.(); return q && { total: q.totalVideoFrames, dropped: q.droppedVideoFrames }; })(),
  }) };
  applyPreferences(); mapper.sync(); icons(); layoutProjection(); requestAnimationFrame(tick);
  pluginsReady = plugins.sync(hostApi.getPlugins?.() || JSON.parse(video.dataset.plugins || '[]'));
  const disposePluginSubscription = hostApi.onPluginsChanged?.(() => {
    $('plugin-status').hidden = true; plugins.sync(hostApi.getPlugins());
  });
  if (video.readyState >= 2) firstFrame();
  if (video.readyState >= 3) canPlay();
  if (video.error) mediaError();
  void monitor.prepare();
  if (video.dataset.session === '1') api.postMessage({ type: 'player-ready', session: mediaSession });
})();
