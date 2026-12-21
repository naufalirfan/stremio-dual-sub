import { getLanguage } from './languages.js';

export const DEFAULT_CONFIG = {
  primaryLang: process.env.DEFAULT_PRIMARY_LANG || 'id',
  secondaryLang: process.env.DEFAULT_SECONDARY_LANG || 'en',
  format: process.env.DEFAULT_FORMAT || 'srt', // 'srt' (Android/TV universal) | 'vtt'
  primaryPosition: 'bottom', // 'bottom' | 'top'
  useColors: true,
  primaryColor: '#FFFFFF',
  secondaryColor: '#FFD700',
  useOsV3Fallback: true,
  geminiMode: 'fallback', // 'fallback' (only if primary missing) | 'always' | 'off'
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  osApiKey: '',
  osUsername: '',
  osPassword: '',
  subdlApiKey: '',
  geminiApiKey: ''
};

export function encodeConfig(configObj) {
  const clean = {};
  for (const [k, v] of Object.entries(configObj || {})) {
    if (v !== undefined && v !== null && v !== '') {
      clean[k] = v;
    }
  }
  const json = JSON.stringify(clean);
  return Buffer.from(json, 'utf8').toString('base64url');
}

export function decodeConfig(encoded) {
  let userCfg = {};
  if (encoded && encoded !== 'default') {
    try {
      const raw = Buffer.from(String(encoded), 'base64url').toString('utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        userCfg = parsed;
      }
    } catch {
      // Fallback to defaults if malformed
    }
  }

  const merged = {
    ...DEFAULT_CONFIG,
    ...userCfg,
    osApiKey: userCfg.osApiKey || process.env.OPENSUBTITLES_API_KEY || '',
    osUsername: userCfg.osUsername || process.env.OPENSUBTITLES_USERNAME || '',
    osPassword: userCfg.osPassword || process.env.OPENSUBTITLES_PASSWORD || '',
    subdlApiKey: userCfg.subdlApiKey || process.env.SUBDL_API_KEY || '',
    geminiApiKey: userCfg.geminiApiKey || process.env.GEMINI_API_KEY || '',
    geminiModel: userCfg.geminiModel || process.env.GEMINI_MODEL || 'gemini-2.5-flash'
  };

  merged.primaryLang = getLanguage(merged.primaryLang).code2;
  merged.secondaryLang = getLanguage(merged.secondaryLang).code2;
  merged.format = merged.format === 'vtt' ? 'vtt' : 'srt';
  merged.primaryPosition = merged.primaryPosition === 'top' ? 'top' : 'bottom';
  merged.useColors = merged.useColors !== false && merged.useColors !== 'false';
  merged.useOsV3Fallback = merged.useOsV3Fallback !== false && merged.useOsV3Fallback !== 'false';
  if (!['fallback', 'always', 'off'].includes(merged.geminiMode)) {
    merged.geminiMode = 'fallback';
  }

  return merged;
}

export function encodePayload(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

export function decodePayload(str) {
  const raw = Buffer.from(String(str), 'base64url').toString('utf8');
  return JSON.parse(raw);
}
