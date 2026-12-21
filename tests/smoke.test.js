import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { parseSubtitle, serializeSubtitle } from '../src/subtitle/parser.js';
import { mergeDualSubtitles, pairTranslatedSubtitles } from '../src/subtitle/merger.js';
import { encodeConfig, decodeConfig } from '../src/config.js';
import { createApp } from '../src/app.js';

test('parseSubtitle handles SRT and cleans tags', () => {
  const srt = `1
00:00:01,000 --> 00:00:03,500
<i>Hello world!</i>

2
00:00:04,000 --> 00:00:06,000
Second line
`;
  const cues = parseSubtitle(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].start, 1000);
  assert.equal(cues[0].end, 3500);
  assert.equal(cues[0].text, 'Hello world!');
  assert.equal(cues[1].text, 'Second line');
});

test('mergeDualSubtitles aligns overlapping primary and secondary cues', () => {
  const primary = [{ start: 1000, end: 4000, text: 'Halo dunia' }];
  const secondary = [{ start: 1500, end: 3500, text: 'Hello world' }];

  const merged = mergeDualSubtitles(primary, secondary, {
    primaryPosition: 'bottom',
    useColors: true,
    primaryColor: '#FFFFFF',
    secondaryColor: '#FFD700'
  });

  assert.equal(merged.length, 3);
  assert.equal(merged[0].start, 1000);
  assert.equal(merged[0].end, 1500);
  assert.match(merged[1].text, /#FFD700.*Hello world/);
  assert.match(merged[1].text, /#FFFFFF.*Halo dunia/);

  const srtOut = serializeSubtitle(merged, 'srt');
  assert.ok(srtOut.startsWith('\uFEFF1\r\n'));
  const vttOut = serializeSubtitle(merged, 'vtt');
  assert.ok(vttOut.startsWith('WEBVTT\n'));
});

test('pairTranslatedSubtitles preserves exact 1:1 timestamps', () => {
  const source = [
    { start: 500, end: 2000, text: 'Good morning' },
    { start: 2500, end: 4000, text: 'How are you?' }
  ];
  const paired = pairTranslatedSubtitles(source, ['Selamat pagi', 'Apa kabar?'], {
    primaryPosition: 'bottom',
    useColors: false
  });
  assert.equal(paired.length, 2);
  assert.equal(paired[0].text, 'Good morning\nSelamat pagi');
  assert.equal(paired[1].start, 2500);
});

test('encodeConfig and decodeConfig round-trip cleanly', () => {
  const token = encodeConfig({
    primaryLang: 'id',
    secondaryLang: 'en',
    format: 'srt',
    geminiMode: 'always'
  });
  const cfg = decodeConfig(token);
  assert.equal(cfg.primaryLang, 'id');
  assert.equal(cfg.secondaryLang, 'en');
  assert.equal(cfg.format, 'srt');
  assert.equal(cfg.geminiMode, 'always');
});

test('Express HTTP routes respond properly (manifest, configure, health, api tester)', async () => {
  const app = createApp();
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);

    const manifestRes = await fetch(`${base}/manifest.json`);
    assert.equal(manifestRes.status, 200);
    assert.equal(manifestRes.headers.get('access-control-allow-origin'), '*');
    const manifest = await manifestRes.json();
    assert.equal(manifest.id, 'org.naufal.stremio.dualsub');
    assert.deepEqual(manifest.resources, ['subtitles']);
    assert.equal(manifest.behaviorHints.configurable, true);

    const htmlRes = await fetch(`${base}/configure`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /Cek Semua API Sekaligus/);

    const testRes = await fetch(`${base}/api/test-providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: ['opensubtitles', 'subdl', 'gemini'] })
    });
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.results.length, 3);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
