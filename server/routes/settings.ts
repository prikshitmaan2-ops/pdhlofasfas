import { Router } from 'express';
import { GenerationProvider } from '../../shared/types.js';
import { testGeminiConnection } from '../ai/geminiExtractor.js';
import { testOpenAIConnection } from '../ai/openaiProcessor.js';
import { getPublicSettings, saveSettings } from '../storage.js';

const VALID_PROVIDERS: GenerationProvider[] = ['gemini', 'groq', 'openrouter', 'ollama', 'openai'];

export const settingsRouter = Router();

settingsRouter.get('/', async (_req, res) => {
  try {
    const settings = await getPublicSettings();
    res.json(settings);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

settingsRouter.post('/', async (req, res) => {
  try {
    const {
      geminiApiKey,
      geminiModel,
      generationProvider,
      generationApiKey,
      generationModel,
      generationBaseUrl,
    } = req.body || {};

    const validProvider = VALID_PROVIDERS.includes(generationProvider as GenerationProvider)
      ? (generationProvider as GenerationProvider)
      : undefined;

    const updated = await saveSettings({
      ...(typeof geminiApiKey === 'string' && geminiApiKey.trim() ? { geminiApiKey } : {}),
      ...(typeof geminiModel === 'string' ? { geminiModel } : {}),
      ...(validProvider ? { generationProvider: validProvider } : {}),
      ...(typeof generationApiKey === 'string' && generationApiKey.trim() ? { generationApiKey } : {}),
      ...(typeof generationModel === 'string' ? { generationModel } : {}),
      ...(typeof generationBaseUrl === 'string' ? { generationBaseUrl } : {}),
    });
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

settingsRouter.post('/test', async (_req, res) => {
  const [gemini, generation] = await Promise.allSettled([
    testGeminiConnection(),
    testOpenAIConnection(),
  ]);
  res.json({
    gemini:
      gemini.status === 'fulfilled'
        ? gemini.value
        : { ok: false, model: '', message: (gemini.reason as Error)?.message || 'Gemini failed' },
    generation:
      generation.status === 'fulfilled'
        ? generation.value
        : {
            ok: false,
            provider: '',
            model: '',
            message: (generation.reason as Error)?.message || 'Generation engine failed',
          },
  });
});
