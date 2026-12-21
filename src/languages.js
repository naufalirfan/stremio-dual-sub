export const LANGUAGES = [
  { code2: 'id', code3: 'ind', subdl: 'ID', osCom: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { code2: 'en', code3: 'eng', subdl: 'EN', osCom: 'en', name: 'English', nativeName: 'English' },
  { code2: 'ms', code3: 'msa', subdl: 'MS', osCom: 'ms', name: 'Malay', nativeName: 'Bahasa Melayu' },
  { code2: 'ja', code3: 'jpn', subdl: 'JA', osCom: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code2: 'ko', code3: 'kor', subdl: 'KO', osCom: 'ko', name: 'Korean', nativeName: '한국어' },
  { code2: 'zh', code3: 'zho', subdl: 'ZH_BG', osCom: 'zh-cn', name: 'Chinese (Simplified)', nativeName: '中文' },
  { code2: 'es', code3: 'spa', subdl: 'ES', osCom: 'es', name: 'Spanish', nativeName: 'Español' },
  { code2: 'fr', code3: 'fra', subdl: 'FR', osCom: 'fr', name: 'French', nativeName: 'Français' },
  { code2: 'de', code3: 'deu', subdl: 'DE', osCom: 'de', name: 'German', nativeName: 'Deutsch' },
  { code2: 'ar', code3: 'ara', subdl: 'AR', osCom: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code2: 'th', code3: 'tha', subdl: 'TH', osCom: 'th', name: 'Thai', nativeName: 'ไทย' },
  { code2: 'vi', code3: 'vie', subdl: 'VI', osCom: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { code2: 'pt', code3: 'por', subdl: 'PT', osCom: 'pt-br', name: 'Portuguese', nativeName: 'Português' },
  { code2: 'ru', code3: 'rus', subdl: 'RU', osCom: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code2: 'hi', code3: 'hin', subdl: 'HI', osCom: 'hi', name: 'Hindi', nativeName: 'हिन्दी' }
];

const byCode = new Map();
for (const lang of LANGUAGES) {
  byCode.set(lang.code2.toLowerCase(), lang);
  byCode.set(lang.code3.toLowerCase(), lang);
  byCode.set(lang.subdl.toLowerCase(), lang);
  byCode.set(lang.osCom.toLowerCase(), lang);
}
// Extra aliases from Stremio / OpenSubtitles
byCode.set('may', byCode.get('ms'));
byCode.set('chi', byCode.get('zh'));
byCode.set('zh-tw', byCode.get('zh'));
byCode.set('fre', byCode.get('fr'));
byCode.set('ger', byCode.get('de'));
byCode.set('pob', byCode.get('pt'));

export function getLanguage(code) {
  if (!code) return LANGUAGES[0];
  return byCode.get(String(code).trim().toLowerCase()) || {
    code2: String(code).slice(0, 2).toLowerCase(),
    code3: String(code).slice(0, 3).toLowerCase(),
    subdl: String(code).slice(0, 2).toUpperCase(),
    osCom: String(code).slice(0, 2).toLowerCase(),
    name: String(code).toUpperCase(),
    nativeName: String(code).toUpperCase()
  };
}
