import { PROVIDER, getGradingModel, getApiBase, getDefaultModel, getFallbackModel, getContentModel } from '@/lib/llm/providers';

/**
 * The browser names exactly one model. `/api/chat` ignores it and uses the pool
 * alias pinned on the server, so a stale name here cannot spend a different
 * model's budget.
 */
const MODEL = 'deepseek-v4-1-flash';

describe('PROVIDER config', () => {
  it('apiBase is /api/chat', () => {
    expect(PROVIDER.apiBase).toBe('/api/chat');
  });

  it('routes every task to the single pool alias', () => {
    expect(PROVIDER.defaultModel).toBe(MODEL);
    expect(PROVIDER.fallbackModel).toBe(MODEL);
    expect(PROVIDER.gradingModel).toBe(MODEL);
    expect(PROVIDER.contentModel).toBe(MODEL);
    expect(PROVIDER.quizModel).toBe(MODEL);
    expect(PROVIDER.summaryModel).toBe(MODEL);
  });

  it('allowStreamingSplit is true', () => {
    expect(PROVIDER.allowStreamingSplit).toBe(true);
  });
});

describe('helper functions', () => {
  it('getDefaultModel returns PROVIDER.defaultModel', () => {
    expect(getDefaultModel()).toBe(PROVIDER.defaultModel);
  });

  it('getFallbackModel returns PROVIDER.fallbackModel', () => {
    expect(getFallbackModel()).toBe(PROVIDER.fallbackModel);
  });

  it('getGradingModel returns PROVIDER.gradingModel', () => {
    expect(getGradingModel()).toBe(PROVIDER.gradingModel);
  });

  it('getContentModel returns PROVIDER.contentModel', () => {
    expect(getContentModel()).toBe(PROVIDER.contentModel);
  });

  it('getApiBase returns PROVIDER.apiBase', () => {
    expect(getApiBase()).toBe(PROVIDER.apiBase);
  });
});
