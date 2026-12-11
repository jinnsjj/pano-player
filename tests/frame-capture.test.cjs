const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildSync } = require('esbuild');

const source = buildSync({ entryPoints: [require.resolve('../media/frame-capture.js')], bundle: true, write: false,
  format: 'cjs' }).outputFiles[0].text;

function load({ clipboard } = {}) {
  class HTMLCanvasElement {}
  const outputs = [];
  class Output {
    constructor() { this.calls = []; outputs.push(this); }
    getContext() {
      const calls = this.calls, context = { calls };
      for (const name of ['fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke', 'fillText', 'save', 'restore']) {
        context[name] = (...args) => calls.push({ name, args, alpha: context.globalAlpha });
      }
      context.drawImage = (image, ...args) => calls.push({ name: 'drawImage', id: image.id, args, alpha: context.globalAlpha });
      return context;
    }
    toBlob(callback, type) { this.type = type; callback({ type, size: 1 }); }
  }
  const items = [];
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, HTMLCanvasElement,
    document: { createElement: () => new Output() },
    getComputedStyle: element => ({ display: element.style?.display ?? 'block', visibility: 'visible',
      opacity: element.style?.opacity ?? '1', zIndex: element.style?.zIndex ?? 'auto', backgroundColor: 'rgb(9, 10, 11)',
      fontWeight: '400', fontSize: '11px', fontFamily: 'sans-serif', color: '#fff' }),
    ClipboardItem: class { constructor(data) { this.data = data; items.push(this); } },
    navigator: { clipboard }, devicePixelRatio: 1, Number, Math, Promise, Error });
  const canvas = (id, width, height, rect, extra = {}) => Object.assign(new HTMLCanvasElement(), {
    id, width, height, hidden: false, style: {}, getBoundingClientRect: () => rect, ...extra });
  return { ...module.exports, canvas, outputs, items };
}

const stageOf = (children, rect = { left: 10, top: 20, width: 800, height: 400 }, marker = { hidden: true }) => ({
  children, getBoundingClientRect: () => rect, querySelector: selector => selector === '#center-marker' ? marker : null });

test('panorama capture stacks visible stage canvases by z-index at native video resolution', () => {
  const m = load();
  const full = { left: 10, top: 20, width: 800, height: 400 };
  const stage = stageOf([
    m.canvas('video', 4096, 4096, { left: 210, top: 20, width: 400, height: 400 }),
    m.canvas('projected', 2048, 1024, full, { hidden: true }),
    m.canvas('plugin-early', 2048, 1024, full, { style: { zIndex: '2' } }),
    m.canvas('overlay', 140, 70, full),
    m.canvas('none', 2048, 1024, full, { style: { display: 'none' } }),
    m.canvas('direction-grid', 2048, 1024, full, { style: { opacity: '0.5' } }),
    { id: 'spatial', hidden: true, style: {} },
  ]);
  const output = m.captureStage(stage);
  // 180° video keeps its 4096 native pixels inside a 2:1 stage.
  assert.equal(output.width, 8192); assert.equal(output.height, 4096);
  assert.deepEqual(output.calls[0].args, [0, 0, 8192, 4096]);
  const draws = output.calls.filter(call => call.name === 'drawImage');
  assert.deepEqual(draws.map(call => call.id), ['video', 'overlay', 'direction-grid', 'plugin-early']);
  assert.deepEqual(draws[0].args.map(Math.round), [2048, 0, 4096, 4096]);
  assert.deepEqual(draws[1].args.map(Math.round), [0, 0, 8192, 4096]);
  assert.equal(draws[2].alpha, .5);
});

test('capture size is capped and audio-only stages still export their overlays', () => {
  const m = load();
  const full = { left: 0, top: 0, width: 1000, height: 500 };
  const big = m.captureStage(stageOf([m.canvas('video', 32768, 16384, full)], full));
  assert.equal(big.width, 8192); assert.equal(big.height, 4096);
  const audio = m.captureStage(stageOf([m.canvas('video', 2048, 1024, full, { hidden: true }), m.canvas('overlay', 140, 70, full)], full));
  assert.equal(audio.width, 1000);
  assert.deepEqual(audio.calls.filter(call => call.name === 'drawImage').map(call => call.id), ['overlay']);
  assert.throws(() => m.captureStage(stageOf([], { left: 0, top: 0, width: 0, height: 0 })), /not visible/);
  assert.throws(() => m.captureStage(stageOf([], full)), /Nothing is displayed/);
});

test('perspective capture renders a sharper frame, reads it in the same task and restores the screen', () => {
  const m = load(), events = [];
  const rect = { left: 0, top: 0, width: 600, height: 450 };
  const gpu = { domElement: m.canvas('perspective', 2048, 1536, rect) };
  const view = { gpu, renderForCapture() { events.push('sharp'); return () => events.push('restore'); } };
  const marker = { hidden: false, style: {}, getBoundingClientRect: () => ({ left: 288, top: 213, width: 24, height: 24 }),
    querySelector: () => ({ textContent: 'Az 10° · El 5°', hidden: false, style: {},
      getBoundingClientRect: () => ({ left: 260, top: 241, width: 80, height: 16 }) }) };
  const stage = stageOf([m.canvas('video', 4096, 4096, rect)], rect, marker);
  const output = m.captureStage(stage, { view, spatial: true });
  events.push('done');
  assert.deepEqual(events, ['sharp', 'restore', 'done']);
  assert.equal(output.width, 2048); assert.equal(output.height, 1536);
  assert.deepEqual(output.calls.filter(call => call.name === 'drawImage').map(call => call.id), ['perspective']);
  assert.ok(output.calls.some(call => call.name === 'stroke'), 'Center marker is drawn');
  assert.equal(output.calls.find(call => call.name === 'fillText').args[0], 'Az 10° · El 5°');
  assert.throws(() => m.captureStage(stage, { spatial: true }), /Perspective view is not ready/);
});

test('copy writes one PNG clipboard item and reports the exported size', async () => {
  const writes = [];
  const m = load({ clipboard: { write: async items => { writes.push(items); } } });
  const full = { left: 0, top: 0, width: 400, height: 200 };
  const size = await m.copyStageImage(stageOf([m.canvas('video', 2048, 1024, full)], full));
  assert.deepEqual({ ...size }, { width: 2048, height: 1024 });
  assert.equal(writes.length, 1); assert.deepEqual(Object.keys(writes[0][0].data), ['image/png']);
  assert.equal((await writes[0][0].data['image/png']).type, 'image/png');
  const none = load({ clipboard: undefined });
  await assert.rejects(none.copyStageImage(stageOf([none.canvas('video', 2, 2, full)], full)), /clipboard is not available/);
});
