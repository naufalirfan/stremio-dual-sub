import { translateCuesWithGemini } from './gemini.js';
import { translateCuesWithGroq } from './groq.js';

/**
 * Smart AI translator: supports Gemini AI, Groq AI, and automatic failover (Gemini -> Groq).
 */
export async function translateCuesSmart({ cues, sourceLang, targetLang, config }) {
  const pref = config.aiProvider || 'auto';
  const hasGemini = Boolean(config.geminiApiKey);
  const hasGroq = Boolean(config.groqApiKey);

  if (pref === 'groq' && hasGroq) {
    return await translateCuesWithGroq({
      cues,
      sourceLang,
      targetLang,
      apiKey: config.groqApiKey,
      model: config.groqModel
    });
  }

  if (pref === 'gemini' && hasGemini) {
    return await translateCuesWithGemini({
      cues,
      sourceLang,
      targetLang,
      apiKey: config.geminiApiKey,
      model: config.geminiModel
    });
  }

  // Auto mode: try Gemini first, seamlessly fall back to Groq if Gemini errors or is unavailable
  if (hasGemini) {
    try {
      return await translateCuesWithGemini({
        cues,
        sourceLang,
        targetLang,
        apiKey: config.geminiApiKey,
        model: config.geminiModel
      });
    } catch (err) {
      if (hasGroq) {
        console.warn('[translator] Gemini failed, falling back to Groq:', err.message);
        return await translateCuesWithGroq({
          cues,
          sourceLang,
          targetLang,
          apiKey: config.groqApiKey,
          model: config.groqModel
        });
      }
      throw err;
    }
  }

  if (hasGroq) {
    return await translateCuesWithGroq({
      cues,
      sourceLang,
      targetLang,
      apiKey: config.groqApiKey,
      model: config.groqModel
    });
  }

  throw new Error('No AI translator API key configured (Gemini or Groq)');
}
