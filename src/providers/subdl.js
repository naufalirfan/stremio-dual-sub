import AdmZip from 'adm-zip';
import { getLanguage } from '../languages.js';

const SUBDL_API = 'https://api.subdl.com/api/v1/subtitles';
const SUBDL_DL = 'https://dl.subdl.com';

export async function searchSubDL({ imdbId, season, episode, languages, config }) {
  if (!config.subdlApiKey) return [];
  if (!imdbId) return [];

  const subdlLangs = [...new Set(languages.map((l) => getLanguage(l).subdl))].join(',');
  const params = new URLSearchParams({
    api_key: config.subdlApiKey,
    imdb_id: imdbId,
    languages: subdlLangs,
    subs_per_page: '15'
  });

  if (season !== undefined && episode !== undefined) {
    params.set('type', 'tv');
    params.set('season_number', String(season));
    params.set('episode_number', String(episode));
  } else {
    params.set('type', 'movie');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${SUBDL_API}?${params.toString()}`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!data?.status || !Array.isArray(data.subtitles)) return [];

    const results = [];
    for (const item of data.subtitles) {
      if (!item?.url) continue;
      const langObj = getLanguage(item.lang || item.language);
      const dlUrl = item.url.startsWith('http') ? item.url : `${SUBDL_DL}${item.url}`;

      results.push({
        provider: 'subdl',
        providerLabel: 'SubDL',
        id: `subdl-${item.sd_id || results.length}-${results.length}`,
        url: dlUrl,
        lang: langObj.code2,
        release: item.release_name || item.name || 'SubDL',
        downloads: Number(item.downloads || 50),
        rating: 0,
        hearingImpaired: Boolean(item.hi),
        fromTrusted: false
      });
    }
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function downloadSubDL(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`SubDL download failed (HTTP ${res.status})`);
    }
    const buf = Buffer.from(await res.arrayBuffer());

    // Check ZIP magic bytes PK\x03\x04
    if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
      const zip = new AdmZip(buf);
      const entries = zip
        .getEntries()
        .filter((e) => !e.isDirectory && /\.(srt|vtt|ass|ssa)$/i.test(e.entryName));

      if (entries.length === 0) {
        throw new Error('No subtitle file found inside SubDL ZIP archive');
      }

      // Prefer .srt, then .vtt, largest file first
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

export async function testSubDL(config) {
  const started = Date.now();
  if (!config.subdlApiKey) {
    return {
      provider: 'subdl',
      name: 'SubDL API',
      ok: false,
      skipped: true,
      latencyMs: 0,
      message: 'API Key belum diisi (opsional).'
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const params = new URLSearchParams({
      api_key: config.subdlApiKey,
      imdb_id: 'tt0133093',
      languages: 'EN',
      subs_per_page: '1'
    });
    const res = await fetch(`${SUBDL_API}?${params.toString()}`, {
      signal: controller.signal
    });
    const data = await res.json().catch(() => null);

    if (!res.ok || !data?.status) {
      return {
        provider: 'subdl',
        name: 'SubDL API',
        ok: false,
        latencyMs: Date.now() - started,
        message: data?.error || data?.message || `SubDL menolak API Key (HTTP ${res.status}).`
      };
    }

    return {
      provider: 'subdl',
      name: 'SubDL API',
      ok: true,
      latencyMs: Date.now() - started,
      message: `API Key valid (${data.subtitles?.length ?? 0} subtitle sampel ditemukan).`
    };
  } catch (err) {
    return {
      provider: 'subdl',
      name: 'SubDL API',
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke SubDL.'
    };
  } finally {
    clearTimeout(timer);
  }
}
