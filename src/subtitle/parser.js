/**
 * Robust subtitle parser (SRT, WebVTT, basic ASS/SSA) & serializer (SRT / VTT)
 * Designed for maximum compatibility with Stremio Android (ExoPlayer/libVLC), Desktop, and Web.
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

export function cleanSubtitleText(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\{\\[^}]*\}/g, '') // Strip ASS override tags like {\an8}
    .replace(/<[^>]+>/g, '')     // Strip existing HTML/font tags before re-styling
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
    // Standard ASS has 9 commas before Text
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

    let timeIdx = lines.findIndex((l) => l.includes('-->'));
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

export function serializeSubtitle(cues, format = 'srt') {
  if (format === 'vtt') {
    const out = ['WEBVTT', ''];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      out.push(`${formatVttTime(c.start)} --> ${formatVttTime(c.end)}`);
      out.push(c.text);
      out.push('');
    }
    return out.join('\n');
  }

  // SRT with UTF-8 BOM + CRLF for universal Stremio Android (ExoPlayer/libVLC) support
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
