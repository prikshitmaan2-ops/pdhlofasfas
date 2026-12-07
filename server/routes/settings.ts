import { Router } from 'express';
import { GenerationProvider } from '../../shared/types.js';
import { testGeminiConnection } from '../ai/geminiExtractor.js';
import { toUserFacingError } from '../ai/modelFallback.js';
import { testOpenAIConnection } from '../ai/openaiProcessor.js';
import { rateLimit } from '../middleware/requestContext.js';
import {
  getPublicSettings,
  hasValidAdminToken,
  isSettingsLocked,
  saveSettings,
} from '../storage.js';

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
    const adminHeader = req.headers['x-admin-token'];
    const token = Array.isArray(adminHeader) ? adminHeader[0] : adminHeader;
    if (isSettingsLocked() && !hasValidAdminToken(token)) {
      res.status(403).json({
        error:
          'Settings are locked on this deployment so guests cannot modify server API keys.',
      });
      return;
    }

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

settingsRouter.post(
  '/test',
  rateLimit({
    bucket: 'settings_test',
    maxRequests: 5,
    windowSeconds: 60,
    message: 'Too many connection test requests.',
  }),
  async (_req, res) => {
    const [gemini, generation] = await Promise.allSettled([
      testGeminiConnection(),
      testOpenAIConnection(),
    ]);
    res.json({
      gemini:
        gemini.status === 'fulfilled'
          ? gemini.value
          : { ok: false, model: '', message: toUserFacingError(gemini.reason, 'Gemini check failed.') },
      generation:
        generation.status === 'fulfilled'
          ? generation.value
          : {
              ok: false,
              provider: '',
              model: '',
              message: toUserFacingError(generation.reason, 'Generation engine check failed.'),
            },
    });
  }
);
