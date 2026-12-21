import { tokenCache } from '../cache.js';
import { getLanguage } from '../languages.js';

const OS_BASE = 'https://api.opensubtitles.com/api/v1';
const USER_AGENT = 'StremioDualSub v1.0.0';

function parseImdbNumeric(imdbId) {
  return String(imdbId || '').replace(/^tt/i, '').replace(/^0+/, '') || '';
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 12000);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text.slice(0, 300) };
    }
    return { ok: res.ok, status: res.status, data: json };
  } finally {
    clearTimeout(timer);
  }
}

export async function loginOpenSubtitles(config, forceRefresh = false) {
  if (!config.osApiKey || !config.osUsername || !config.osPassword) {
    return null;
  }

  const cacheKey = `os-jwt:${config.osApiKey.slice(0, 8)}:${config.osUsername}`;
  if (!forceRefresh) {
    const cached = tokenCache.get(cacheKey);
    if (cached) return cached;
  }

  const res = await fetchJson(`${OS_BASE}/login`, {
    method: 'POST',
    headers: {
      'Api-Key': config.osApiKey,
      'User-Agent': USER_AGENT,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({
      username: config.osUsername,
      password: config.osPassword
    })
  });

  if (!res.ok || !res.data?.token) {
    const msg = res.data?.message || `HTTP ${res.status}`;
    throw new Error(`OpenSubtitles login failed: ${msg}`);
  }

  const session = {
    token: res.data.token,
    baseUrl: res.data.base_url ? `https://${res.data.base_url}/api/v1` : OS_BASE,
    user: res.data.user || {}
  };

  tokenCache.set(cacheKey, session, 12 * 60 * 60 * 1000);
  return session;
}

export async function searchOpenSubtitlesCom({ imdbId, season, episode, languages, config }) {
  if (!config.osApiKey) return [];

  const imdbNum = parseImdbNumeric(imdbId);
  if (!imdbNum) return [];

  const osLangs = [...new Set(languages.map((l) => getLanguage(l).osCom))].join(',');
  const params = new URLSearchParams({
    imdb_id: imdbNum,
    languages: osLangs,
    order_by: 'download_count',
    order_direction: 'desc'
  });

  if (season !== undefined && episode !== undefined) {
    params.set('season_number', String(season));
    params.set('episode_number', String(episode));
  }

  const headers = {
    'Api-Key': config.osApiKey,
    'User-Agent': USER_AGENT,
    Accept: 'application/json'
  };

  let baseUrl = OS_BASE;
  if (config.osUsername && config.osPassword) {
    try {
      const session = await loginOpenSubtitles(config);
      if (session?.token) {
        headers.Authorization = `Bearer ${session.token}`;
        baseUrl = session.baseUrl || OS_BASE;
      }
    } catch {
      // Continue search with API key only if login fails
    }
  }

  const res = await fetchJson(`${baseUrl}/subtitles?${params.toString()}`, { headers });
  if (!res.ok || !Array.isArray(res.data?.data)) {
    return [];
  }

  const results = [];
  for (const item of res.data.data) {
    const attr = item.attributes || {};
    const file = Array.isArray(attr.files) && attr.files[0];
    if (!file?.file_id) continue;

    const langObj = getLanguage(attr.language);
    results.push({
      provider: 'opensubtitles',
      providerLabel: 'OpenSubtitles',
      id: `os-${file.file_id}`,
      fileId: file.file_id,
      lang: langObj.code2,
      release: attr.release || file.file_name || 'OpenSubtitles',
      downloads: Number(attr.download_count || 0),
      rating: Number(attr.ratings || 0),
      hearingImpaired: Boolean(attr.hearing_impaired),
      fromTrusted: Boolean(attr.from_trusted)
    });
  }

  return results;
}

export async function downloadOpenSubtitlesCom(fileId, config) {
  if (!config.osApiKey) {
    throw new Error('OpenSubtitles API key is required to download this subtitle');
  }

  const headers = {
    'Api-Key': config.osApiKey,
    'User-Agent': USER_AGENT,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };

  let baseUrl = OS_BASE;
  if (config.osUsername && config.osPassword) {
    const session = await loginOpenSubtitles(config);
    if (session?.token) {
      headers.Authorization = `Bearer ${session.token}`;
      baseUrl = session.baseUrl || OS_BASE;
    }
  }

  const res = await fetchJson(`${baseUrl}/download`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ file_id: Number(fileId) })
  });

  if (!res.ok || !res.data?.link) {
    const msg = res.data?.message || `HTTP ${res.status}`;
    throw new Error(`OpenSubtitles download error: ${msg}`);
  }

  const fileRes = await fetch(res.data.link, {
    headers: { 'User-Agent': USER_AGENT }
  });
  if (!fileRes.ok) {
    throw new Error(`Failed fetching subtitle file (${fileRes.status})`);
  }

  return await fileRes.text();
}

export async function testOpenSubtitlesCom(config) {
  const started = Date.now();
  if (!config.osApiKey) {
    return {
      provider: 'opensubtitles',
      name: 'OpenSubtitles.com REST API',
      ok: false,
      skipped: true,
      latencyMs: 0,
      message: 'API Key belum diisi (opsional jika menggunakan fallback OpenSubtitles v3 / SubDL).'
    };
  }

  try {
    if (config.osUsername && config.osPassword) {
      const session = await loginOpenSubtitles(config, true);
      const u = session.user || {};
      return {
        provider: 'opensubtitles',
        name: 'OpenSubtitles.com REST API',
        ok: true,
        latencyMs: Date.now() - started,
        message: `Login berhasil (${u.level || 'User'}${u.vip ? ' VIP' : ''}) — Kuota: ${u.allowed_downloads ?? '?'} download/hari.`,
        details: {
          level: u.level || null,
          vip: Boolean(u.vip),
          allowedDownloads: u.allowed_downloads ?? null
        }
      };
    }

    const res = await fetchJson(`${OS_BASE}/subtitles?imdb_id=133093&languages=en`, {
      headers: {
        'Api-Key': config.osApiKey,
        'User-Agent': USER_AGENT,
        Accept: 'application/json'
      }
    });

    if (!res.ok) {
      return {
        provider: 'opensubtitles',
        name: 'OpenSubtitles.com REST API',
        ok: false,
        latencyMs: Date.now() - started,
        message: res.data?.message || `API Key ditolak (HTTP ${res.status}).`
      };
    }

    return {
      provider: 'opensubtitles',
      name: 'OpenSubtitles.com REST API',
      ok: true,
      latencyMs: Date.now() - started,
      message: `API Key valid (${res.data?.total_count ?? 0} subtitle terdeteksi). Isi username/password untuk kuota download lebih besar.`
    };
  } catch (err) {
    return {
      provider: 'opensubtitles',
      name: 'OpenSubtitles.com REST API',
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke OpenSubtitles.com'
    };
  }
}
