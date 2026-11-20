import { PowermapService } from './powermap/powermap-service.js';
import { colourizeMap } from './powermap/powermap-renderer.js';
import { loadWorklet } from './audio-worklet.js';
import { copyRouting, createRouting, validRouting } from '../media/channel-routing.js';
import { layoutsFor, isFoaLayout, effectiveMode, modesFor, surroundToStereo } from '../media/audio-layout.js';

async function loadScriptBlob(url, signal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Cannot load audio processor (${response.status}).`);
  return URL.createObjectURL(new Blob([await response.text()], { type: 'text/javascript' }));
}

export class FoaMonitor {
  constructor(video, onError, onMap = () => {}, { context, preloading = false } = {}) {
    this.video = video; this.onError = onError; this.onMap = onMap;
    this.mode = 'binaural'; this.volume = 1; this.muted = false;
    this.order = 'WYZX'; this.enabled = false; this.generation = 0;
    this.mapAlgorithm = 'music'; this.mapSources = 1;
    this.normalization = 'SN3D';
    this.sharedContext = context; this.preloading = preloading;
    this.ready = false; this.state = 'initializing'; this.channelCount = null;
    this.meterEnabled = false; this.meterEpoch = 0; this.meterData = null; this.meterStatus = 'off';
    this.events = new AbortController();
    for (const type of ['play', 'playing']) video.addEventListener(type, () => {
      if (type === 'playing') this.reset();
      if (type === 'play') this.resetMeter();
      void this.context?.resume().catch(error => this.report(error));
    }, { signal: this.events.signal });
    video.addEventListener('seeking', () => this.resetMeter(), { signal: this.events.signal });
    for (const type of ['pause', 'ended']) video.addEventListener(type, () => {
      void this.context?.suspend().catch(error => this.report(error));
    }, { signal: this.events.signal });
    this.applyGain();
  }
  report(error) { if (!this.disposed) this.onError(error); }
  // Effective channel layout: the user's choice when valid for this channel count, else the default.
  // Unknown counts (before the channel check) keep the FOA assumption of the FOA graph.
  get layout() {
    const options = layoutsFor(this.channelCount ?? this.video.channels);
    if (!options.length) return this.noAudio ? 'none' : 'foa';
    return options.includes(this.layoutChoice) ? this.layoutChoice : options[0];
  }
  getLayouts() { return layoutsFor(this.channelCount ?? this.video.channels); }
  get activeMode() { return effectiveMode(this.layout, this.mode); }
  setLayout(layout) {
    if (!this.getLayouts().includes(layout)) return false;
    if (this.layout === layout) { this.layoutChoice = layout; return true; }
    this.layoutChoice = layout; this.reset(); this.resetMeter(); this.applyGain();
    return true;
  }
  prepare() {
    if (this.initialized) return this.initialized;
    this.initialized = this.initialize().catch(error => {
      this.state = 'unavailable'; this.ready = false; this.applyGain(); this.report(error);
      if (this.video.attach) this.video.fail(error);
    });
    return this.initialized;
  }
  async initialize() {
    if (this.video.attach) {
      await this.video.metadata;
      if (this.disposed) return;
      if (this.video.channels === 0) {
        this.noAudio = true; this.channelCount = 0; this.ready = true; this.state = 'no-audio';
        return;
      }
    }
    this.context = this.sharedContext || new AudioContext();
    // The optional meter tap leaves all audible playback routes unchanged.
    this.meterInput = this.context.createGain();
    this.meterInput.channelCount = 2; this.meterInput.channelCountMode = 'explicit';
    if (this.meterEnabled) void this.prepareMeter();
    if (this.video.attach) {
      if (![4, 6].includes(this.video.channels)) {
        this.bypass = true; this.channelCount = this.video.channels;
        this.fallback = this.context.createGain(); this.fallback.connect(this.context.destination);
        this.fallback.connect(this.meterInput);
        this.applyGain();
        await this.video.attach(this.context, this.fallback);
        if (this.disposed) return;
        this.source = this.video.node;
        if (this.video.channels === 2) {
          // Stereo Mono: a one-channel node downmixes (L + R) / 2 and feeds both ears.
          this.downMono = this.monoNode(); this.source.connect(this.downMono);
          this.downMono.connect(this.context.destination); this.downMono.connect(this.meterInput);
        }
        this.ready = true; this.state = 'bypass'; this.applyGain();
        if (!this.preloading) {
          if (!this.video.paused) await this.context.resume(); else await this.context.suspend();
        }
        return;
      }
    }
    this.renderer = Omnitone.createFOARenderer(this.context, { channelMap: [0, 1, 2, 3] });
    const signal = this.events.signal;
    await Promise.all([this.renderer.initialize(), loadWorklet(this.context, this.video.dataset.worklet)]);
    if (this.disposed) return;
    this.capture = new AudioWorkletNode(this.context, 'foa-capture-processor', {
      numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [4, 2],
      channelCountMode: 'max', channelInterpretation: 'discrete',
      processorOptions: { frameSize: 1024 },
    });
    this.capture.port.onmessage = ({ data }) => this.frame(data);
    this.capture.addEventListener('processorerror', () => {
      this.ready = false; this.state = 'unavailable'; this.applyGain();
      const error = new Error('Audio processor failed.');
      this.report(error);
      if (this.video.attach) this.video.fail(error);
    }, { signal });
    this.capture.connect(this.renderer.input);
    this.output = this.context.createGain(); this.output.gain.value = 0;
    this.renderer.output.connect(this.output); this.output.connect(this.context.destination);
    this.fallback = this.context.createGain(); this.fallback.connect(this.context.destination);
    this.stereo = this.context.createGain(); this.stereo.gain.value = 0;
    this.stereo.connect(this.context.destination);
    this.headlocked = this.context.createGain(); this.headlocked.gain.value = 0;
    this.capture.connect(this.headlocked, 1);
    this.headlocked.connect(this.context.destination);
    // Mono: one-channel nodes downmix their input; connecting them to the stereo destination
    // feeds the same signal to both ears. FOA mono is the omni W at the stereo decode's centre level.
    this.mono = this.monoNode(); this.mono.connect(this.context.destination);
    this.headlockedMono = this.monoNode(); this.capture.connect(this.headlockedMono, 1);
    this.headlockedMono.connect(this.context.destination);
    for (const node of [this.output, this.fallback, this.stereo, this.headlocked, this.mono, this.headlockedMono]) node.connect(this.meterInput);
    const splitter = this.context.createChannelSplitter(4);
    const merger = this.context.createChannelMerger(2);
    this.capture.connect(splitter);
    // Existing monitor convention: L/R = .5W + .25X +/- .25Y (SN3D).
    for (const [channel, left, right] of [[0, .5, .5], [3, .25, .25], [1, .25, -.25]]) {
      for (const [side, scale] of [left, right].entries()) {
        const gain = this.context.createGain(); gain.gain.value = scale;
        splitter.connect(gain, channel); gain.connect(merger, 0, side);
      }
    }
    merger.connect(this.stereo);
    const omni = this.context.createGain(); omni.gain.value = .5;
    splitter.connect(omni, 0); omni.connect(this.mono);
    if (this.orientation) this.renderer.setRotationMatrixFromCamera(this.orientation);
    this.configure();
    // Only intercept native audio after every playback node is connected.
    if (this.video.attach) {
      await this.video.attach(this.context, this.capture);
      this.source = this.video.node;
      // Six channels can be reinterpreted as 5.1 at any time without rebuilding the graph.
      if (this.video.channels === 6) this.connectSurroundDownmix(this.source);
    } else {
      this.source = this.context.createMediaElementSource(this.video);
      this.source.connect(this.capture); this.source.connect(this.fallback);
    }
    this.state = 'checking-channels'; this.applyGain();
    if (!this.preloading) {
      if (!this.video.paused) await this.context.resume();
      else await this.context.suspend();
    }
    this.mapLoading = this.initializeMap().catch(error => this.report(error));
  }
  monoNode() {
    const node = this.context.createGain(); node.gain.value = 0;
    node.channelCount = 1; node.channelCountMode = 'explicit'; node.channelInterpretation = 'speakers';
    return node;
  }
  // 5.1 (SMPTE L R C LFE Ls Rs): ITU Lo/Ro stereo downmix, and mono as (Lo + Ro) / 2.
  connectSurroundDownmix(source) {
    const splitter = this.context.createChannelSplitter(6), merger = this.context.createChannelMerger(2);
    source.connect(splitter);
    for (const [channel, left, right] of surroundToStereo) {
      for (const [side, scale] of [left, right].entries()) {
        if (!scale) continue;
        const gain = this.context.createGain(); gain.gain.value = scale;
        splitter.connect(gain, channel); gain.connect(merger, 0, side);
      }
    }
    this.downStereo = this.context.createGain(); this.downStereo.gain.value = 0;
    merger.connect(this.downStereo); this.downStereo.connect(this.context.destination);
    this.downMono = this.monoNode(); merger.connect(this.downMono); this.downMono.connect(this.context.destination);
    for (const node of [this.downStereo, this.downMono]) node.connect(this.meterInput);
  }
  async initializeMap() {
    const url = await loadScriptBlob(this.video.dataset.worker, this.events.signal);
    try {
      if (this.disposed) return;
      const worker = new Worker(url);
      this.service = new PowermapService({ workerUrl: url, workerFactory: () => worker });
      worker.addEventListener('error', event => {
        this.service?.dispose(); this.service = undefined;
        this.report(new Error(event.message || 'PowerMap worker failed; media playback is unaffected.'));
      });
      this.service.register({ sessionId: 'preview' });
    } finally { URL.revokeObjectURL(url); }
  }
  configure() {
    this.capture?.port.postMessage({ type: 'configure', enabled: true,
      normalization: this.normalization,
      channelMap: this.order === 'WXYZ' ? [0, 2, 3, 1] : [0, 1, 2, 3],
      intervalFrames: Math.round((this.context?.sampleRate || 48000) * .14), epoch: this.generation });
  }
  reset() {
    this.generation++;
    this.capture?.port.postMessage({ type: 'reset', epoch: this.generation });
    this.service?.reset('preview');
  }
  setOrder(order) {
    if (!['WYZX', 'WXYZ'].includes(order)) return;
    if (this.order !== order) this.resetMeter();
    this.order = order; this.reset(); this.configure();
  }
  setEnabled(enabled) { this.enabled = Boolean(enabled); this.reset(); }
  setPowermap(algorithm, numSources) {
    if (!['music', 'pwd'].includes(algorithm) || ![1, 2].includes(numSources)) return;
    if (this.mapAlgorithm === algorithm && this.mapSources === numSources) return;
    this.mapAlgorithm = algorithm; this.mapSources = numSources; this.reset();
  }
  setNormalization(normalization) {
    if (!['SN3D', 'N3D'].includes(normalization) || normalization === this.normalization) return;
    this.normalization = normalization; this.reset(); this.configure(); this.resetMeter();
  }
  async frame(data) {
    if (this.bypass || this.noAudio) return;
    if (this.disposed || data.epoch !== this.generation || this.video.paused || this.video.readyState < 2) return;
    if (data.type === 'error') {
      this.channelCount = data.channelCount; this.ready = false; this.state = 'unsupported-channels';
      this.applyGain();
      // A media source can expose default silent channels when its audio codec is unsupported.
      const missingAac = /\.mp4(?:[?#]|$)/i.test(this.video.currentSrc || this.video.src || '') &&
        this.video.canPlayType?.('audio/mp4; codecs="mp4a.40.2"') === '';
      const hint = missingAac ? ' This browser does not support AAC; the MP4 audio track may be unavailable.' :
        ' Check source channels and browser codec support.';
      this.report(new Error(`Web Audio exposes ${data.channelCount} channels; 4 (FOA) or 6 (FOA+HL) are required. PowerMap and binaural audio disabled.${hint}`));
      return;
    }
    if (data.type !== 'frame') return;
    this.channelCount = data.channelCount ?? 4; this.ready = true; this.state = 'ready'; this.applyGain();
    if (!this.enabled || !isFoaLayout(this.layout) || !this.service || this.video.paused || this.video.seeking) return;
    const generation = this.generation;
    const time = this.video.currentTime;
    const started = performance.now();
    try {
      const result = await this.service.requestMap('preview', time, {
        channels: data.channels, sampleRate: this.context.sampleRate,
        algorithm: this.mapAlgorithm, numSources: this.mapSources, mapAverage: .666,
      });
      if (!result || this.disposed || generation !== this.generation || !this.enabled) return;
      this.onMap({ generation, time, rgba: colourizeMap(result.map), computeMs: performance.now() - started });
    } catch (error) { this.report(error); }
  }
  setOrientation(matrix) {
    this.orientation = matrix;
    if (this.source) this.renderer?.setRotationMatrixFromCamera(matrix);
  }
  setMode(mode) {
    if (!['stereo', 'binaural', 'mono'].includes(mode)) return;
    if (this.mode !== mode) this.resetMeter();
    this.mode = mode; this.applyGain();
  }
  getChannelRouting() {
    const channels = this.video.channels || 0;
    if (!validRouting(this.routing, channels)) this.routing = createRouting(channels);
    return copyRouting(this.routing);
  }
  setChannelRouting(routing) {
    if (!validRouting(routing, this.video.channels || 0)) return false;
    this.routing = copyRouting(routing);
    this.video.setChannelRouting?.(this.routing);
    this.reset(); this.resetMeter();
    return true;
  }
  setVolume(value) { this.volume = Math.max(0, Math.min(1, value)); this.applyGain(); }
  setMuted(value, ramp = 0) { this.muted = Boolean(value); this.applyGain(ramp); }
  prepareMeter() {
    if (!this.context || this.disposed) return;
    return this.meterLoading ||= (async () => {
      this.meterStatus = 'loading';
      await loadWorklet(this.context, new URL('level-meter-processor.js', this.video.dataset.worklet).href);
      if (this.disposed) return;
      this.meterNode = new AudioWorkletNode(this.context, 'level-meter-processor', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers',
      });
      this.meterNode.port.onmessage = ({ data }) => {
        if (!this.disposed && this.meterEnabled && data.epoch === this.meterEpoch) this.meterData = data.data;
      };
      this.meterNode.onprocessorerror = () => { this.meterStatus = 'unavailable'; this.meterData = null; };
      this.meterInput.connect(this.meterNode);
      // The worklet emits silence, ensuring it is pulled without doubling the audio.
      this.meterNode.connect(this.context.destination);
      this.meterStatus = 'ready'; this.resetMeter();
    })().catch(() => { if (!this.disposed) { this.meterStatus = 'unavailable'; this.meterData = null; } });
  }
  resetMeter() {
    this.meterData = null; this.meterEpoch++;
    this.meterNode?.port.postMessage({ type: 'configure', enabled: this.meterEnabled, epoch: this.meterEpoch });
  }
  setMeterEnabled(enabled) {
    if (this.meterEnabled === Boolean(enabled)) return;
    this.meterEnabled = Boolean(enabled); this.resetMeter();
    if (this.meterEnabled) void this.prepareMeter();
  }
  getMeterState() {
    return { status: this.meterStatus, data: this.meterData, active: this.context?.state === 'running' &&
      !this.disposed && !this.video.paused && !this.video.seeking && !this.video.error };
  }
  applyGain(ramp = 0) {
    const volume = this.muted ? 0 : this.volume;
    this.video.volume = this.source ? 1 : volume;
    const layout = this.layout, mode = this.activeMode, foa = this.ready && isFoaLayout(layout);
    // Bypass graphs play the source directly unless a downmix replaces it; the FOA graph's
    // fallback only carries native media before the channel check.
    const direct = this.bypass ? !(layout === 'stereo' && mode === 'mono') : !this.ready;
    for (const [node, value] of [[this.fallback, direct ? volume : 0],
      [this.output, foa && mode === 'binaural' ? volume : 0],
      [this.stereo, foa && mode === 'stereo' ? volume : 0],
      [this.mono, foa && mode === 'mono' ? volume : 0],
      [this.headlocked, foa && layout === 'foa-hl' && mode !== 'mono' ? volume : 0],
      [this.headlockedMono, foa && layout === 'foa-hl' && mode === 'mono' ? volume : 0],
      [this.downStereo, this.ready && layout === '5.1' && mode === 'stereo' ? volume : 0],
      [this.downMono, this.ready && ['5.1', 'stereo'].includes(layout) && mode === 'mono' ? volume : 0]]) {
      if (!node) continue;
      if (ramp && node.gain.linearRampToValueAtTime) {
        const now = this.context.currentTime;
        node.gain.cancelScheduledValues(now);
        node.gain.setValueAtTime(node.gain.value, now);
        node.gain.linearRampToValueAtTime(value, now + ramp);
      } else node.gain.value = value;
    }
  }
  async resume() { await this.prepare(); await this.context?.resume(); }
  dispose({ preserveVideo = false, preserveContext = false } = {}) {
    if (this.disposed) return;
    this.disposed = true; this.events.abort(); this.service?.dispose();
    if (!preserveVideo) this.video.dispose?.();
    if (this.capture) this.capture.port.onmessage = null;
    if (this.meterNode) this.meterNode.port.onmessage = null;
    for (const key of ['source', 'capture', 'output', 'fallback', 'stereo', 'mono', 'headlocked', 'headlockedMono', 'downStereo', 'downMono', 'meterInput', 'meterNode']) this[key]?.disconnect?.();
    this.renderer?.output.disconnect();
    if (!preserveContext) void this.context?.close();
  }
  getState() {
    return { mode: this.noAudio ? 'none' : this.activeMode, layout: this.noAudio ? 'none' : this.layout, layouts: this.getLayouts(), modes: modesFor(this.layout), ready: this.ready, state: this.state, channels: this.channelCount,
      normalization: this.normalization, routing: this.getChannelRouting(),
      sampleRate: this.context?.sampleRate, time: this.video.currentTime, generation: this.generation,
      clock: this.noAudio ? 'video' : this.video.attach ? 'consumed-pcm' : 'native-media', contextState: this.context?.state };
  }
}
if (typeof window !== 'undefined') window.FoaMonitor = FoaMonitor;
