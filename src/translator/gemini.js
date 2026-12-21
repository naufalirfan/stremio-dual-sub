import { getLanguage } from '../languages.js';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

async function callGemini({ apiKey, model, prompt, jsonMode = true, timeoutMs = 25000 }) {
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = {
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.2,
      ...(jsonMode ? { responseMimeType: 'application/json' } : {})
    }
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Gemini API error: ${msg}`);
    }

    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return text;
  } finally {
    clearTimeout(timer);
  }
}

async function translateBatch({ texts, sourceLangName, targetLangName, apiKey, model }) {
  const payload = {};
  for (let i = 0; i < texts.length; i++) {
    payload[String(i)] = texts[i];
  }

  const prompt = [
    `You are a professional movie subtitle translator.`,
    `Translate every subtitle entry from ${sourceLangName} into natural, concise ${targetLangName}.`,
    `Rules:`,
    `- Return ONLY a valid JSON object with the exact same numeric string keys ("0" to "${texts.length - 1}").`,
    `- Keep line breaks (\\n) minimal and readable for TV/mobile screens.`,
    `- Do not add explanations, notes, or markdown.`,
    `- Keep proper nouns natural.`,
    ``,
    `Input JSON:`,
    JSON.stringify(payload)
  ].join('\n');

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await callGemini({ apiKey, model, prompt, jsonMode: true, timeoutMs: 25000 });
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object') {
        return texts.map((orig, idx) => {
          const val = parsed[String(idx)];
          return typeof val === 'string' && val.trim() ? val.trim() : orig;
        });
      }
    } catch (err) {
      if (attempt === 1) {
        // Fallback gracefully to original text so playback never breaks
        return texts;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return texts;
}

/**
 * Parallel chunked translation optimized for Vercel 60s serverless window.
 */
export async function translateCuesWithGemini({
  cues,
  sourceLang,
  targetLang,
  apiKey,
  model = 'gemini-2.5-flash'
}) {
  if (!apiKey) {
    throw new Error('Gemini API key is required for AI translation');
  }

  const sourceLangName = getLanguage(sourceLang).name;
  const targetLangName = getLanguage(targetLang).name;

  const chunkSize = 75;
  const concurrency = 5;
  const chunks = [];
  for (let i = 0; i < cues.length; i += chunkSize) {
    chunks.push({
      startIdx: i,
      texts: cues.slice(i, i + chunkSize).map((c) => c.text)
    });
  }

  const results = new Array(cues.length);
  let cursor = 0;

  async function worker() {
    while (cursor < chunks.length) {
      const idx = cursor++;
      const chunk = chunks[idx];
      const translated = await translateBatch({
        texts: chunk.texts,
        sourceLangName,
        targetLangName,
        apiKey,
        model
      });
      for (let j = 0; j < translated.length; j++) {
        results[chunk.startIdx + j] = translated[j];
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, chunks.length) }, () => worker());
  await Promise.all(workers);

  return results;
}

export async function testGemini(config) {
  const started = Date.now();
  if (!config.geminiApiKey) {
    return {
      provider: 'gemini',
      name: 'Google Gemini AI',
      ok: false,
      skipped: true,
      latencyMs: 0,
      message: 'API Key belum diisi (diperlukan untuk terjemahan AI otomatis jika subtitle bahasa utama tidak tersedia).'
    };
  }

  const model = config.geminiModel || 'gemini-2.5-flash';
  try {
    const out = await callGemini({
      apiKey: config.geminiApiKey,
      model,
      prompt: 'Reply with ONLY the word OK.',
      jsonMode: false,
      timeoutMs: 12000
    });
    return {
      provider: 'gemini',
      name: `Google Gemini AI (${model})`,
      ok: true,
      latencyMs: Date.now() - started,
      message: `API Key valid & model "${model}" merespons ("${out.trim().slice(0, 20)}").`
    };
  } catch (err) {
    return {
      provider: 'gemini',
      name: `Google Gemini AI (${model})`,
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke Gemini API.'
    };
  }
}
