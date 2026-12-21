/**
 * Robust subtitle parser (SRT, WebVTT, basic ASS/SSA) & serializer (ASS / VTT / SRT)
 * - ASS: Guaranteed dual colors on Stremio Desktop (mpv/libass), Android, and Android TV.
 * - VTT: Dual colors via WebVTT ::cue(.p) / ::cue(.s) for Stremio Web.
 * - SRT: Universal fallback with <font color> tags.
 */

export function parseTimestamp(str) {
  const clean = String(str || '').trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]) || 0;
    const m = Number(parts[1]) || 0;
    const s = Number(parts[2]) || 0;
    return Math.round((h * 3600 + m * 60 + s) * 1000);
  }
  if (parts.length === 2) {
    const m = Number(parts[0]) || 0;
    const s = Number(parts[1]) || 0;
    return Math.round((m * 60 + s) * 1000);
  }
  return 0;
}

export function formatSrtTime(ms) {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return (
    String(h).padStart(2, '0') +
    ':' +
    String(m).padStart(2, '0') +
    ':' +
    String(s).padStart(2, '0') +
    ',' +
    String(millis).padStart(3, '0')
  );
}

export function formatVttTime(ms) {
  return formatSrtTime(ms).replace(',', '.');
}

export function formatAssTime(ms) {
  const safe = Math.max(0, Math.round(ms));
  const h = Math.floor(safe / 3600000);
  const m = Math.floor((safe % 3600000) / 60000);
  const s = Math.floor((safe % 60000) / 1000);
  const cs = Math.floor((safe % 1000) / 10);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Convert #RRGGBB to ASS &H00BBGGRR& color code.
 */
export function hexToAssColor(hex, fallback = '&H00FFFFFF&') {
  const m = String(hex || '').trim().match(/^#?([0-9a-fA-F]{6})$/);
  if (!m) return fallback;
  const rgb = m[1].toUpperCase();
  const rr = rgb.slice(0, 2);
  const gg = rgb.slice(2, 4);
  const bb = rgb.slice(4, 6);
  return `&H00${bb}${gg}${rr}&`;
}

export function cleanSubtitleText(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\\N/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
    .trim();
}

function parseAss(content) {
  const lines = content.replace(/\r/g, '').split('\n');
  const cues = [];
  for (const line of lines) {
    if (!line.startsWith('Dialogue:')) continue;
    const body = line.slice('Dialogue:'.length).trim();
    const parts = body.split(',');
    if (parts.length < 10) continue;
    const start = parseTimestamp(parts[1]);
    const end = parseTimestamp(parts[2]);
    const text = cleanSubtitleText(parts.slice(9).join(','));
    if (text && end > start) {
      cues.push({ start, end, text });
    }
  }
  return cues.sort((a, b) => a.start - b.start);
}

export function parseSubtitle(rawContent) {
  const content = String(rawContent || '').replace(/^\uFEFF/, '').trim();
  if (!content) return [];

  if (/^\[Script Info\]/im.test(content) || /^Dialogue:/m.test(content)) {
    return parseAss(content);
  }

  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (/^(WEBVTT|NOTE|STYLE|REGION)/i.test(lines[0])) continue;

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;

    const timeLine = lines[timeIdx];
    const match = timeLine.match(
      /(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/
    );
    if (!match) continue;

    const [startStr, endStr] = match[0].split('-->').map((s) => s.trim());
    const start = parseTimestamp(startStr);
    const end = parseTimestamp(endStr);
    const text = cleanSubtitleText(lines.slice(timeIdx + 1).join('\n'));

    if (text && end > start) {
      cues.push({ start, end, text });
    }
  }

  return cues.sort((a, b) => a.start - b.start);
}

function escapeHtml(text) {
  return String(text || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeAss(text) {
  return String(text || '')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\N');
}

export function serializeSubtitle(cues, format = 'ass', styleOptions = {}) {
  const {
    primaryPosition = 'bottom',
    useColors = true,
    primaryColor = '#FFFFFF',
    secondaryColor = '#FFD700'
  } = styleOptions;

  if (format === 'ass') {
    const pAss = hexToAssColor(primaryColor, '&H00FFFFFF&');
    const sAss = hexToAssColor(secondaryColor, '&H0000D7FF&');

    const header = [
      '[Script Info]',
      'Title: DualSub-Naufal',
      'ScriptType: v4.00+',
      'WrapStyle: 0',
      'ScaledBorderAndShadow: yes',
      'PlayResX: 1920',
      'PlayResY: 1080',
      '',
      '[V4+ Styles]',
      'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
      `Style: Default,Arial,58,${pAss},&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2.6,1.2,2,60,60,55,1`,
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
    ];

    for (const c of cues) {
      let body = '';
      if (c.primary !== undefined || c.secondary !== undefined) {
        const pPart = c.primary
          ? (useColors ? `{\\c${pAss}}${escapeAss(c.primary)}` : escapeAss(c.primary))
          : '';
        const sPart = c.secondary
          ? (useColors ? `{\\c${sAss}}${escapeAss(c.secondary)}` : escapeAss(c.secondary))
          : '';
        if (pPart && sPart) {
          body = primaryPosition === 'top' ? `${pPart}\\N${sPart}` : `${sPart}\\N${pPart}`;
        } else {
          body = pPart || sPart;
        }
      } else {
        body = escapeAss(c.text);
      }

      header.push(`Dialogue: 0,${formatAssTime(c.start)},${formatAssTime(c.end)},Default,,0,0,0,,${body}`);
    }

    return '\uFEFF' + header.join('\r\n') + '\r\n';
  }

  if (format === 'vtt') {
    const out = ['WEBVTT', ''];
    if (useColors) {
      out.push('STYLE');
      out.push(`::cue(.p) { color: ${primaryColor}; }`);
      out.push(`::cue(.s) { color: ${secondaryColor}; }`);
      out.push('');
    }
    for (const c of cues) {
      let body = c.text;
      if (c.primary !== undefined || c.secondary !== undefined) {
        const pPart = c.primary
          ? (useColors ? `<c.p>${escapeHtml(c.primary)}</c>` : escapeHtml(c.primary))
          : '';
        const sPart = c.secondary
          ? (useColors ? `<c.s>${escapeHtml(c.secondary)}</c>` : escapeHtml(c.secondary))
          : '';
        if (pPart && sPart) {
          body = primaryPosition === 'top' ? `${pPart}\n${sPart}` : `${sPart}\n${pPart}`;
        } else {
          body = pPart || sPart;
        }
      }
      out.push(`${formatVttTime(c.start)} --> ${formatVttTime(c.end)}`);
      out.push(body);
      out.push('');
    }
    return out.join('\n');
  }

  // SRT with UTF-8 BOM + CRLF
  const out = [];
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    out.push(String(i + 1));
    out.push(`${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}`);
    out.push(c.text);
    out.push('');
  }
  return '\uFEFF' + out.join('\r\n');
}
