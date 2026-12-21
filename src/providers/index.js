import { searchCache } from '../cache.js';
import {
  searchOpenSubtitlesCom,
  downloadOpenSubtitlesCom
} from './opensubtitles.js';
import {
  searchOpenSubtitlesV3,
  downloadDirectUrl
} from './opensubtitlesV3.js';
import { searchSubDL, downloadSubDL } from './subdl.js';
import { searchWyzie, downloadWyzie } from './wyzie.js';
import { searchSubSource, downloadSubSource } from './subsource.js';

export function parseStremioId(rawId) {
  const parts = String(rawId || '').split(':');
  const imdbId = parts[0] || '';
  const season = parts.length >= 3 ? Number(parts[1]) : undefined;
  const episode = parts.length >= 3 ? Number(parts[2]) : undefined;
  return {
    imdbId,
    season: Number.isFinite(season) ? season : undefined,
    episode: Number.isFinite(episode) ? episode : undefined
  };
}

function rankSubtitles(list) {
  const providerWeight = {
    opensubtitles: 32,
    subdl: 30,
    subsource: 28,
    wyzie: 26,
    osv3: 15
  };
  return [...list].sort((a, b) => {
    const scoreA =
      (providerWeight[a.provider] || 10) +
      (a.fromTrusted ? 20 : 0) +
      (a.hearingImpaired ? -5 : 5) +
      Math.log10((a.downloads || 0) + 1) * 10;
    const scoreB =
      (providerWeight[b.provider] || 10) +
      (b.fromTrusted ? 20 : 0) +
      (b.hearingImpaired ? -5 : 5) +
      Math.log10((b.downloads || 0) + 1) * 10;
    return scoreB - scoreA;
  });
}

export async function searchAllProviders({ type, stremioId, config }) {
  const { imdbId, season, episode } = parseStremioId(stremioId);
  const languages = [...new Set([config.primaryLang, config.secondaryLang])];

  const cacheKey = [
    'search',
    type,
    stremioId,
    languages.join(','),
    config.osApiKey ? 'os1' : 'os0',
    config.subdlApiKey ? 'sd1' : 'sd0',
    config.wyzieApiKey ? 'wz1' : 'wz0',
    config.subsourceApiKey ? 'ss1' : 'ss0',
    config.useOsV3Fallback ? 'v31' : 'v30'
  ].join(':');

  const cached = searchCache.get(cacheKey);
  if (cached) return cached;

  const tasks = [];
  if (config.osApiKey) {
    tasks.push(searchOpenSubtitlesCom({ imdbId, season, episode, languages, config }));
  }
  if (config.subdlApiKey) {
    tasks.push(searchSubDL({ imdbId, season, episode, languages, config }));
  }
  if (config.wyzieApiKey) {
    tasks.push(searchWyzie({ imdbId, season, episode, languages, config }));
  }
  if (config.subsourceApiKey) {
    tasks.push(searchSubSource({ imdbId, season, episode, languages, config }));
  }
  if (config.useOsV3Fallback) {
    tasks.push(searchOpenSubtitlesV3({ type, stremioId, languages }));
  }

  const settled = await Promise.allSettled(tasks);
  const combined = [];
  for (const r of settled) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      combined.push(...r.value);
    }
  }

  const primary = rankSubtitles(combined.filter((s) => s.lang === config.primaryLang));
  const secondary = rankSubtitles(combined.filter((s) => s.lang === config.secondaryLang));

  const result = { primary, secondary, total: combined.length };
  searchCache.set(cacheKey, result, 15 * 60 * 1000);
  return result;
}

export async function fetchSubtitleText(source, config) {
  if (!source) throw new Error('Missing subtitle source');
  if (source.provider === 'opensubtitles') {
    return await downloadOpenSubtitlesCom(source.fileId, config);
  }
  if (source.provider === 'subdl') {
    return await downloadSubDL(source.url);
  }
  if (source.provider === 'wyzie') {
    return await downloadWyzie(source.url);
  }
  if (source.provider === 'subsource') {
    return await downloadSubSource(source.subtitleId, config);
  }
  if (source.provider === 'osv3' || source.url) {
    return await downloadDirectUrl(source.url);
  }
  throw new Error(`Unknown subtitle provider: ${source.provider}`);
}
