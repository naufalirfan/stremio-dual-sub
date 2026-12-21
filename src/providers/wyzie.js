import { getLanguage } from '../languages.js';

const WYZIE_SEARCH = 'https://sub.wyzie.ru/search';

export async function searchWyzie({ imdbId, season, episode, languages, config }) {
  if (!config.wyzieApiKey || !imdbId) return [];

  const uniqueLangs = [...new Set(languages.map((l) => getLanguage(l).code2))];
  const jobs = uniqueLangs.map(async (langCode) => {
    const params = new URLSearchParams({
      id: imdbId,
      language: langCode,
      format: 'srt',
      key: config.wyzieApiKey
    });
    if (season !== undefined && episode !== undefined) {
      params.set('season', String(season));
      params.set('episode', String(episode));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`${WYZIE_SEARCH}?${params.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data)) return [];

      return data
        .filter((item) => item?.url)
        .slice(0, 8)
        .map((item, idx) => ({
          provider: 'wyzie',
          providerLabel: 'Wyzie',
          id: `wyzie-${item.id || idx}`,
          url: item.url,
          lang: langCode,
          release: item.release || item.display || `Wyzie #${item.id || idx}`,
          downloads: 80 - Math.min(idx, 50),
          rating: 0,
          hearingImpaired: Boolean(item.isHearingImpaired),
          fromTrusted: false
        }));
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  });

  const settled = await Promise.all(jobs);
  return settled.flat();
}

export async function downloadWyzie(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Wyzie subtitle download failed (HTTP ${res.status})`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function testWyzie(config) {
  const started = Date.now();
  if (!config.wyzieApiKey) {
    return {
      provider: 'wyzie',
      name: 'Wyzie Subs API',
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
      id: 'tt0133093',
      language: 'id',
      format: 'srt',
      key: config.wyzieApiKey
    });
    const res = await fetch(`${WYZIE_SEARCH}?${params.toString()}`, {
      signal: controller.signal
    });
    const data = await res.json().catch(() => null);

    if (!res.ok || !Array.isArray(data)) {
      return {
        provider: 'wyzie',
        name: 'Wyzie Subs API',
        ok: false,
        latencyMs: Date.now() - started,
        message: data?.message || data?.error || `Wyzie menolak request (HTTP ${res.status}).`
      };
    }

    return {
      provider: 'wyzie',
      name: 'Wyzie Subs API',
      ok: true,
      latencyMs: Date.now() - started,
      message: `API Key valid (${data.length} subtitle sampel ditemukan).`
    };
  } catch (err) {
    return {
      provider: 'wyzie',
      name: 'Wyzie Subs API',
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke Wyzie Subs.'
    };
  } finally {
    clearTimeout(timer);
  }
}
