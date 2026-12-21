import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { subtitleCache } from './cache.js';
import { decodeConfig, encodePayload, decodePayload } from './config.js';
import { LANGUAGES, getLanguage } from './languages.js';
import { searchAllProviders, fetchSubtitleText } from './providers/index.js';
import { testOpenSubtitlesCom } from './providers/opensubtitles.js';
import { testOpenSubtitlesV3 } from './providers/opensubtitlesV3.js';
import { testSubDL } from './providers/subdl.js';
import { parseSubtitle, serializeSubtitle } from './subtitle/parser.js';
import { mergeDualSubtitles, pairTranslatedSubtitles } from './subtitle/merger.js';
import { translateCuesWithGemini, testGemini } from './translator/gemini.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function getBaseUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.get('host') || 'localhost:7000').split(',')[0].trim();
  return `${proto}://${host}`;
}

function buildManifest(config) {
  const pLang = getLanguage(config.primaryLang);
  const sLang = getLanguage(config.secondaryLang);
  const aiTag = config.geminiApiKey && config.geminiMode !== 'off' ? ' + Gemini AI' : '';

  return {
    id: 'org.naufal.stremio.dualsub',
    version: '1.0.0',
    name: `DualSub (${pLang.code2.toUpperCase()}+${sLang.code2.toUpperCase()}${aiTag})`,
    description:
      `Dual Subtitle untuk Stremio (Android, Android TV, Desktop & Web). ` +
      `Menggabungkan ${pLang.name} + ${sLang.name} dari OpenSubtitles & SubDL, ` +
      `dengan terjemahan otomatis Gemini AI jika subtitle utama belum tersedia.`,
    resources: ['subtitles'],
    types: ['movie', 'series', 'anime'],
    catalogs: [],
    idPrefixes: ['tt'],
    behaviorHints: {
      configurable: true,
      configurationRequired: false
    }
  };
}

function compactSource(src) {
  return {
    provider: src.provider,
    fileId: src.fileId,
    url: src.url,
    lang: src.lang
  };
}

async function handleSubtitlesRequest(req, res) {
  try {
    const configToken = req.params.config || 'default';
    const config = decodeConfig(configToken);
    const type = req.params.type;
    const rawId = String(req.params.id || '').replace(/\.json$/i, '');

    if (!rawId || !rawId.startsWith('tt')) {
      return res.json({ subtitles: [] });
    }

    const { primary, secondary } = await searchAllProviders({
      type,
      stremioId: rawId,
      config
    });

    const pLang = getLanguage(config.primaryLang);
    const sLang = getLanguage(config.secondaryLang);
    const baseUrl = getBaseUrl(req);
    const ext = config.format === 'vtt' ? 'vtt' : 'srt';
    const subtitles = [];

    // 1. Direct Dual Subtitles (Primary + Secondary both found)
    if (primary.length > 0 && secondary.length > 0) {
      const topPrimary = primary.slice(0, 3);
      const topSecondary = secondary.slice(0, 2);
      let count = 0;

      for (const p of topPrimary) {
        for (const s of topSecondary) {
          if (count >= 4) break;
          count++;
          const payload = encodePayload({
            m: 'merge',
            p: compactSource(p),
            s: compactSource(s)
          });
          subtitles.push({
            id: `dualsub-${pLang.code2}-${sLang.code2}-${p.provider}-${s.provider}-${count}`,
            lang: pLang.code3,
            url: `${baseUrl}/${encodeURIComponent(configToken)}/sub/${payload}.${ext}`
          });
        }
        if (count >= 4) break;
      }
    }

    // 2. Gemini AI Dual Subtitle (if primary missing OR user chose 'always')
    const shouldOfferGemini =
      Boolean(config.geminiApiKey) &&
      config.geminiMode !== 'off' &&
      secondary.length > 0 &&
      (config.geminiMode === 'always' || primary.length === 0);

    if (shouldOfferGemini) {
      const topSources = secondary.slice(0, 2);
      topSources.forEach((s, idx) => {
        const payload = encodePayload({
          m: 'gemini',
          s: compactSource(s)
        });
        subtitles.push({
          id: `dualsub-gemini-ai-${pLang.code2}-${sLang.code2}-${s.provider}-${idx + 1}`,
          lang: pLang.code3,
          url: `${baseUrl}/${encodeURIComponent(configToken)}/sub/${payload}.${ext}`
        });
      });
    }

    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=900');
    return res.json({ subtitles });
  } catch (err) {
    console.error('[subtitles]', err);
    return res.json({ subtitles: [] });
  }
}

