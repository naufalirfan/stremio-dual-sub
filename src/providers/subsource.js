import AdmZip from 'adm-zip';
import { getLanguage } from '../languages.js';

const SUBSOURCE_BASE = 'https://api.subsource.net/api/v1';

async function subsourceFetch(path, apiKey, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${SUBSOURCE_BASE}${path}`, {
      headers: {
        'X-API-Key': apiKey,
        Accept: 'application/json'
      },
      signal: controller.signal
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export async function searchSubSource({ imdbId, season, episode, languages, config }) {
  if (!config.subsourceApiKey || !imdbId) return [];

  try {
    const movieRes = await subsourceFetch(
      `/movies/search?searchType=imdb&imdb=${encodeURIComponent(imdbId)}`,
      config.subsourceApiKey
    );
    if (!movieRes.ok || !movieRes.data?.success || !Array.isArray(movieRes.data?.data) || movieRes.data.data.length === 0) {
      return [];
    }

    // For series, prefer matching season entry if multiple seasons exist
    let targetMovie = movieRes.data.data[0];
    if (season !== undefined) {
      const seasonMatch = movieRes.data.data.find((m) => Number(m.season) === Number(season));
      if (seasonMatch) targetMovie = seasonMatch;
    }

    const movieId = targetMovie.movieId;
    if (!movieId) return [];

    const uniqueLangs = [...new Set(languages.map((l) => getLanguage(l)))];
    const epRegex =
      season !== undefined && episode !== undefined
        ? new RegExp(`S0?${season}E0?${episode}\\b|${season}x0?${episode}\\b`, 'i')
        : null;

    const jobs = uniqueLangs.map(async (langObj) => {
      const subRes = await subsourceFetch(
        `/subtitles?movieId=${encodeURIComponent(movieId)}&language=${encodeURIComponent(langObj.subsource)}&limit=15`,
        config.subsourceApiKey
      );
      if (!subRes.ok || !subRes.data?.success || !Array.isArray(subRes.data?.data)) {
        return [];
      }

      let items = subRes.data.data;
      if (epRegex) {
        const filtered = items.filter((item) => {
          const text = Array.isArray(item.releaseInfo) ? item.releaseInfo.join(' ') : String(item.releaseInfo || '');
          return epRegex.test(text);
        });
        if (filtered.length > 0) items = filtered;
      }

      return items
        .filter((item) => item?.subtitleId)
        .slice(0, 8)
        .map((item) => ({
          provider: 'subsource',
          providerLabel: 'SubSource',
          id: `subsource-${item.subtitleId}`,
          subtitleId: item.subtitleId,
          lang: langObj.code2,
          release:
            (Array.isArray(item.releaseInfo) ? item.releaseInfo[0] : item.releaseInfo) ||
            'SubSource',
          downloads: Number(item.downloads || 40),
          rating: Number(item.rating?.good || 0),
          hearingImpaired: Boolean(item.hearingImpaired),
          fromTrusted: false
        }));
    });

    const settled = await Promise.all(jobs);
    return settled.flat();
  } catch {
    return [];
  }
}

export async function downloadSubSource(subtitleId, config) {
  if (!config.subsourceApiKey) {
    throw new Error('SubSource API key is required to download this subtitle');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${SUBSOURCE_BASE}/subtitles/${encodeURIComponent(subtitleId)}/download`, {
      headers: { 'X-API-Key': config.subsourceApiKey },
      signal: controller.signal
    });
    if (!res.ok) {
      throw new Error(`SubSource download failed (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());

    // Extract ZIP if PK\x03\x04
    if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
      const zip = new AdmZip(buf);
      const entries = zip
        .getEntries()
        .filter((e) => !e.isDirectory && /\.(srt|vtt|ass|ssa)$/i.test(e.entryName));

      if (entries.length === 0) {
        throw new Error('No subtitle file found inside SubSource ZIP archive');
      }

      entries.sort((a, b) => {
        const scoreA = /\.srt$/i.test(a.entryName) ? 2 : /\.vtt$/i.test(a.entryName) ? 1 : 0;
        const scoreB = /\.srt$/i.test(b.entryName) ? 2 : /\.vtt$/i.test(b.entryName) ? 1 : 0;
        if (scoreB !== scoreA) return scoreB - scoreA;
        return (b.header?.size || 0) - (a.header?.size || 0);
      });

      return entries[0].getData().toString('utf8');
    }

    return buf.toString('utf8');
  } finally {
    clearTimeout(timer);
  }
}

export async function testSubSource(config) {
  const started = Date.now();
  if (!config.subsourceApiKey) {
    return {
      provider: 'subsource',
      name: 'SubSource API v1',
      ok: false,
      skipped: true,
      latencyMs: 0,
      message: 'API Key belum diisi (opsional).'
    };
  }

  try {
    const res = await subsourceFetch('/movies/search?searchType=imdb&imdb=tt0133093', config.subsourceApiKey);
    if (!res.ok || !res.data?.success) {
      return {
        provider: 'subsource',
        name: 'SubSource API v1',
        ok: false,
        latencyMs: Date.now() - started,
        message: res.data?.message || res.data?.error || `SubSource menolak API Key (HTTP ${res.status}).`
      };
    }

    const first = res.data.data?.[0];
    return {
      provider: 'subsource',
      name: 'SubSource API v1',
      ok: true,
      latencyMs: Date.now() - started,
      message: `API Key valid (${first?.subtitleCount ?? 0} subtitle tersedia untuk sampel "${first?.title || 'The Matrix'}").`
    };
  } catch (err) {
    return {
      provider: 'subsource',
      name: 'SubSource API v1',
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke SubSource.'
    };
  }
}
