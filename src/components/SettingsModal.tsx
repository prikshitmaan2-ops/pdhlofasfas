import { useState } from 'react';
import { GenerationProvider, PublicAppSettings } from '../../shared/types';
import { api } from '../api';

interface Props {
  settings: PublicAppSettings;
  onClose: () => void;
  onUpdated: (settings: PublicAppSettings) => void;
}

const PROVIDER_PRESETS: Record<
  GenerationProvider,
  { label: string; defaultModel: string; defaultBaseUrl: string; hint: string; needsKey: boolean }
> = {
  gemini: {
    label: 'Gemini API (Free Tier — uses your Gemini Key)',
    defaultModel: 'gemini-3.5-flash-lite',
    defaultBaseUrl: '',
    hint: 'Uses your Gemini API key above. Recommended: gemini-3.5-flash-lite, gemini-3.5-flash, gemini-4-hydrogen.',
    needsKey: false,
  },
  groq: {
    label: 'Groq API (Free Tier — Llama 3.3 70B)',
    defaultModel: 'llama-3.3-70b-versatile',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
    hint: 'Fast free developer tier at console.groq.com.',
    needsKey: true,
  },
  openrouter: {
    label: 'OpenRouter (Free :free Models)',
    defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    hint: 'Supports free community models on openrouter.ai.',
    needsKey: true,
  },
  ollama: {
    label: 'Ollama (100% Free & Local)',
    defaultModel: 'llama3.2',
    defaultBaseUrl: 'http://localhost:11434/v1',
    hint: 'Runs offline on your PC via Ollama. No API key required.',
    needsKey: false,
  },
  openai: {
    label: 'OpenAI API (Paid)',
    defaultModel: 'gpt-4o-mini',
    defaultBaseUrl: '',
    hint: 'Uses standard OpenAI billing at platform.openai.com.',
    needsKey: true,
  },
};

