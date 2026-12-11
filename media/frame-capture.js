// Composite what the playback stage shows (video plus every visible overlay) into one canvas.
// Layers are read from the DOM, so plugin overlays and future stage canvases are included
// automatically, each drawn at its on-screen position and stacking order.

const MAX_SIDE = 8192;

function shown(element) {
  if (!element || element.hidden) return false;
  const style = getComputedStyle(element);
  return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0;
}

function zIndex(element) {
  const value = Number.parseInt(getComputedStyle(element).zIndex, 10);
  return Number.isFinite(value) ? value : 0;
}

// Native-resolution scale: keep the picture's own pixels instead of the on-screen size.
function captureScale(stage, layers, picture) {
  const box = stage.getBoundingClientRect();
  const ratio = element => {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 ? Math.max(element.width / rect.width, element.height / rect.height) : 0;
  };
  const native = picture ? ratio(picture) : Math.max(0, ...layers.map(ratio));
  // Never below screen resolution: small pictures and audio-only PowerMaps stay legible.
  const scale = Math.max(native, globalThis.devicePixelRatio || 1);
  return Math.min(scale, MAX_SIDE / Math.max(box.width, box.height, 1));
}

function drawCenterMarker(context, stage, scale) {
  const marker = stage.querySelector('#center-marker');
  if (!shown(marker)) return;
  const box = stage.getBoundingClientRect(), rect = marker.getBoundingClientRect();
  const x = (rect.left + rect.width / 2 - box.left) * scale, y = (rect.top + rect.height / 2 - box.top) * scale;
  const arm = rect.width * scale * 7 / 24, shadow = 2 * scale;
  context.save();
  context.lineCap = 'round';
  // Lucide "plus" (stroke 1.5 in a 24 px box) with the marker's dark drop shadow.
  for (const [color, width] of [['rgba(0,0,0,.85)', 1.5 * scale + shadow], ['#fff', 1.5 * scale]]) {
    context.strokeStyle = color; context.lineWidth = width;
    context.beginPath(); context.moveTo(x - arm, y); context.lineTo(x + arm, y);
    context.moveTo(x, y - arm); context.lineTo(x, y + arm); context.stroke();
  }
  const label = marker.querySelector('#center-angles');
  if (label?.textContent && shown(label)) {
    const style = getComputedStyle(label), labelRect = label.getBoundingClientRect();
    context.font = `${style.fontWeight} ${Number.parseFloat(style.fontSize) * scale}px ${style.fontFamily}`;
    context.textAlign = 'center'; context.textBaseline = 'middle';
    context.shadowColor = '#000'; context.shadowBlur = 2 * scale; context.shadowOffsetY = scale;
    context.fillStyle = style.color || '#fff';
    context.fillText(label.textContent, (labelRect.left + labelRect.width / 2 - box.left) * scale,
      (labelRect.top + labelRect.height / 2 - box.top) * scale);
  }
  context.restore();
}

/**
 * Returns a canvas with the stage as currently displayed.
 * In Perspective, `view.render()` is called first: the WebGL buffer is only readable in the
 * task that drew it, so the capture must stay synchronous.
 */
export function captureStage(stage, { view, spatial = false } = {}) {
  if (!spatial) return composite(stage);
  if (!view?.gpu) throw new Error('Perspective view is not ready.');
  // The on-screen buffer is only as large as the panel; render this one frame sharper.
  const restore = view.renderForCapture?.() ?? (view.render(), () => {});
  try { return composite(stage, view.gpu.domElement); }
  finally { restore(); }
}

function composite(stage, spatialCanvas) {
  const box = stage.getBoundingClientRect();
  if (!(box.width > 0 && box.height > 0)) throw new Error('The playback area is not visible.');
  let layers, picture;
  if (spatialCanvas) {
    picture = spatialCanvas; layers = [picture];
  } else {
    layers = [...stage.children].filter(element => element instanceof HTMLCanvasElement && element.width > 0 &&
      element.height > 0 && shown(element));
    picture = layers.find(element => element.id === 'projected') ?? layers.find(element => element.id === 'video');
  }
  if (!layers.length && !shown(stage.querySelector('#center-marker'))) throw new Error('Nothing is displayed yet.');
  // Stable sort: equal z-index keeps DOM order, as the browser stacks them.
  layers = layers.map((element, index) => ({ element, index, z: zIndex(element) }))
    .sort((a, b) => a.z - b.z || a.index - b.index).map(layer => layer.element);
  const scale = captureScale(stage, layers, picture);
  const output = document.createElement('canvas');
  output.width = Math.max(1, Math.round(box.width * scale));
  output.height = Math.max(1, Math.round(box.height * scale));
  const context = output.getContext('2d');
  context.fillStyle = getComputedStyle(stage).backgroundColor || '#000';
  context.fillRect(0, 0, output.width, output.height);
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  for (const element of layers) {
    const rect = element.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) continue;
    context.globalAlpha = Number(getComputedStyle(element).opacity) || 1;
    context.drawImage(element, (rect.left - box.left) * scale, (rect.top - box.top) * scale,
      rect.width * scale, rect.height * scale);
  }
  context.globalAlpha = 1;
  drawCenterMarker(context, stage, scale);
  return output;
}

export function canvasToPng(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) :
    reject(new Error('The image could not be encoded.')), 'image/png'));
}

/** Copies the displayed stage as PNG. Must be called from a user gesture (a click). */
export async function copyStageImage(stage, options, clipboard = navigator.clipboard) {
  if (!clipboard?.write || typeof ClipboardItem !== 'function') throw new Error('Image clipboard is not available here.');
  const canvas = captureStage(stage, options);
  // Pass the pending blob so the write starts inside the click's user activation.
  await clipboard.write([new ClipboardItem({ 'image/png': canvasToPng(canvas) })]);
  return { width: canvas.width, height: canvas.height };
}
