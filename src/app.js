import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { subtitleCache } from './cache.js';
import {
  decodeConfig,
  encodePayload,
  decodePayload,
  verifyOwnerKey,
  verifyOwnerCredentials,
  createOwnerToken
} from './config.js';
import { LANGUAGES, getLanguage } from './languages.js';
import { searchAllProviders, fetchSubtitleText } from './providers/index.js';
import { testOpenSubtitlesCom } from './providers/opensubtitles.js';
import { testOpenSubtitlesV3 } from './providers/opensubtitlesV3.js';
import { testSubDL } from './providers/subdl.js';
import { testWyzie } from './providers/wyzie.js';
import { testSubSource } from './providers/subsource.js';
import { parseSubtitle, serializeSubtitle } from './subtitle/parser.js';
import { mergeDualSubtitles, pairTranslatedSubtitles } from './subtitle/merger.js';
import { testGemini } from './translator/gemini.js';
import { testGroq } from './translator/groq.js';
import { translateCuesSmart } from './translator/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.resolve(__dirname, '../public');

function getBaseUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = (req.headers['x-forwarded-host'] || req.get('host') || 'localhost:7000').split(',')[0].trim();
  return `${proto}://${host}`;
}

function buildManifest(config, baseUrl) {
  const pLang = getLanguage(config.primaryLang);
  const sLang = getLanguage(config.secondaryLang);

  return {
    id: 'org.naufal.stremio.dualsub',
    version: '1.2.5',
    name: 'DualSub-Naufal',
    logo: `${baseUrl}/logo.png`,
    description:
      `Dual Subtitle (${pLang.name} + ${sLang.name}) untuk Stremio Android, TV, Desktop & Web. ` +
      `Menggabungkan SubDL, Wyzie, SubSource & OpenSubtitles, dengan terjemahan otomatis Gemini AI / Groq AI jika subtitle utama belum tersedia.`,
    resources: ['subtitles'],
    types: ['movie', 'series', 'anime'],
    catalogs: [],
    idPrefixes: ['tt'],
    behaviorHints: {
      configurable: true,
      configurationRequired: false
    },
    stremioAddonsConfig: {
      issuer: 'https://stremio-addons.net',
      signature: 'eyJhbGciOiJkaXIiLCJlbmMiOiJBMTI4Q0JDLUhTMjU2In0..btC0hXIrzU9Su3Je7ktWLw.1tRK7XuUdNRQ5KPD5I_JdcOASjSlk-GsylDlPlA0DqeXmW7Vhsz1phaeSZjc52M3dO6KTrnLtF_f39DGWK0LyBdIzmWL8-iJpgJaUjN4uQUCrVsKCJFFWJoPeyPYVWis.IS8gD0nPLE8itN7M2N-5_A'
    }
  };
}