export function SettingsModal({ settings, onClose, onUpdated }: Props) {
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState(settings.geminiModel);

  const [generationProvider, setGenerationProvider] = useState<GenerationProvider>(
    settings.generationProvider
  );
  const [generationApiKey, setGenerationApiKey] = useState('');
  const [generationModel, setGenerationModel] = useState(settings.generationModel);
  const [generationBaseUrl, setGenerationBaseUrl] = useState(settings.generationBaseUrl);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [adminToken, setAdminToken] = useState('');
  const [unlockAdmin, setUnlockAdmin] = useState(false);
  const [error, setError] = useState('');
  const [testResult, setTestResult] = useState<{
    gemini: { ok: boolean; model: string; message: string };
    generation: { ok: boolean; provider: string; model: string; message: string };
  } | null>(null);

  const preset = PROVIDER_PRESETS[generationProvider];

  function handleProviderChange(next: GenerationProvider) {
    setGenerationProvider(next);
    const p = PROVIDER_PRESETS[next];
    setGenerationModel(p.defaultModel);
    setGenerationBaseUrl(p.defaultBaseUrl);
    setGenerationApiKey('');
  }

  const isLocked = Boolean(settings.settingsLocked && !unlockAdmin);

  async function handleSave() {
    setSaving(true);
    setError('');
    try {
      const updated = await api.saveSettings(
        {
          ...(geminiApiKey.trim() ? { geminiApiKey } : {}),
          geminiModel,
          generationProvider,
          ...(generationApiKey.trim() ? { generationApiKey } : {}),
          generationModel,
          generationBaseUrl,
        },
        adminToken.trim() || undefined
      );
      onUpdated(updated);
      setGeminiApiKey('');
      setGenerationApiKey('');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setError('');
    try {
      const res = await api.testConnections();
      setTestResult(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="sheet modal-sheet" role="dialog" aria-modal="true" aria-label="API Keys and Models">
        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">§</span>
              <span className="q-label" id="settings-title">API keys &amp; model configuration</span>
            </div>
            <button type="button" className="btn-ghost" onClick={onClose}>
              Close
            </button>
          </div>
          <div
            className="row"
            style={{
              justifyContent: 'space-between',
              padding: '8px 12px',
              border: '1.5px solid var(--ink)',
              marginBottom: '12px',
              background: 'color-mix(in srgb, var(--bg) 50%, var(--sheet))',
            }}
          >
            <span className="row" style={{ fontSize: '0.875rem' }}>
              <span
                className={`status-dot ${settings.hasGeminiKey && settings.hasGenerationKey ? '' : 'warn'}`}
                aria-hidden="true"
              />
              <strong>
                {settings.hasGeminiKey && settings.hasGenerationKey
                  ? 'Gemini connected'
                  : 'Connection incomplete'}
              </strong>
            </span>
            <span className="muted" style={{ fontSize: '0.8125rem' }}>
              Extraction: {settings.geminiModel} · Notes: {settings.generationProvider} ({settings.generationModel})
            </span>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: '0.875rem' }}>
            {settings.settingsLocked
              ? 'Server-managed AI configuration. Guests share the host API pool with per-workspace rate limiting.'
              : 'Saved locally in data/settings.json. Automatic fallback switches to healthy models if a primary model fails.'}
          </p>
        </div>

        {isLocked ? (
          <div className="q">
            <div className="q-head">
              <div className="q-title">
                <span className="q-num">1.</span>
                <span className="q-label">Host configuration</span>
              </div>
              <span className="mark-tag">Protected</span>
            </div>
            <p style={{ margin: '0 0 12px', fontSize: '0.9375rem' }}>
              API keys are locked on this hosted deployment so visitors cannot view or modify shared keys.
            </p>
            <button
              type="button"
              className="link-btn"
              onClick={() => setUnlockAdmin(true)}
            >
              I am the host admin (unlock editing)
            </button>
          </div>
        ) : (
          <>
            {settings.settingsLocked && (
              <div className="q">
                <label className="q-meta" htmlFor="admin-token-input" style={{ display: 'block', marginBottom: '4px' }}>
                  Admin Token (SETTINGS_ADMIN_TOKEN)
                </label>
                <input
                  id="admin-token-input"
                  type="password"
                  className="line"
                  placeholder="Enter admin token to save changes"
                  value={adminToken}
                  onChange={(e) => setAdminToken(e.target.value)}
                />
              </div>
            )}
            <div className="q">
              <div className="q-head">
                <div className="q-title">
                  <span className="q-num">1.</span>
                  <span className="q-label">Extraction &amp; Vision — Gemini API</span>
                </div>
                <span className="q-meta">
                  {settings.hasGeminiKey ? `Saved (${settings.geminiKeyPreview})` : 'Not set'}
                </span>
              </div>

          <div style={{ marginBottom: '0.9rem' }}>
            <label className="q-meta" htmlFor="gemini-key-input" style={{ display: 'block', marginBottom: '0.25rem' }}>
              Gemini API Key(s) (comma-separated for backup keys; leave blank to keep existing)
            </label>
            <input
              id="gemini-key-input"
              type="password"
              className="line"
              placeholder="AIza... or key1, key2"
              value={geminiApiKey}
              onChange={(e) => setGeminiApiKey(e.target.value)}
            />
          </div>

          <div>
            <label className="q-meta" htmlFor="gemini-model-input" style={{ display: 'block', marginBottom: '0.25rem' }}>
              Gemini Extraction Model
            </label>
            <input
              id="gemini-model-input"
              className="line"
              value={geminiModel}
              onChange={(e) => setGeminiModel(e.target.value)}
              placeholder="gemini-3.5-flash-lite"
            />
          </div>
        </div>

        <div className="q">
          <div className="q-head">
            <div className="q-title">
              <span className="q-num">2.</span>
              <span className="q-label">Processing &amp; Generation Engine</span>
            </div>
            <span className="q-meta">
              {settings.hasGenerationKey ? `Ready (${settings.generationKeyPreview})` : 'Key needed'}
            </span>
          </div>

          <div style={{ marginBottom: '0.9rem' }}>
            <label className="q-meta" htmlFor="gen-provider-select" style={{ display: 'block', marginBottom: '0.35rem' }}>
              Provider
            </label>
            <select
              id="gen-provider-select"
              className="exam-select"
              value={generationProvider}
              onChange={(e) => handleProviderChange(e.target.value as GenerationProvider)}
            >
              {(Object.keys(PROVIDER_PRESETS) as GenerationProvider[]).map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_PRESETS[p].label}
                </option>
              ))}
            </select>
            <p className="muted" style={{ fontSize: '0.82rem', margin: '0.4rem 0 0' }}>
              {preset.hint}
            </p>
          </div>

          {preset.needsKey && (
            <div style={{ marginBottom: '0.9rem' }}>
              <label className="q-meta" htmlFor="gen-key-input" style={{ display: 'block', marginBottom: '0.25rem' }}>
                Provider API Key(s) (comma-separated for backup keys; leave blank to keep existing)
              </label>
              <input
                id="gen-key-input"
                type="password"
                className="line"
                placeholder="Paste key or key1, key2..."
                value={generationApiKey}
                onChange={(e) => setGenerationApiKey(e.target.value)}
              />
            </div>
          )}

          {settings.failoverSummary && settings.failoverSummary.length > 0 && (
            <p className="muted" style={{ fontSize: '0.8rem', margin: '0.5rem 0 0' }}>
              Auto-failover pool ready:{' '}
              {settings.failoverSummary
                .map((x) => `${x.provider} (${x.keyCount} key${x.keyCount > 1 ? 's' : ''})`)
                .join(' -> ')}
            </p>
          )}

          <div style={{ marginBottom: generationProvider !== 'gemini' ? '0.9rem' : 0 }}>
            <label className="q-meta" htmlFor="gen-model-input" style={{ display: 'block', marginBottom: '0.25rem' }}>
              Generation Model
            </label>
            <input
              id="gen-model-input"
              className="line"
              value={generationModel}
              onChange={(e) => setGenerationModel(e.target.value)}
            />
          </div>

          {generationProvider !== 'gemini' && (
            <div>
              <label className="q-meta" htmlFor="gen-baseurl-input" style={{ display: 'block', marginBottom: '0.25rem' }}>
                Base URL
              </label>
              <input
                id="gen-baseurl-input"
                className="line"
                value={generationBaseUrl}
                onChange={(e) => setGenerationBaseUrl(e.target.value)}
                placeholder="https://..."
              />
            </div>
          )}
        </div>
          </>
        )}

        {error && (
          <div className="err-strip" style={{ marginTop: '1rem', marginBottom: 0 }}>
            <span>{error}</span>
          </div>
        )}

        {testResult && (
          <div className="q" style={{ paddingTop: '1rem' }}>
            <div className="row" style={{ marginBottom: '0.4rem' }}>
              <span className={`mark-tag ${testResult.gemini.ok ? 'hl' : 'red'}`}>
                {testResult.gemini.ok ? 'PASS' : 'FAIL'}
              </span>
              <strong>Extraction ({testResult.gemini.model}):</strong> {testResult.gemini.message}
            </div>
            <div className="row">
              <span className={`mark-tag ${testResult.generation.ok ? 'hl' : 'red'}`}>
                {testResult.generation.ok ? 'PASS' : 'FAIL'}
              </span>
              <strong>
                Generation ({testResult.generation.provider} / {testResult.generation.model}):
              </strong>{' '}
              {testResult.generation.message}
            </div>
          </div>
        )}

        <div className="row" style={{ justifyContent: 'flex-end', marginTop: '24px' }}>
          <button type="button" className="btn-ghost" onClick={handleTest} disabled={testing}>
            {testing ? 'Testing...' : 'Test connections'}
          </button>
          {!isLocked && (
            <button type="button" className="btn-row-primary" onClick={handleSave} disabled={saving}>
              {saving ? 'Saving...' : 'Save settings'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
