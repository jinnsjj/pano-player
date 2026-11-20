const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const module_ = { exports: {} };
vm.runInNewContext(buildSync({ entryPoints: [require.resolve('../media/audio-layout.js')], bundle: true, write: false, format: 'cjs' })
  .outputFiles[0].text, { module: module_, exports: module_.exports, Math });
const api = module_.exports;
// Copy arrays out of the VM realm so deepEqual compares plain values.
const plain = value => JSON.parse(JSON.stringify(value));
const layoutsFor = n => plain(api.layoutsFor(n)), modesFor = l => plain(api.modesFor(l)), surroundToStereo = plain(api.surroundToStereo);
const { defaultLayout, effectiveMode, isFoaLayout } = api;

test('layouts are derived from the channel count; six channels default to FOA+HL with 5.1 optional', () => {
  assert.deepEqual(layoutsFor(1), ['mono']); assert.deepEqual(layoutsFor(2), ['stereo']);
  assert.deepEqual(layoutsFor(4), ['foa']); assert.deepEqual(layoutsFor(6), ['foa-hl', '5.1']);
  for (const channels of [3, 5, 8, 16]) assert.deepEqual(layoutsFor(channels), ['bypass']);
  assert.deepEqual(layoutsFor(0), []); assert.equal(defaultLayout(6), 'foa-hl');
  assert.ok(isFoaLayout('foa') && isFoaLayout('foa-hl') && !isFoaLayout('5.1'));
});
test('monitor modes follow the layout and unsupported preferences fall back without being lost', () => {
  assert.deepEqual(modesFor('foa-hl'), ['binaural', 'stereo', 'mono']);
  assert.deepEqual(modesFor('5.1'), ['stereo', 'mono']); assert.deepEqual(modesFor('stereo'), ['stereo', 'mono']);
  assert.deepEqual(modesFor('mono'), ['mono']); assert.deepEqual(modesFor('bypass'), []);
  assert.equal(effectiveMode('5.1', 'binaural'), 'stereo'); assert.equal(effectiveMode('5.1', 'mono'), 'mono');
  assert.equal(effectiveMode('mono', 'binaural'), 'mono'); assert.equal(effectiveMode('bypass', 'stereo'), 'bypass');
  assert.equal(effectiveMode('foa', 'mono'), 'mono');
});
test('the 5.1 stereo downmix uses ITU-R BS.775 Lo/Ro coefficients and omits LFE', () => {
  const left = [0, 0, 0, 0, 0, 0], right = [0, 0, 0, 0, 0, 0];
  for (const [channel, l, r] of surroundToStereo) { left[channel] += l; right[channel] += r; }
  const c = Math.SQRT1_2;
  assert.deepEqual(left, [1, 0, c, 0, c, 0]); assert.deepEqual(right, [0, 1, c, 0, 0, c]);
});
