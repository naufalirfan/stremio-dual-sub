import { getLanguage } from '../languages.js';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';

async function callGroq({ apiKey, model, prompt, jsonMode = true, timeoutMs = 25000 }) {
  const body = {
    model,
    messages: [
      {
        role: 'system',
        content: 'You are a professional subtitle translator. Output ONLY valid JSON without markdown or extra text.'
      },
      { role: 'user', content: prompt }
    ],
    temperature: 0.2,
    max_tokens: 4096,
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {})
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(GROQ_CHAT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const data = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = data?.error?.message || `HTTP ${res.status}`;
      throw new Error(`Groq API error: ${msg}`);
    }

    const msg = data?.choices?.[0]?.message;
    const text = (msg?.content || '').trim();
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
    `Translate every subtitle entry from ${sourceLangName} into natural, concise ${targetLangName}.`,
    `Return ONLY a JSON object with exact keys "0" to "${texts.length - 1}".`,
    `Input JSON:`,
    JSON.stringify(payload)
  ].join('\n');

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const raw = await callGroq({ apiKey, model, prompt, jsonMode: true, timeoutMs: 25000 });
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
      const parsed = JSON.parse(cleaned);
      if (parsed && typeof parsed === 'object') {
        return texts.map((orig, idx) => {
          const val = parsed[String(idx)];
          return typeof val === 'string' && val.trim() ? val.trim() : orig;
        });
      }
    } catch {
      if (attempt === 1) return texts;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return texts;
}

export async function translateCuesWithGroq({
  cues,
  sourceLang,
  targetLang,
  apiKey,
  model = 'openai/gpt-oss-20b'
}) {
  if (!apiKey) {
    throw new Error('Groq API key is required for Groq translation');
  }

  const sourceLangName = getLanguage(sourceLang).name;
  const targetLangName = getLanguage(targetLang).name;

  const chunkSize = 55;
  const concurrency = 4;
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

export async function testGroq(config) {
  const started = Date.now();
  if (!config.groqApiKey) {
    return {
      provider: 'groq',
      name: 'Groq AI (Fallback Cepat)',
      ok: false,
      skipped: true,
      latencyMs: 0,
      message: 'API Key belum diisi (opsional sebagai fallback AI jika Gemini sedang penuh).'
    };
  }

  const model = config.groqModel || 'openai/gpt-oss-20b';
  try {
    const out = await callGroq({
      apiKey: config.groqApiKey,
      model,
      prompt: '{"reply":"OK"} — return this exact JSON object.',
      jsonMode: true,
      timeoutMs: 12000
    });
    return {
      provider: 'groq',
      name: `Groq AI (${model})`,
      ok: true,
      latencyMs: Date.now() - started,
      message: `API Key valid & model "${model}" aktif (${out.slice(0, 30) || 'OK'}).`
    };
  } catch (err) {
    return {
      provider: 'groq',
      name: `Groq AI (${model})`,
      ok: false,
      latencyMs: Date.now() - started,
      message: err.message || 'Gagal terhubung ke Groq API.'
    };
  }
}
