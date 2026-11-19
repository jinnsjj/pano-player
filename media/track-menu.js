import { attachOverlayDisclosure } from './overlay-controls.js';

// A disclosure list mirroring the hidden #audio-track select: one row per source track.
// The select stays the single source of truth; rows set its value and fire 'change'.
export function attachTrackMenu({ select, toggle, current, list }) {
  if (typeof list?.replaceChildren !== 'function') return { sync() {} };
  attachOverlayDisclosure(toggle, list);
  list.addEventListener?.('click', event => {
    const row = event.target.closest?.('[data-value]');
    if (!row || row.disabled || select.disabled || row.dataset.value === select.value) return;
    select.value = row.dataset.value;
    select.dispatchEvent(new Event('change'));
    sync();
  });
  function sync() {
    const options = [...(select.options || [])];
    const selected = options.find(option => option.value === select.value);
    if (current) current.textContent = selected?.textContent ?? '';
    toggle.title = selected?.textContent ? 'Audio track: ' + selected.textContent : 'Audio track';
    toggle.disabled = Boolean(select.disabled);
    list.replaceChildren(...options.map(option => {
      const row = document.createElement('button');
      row.type = 'button'; row.className = 'track-option'; row.dataset.value = option.value;
      row.textContent = option.textContent; row.title = option.title || option.textContent;
      row.disabled = Boolean(option.disabled || select.disabled);
      row.setAttribute?.('aria-pressed', String(option.value === select.value));
      return row;
    }));
  }
  select.addEventListener?.('change', sync);
  sync();
  return { sync };
}
