/**
 * Dual Subtitle Merger (Time-aligned sweep-line + 1:1 AI pairing)
 * Preserves structured { primary, secondary } fields so ASS, WebVTT, and SRT serializers
 * render true dual colors natively on Stremio Desktop, Android, Android TV, and Web.
 */

function escapeMinimal(text) {
  return String(text || '')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function styleLine(text, color, useColors) {
  if (!text) return '';
  const safe = escapeMinimal(text);
  if (!useColors || !color) return safe;
  return `<font color="${color}">${safe}</font>`;
}

export function formatDualBlock(primaryText, secondaryText, options = {}) {
  const {
    primaryPosition = 'bottom',
    useColors = true,
    primaryColor = '#FFFFFF',
    secondaryColor = '#FFD700'
  } = options;

  const pStyled = primaryText ? styleLine(primaryText, primaryColor, useColors) : '';
  const sStyled = secondaryText ? styleLine(secondaryText, secondaryColor, useColors) : '';

  if (pStyled && sStyled) {
    return primaryPosition === 'top'
      ? `${pStyled}\n${sStyled}`
      : `${sStyled}\n${pStyled}`;
  }
  return pStyled || sStyled;
}

export function mergeDualSubtitles(primaryCues, secondaryCues, options = {}) {
  const minSegmentMs = options.minSegmentMs ?? 80;
  const points = new Set();

  for (const c of primaryCues) {
    points.add(c.start);
    points.add(c.end);
  }
  for (const c of secondaryCues) {
    points.add(c.start);
    points.add(c.end);
  }

  const sortedPoints = Array.from(points).sort((a, b) => a - b);
  if (sortedPoints.length < 2) return [];

  let pIdx = 0;
  let sIdx = 0;
  const merged = [];

  for (let i = 0; i < sortedPoints.length - 1; i++) {
    const segStart = sortedPoints[i];
    const segEnd = sortedPoints[i + 1];
    if (segEnd - segStart < minSegmentMs) continue;

    const mid = (segStart + segEnd) / 2;

    while (pIdx < primaryCues.length && primaryCues[pIdx].end <= segStart) pIdx++;
    while (sIdx < secondaryCues.length && secondaryCues[sIdx].end <= segStart) sIdx++;

    const activeP = [];
    for (let j = pIdx; j < primaryCues.length && primaryCues[j].start < segEnd; j++) {
      if (primaryCues[j].start <= mid && primaryCues[j].end >= mid) {
        activeP.push(primaryCues[j].text);
      }
    }

    const activeS = [];
    for (let j = sIdx; j < secondaryCues.length && secondaryCues[j].start < segEnd; j++) {
      if (secondaryCues[j].start <= mid && secondaryCues[j].end >= mid) {
        activeS.push(secondaryCues[j].text);
      }
    }

    const pText = [...new Set(activeP)].join('\n').trim();
    const sText = [...new Set(activeS)].join('\n').trim();
    if (!pText && !sText) continue;

    const combined = formatDualBlock(pText, sText, options);

    const prev = merged[merged.length - 1];
    if (prev && prev.primary === pText && prev.secondary === sText && Math.abs(segStart - prev.end) <= 120) {
      prev.end = segEnd;
    } else {
      merged.push({
        start: segStart,
        end: segEnd,
        primary: pText,
        secondary: sText,
        text: combined
      });
    }
  }

  return merged;
}

export function pairTranslatedSubtitles(sourceCues, translatedTexts, options = {}) {
  const result = [];
  for (let i = 0; i < sourceCues.length; i++) {
    const cue = sourceCues[i];
    const translated = (translatedTexts[i] || '').trim() || cue.text;
    const text = formatDualBlock(translated, cue.text, options);
    result.push({
      start: cue.start,
      end: cue.end,
      primary: translated,
      secondary: cue.text,
      text
    });
  }
  return result;
}