function compactSource(src) {
  return {
    provider: src.provider,
    fileId: src.fileId,
    subtitleId: src.subtitleId,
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
    const ext = ['ass', 'vtt', 'srt'].includes(config.format) ? config.format : 'ass';
    const subtitles = [];
    const dualLangLabel = `${pLang.name}+${sLang.name}`;

    const pushInAllBuckets = (baseId, url) => {
      // Unique query per bucket prevents Stremio from deduplicating identical subtitle URLs across language groups
      // 1. Dedicated dual category (e.g. "Indonesian+English")
      subtitles.push({ id: `${baseId}-dual`, lang: dualLangLabel, url: `${url}?b=dual` });
      // 2. Primary language bucket (e.g. "ind" -> Indonesian)
      subtitles.push({ id: `${baseId}-${pLang.code2}`, lang: pLang.code3, url: `${url}?b=${pLang.code3}` });
      // 3. Secondary language bucket (e.g. "eng" -> English)
      if (sLang.code3 !== pLang.code3) {
        subtitles.push({ id: `${baseId}-${sLang.code2}`, lang: sLang.code3, url: `${url}?b=${sLang.code3}` });
      }
    };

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
            v: 5,
            m: 'merge',
            p: compactSource(p),
            s: compactSource(s)
          });
          const url = `${baseUrl}/${encodeURIComponent(configToken)}/sub/${payload}.${ext}`;
          pushInAllBuckets(`dualsub-${pLang.code2}-${sLang.code2}-${p.provider}-${s.provider}-${count}`, url);
        }
        if (count >= 4) break;
      }
    }

    // 2. AI Dual Subtitle (Gemini / Groq) if primary missing OR user chose 'always'
    const hasAiKey = Boolean(config.geminiApiKey || config.groqApiKey);
    const shouldOfferAi =
      hasAiKey &&
      config.geminiMode !== 'off' &&
      secondary.length > 0 &&
      (config.geminiMode === 'always' || primary.length === 0);

    if (shouldOfferAi) {
      const topSources = secondary.slice(0, 2);
      topSources.forEach((s, idx) => {
        const payload = encodePayload({
          v: 5,
          m: 'ai',
          s: compactSource(s)
        });
        const url = `${baseUrl}/${encodeURIComponent(configToken)}/sub/${payload}.${ext}`;
        pushInAllBuckets(`dualsub-ai-${pLang.code2}-${sLang.code2}-${s.provider}-${idx + 1}`, url);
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
    const ext = ['ass', 'vtt', 'srt'].includes(req.params.ext) ? req.params.ext : 'ass';
    const contentType =
      ext === 'ass'
        ? 'text/x-ssa; charset=utf-8'
        : ext === 'vtt'
          ? 'text/vtt; charset=utf-8'
          : 'application/x-subrip; charset=utf-8';

    const bucket = String(req.query.b || 'dual').toLowerCase();
    const pLang = getLanguage(config.primaryLang);
    const sLang = getLanguage(config.secondaryLang);

    // Dynamic 2-way order & emphasis: whichever language bucket the user picked appears on TOP and LARGER
    let effectivePrimaryPosition = config.primaryPosition;
    let swapEmphasis = false;
    if (bucket === pLang.code3) {
      effectivePrimaryPosition = 'top';
      swapEmphasis = false;
    } else if (bucket === sLang.code3 && sLang.code3 !== pLang.code3) {
      effectivePrimaryPosition = 'bottom';
      swapEmphasis = true;
    }

    const cacheKey = `sub:${configToken.slice(0, 24)}:${payloadToken}:${ext}:${effectivePrimaryPosition}:${swapEmphasis ? 1 : 0}`;
    const cached = subtitleCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800');
      return res.send(cached);
    }

    const payload = decodePayload(payloadToken);
    const styleOptions = {
      primaryPosition: effectivePrimaryPosition,
      fontSize: config.fontSize,
      swapEmphasis,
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
    } else if (payload.m === 'ai' || payload.m === 'gemini') {
      const sRaw = await fetchSubtitleText(payload.s, config);
      const sCues = parseSubtitle(sRaw);
      const translated = await translateCuesSmart({
        cues: sCues,
        sourceLang: config.secondaryLang,
        targetLang: config.primaryLang,
        config
      });
      finalCues = pairTranslatedSubtitles(sCues, translated, styleOptions);
    } else {
      return res.status(400).send('Invalid subtitle payload mode');
    }

    const output = serializeSubtitle(finalCues, ext, styleOptions);
    subtitleCache.set(cacheKey, output, 60 * 60 * 1000);

    res.setHeader('Content-Type', contentType);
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

  app.get(['/', '/configure', '/:config/configure'], (req, res) => {
    res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
  });

  app.post('/api/owner-login', (req, res) => {
    const { username, password } = req.body || {};
    if (!process.env.OWNER_SECRET && !process.env.OWNER_PASSWORD) {
      return res.status(400).json({ ok: false, message: 'Owner login belum dikonfigurasi di server.' });
    }
    if (!verifyOwnerCredentials(username, password)) {
      return res.status(401).json({ ok: false, message: 'Username atau password salah.' });
    }
    return res.json({
      ok: true,
      ownerToken: createOwnerToken(),
      username: process.env.OWNER_USERNAME || 'naufalfaster'
    });
  });

  app.get('/api/defaults', (req, res) => {
    const ownerCandidate = req.query.owner || req.headers['x-owner-key'] || '';
    const ownerProtectionEnabled = Boolean(process.env.OWNER_SECRET);
    const isOwner = !ownerProtectionEnabled || verifyOwnerKey(ownerCandidate);

    res.json({
      languages: LANGUAGES.map((l) => ({
        code: l.code2,
        name: l.name,
        nativeName: l.nativeName
      })),
      ownerProtectionEnabled,
      isOwner: ownerProtectionEnabled && isOwner,
      envConfigured: isOwner
        ? {
            opensubtitles: Boolean(process.env.OPENSUBTITLES_API_KEY),
            opensubtitlesLogin: Boolean(process.env.OPENSUBTITLES_USERNAME && process.env.OPENSUBTITLES_PASSWORD),
            subdl: Boolean(process.env.SUBDL_API_KEY),
            wyzie: Boolean(process.env.WYZIE_API_KEY),
            subsource: Boolean(process.env.SUBSOURCE_API_KEY),
            gemini: Boolean(process.env.GEMINI_API_KEY),
            groq: Boolean(process.env.GROQ_API_KEY)
          }
        : {
            opensubtitles: false,
            opensubtitlesLogin: false,
            subdl: false,
            wyzie: false,
            subsource: false,
            gemini: false,
            groq: false
          },
      defaultModel: process.env.GEMINI_MODEL || 'gemini-flash-latest',
      defaultGroqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b'
    });
  });

  app.post('/api/test-providers', async (req, res) => {
    const body = req.body || {};
    const targets =
      Array.isArray(body.targets) && body.targets.length > 0
        ? body.targets
        : ['subdl', 'wyzie', 'subsource', 'opensubtitles', 'osv3', 'gemini', 'groq'];

    const allowServerKeys = !process.env.OWNER_SECRET || verifyOwnerKey(body.ownerKey);

    const effectiveConfig = {
      osApiKey: body.osApiKey || (allowServerKeys ? process.env.OPENSUBTITLES_API_KEY || '' : ''),
      osUsername: body.osUsername || (allowServerKeys ? process.env.OPENSUBTITLES_USERNAME || '' : ''),
      osPassword: body.osPassword || (allowServerKeys ? process.env.OPENSUBTITLES_PASSWORD || '' : ''),
      subdlApiKey: body.subdlApiKey || (allowServerKeys ? process.env.SUBDL_API_KEY || '' : ''),
      wyzieApiKey: body.wyzieApiKey || (allowServerKeys ? process.env.WYZIE_API_KEY || '' : ''),
      subsourceApiKey: body.subsourceApiKey || (allowServerKeys ? process.env.SUBSOURCE_API_KEY || '' : ''),
      geminiApiKey: body.geminiApiKey || (allowServerKeys ? process.env.GEMINI_API_KEY || '' : ''),
      geminiModel: body.geminiModel || process.env.GEMINI_MODEL || 'gemini-flash-latest',
      groqApiKey: body.groqApiKey || (allowServerKeys ? process.env.GROQ_API_KEY || '' : ''),
      groqModel: body.groqModel || process.env.GROQ_MODEL || 'openai/gpt-oss-20b'
    };

    const jobs = [];
    if (targets.includes('subdl')) jobs.push(testSubDL(effectiveConfig));
    if (targets.includes('wyzie')) jobs.push(testWyzie(effectiveConfig));
    if (targets.includes('subsource')) jobs.push(testSubSource(effectiveConfig));
    if (targets.includes('opensubtitles')) jobs.push(testOpenSubtitlesCom(effectiveConfig));
    if (targets.includes('osv3')) jobs.push(testOpenSubtitlesV3());
    if (targets.includes('gemini')) jobs.push(testGemini(effectiveConfig));
    if (targets.includes('groq')) jobs.push(testGroq(effectiveConfig));

    const results = await Promise.all(jobs);
    res.json({
      testedAt: new Date().toISOString(),
      results
    });
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'dulsub-naufal', timestamp: new Date().toISOString() });
  });

  app.get('/logo.png', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
    res.sendFile(path.join(PUBLIC_DIR, 'logo.png'));
  });

  app.get('/manifest.json', (req, res) => {
    const config = decodeConfig('default');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(buildManifest(config, getBaseUrl(req)));
  });

  app.get('/:config/manifest.json', (req, res) => {
    const config = decodeConfig(req.params.config);
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.json(buildManifest(config, getBaseUrl(req)));
  });

  app.get('/subtitles/:type/:id.json', handleSubtitlesRequest);
  app.get('/subtitles/:type/:id/:extra.json', handleSubtitlesRequest);
  app.get('/:config/subtitles/:type/:id.json', handleSubtitlesRequest);
  app.get('/:config/subtitles/:type/:id/:extra.json', handleSubtitlesRequest);

  app.get('/:config/sub/:payload.:ext', handleSubtitleFileRequest);

  return app;
}
