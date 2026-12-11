const test = require('node:test');
const assert = require('node:assert/strict');
const { renderHtml } = require('../src/webview.cjs');
const manifest = require('../package.json');
const fs = require('node:fs');
const path = require('node:path');
test('extension manifest accepts VS Code 1.84 releases', () => {
  assert.equal(manifest.engines.vscode, '^1.84.0');
});
test('Marketplace icon is a square PNG within the 1024 pixel limit', () => {
  const icon = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '..', manifest.icon));
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(icon.subarray(12, 16).toString('ascii'), 'IHDR');
  const width = icon.readUInt32BE(16), height = icon.readUInt32BE(20);
  assert.equal(width, height);
  assert.ok(width > 0 && width <= 1024, `Icon dimensions: ${width}x${height}`);
});
test('webview uses restrictive CSP and escapes input-derived title', () => {
  const html = renderHtml({ title: '<img onerror="bad">', cspSource: 'vscode-resource:', script: 'https://local/player.js', style: 'https://local/player.css', icons: 'https://local/lucide.js', nonce: 'safeNonce' });
  assert.match(html, /default-src 'none'/);
  assert.match(html, /nonce-safeNonce/);
  assert.ok(!html.includes('<img onerror='));
  assert.match(html, /&lt;img/);
  assert.match(html, /width="140" height="70"/);
  assert.ok(!html.includes('unsafe-inline'));
});
test('native custom editor is opt-in and needs no workspace executable trust', () => {
  assert.equal(manifest.contributes.customEditors[0].priority, 'option');
  assert.equal(manifest.capabilities.untrustedWorkspaces.supported, true);
  assert.deepEqual(manifest.extensionKind, ['workspace']);
  assert.match(manifest.contributes.menus['explorer/context'][0].when, /vscode-remote/);
});
test('review UI keeps direct view tabs, labeled setting groups and accessible transport', () => {
  const html = renderHtml({ title: 'review.webm' });
  assert.ok(html.indexOf('id="stage"') < html.indexOf('id="transport"'));
  assert.ok(html.indexOf('id="transport"') < html.indexOf('id="options"'));
  const settings = html.slice(html.indexOf('id="options"'), html.indexOf('<footer>'));
  for (const id of ['projection-options', 'projection', 'layout', 'grid', 'gridOpacity', 'enabled', 'opacity', 'listening', 'order', 'normalization']) {
    assert.ok(settings.includes('id="' + id + '"'), id + ' belongs in the shared settings region');
  }
  assert.match(html, /role="group" aria-label="Playback controls"/);
  for (const [id, label, icon] of [['view-flat', 'Panorama', 'rectangle-horizontal'], ['view-spatial', 'Perspective', 'view']]) {
    const tab = html.match(new RegExp(`<button id="${id}"[^>]*>.*?<\\/button>`))[0];
    assert.ok(tab.includes(`title="${label}"`)); assert.ok(tab.includes(`aria-label="${label}"`));
    assert.ok(tab.includes(`data-lucide="${icon}"`)); assert.match(tab, /<\/i><\/button>$/);
  }
  assert.match(html, /aria-label="Perspective view;/);
  assert.doesNotMatch(html, />Spatial<\/button>/);
  const transport = html.slice(html.indexOf('id="transport"'), html.indexOf('id="options"'));
  for (const id of ['view-flat', 'view-spatial', 'reset-view']) assert.ok(transport.includes('id="' + id + '"'));
  assert.doesNotMatch(html, /id="fullscreen"/);
  for (const group of ['projection', 'overlay', 'audio']) assert.match(settings, new RegExp(`id="${group}-heading">`));
  for (const [group, icon] of [['projection', 'globe'], ['overlay', 'layers'], ['audio', 'audio-lines']]) {
    assert.ok(settings.includes(`id="${group}-heading"><i data-lucide="${icon}" aria-hidden="true">`));
  }
  // One Monitor menu holds layout, mode, FOA input and PowerMap.
  const monitorMenu = settings.slice(settings.indexOf('id="monitor-menu"'), settings.indexOf('id="audio-switch-status"'));
  for (const id of ['channel-layout', 'listening', 'order', 'normalization', 'enabled', 'mapAlgorithm', 'mapSources', 'opacity']) assert.ok(monitorMenu.includes(`id="${id}"`), id);
  assert.match(monitorMenu, />Channel order <select id="order"/); assert.match(monitorMenu, />Normalization <select id="normalization"/);
  assert.match(settings, /<button id="monitor-settings"[^>]*aria-controls="monitor-menu" aria-expanded="false"/);
  const audioRow = settings.slice(settings.indexOf('id="audio-heading"'), settings.indexOf('id="monitor-menu"'));
  assert.doesNotMatch(audioRow, /id="channel-layout"|id="listening"|id="order"|id="mapper-open"/, 'The Audio row shows only Track and the Monitor button');
  for (const id of ['mapper-open', 'mapper-panel']) assert.ok(monitorMenu.includes(`id="${id}"`), id + ' is inside the Monitor menu');
  assert.ok(monitorMenu.indexOf('id="mapper-panel"') < monitorMenu.indexOf('data-title="FOA input"'), 'The matrix opens under its Routing row');
  assert.match(settings, /<select id="listening"[\s\S]*?<option value="mono"[^>]*>Mono<\/option>/);
  assert.match(html, /<option value="auto">Auto<\/option>/);
  assert.match(html, /id="reset-settings"[^>]*aria-label="Restore default settings"/);
  for (const label of ['Grid opacity', 'PowerMap opacity']) assert.ok(html.includes('aria-label="' + label + '"'));
  const overlaySection = settings.slice(settings.indexOf('id="overlay-options"'), settings.indexOf('id="audio-options"'));
  assert.equal((overlaySection.match(/class="overlay-control"/g) || []).length, 1, 'Only Grid has a disclosure in Overlay');
  assert.doesNotMatch(overlaySection, /id="enabled"|id="powermap-menu"/, 'PowerMap moved to the Monitor menu');
  assert.equal((settings.match(/class="overlay-opacity"/g) || []).length, 2);
  assert.match(settings, /<select id="channel-layout" aria-label="Channel layout"/);
  assert.ok(settings.indexOf('id="channel-layout"') < settings.indexOf('id="listening"'), 'Layout precedes the monitor mode');
  for (const [id, label, input] of [['grid', 'Grid', 'gridOpacity']]) {
    const button = settings.match(new RegExp(`<button id="${id}-settings"[^>]*>`))[0];
    assert.ok(button.includes(`aria-label="${label} settings"`));
    assert.ok(button.includes('aria-expanded="false"'));
    assert.ok(button.includes(`aria-controls="${id}-menu"`));
    assert.match(settings, new RegExp(`<div id="${id}-menu"[^>]*class="overlay-module-body overlay-menu"[^>]*hidden>`));
    assert.ok(settings.includes(`id="${input}"`));
  }
  assert.match(settings, /id="mapAlgorithm" aria-label="PowerMap algorithm"/);
  assert.match(settings, /id="mapSources" aria-label="MUSIC sources"/);
  for (const id of ['volume-value', 'opacity-value', 'gridOpacity-value']) assert.match(html, new RegExp('id="' + id + '" aria-hidden="true"'));
  assert.match(settings, /id="meter" type="checkbox" aria-controls="meter-overlay"/);
  assert.match(settings, /id="center" type="checkbox" aria-controls="center-marker"/);
  assert.match(html, /id="center-marker" role="group" aria-label="View center" hidden/);
  assert.match(html, /id="center-angles" aria-label="Center azimuth and elevation" aria-live="off"/);
  assert.match(settings, /id="overview" type="checkbox" aria-controls="overview-overlay"/);
  assert.match(html, /id="overview-overlay" role="dialog" aria-labelledby="overview-heading" tabindex="-1" hidden/);
  assert.match(html, /aria-label="Close PanoView"/);
  assert.match(settings, /<span>PanoView<\/span>/);
  assert.match(html, /id="meter-overlay" role="dialog" aria-labelledby="meter-heading" tabindex="-1" hidden/);
  for (const label of ['L sample peak', 'R true peak', 'RMS integrated', 'LUFS integrated, gated', 'Loudness range']) {
    assert.ok(html.includes('aria-label="' + label + '"'));
  }
  assert.match(html, /aria-label="Reset all meter statistics"/);
  assert.match(html, /aria-label="Close meters"/);
});
test('one accessible meter help describes every metric without adding controls to the rows', () => {
  const html = renderHtml({ title: 'meters.wav' });
  assert.equal((html.match(/data-lucide="circle-help"/g) || []).length, 1);
  assert.match(html, /id="meter-help-button" aria-label="Meter descriptions" popovertarget="meter-help" aria-haspopup="dialog"/);
  const help = html.match(/<div id="meter-help" popover="auto" role="dialog"[^>]*>[\s\S]*?<\/div>/)[0];
  for (const text of ['Peak', 'dBFS', 'True Peak', 'dBTP', 'RMS', 'LUFS', 'LRA', 'LU', 'L/R', '400 ms', '3 seconds', 'since reset', '10th to 95th']) assert.ok(help.includes(text), text);
});
test('settings and inline overlays scroll separately from the playback area and transport', () => {
  const html = renderHtml({ title: 'review.webm' });
  const start = html.indexOf('<div id="settings-scroll"');
  const scroll = html.slice(start, html.indexOf('</main>'));
  assert.match(html, /<body id="player">/);
  assert.match(html, /<main id="player-layout">/);
  assert.ok(start > html.indexOf('id="transport"'));
  assert.match(scroll, /role="region" aria-label="Settings and media information" tabindex="0"/);
  for (const id of ['options', 'mapper-panel', 'detail', 'meter-overlay', 'overview-overlay']) {
    assert.ok(scroll.includes(`id="${id}"`));
  }
  for (const id of ['stage', 'viewport-resize', 'transport']) assert.ok(!scroll.includes(`id="${id}"`));
});
test('all webview icons are included in the selective Lucide registry', () => {
  const source = require('node:fs').readFileSync(require.resolve('../src/icons.js'), 'utf8');
  const registered = new Set(source.match(/icons: \{([^}]+)\}/)[1].split(',').map(name => name.trim()));
  for (const [, name] of renderHtml({ title: 'icons.webm' }).matchAll(/data-lucide="([^"]+)"/g)) {
    const exportName = name.replace(/(^|-)([a-z0-9])/g, (_, prefix, letter) => letter.toUpperCase());
    assert.ok(registered.has(exportName), name + ' must be bundled');
  }
});
test('timeline exposes an accessible range loop without replacing the native seek slider', () => {
  const html = renderHtml({ title: 'loop.wav' });
  assert.match(html, /id="seek" type="range"[^>]*aria-label="Playback position"/);
  assert.match(html, /id="loop-selection" aria-hidden="true" hidden/);
  for (const [id, label] of [['start', 'Loop start'], ['end', 'Loop end']]) {
    assert.match(html, new RegExp(`id="loop-${id}"[^>]*role="slider" tabindex="0" aria-label="${label}"`));
  }
  assert.match(html, /id="loop-toggle"[^>]*aria-pressed="false" disabled/);
  assert.match(html, /id="loop-toggle"[^>]*aria-label="Loop entire media"/);
  assert.doesNotMatch(html, /id="loop-clear"/);
  assert.match(html, /id="loop-time" aria-label="Loop range" aria-live="off"/);
  const timeline = html.match(/<div id="timeline">[\s\S]*?<\/div>\s*<\/div>/)[0];
  assert.doesNotMatch(timeline, /id="loop-time"/, 'The range readout must not sit below the timeline');
  assert.match(html, /<div id="clock"><output id="time"[^>]*>[^<]*<\/output><output id="loop-time"/, 'The range readout sits below the clock');
});
test('Track is a disclosure button whose list opens below the Audio row, backed by the hidden select', () => {
  const html = renderHtml({ title: 'tracks.mp4' });
  assert.match(html, /<button id="audio-track-toggle"[^>]*aria-controls="audio-track-list" aria-expanded="false"/);
  assert.match(html, /<select id="audio-track" class="visually-hidden"[^>]*tabindex="-1"/);
  const audio = html.slice(html.indexOf('id="audio-options"'), html.indexOf('id="audio-switch-status"'));
  assert.ok(audio.indexOf('id="audio-track-list"') > audio.indexOf('id="monitor-settings"'), 'The track list sits below the Audio row');
  assert.match(audio, /id="audio-track-list" class="overlay-module-body track-list"[^>]*hidden/);
});
test('copy path and time is an icon control beside looping, shown only for host-backed videos', () => {
  const button = options => renderHtml(options).match(/<button id="copy-time"[^>]*>.*?<\/button>/)[0];
  const options = { title: 'video.mp4', hostMedia: true };
  assert.match(button(options), /title="Copy path and time" aria-label="Copy path and time" disabled>/);
  assert.match(button(options), /data-lucide="copy"/);
  for (const extra of [{ hostMedia: false }, { title: 'audio.wav' }]) assert.match(button({ ...options, ...extra }), / hidden>/);
  const html = renderHtml(options);
  assert.ok(html.indexOf('id="loop-toggle"') < html.indexOf('id="copy-time"'));
  assert.ok(html.indexOf('id="copy-time"') < html.indexOf('class="volume-controls"'));
  assert.match(html, /id="copy-status" role="status" hidden/);
});
test('copy image is an icon control after copy path and time, available for every media host', () => {
  for (const options of [{ title: 'video.mp4', hostMedia: true }, { title: 'audio.wav', hostMedia: false }]) {
    const html = renderHtml(options), button = html.match(/<button id="copy-frame"[^>]*>.*?<\/button>/)[0];
    assert.match(button, /title="Copy displayed image with overlays" aria-label="Copy displayed image with overlays" disabled>/);
    assert.match(button, /data-lucide="camera"/); assert.doesNotMatch(button, / hidden>/);
    assert.ok(html.indexOf('id="copy-time"') < html.indexOf('id="copy-frame"'));
    assert.ok(html.indexOf('id="copy-frame"') < html.indexOf('class="volume-controls"'));
  }
});
test('both player hosts expose only generic optional plugin slots', () => {
  const html = renderHtml({ title: 'plugins.mp4' });
  assert.match(html, /id="plugin-panels"/);
  assert.match(html, /<aside id="plugin-sidebar" aria-label="Playback annotations" tabindex="0"><\/aside>/);
  assert.ok(html.indexOf('id="plugin-sidebar"') < html.indexOf('id="transport"'));
  assert.match(html, /id="plugin-status" role="status" hidden/);
  assert.match(html, /data-plugins="\[\]"/);
  const configured = renderHtml({ title: 'plugins.mp4', plugins: [{ id: 'test.example', name: '<unsafe>' }] });
  assert.match(configured, /&lt;unsafe&gt;/);
});
test('header leaves filenames to the editor tab and metadata belongs to the footer', () => {
  const html = renderHtml({ title: 'review.webm', logo: 'https://local/icon.png' });
  const header = html.match(/<header>[\s\S]*?<\/header>/)[0];
  assert.match(header, /<img src="https:\/\/local\/icon.png" width="32" height="32"/);
  assert.doesNotMatch(header, /data-lucide="scan"/);
  assert.match(header, /<strong>PanoPlayer<\/strong>/, 'Without a version, the title is only the name');
  assert.doesNotMatch(header, /review\.webm|music-badge/);
  assert.doesNotMatch(html, /id="filename"/);
  assert.doesNotMatch(html, /id="music-badge"|id="metrics"/);
  assert.match(html, /<footer><span id="detail" role="status">/);
  assert.doesNotMatch(header, /brand-version/, 'Without a version, the brand shows only the name');
  const versioned = renderHtml({ title: 'review.webm', version: '1.2.3' }).match(/<header>[\s\S]*?<\/header>/)[0];
  assert.match(versioned, /<strong>PanoPlayer<span class="brand-version" title="PanoPlayer version 1.2.3">v1.2.3<\/span><\/strong>/);
  assert.match(renderHtml({ title: 'x', version: '<b>' }), /v&lt;b&gt;/, 'Version text is escaped');
});
test('the extension passes its package.json version to the player header', () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/extension.cjs'), 'utf8');
  assert.match(source, /const \{ version \} = require\('\.\.\/package\.json'\)/);
  assert.match(source, /plugins: plugins\.descriptors\(panel\.webview\), version,/);
  assert.ok(fs.readFileSync(path.join(__dirname, '../.vscodeignore'), 'utf8').split(/\r?\n/).includes('!package.json'));
});
test('WAV is registered in the editor selector and open command', () => {
  assert.ok(manifest.contributes.customEditors[0].selector.some(s => s.filenamePattern === '*.wav'));
  assert.match(manifest.contributes.menus['explorer/context'][0].when, /wav/);
  assert.equal(manifest.name, 'pano-player');
  assert.equal(manifest.displayName, 'PanoPlayer');
  assert.equal(manifest.publisher, 'shijunjie');
  assert.equal(manifest.author, 'Junjie Shi');
  assert.equal(manifest.icon, 'media/icon.png');
  const icon = require('node:fs').readFileSync(require.resolve('../' + manifest.icon));
  assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(manifest.contributes.commands[0].title, 'PanoPlayer: Open Media');
  assert.equal(manifest.contributes.customEditors[0].displayName, 'PanoPlayer');
  assert.match(renderHtml({ title: 'review.webm' }), /<title>review.webm - PanoPlayer<\/title>/);
});
test('MOV, MKV and FLAC are offered by the editor, context menu and file picker', () => {
  const extension = require('node:fs').readFileSync(require.resolve('../src/extension.cjs'), 'utf8');
  for (const ext of ['mov', 'mkv', 'flac']) {
    for (const spelling of [ext, ext.toUpperCase()]) {
      assert.ok(manifest.contributes.customEditors[0].selector.some(s => s.filenamePattern === '*.' + spelling));
    }
    assert.ok(manifest.contributes.menus['explorer/context'][0].when.includes(ext));
    assert.match(extension, new RegExp("'Panorama media': \\[.*'" + ext + "'.*\\]"));
  }
});
test('feature overview packages with GitHub HTTPS image rewriting', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const source = read('README.md');
  assert.match(source, /^# PanoPlayer$/m);
  assert.match(source, /<img src="media\/icon\.png" width="128" height="128" alt="PanoPlayer logo">/);
  for (const badge of ['badgen.net/vs-marketplace/v/shijunjie.pano-player', 'badgen.net/vs-marketplace/i/shijunjie.pano-player', 'img.shields.io/github/license/jinnsjj/pano-player', 'img.shields.io/badge/VS%20Code-1.84%2B']) {
    assert.ok(source.includes('https://' + badge));
  }
  assert.match(source, /## Explore The Scene/);
  assert.doesNotMatch(source, /\p{Script=Han}/u);
  assert.doesNotMatch(source, /data:image\//);
  assert.doesNotMatch(source, /作者：|Junjie Shi|Junjie SHI/);
  for (const name of ['panorama', 'spatial', 'monitor', 'wav', 'sample-erp', 'sample-eac', 'erp-perspective', 'eac-perspective']) {
    const file = `docs/images/${name}.jpg`;
    assert.ok(source.includes(`(${file})`));
    const image = fs.readFileSync(path.join(__dirname, '..', file));
    assert.equal(image.readUInt16BE(0), 0xffd8);
  }
  assert.equal(manifest.repository.url, 'https://github.com/jinnsjj/pano-player.git');
  assert.match(manifest.scripts.package, /--githubBranch main/);
  assert.match(manifest.scripts.package, /--out output(?:\s|$)/);
  assert.doesNotMatch(manifest.scripts.package, /--no-rewrite-relative-links|--readme-path/);
  assert.doesNotMatch(read('build.cjs'), /data:image\//);
});
