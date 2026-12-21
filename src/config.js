import crypto from 'node:crypto';
import { getLanguage } from './languages.js';

export const DEFAULT_CONFIG = {
  primaryLang: process.env.DEFAULT_PRIMARY_LANG || 'id',
  secondaryLang: process.env.DEFAULT_SECONDARY_LANG || 'en',
  format: process.env.DEFAULT_FORMAT || 'ass', // 'ass' (true 2 colors on Desktop/Android/TV) | 'vtt' | 'srt'
  primaryPosition: 'bottom', // 'bottom' | 'top'
  fontSize: 'medium', // 'small' | 'medium' | 'large'
  useColors: true,
  primaryColor: '#FFFFFF',
  secondaryColor: '#FFD700',
  useOsV3Fallback: true,
  geminiMode: 'fallback', // 'fallback' (only if primary missing) | 'always' | 'off'
  aiProvider: process.env.DEFAULT_AI_PROVIDER || 'auto', // 'auto' | 'gemini' | 'groq'
  geminiModel: process.env.GEMINI_MODEL || 'gemini-flash-latest',
  groqModel: process.env.GROQ_MODEL || 'openai/gpt-oss-20b',
  ownerKey: '',
  osApiKey: '',
  osUsername: '',
  osPassword: '',
  subdlApiKey: '',
  wyzieApiKey: '',
  subsourceApiKey: '',
  geminiApiKey: '',
  groqApiKey: ''
};

/**
 * Constant-time check for owner access.
 * Supports:
 * 1) Raw OWNER_SECRET (backwards-compatible)
 * 2) Signed HMAC token issued by POST /api/owner-login
 */
export function createOwnerToken() {
  const secret = process.env.OWNER_SECRET || process.env.OWNER_PASSWORD || '';
  if (!secret) return '';
  return 'own_' + crypto.createHmac('sha256', secret).update('dulsub-owner-v1').digest('hex').slice(0, 32);
}

export function verifyOwnerCredentials(username, password) {
  const expectedUser = (process.env.OWNER_USERNAME || 'naufalfaster').trim().toLowerCase();
  const expectedPass = process.env.OWNER_PASSWORD || process.env.OWNER_SECRET || '';
  if (!expectedPass || !username || !password) return false;
  if (String(username).trim().toLowerCase() !== expectedUser) return false;
  const a = Buffer.from(String(password), 'utf8');
  const b = Buffer.from(String(expectedPass), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyOwnerKey(candidate) {
  const secret = process.env.OWNER_SECRET || process.env.OWNER_PASSWORD || '';
  if (!secret || !candidate) return false;
  const candStr = String(candidate);

  // Check signed token first
  const expectedToken = createOwnerToken();
  if (expectedToken) {
    const ta = Buffer.from(candStr, 'utf8');
    const tb = Buffer.from(expectedToken, 'utf8');
    if (ta.length === tb.length && crypto.timingSafeEqual(ta, tb)) {
      return true;
    }
  }

  // Fallback: direct OWNER_SECRET match
  const a = Buffer.from(candStr, 'utf8');
  const b = Buffer.from(String(secret), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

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

  // Allow server env keys ONLY when OWNER_SECRET is unset (local dev) OR ownerKey matches OWNER_SECRET
  const allowServerKeys = !process.env.OWNER_SECRET || verifyOwnerKey(userCfg.ownerKey);

  const merged = {
    ...DEFAULT_CONFIG,
    ...userCfg,
    isOwner: allowServerKeys && Boolean(process.env.OWNER_SECRET),
    osApiKey: userCfg.osApiKey || (allowServerKeys ? process.env.OPENSUBTITLES_API_KEY || '' : ''),
    osUsername: userCfg.osUsername || (allowServerKeys ? process.env.OPENSUBTITLES_USERNAME || '' : ''),
    osPassword: userCfg.osPassword || (allowServerKeys ? process.env.OPENSUBTITLES_PASSWORD || '' : ''),
    subdlApiKey: userCfg.subdlApiKey || (allowServerKeys ? process.env.SUBDL_API_KEY || '' : ''),
    wyzieApiKey: userCfg.wyzieApiKey || (allowServerKeys ? process.env.WYZIE_API_KEY || '' : ''),
    subsourceApiKey: userCfg.subsourceApiKey || (allowServerKeys ? process.env.SUBSOURCE_API_KEY || '' : ''),
    geminiApiKey: userCfg.geminiApiKey || (allowServerKeys ? process.env.GEMINI_API_KEY || '' : ''),
    groqApiKey: userCfg.groqApiKey || (allowServerKeys ? process.env.GROQ_API_KEY || '' : ''),
    geminiModel: userCfg.geminiModel || process.env.GEMINI_MODEL || 'gemini-flash-latest',
    groqModel: userCfg.groqModel || process.env.GROQ_MODEL || 'openai/gpt-oss-20b'
  };

  merged.primaryLang = getLanguage(merged.primaryLang).code2;
  merged.secondaryLang = getLanguage(merged.secondaryLang).code2;
  merged.format = ['ass', 'vtt', 'srt'].includes(merged.format) ? merged.format : 'ass';
  merged.primaryPosition = merged.primaryPosition === 'top' ? 'top' : 'bottom';
  merged.fontSize = ['small', 'medium', 'large'].includes(merged.fontSize) ? merged.fontSize : 'medium';
  merged.useColors = merged.useColors !== false && merged.useColors !== 'false';
  merged.useOsV3Fallback = merged.useOsV3Fallback !== false && merged.useOsV3Fallback !== 'false';
  if (!['fallback', 'always', 'off'].includes(merged.geminiMode)) {
    merged.geminiMode = 'fallback';
  }
  if (!['auto', 'gemini', 'groq'].includes(merged.aiProvider)) {
    merged.aiProvider = 'auto';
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
