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
  const vttOut = serializeSubtitle(merged, 'vtt', {
    primaryPosition: 'bottom',
    useColors: true,
    primaryColor: '#FFFFFF',
    secondaryColor: '#FFD700'
  });
  assert.ok(vttOut.startsWith('WEBVTT\n'));
  assert.match(vttOut, /::cue\(\.s\) \{ color: #FFD700; \}/);
  assert.match(vttOut, /<c\.s>Hello world<\/c>/);

  const assOut = serializeSubtitle(merged, 'ass', {
    primaryPosition: 'bottom',
    useColors: true,
    primaryColor: '#FFFFFF',
    secondaryColor: '#FFD700'
  });
  assert.match(assOut, /\[Script Info\]/);
  assert.match(assOut, /Style: Primary,Arial,76,&H00FFFFFF,/);
  assert.match(assOut, /Style: Secondary,Arial,68,&H0000D7FF,/);
  assert.match(assOut, /\{\\1c&H0000D7FF&\\fs68\}Hello world\\N\{\\1c&H00FFFFFF&\\fs76\}Halo dunia/);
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
    geminiMode: 'always',
    aiProvider: 'groq'
  });
  const cfg = decodeConfig(token);
  assert.equal(cfg.primaryLang, 'id');
  assert.equal(cfg.secondaryLang, 'en');
  assert.equal(cfg.format, 'srt');
  assert.equal(cfg.geminiMode, 'always');
  assert.equal(cfg.aiProvider, 'groq');
});

test('OWNER_SECRET isolates server API keys from public visitors', () => {
  const prevSecret = process.env.OWNER_SECRET;
  const prevSubdl = process.env.SUBDL_API_KEY;
  process.env.OWNER_SECRET = 'test-secret-123';
  process.env.SUBDL_API_KEY = 'server-subdl-key';

  try {
    // Public visitor without ownerKey gets NO server key
    const visitorCfg = decodeConfig(encodeConfig({ primaryLang: 'id' }));
    assert.equal(visitorCfg.isOwner, false);
    assert.equal(visitorCfg.subdlApiKey, '');

    // Public visitor with their own key gets only their own key
    const visitorOwnCfg = decodeConfig(encodeConfig({ subdlApiKey: 'visitor-own-key' }));
    assert.equal(visitorOwnCfg.isOwner, false);
    assert.equal(visitorOwnCfg.subdlApiKey, 'visitor-own-key');

    // Owner with matching ownerKey inherits server key without typing it
    const ownerCfg = decodeConfig(encodeConfig({ ownerKey: 'test-secret-123' }));
    assert.equal(ownerCfg.isOwner, true);
    assert.equal(ownerCfg.subdlApiKey, 'server-subdl-key');
  } finally {
    if (prevSecret === undefined) delete process.env.OWNER_SECRET;
    else process.env.OWNER_SECRET = prevSecret;
    if (prevSubdl === undefined) delete process.env.SUBDL_API_KEY;
    else process.env.SUBDL_API_KEY = prevSubdl;
  }
});

test('Express HTTP routes respond properly (DualSub-Naufal manifest, configure, health, api tester)', async () => {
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
    assert.equal(manifest.name, 'DualSub-Naufal');
    assert.deepEqual(manifest.resources, ['subtitles']);
    assert.equal(manifest.behaviorHints.configurable, true);

    const htmlRes = await fetch(`${base}/configure`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /DualSub-Naufal/);
    assert.match(html, /uiLangSelect/);
    assert.match(html, /ownerLoginForm/);

    const testRes = await fetch(`${base}/api/test-providers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targets: ['subdl', 'wyzie', 'subsource', 'opensubtitles', 'gemini', 'groq'] })
    });
    assert.equal(testRes.status, 200);
    const testJson = await testRes.json();
    assert.equal(testJson.results.length, 6);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