async function handleSubtitleFileRequest(req, res) {
  try {
    const configToken = req.params.config || 'default';
    const config = decodeConfig(configToken);
    const payloadToken = req.params.payload;
    const ext = req.params.ext === 'vtt' ? 'vtt' : 'srt';

    const cacheKey = `sub:${configToken.slice(0, 24)}:${payloadToken}:${ext}`;
    const cached = subtitleCache.get(cacheKey);
    if (cached) {
      res.setHeader(
        'Content-Type',
        ext === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8'
      );
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
      return res.send(cached);
    }

    const payload = decodePayload(payloadToken);
    const styleOptions = {
      primaryPosition: config.primaryPosition,
      useColors: config.useColors,
      primaryColor: config.primaryColor,
      secondaryColor: config.secondaryColor
    };

    let finalCues = [];

    if (payload.m === 'merge') {
      const [pRaw, sRaw] = await Promise.all([
        fetchSubtitleText(payload.p, config),
        fetchSubtitleText(payload.s, config)
      ]);
      const pCues = parseSubtitle(pRaw);
      const sCues = parseSubtitle(sRaw);
      finalCues = mergeDualSubtitles(pCues, sCues, styleOptions);
    } else if (payload.m === 'gemini') {
      const sRaw = await fetchSubtitleText(payload.s, config);
      const sCues = parseSubtitle(sRaw);
      const translated = await translateCuesWithGemini({
        cues: sCues,
        sourceLang: config.secondaryLang,
        targetLang: config.primaryLang,
        apiKey: config.geminiApiKey,
        model: config.geminiModel
      });
      finalCues = pairTranslatedSubtitles(sCues, translated, styleOptions);
    } else {
      return res.status(400).send('Invalid subtitle payload mode');
    }

    const output = serializeSubtitle(finalCues, ext);
    subtitleCache.set(cacheKey, output, 60 * 60 * 1000);

    res.setHeader(
      'Content-Type',
      ext === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8'
    );
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
    return res.send(output);
  } catch (err) {
    console.error('[sub-file]', err);
    return res.status(500).type('text/plain').send(`Failed to generate dual subtitle: ${err.message}`);
  }
}

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: '*',
      methods: ['GET', 'POST', 'OPTIONS']
    })
  );
  app.use(express.json({ limit: '1mb' }));

  // Serve configuration UI
  app.get(['/', '/configure', '/:config/configure'], (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  // Public metadata for configuration UI (never exposes secret values)
  app.get('/api/defaults', (req, res) => {
    res.json({
      languages: LANGUAGES.map((l) => ({
        code: l.code2,
        name: l.name,
        nativeName: l.nativeName
      })),
      envConfigured: {
        opensubtitles: Boolean(process.env.OPENSUBTITLES_API_KEY),
        opensubtitlesLogin: Boolean(process.env.OPENSUBTITLES_USERNAME && process.env.OPENSUBTITLES_PASSWORD),
        subdl: Boolean(process.env.SUBDL_API_KEY),
        gemini: Boolean(process.env.GEMINI_API_KEY)
      },
      defaultModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash'
    });
  });

  // Live API Tester endpoint for the web UI
  app.post('/api/test-providers', async (req, res) => {
    const body = req.body || {};
    const targets = Array.isArray(body.targets) && body.targets.length > 0
      ? body.targets
      : ['opensubtitles', 'osv3', 'subdl', 'gemini'];

    const effectiveConfig = {
      osApiKey: body.osApiKey || process.env.OPENSUBTITLES_API_KEY || '',
      osUsername: body.osUsername || process.env.OPENSUBTITLES_USERNAME || '',
      osPassword: body.osPassword || process.env.OPENSUBTITLES_PASSWORD || '',
      subdlApiKey: body.subdlApiKey || process.env.SUBDL_API_KEY || '',
      geminiApiKey: body.geminiApiKey || process.env.GEMINI_API_KEY || '',
      geminiModel: body.geminiModel || process.env.GEMINI_MODEL || 'gemini-2.5-flash'
    };

    const jobs = [];
    if (targets.includes('opensubtitles')) jobs.push(testOpenSubtitlesCom(effectiveConfig));
    if (targets.includes('osv3')) jobs.push(testOpenSubtitlesV3());
    if (targets.includes('subdl')) jobs.push(testSubDL(effectiveConfig));
    if (targets.includes('gemini')) jobs.push(testGemini(effectiveConfig));

    const results = await Promise.all(jobs);
    res.json({
      testedAt: new Date().toISOString(),
      results
    });
  });

  // Health check
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'stremio-dual-sub', timestamp: new Date().toISOString() });
  });

  // Stremio Manifest endpoints
  app.get('/manifest.json', (req, res) => {
    const config = decodeConfig('default');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(buildManifest(config));
  });

  app.get('/:config/manifest.json', (req, res) => {
    const config = decodeConfig(req.params.config);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json(buildManifest(config));
  });

  // Stremio Subtitles endpoints (with and without config / extra params)
  app.get('/subtitles/:type/:id.json', handleSubtitlesRequest);
  app.get('/subtitles/:type/:id/:extra.json', handleSubtitlesRequest);
  app.get('/:config/subtitles/:type/:id.json', handleSubtitlesRequest);
  app.get('/:config/subtitles/:type/:id/:extra.json', handleSubtitlesRequest);

  // Dual Subtitle file delivery endpoints (.srt / .vtt)
  app.get('/:config/sub/:payload.:ext', handleSubtitleFileRequest);

  return app;
}
