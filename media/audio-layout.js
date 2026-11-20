// Channel layout rules shared by the monitor (audio graph) and the player (controls).
// Layout ids: 'mono', 'stereo', 'foa', 'foa-hl', '5.1' (SMPTE order L R C LFE Ls Rs), 'bypass'.
export const layoutLabels = { mono: 'Mono', stereo: 'Stereo', foa: 'FOA', 'foa-hl': 'FOA+HL', '5.1': '5.1', bypass: 'Bypass' };
export const foaLayouts = ['foa', 'foa-hl'];

// The first entry is the default: six channels remain FOA+HL unless 5.1 is chosen.
export function layoutsFor(channels) {
  return { 1: ['mono'], 2: ['stereo'], 4: ['foa'], 6: ['foa-hl', '5.1'] }[channels] ?? (channels > 0 ? ['bypass'] : []);
}
export const defaultLayout = channels => layoutsFor(channels)[0] ?? 'bypass';
export const isFoaLayout = layout => foaLayouts.includes(layout);

// Monitor modes each layout can render. Bypass plays the source unchanged.
export function modesFor(layout) {
  return isFoaLayout(layout) ? ['binaural', 'stereo', 'mono'] : layout === '5.1' || layout === 'stereo' ? ['stereo', 'mono']
    : layout === 'mono' ? ['mono'] : [];
}
// The saved preference is kept; a layout that cannot render it falls back without overwriting it.
export function effectiveMode(layout, preferred) {
  const modes = modesFor(layout);
  if (!modes.length) return 'bypass';
  return modes.includes(preferred) ? preferred : modes.includes('stereo') ? 'stereo' : modes[0];
}

// ITU-R BS.775 Lo/Ro downmix from 5.1 (LFE omitted): [channel, left gain, right gain].
export const surroundToStereo = [[0, 1, 0], [1, 0, 1], [2, Math.SQRT1_2, Math.SQRT1_2], [4, Math.SQRT1_2, 0], [5, 0, Math.SQRT1_2]];
