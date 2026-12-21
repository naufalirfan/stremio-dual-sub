import { getLanguage } from '../languages.js';

const OSV3_BASE = 'https://opensubtitles-v3.strem.io';

export async function searchOpenSubtitlesV3({ type, stremioId, languages }) {
  const targetSet = new Set(languages.map((l) => getLanguage(l).code2));
  const url = `${OSV3_BASE}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(stremioId)}.json`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data?.subtitles)) return [];

    const results = [];
    for (const sub of data.subtitles) {
      if (!sub?.url || !sub?.lang) continue;
      const langObj = getLanguage(sub.lang);
      if (!targetSet.has(langObj.code2)) continue;

      results.push({
        provider: 'osv3',
        providerLabel: 'OpenSubtitles v3 (Free)',
        id: `osv3-${sub.id || results.length}`,
        url: sub.url,
        lang: langObj.code2,
        release: sub.id ? `OSv3 #${sub.id}` : 'OpenSubtitles v3',
        downloads: 100 - Math.min(results.length, 99),
        rating: 0,
        hearingImpaired: false,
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

export async function downloadDirectUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Direct subtitle download failed (HTTP ${res.status})`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function testOpenSubtitlesV3() {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${OSV3_BASE}/subtitles/movie/tt0133093.json`, {
      signal: controller.signal
    });
    if (!res.ok) {
      return {
        provider: 'osv3',
        name: 'OpenSubtitles v3 (Gratis / Tanpa Key)',
        ok: false,
        latencyMs: Date.now() - started,
        message: `Server merespons HTTP ${res.status}.`
      };
    }
    const data = await res.json();
    const count = Array.isArray(data?.subtitles) ? data.subtitles.length : 0;
    return {
      provider: 'osv3',
      name: 'OpenSubtitles v3 (Gratis / Tanpa Key)',
      ok: count > 0,
      latencyMs: Date.now() - started,
      message: `Aktif & siap sebagai fallback gratis (${count} subtitle sampel ditemukan).`
    };
  } catch (err) {
    return {
      provider: 'osv3',
      name: 'OpenSubtitles v3 (Gratis / Tanpa Key)',
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke OpenSubtitles v3.'
    };
  } finally {
    clearTimeout(timer);
  }
}
