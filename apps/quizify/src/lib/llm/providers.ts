export interface ProviderConfig {
  apiBase: string;
  defaultModel: string;
  fallbackModel: string;
  gradingModel: string;
  contentModel: string;
  quizModel: string;
  summaryModel: string;
  allowStreamingSplit: boolean;
}

/**
 * There is exactly one server-owned model: the pool alias pinned in
 * `AI_APP_MODEL`. The browser may still send `model`, but `/api/chat` ignores
 * it, so keeping a single alias here removes the old per-task Mistral names
 * from the client bundle as well.
 */
const MODEL = 'deepseek-v4-1-flash';

export const PROVIDER: ProviderConfig = {
  apiBase: '/api/chat',
  defaultModel: MODEL,
  fallbackModel: MODEL,
  gradingModel: MODEL,
  contentModel: MODEL,
  quizModel: MODEL,
  summaryModel: MODEL,
  allowStreamingSplit: true,
};

export function getDefaultModel(): string {
  return PROVIDER.defaultModel;
}

export function getFallbackModel(): string {
  return PROVIDER.fallbackModel;
}

export function getGradingModel(): string {
  return PROVIDER.gradingModel;
}

export const CONTENT_MODEL_CASCADE = [MODEL];

export const SUMMARY_MODEL_CASCADE = [MODEL];

export function getContentModelAt(index: number): string {
  return CONTENT_MODEL_CASCADE[Math.min(index, CONTENT_MODEL_CASCADE.length - 1)];
}

export function getSummaryModelAt(index: number): string {
  return SUMMARY_MODEL_CASCADE[Math.min(index, SUMMARY_MODEL_CASCADE.length - 1)];
}

export function getContentModel(): string {
  return PROVIDER.contentModel;
}

export function getQuizModel(): string {
  return PROVIDER.quizModel;
}

export function getSummaryModel(): string {
  return PROVIDER.summaryModel;
}

export function getApiBase(): string {
  return PROVIDER.apiBase;
}
