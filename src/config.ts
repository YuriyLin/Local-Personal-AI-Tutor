export const DEFAULT_OLLAMA_MODEL = 'qwen3.5:0.8b';

export const CLI_REASONING_LEVELS = {
  'antigravity-cli': ['low', 'medium', 'high', 'xhigh', 'max'],
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  'codex-cli': ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
} as const;

export function ollamaUrl(): string {
  return (process.env.OLLAMA_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '');
}

export const DEFAULT_MINERU_URL = 'http://127.0.0.1:8000';

export function isLoopbackHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      parsed.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname) &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function normalizeMineruUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length > 200 || !isLoopbackHttpUrl(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname.replace(/\/+$/, '');
    return `${parsed.origin}${pathname}`;
  } catch {
    return null;
  }
}

export function mineruUrl(override?: string | null): string {
  const candidate =
    typeof override === 'string' && override.trim()
      ? override.trim()
      : process.env.AITA_MINERU_URL?.trim() || DEFAULT_MINERU_URL;
  return candidate.replace(/\/+$/, '');
}

export function embeddingModel(): string {
  return process.env.AITA_EMBED_MODEL?.trim() || 'bge-m3';
}

export function denseSimilarityThreshold(): number | null {
  const raw = process.env.AITA_DENSE_MIN_SIMILARITY?.trim();
  if (!raw) return 0.48;
  const value = Number(raw);
  return Number.isFinite(value) && value >= -1 && value <= 1 ? value : null;
}

// These model names reflect local test observations, not a general model ranking.
export const MODEL_RELIABILITY_CAUTIONS: Readonly<Record<string, readonly string[]>> = {
  ollama: ['qwen3.5:0.8b', 'qwen3.5:0.8b:latest', 'qwen3.5:2b', 'qwen3.5:2b:latest'],
};

export function hasModelReliabilityCaution(provider: string, model: string): boolean {
  return (MODEL_RELIABILITY_CAUTIONS[provider] || []).includes(model.toLowerCase());
}
