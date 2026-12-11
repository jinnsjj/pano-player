'use strict';
const escape = value => String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const { defaults, normalize } = require('./preferences.cjs');
// Shown beside the product name; the extension and the web build pass package.json's version.
const brandVersion = version => version ? `<span class="brand-version" title="PanoPlayer version ${escape(version)}">v${escape(version)}</span>` : '';
function meterColumn(id, label, title, clips = false) {
  return `<div class="meter-column"><output id="${id}-max" class="meter-maximum" aria-label="${title} maximum">--</output>
    <div id="${id}" class="loudness-track" role="meter" aria-label="${title}" aria-valuemin="-72" aria-valuemax="0" aria-valuenow="-72" aria-valuetext="No measurement"><span class="loudness-fill"></span><span id="${id}-hold" class="meter-hold" hidden></span></div>
    <output id="${id}-value" aria-live="off">--</output><span class="meter-caption" title="${title}">${label}</span>
    ${clips ? `<output id="${id}-clips" class="meter-clips" aria-label="${title} clipped samples" title="Clipped samples">0</output>` : '<span></span>'}</div>`;
}
function meterGroup(title, unit, kind, columns) {
  return `<section class="meter-group ${kind}" aria-label="${title}"><h3 title="${title} (${unit})">${title}<span>${unit}</span></h3><div class="meter-columns">
    <div class="meter-axis" aria-hidden="true">${[0, -12, -24, -48, -72].map(db => `<span data-db="${db}">${db}</span>`).join('')}</div>${columns}</div></section>`;
}
function renderHtml({ title, cspSource, script, style, icons, logo, omnitone, monitor, view, nonce, source, worker, worklet, decoder, pcm, stream, hostMedia = false, mediaSession = false, preferences, bootstrap, extraStyle, plugins = [], version }) {
  return `<!doctype html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src ${cspSource} data:; media-src ${cspSource}; connect-src ${cspSource}; worker-src blob:; style-src ${cspSource} blob:; script-src ${cspSource} blob: 'wasm-unsafe-eval'${nonce ? ` 'nonce-${nonce}'` : ''};">
<link rel="stylesheet" href="${escape(style)}">${extraStyle ? `<link rel="stylesheet" href="${escape(extraStyle)}">` : ''}<title>${escape(title)} - PanoPlayer</title></head>
<body id="player">
<header>
  <div class="brand"><img src="${escape(logo || '')}" width="32" height="32" alt="" aria-hidden="true"><strong>PanoPlayer${brandVersion(version)}</strong></div>
</header>
<main id="player-layout">
  <div class="viewport" id="playback-viewport">
    <div class="viewport-main"><div id="stage">
      <canvas id="video" data-title="${escape(title)}" data-defaults="${escape(JSON.stringify(defaults))}" data-preferences="${escape(JSON.stringify(normalize(preferences)))}" data-plugins="${escape(JSON.stringify(plugins))}" data-host="${hostMedia ? '1' : '0'}" data-session="${mediaSession ? '1' : '0'}" data-source="${escape(source || '')}" data-decoder="${escape(decoder || '')}" data-pcm="${escape(pcm || '')}" data-worker="${escape(worker || '')}" data-worklet="${escape(worklet || '')}" data-view="${escape(view || '')}" aria-label="Panorama video"></canvas>
      <canvas id="projected" aria-label="Single-eye panorama" hidden></canvas>
      <canvas id="overlay" width="140" height="70" aria-label="FOA direction heatmap"></canvas>
      <div id="audio-poster" hidden><i data-lucide="audio-lines" aria-hidden="true"></i><span id="audio-format"></span></div>
      <canvas id="direction-grid" width="2048" height="1024" aria-label="Direction grid: front 0 degrees, left positive, right negative azimuth" hidden></canvas>
      <div id="spatial" tabindex="0" role="region" aria-label="Perspective view; drag or use arrow keys to look, plus and minus to zoom, Home to reset" hidden></div>
      <div id="center-marker" role="group" aria-label="View center" hidden><i data-lucide="plus" aria-hidden="true"></i><output id="center-angles" aria-label="Center azimuth and elevation" aria-live="off"></output></div>
      <div id="empty"><i data-lucide="film" aria-hidden="true"></i><span id="status" role="status">Loading media</span><button id="retry" hidden>Retry</button></div>
    </div></div>
    <aside id="plugin-sidebar" aria-label="Playback annotations" tabindex="0"></aside>
  </div>
  <div id="viewport-resize" role="separator" aria-orientation="horizontal" aria-label="Playback area height" aria-controls="stage" title="Resize playback area" tabindex="0"></div>
  <div id="transport" role="group" aria-label="Playback controls">
    <button id="play" title="Play" aria-label="Play" disabled><i data-lucide="play" aria-hidden="true"></i></button>
    <div id="clock"><output id="time" aria-live="off">0:00 / 0:00</output><output id="loop-time" aria-label="Loop range" aria-live="off"></output></div>
    <div id="timeline">
      <div id="seek-track">
        <canvas id="seek-envelope" aria-hidden="true"></canvas>
        <div id="loop-selection" aria-hidden="true" hidden></div>
        <input id="seek" type="range" min="0" max="1" step="0.01" value="0" aria-label="Playback position" title="Click to seek; drag to select a loop; drag the playhead to scrub; Shift-drag to select from the playhead" disabled>
        <div id="loop-start" class="loop-handle" role="slider" tabindex="0" aria-label="Loop start" aria-orientation="horizontal" hidden></div>
        <div id="loop-end" class="loop-handle" role="slider" tabindex="0" aria-label="Loop end" aria-orientation="horizontal" hidden></div>
      </div>
    </div>
    <button id="loop-toggle" title="Loop entire media" aria-label="Loop entire media" aria-pressed="false" disabled><i data-lucide="repeat-2" aria-hidden="true"></i></button>
    <button id="copy-time" title="Copy path and time" aria-label="Copy path and time" disabled${hostMedia && /\.(mp4|webm|mov|mkv)$/i.test(title) ? '' : ' hidden'}><i data-lucide="copy" aria-hidden="true"></i></button>
    <button id="copy-frame" title="Copy displayed image with overlays" aria-label="Copy displayed image with overlays" disabled><i data-lucide="camera" aria-hidden="true"></i></button>
    <div class="volume-controls"><button id="mute" title="Mute" aria-label="Mute" disabled><i data-lucide="volume-2" aria-hidden="true"></i></button><input id="volume" type="range" min="0" max="1" step="0.01" value="1" aria-label="Volume"><output id="volume-value" aria-hidden="true">100%</output></div>
    <div id="view-options">
        <div role="tablist" aria-label="View mode">
          <button id="view-flat" role="tab" title="Panorama" aria-label="Panorama" aria-selected="true" aria-controls="stage"><i data-lucide="rectangle-horizontal" aria-hidden="true"></i></button>
          <button id="view-spatial" role="tab" title="Perspective" aria-label="Perspective" aria-selected="false" aria-controls="stage" tabindex="-1"><i data-lucide="view" aria-hidden="true"></i></button>
        </div>
        <button id="reset-view" title="Reset view" aria-label="Reset view" disabled><i data-lucide="rotate-ccw" aria-hidden="true"></i></button>
    </div>
  </div>
  <div id="settings-scroll" role="region" aria-label="Settings and media information" tabindex="0">
  <div id="options" role="group" aria-label="Media settings">
    <div id="projection-options" class="settings-section" role="group" aria-labelledby="projection-heading">
      <h2 id="projection-heading"><i data-lucide="globe" aria-hidden="true"></i>Projection</h2><div class="settings-row">
      <select id="projection" aria-label="Video projection"><option value="auto">Auto</option><option value="360">360° ERP</option><option value="180">180° ERP</option><option value="eac">EAC (3×2)</option></select>
      <label>Layout <select id="layout" aria-label="Stereo layout"><option value="mono">Mono</option><option value="sbs">Stereo SBS · Left</option><option value="tb">Stereo TB · Top</option></select></label>
      <label>Rotation <select id="rotation" aria-label="Video rotation" title="Clockwise source rotation before stereo cropping and projection"><option value="0">0°</option><option value="90">90°</option><option value="180">180°</option><option value="270">270°</option></select></label>
      <label>Aspect <select id="perspectiveRatio" aria-label="Perspective aspect ratio" disabled><option value="4:3">4:3</option><option value="16:9">16:9</option></select></label>
      <button id="reset-settings" title="Restore default settings" aria-label="Restore default settings"><i data-lucide="list-restart" aria-hidden="true"></i></button>
    </div></div>
    <div id="overlay-options" class="settings-section" role="group" aria-labelledby="overlay-heading">
      <h2 id="overlay-heading"><i data-lucide="layers" aria-hidden="true"></i>Overlay</h2><div class="settings-row">
      <div class="overlay-control" role="group" aria-label="Grid overlay">
        <label class="toggle"><input id="grid" type="checkbox"><span>Grid</span></label>
        <button id="grid-settings" class="overlay-module-toggle overlay-arrow" title="Grid settings" aria-label="Grid settings" aria-controls="grid-menu" aria-expanded="false"><i data-lucide="chevron-down" aria-hidden="true"></i></button>
      </div>
      <span class="overlay-module-host" data-overlay-modules></span>
      <label class="toggle"><input id="meter" type="checkbox" aria-controls="meter-overlay"><span>Meters</span></label>
      <label class="toggle"><input id="center" type="checkbox" aria-controls="center-marker"><span>Center</span></label>
      <label class="toggle" title="PanoView in Perspective"><input id="overview" type="checkbox" aria-controls="overview-overlay"><span>PanoView</span></label>
    </div>
      <div id="grid-menu" class="overlay-module-body overlay-menu" data-title="Grid" role="group" aria-labelledby="grid-settings" hidden>
        <label class="overlay-opacity">Opacity<output id="gridOpacity-value" aria-hidden="true">100%</output><input id="gridOpacity" type="range" min="0" max="1" step="0.01" value="1" aria-label="Grid opacity"></label>
      </div>
    </div>
    <div id="plugin-panels"></div>
    <output id="plugin-status" role="status" hidden></output>
    <div id="audio-options" class="settings-section" role="group" aria-labelledby="audio-heading">
      <h2 id="audio-heading"><i data-lucide="audio-lines" aria-hidden="true"></i>Audio</h2><div class="settings-row">
      <div id="audio-track-control"><button id="audio-track-toggle" class="track-toggle" aria-controls="audio-track-list" aria-expanded="false" disabled><span class="track-toggle-label">Track</span><span id="audio-track-current"></span><i data-lucide="chevron-down" aria-hidden="true"></i></button><select id="audio-track" class="visually-hidden" aria-label="Audio source and track" tabindex="-1" aria-hidden="true" disabled></select></div>
      <button id="audio-open" title="Open external audio" aria-label="Open external audio" disabled><i data-lucide="folder-open" aria-hidden="true"></i></button>
      <input id="audio-file" type="file" accept=".mp4,.webm,.wav,.flac,.mov,.mkv" hidden>
      <button id="monitor-settings" class="overlay-module-toggle" title="Monitoring: layout, mode, FOA input and PowerMap" aria-controls="monitor-menu" aria-expanded="false" disabled>Monitor <span id="monitor-summary"></span><i data-lucide="chevron-down" aria-hidden="true"></i></button>
    </div><div id="audio-track-list" class="overlay-module-body track-list" role="group" aria-label="Audio tracks" hidden></div>
      <div id="monitor-menu" class="overlay-module-body monitor-menu" role="group" aria-labelledby="monitor-settings" hidden>
        <div class="overlay-menu" data-title="Output" role="group" aria-label="Monitor output">
          <label id="channel-layout-control">Layout <select id="channel-layout" aria-label="Channel layout" title="How the source channels are interpreted"></select></label>
          <label>Mode <select id="listening" aria-label="Listening mode"><option value="binaural" title="Head-tracked binaural rendering of the FOA scene">Binaural</option><option value="stereo" title="Fixed front-facing stereo decode">Stereo</option><option value="mono" title="Omnidirectional mono downmix (W), identical in both ears">Mono</option><option id="bypass-option" value="bypass" hidden>Bypass</option><option id="no-audio-option" value="none" hidden>No audio</option></select></label>
        </div>
        <div class="overlay-menu" data-title="Routing" role="group" aria-label="Channel routing">
          <button id="mapper-open" aria-label="Channel mapper" aria-controls="mapper-panel" aria-expanded="false" title="Channel mapper" disabled><i data-lucide="grid-2x2" aria-hidden="true"></i>Mapper <span id="mapper-summary">Direct</span></button>
        </div>
        <section id="mapper-panel" aria-labelledby="mapper-heading" hidden>
          <div class="mapper-toolbar"><h2 id="mapper-heading">Channel Mapper</h2><span id="mapper-format"></span><span class="mapper-position">Pre-render</span>
            <label class="toggle"><input id="mapper-enabled" type="checkbox" checked><span>Enabled</span></label>
            <label>Preset <select id="mapper-preset" aria-label="Channel mapping preset"><option value="identity">Direct</option><option id="mapper-foa" value="foa">FOA Solo</option><option id="mapper-hl" value="hl">HL Solo</option><option value="clear">Silent</option><option value="custom" disabled>Custom</option></select></label>
            <button id="mapper-reset" aria-label="Reset channel mapping" title="Reset channel mapping"><i data-lucide="rotate-ccw" aria-hidden="true"></i></button>
            <button id="mapper-clear" aria-label="Clear channel mapping" title="Clear channel mapping"><i data-lucide="eraser" aria-hidden="true"></i></button>
            <button id="mapper-close" aria-label="Close channel mapper" title="Close channel mapper"><i data-lucide="x" aria-hidden="true"></i></button>
          </div>
          <div class="mapper-table-wrap" tabindex="0" role="region" aria-label="Channel routing matrix"><table id="mapper-matrix" aria-label="Channel routing, output rows and input columns"></table></div>
          <output id="mapper-warning" role="status" hidden>Summed inputs may clip.</output>
        </section>
        <div class="overlay-menu" data-title="FOA input" role="group" aria-label="FOA input format">
          <label>Channel order <select id="order" aria-label="FOA channel order"><option>WYZX</option><option>WXYZ</option></select></label>
          <label>Normalization <select id="normalization" aria-label="FOA input normalization"><option>SN3D</option><option>N3D</option></select></label>
        </div>
        <div id="powermap-menu" class="overlay-menu" data-title="PowerMap" role="group" aria-label="PowerMap">
          <label class="toggle" title="Show the PowerMap direction overlay on the video"><input id="enabled" type="checkbox"><span>Show</span></label>
          <label>Algorithm<select id="mapAlgorithm" aria-label="PowerMap algorithm"><option value="music">MUSIC</option><option value="pwd">PWD</option></select></label>
          <label>Sources<select id="mapSources" aria-label="MUSIC sources"><option value="1">1</option><option value="2">2</option></select></label>
          <label class="overlay-opacity">Opacity<output id="opacity-value" aria-hidden="true">75%</output><input id="opacity" type="range" min="0" max="1" step="0.01" value="0.75" aria-label="PowerMap opacity"></label>
        </div>
      </div><output id="audio-switch-status" role="status" hidden></output></div>
  </div>
  <footer><span id="detail" role="status">Loading media information</span><output id="copy-status" role="status" hidden></output></footer>
  <section class="floating-overlay" id="meter-overlay" role="dialog" aria-labelledby="meter-heading" tabindex="-1" hidden>
    <div class="floating-titlebar" id="meter-titlebar" tabindex="0" title="Drag or use arrow keys to move meters">
      <h2 id="meter-heading"><i data-lucide="audio-lines" aria-hidden="true"></i>Output Meters</h2>
      <button id="meter-help-button" aria-label="Meter descriptions" popovertarget="meter-help" aria-haspopup="dialog" title=""><i data-lucide="circle-help" aria-hidden="true"></i></button>
      <button id="meter-reset" title="Reset all meter statistics" aria-label="Reset all meter statistics"><i data-lucide="rotate-ccw" aria-hidden="true"></i></button>
      <button id="meter-close" title="Close meters" aria-label="Close meters"><i data-lucide="x" aria-hidden="true"></i></button>
    </div>
    <div class="meter-groups">
      ${meterGroup('Peak', 'dBFS', 'peak-group', ['L', 'R'].map((label, i) => meterColumn('meter-peak-' + i, label, label + ' sample peak', true)).join(''))}
      ${meterGroup('True Peak', 'dBTP', 'true-group', ['L', 'R'].map((label, i) => meterColumn('meter-true-' + i, label, label + ' true peak', true)).join(''))}
      ${meterGroup('RMS', 'dBFS', 'rms-group', meterColumn('meter-rms-m', 'M', 'RMS momentary, 400 ms') + meterColumn('meter-rms-i', 'I', 'RMS integrated'))}
      ${meterGroup('LUFS', 'LUFS', 'lufs-group', meterColumn('meter-lufs-m', 'M', 'LUFS momentary, 400 ms') + meterColumn('meter-lufs-s', 'S', 'LUFS short-term, 3 seconds') + meterColumn('meter-lufs-i', 'I', 'LUFS integrated, gated'))}
      <section class="meter-group range-group" aria-label="Loudness range"><h3 title="Loudness range (LU)">LRA<span>LU</span></h3><div class="meter-columns"><div class="meter-column">
        <output id="meter-lra-max" class="meter-maximum" aria-label="Upper loudness range bound">--</output>
        <div id="meter-lra" class="loudness-track" role="meter" aria-label="Loudness range" aria-valuemin="0" aria-valuemax="102.3" aria-valuenow="0" aria-valuetext="No measurement"><span class="loudness-fill"></span></div>
        <output id="meter-lra-value" aria-live="off">--</output><span class="meter-caption">Range</span><span></span>
      </div></div></section>
    </div>
    <div id="meter-status" aria-live="off">Initializing</div>
  </section>
  <div id="meter-help" popover="auto" role="dialog" aria-label="Meter descriptions" tabindex="-1" autofocus>
    <p>Measured after monitoring, volume and mute.</p>
    <dl>
      <dt>Peak · dBFS</dt><dd>Sample peaks for left (L) and right (R). 0 dBFS is the digital ceiling.</dd>
      <dt>True Peak · dBTP</dt><dd>Estimated peaks between samples, per L/R channel. Can exceed the sample peak.</dd>
      <dt>RMS · dBFS</dt><dd>Combined, unweighted stereo energy. M: 400 ms average. I: average since reset.</dd>
      <dt>LUFS</dt><dd>Perceptually weighted loudness. M: 400 ms. S: 3 seconds. I: gated average since reset, excluding very quiet passages.</dd>
      <dt>LRA · LU</dt><dd>Loudness range: the 10th to 95th percentile of gated short-term loudness. Larger values mean greater variation.</dd>
    </dl>
    <p>Thin markers hold maximum levels until reset. -- means more measurement history is needed.</p>
  </div>
  <section class="floating-overlay" id="overview-overlay" role="dialog" aria-labelledby="overview-heading" tabindex="-1" hidden>
    <div class="floating-titlebar" id="overview-titlebar" tabindex="0" title="Drag or use arrow keys to move PanoView">
      <h2 id="overview-heading"><i data-lucide="globe" aria-hidden="true"></i>PanoView</h2>
      <button id="overview-close" title="Close PanoView" aria-label="Close PanoView"><i data-lucide="x" aria-hidden="true"></i></button>
    </div>
    <div id="overview-content"></div>
  </section>
  </div>
</main>
${bootstrap ? `<script src="${escape(bootstrap)}"></script>` : ''}
<script nonce="${nonce || ''}" src="${escape(icons)}"></script><script nonce="${nonce || ''}" src="${escape(omnitone)}"></script><script type="module" nonce="${nonce || ''}" src="${escape(stream)}"></script><script type="module" nonce="${nonce || ''}" src="${escape(monitor)}"></script><script type="module" nonce="${nonce || ''}" src="${escape(script)}"></script></body></html>`;
}
module.exports = { brandVersion, renderHtml };
