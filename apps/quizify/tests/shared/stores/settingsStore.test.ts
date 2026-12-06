import { describe, it, expect, beforeEach } from 'vitest';
import { useSettingsStore } from '@/shared/stores/settingsStore';

describe('settingsStore', () => {
  beforeEach(() => {
    localStorage.clear();
    useSettingsStore.setState({ persona: null });
  });

  describe('initial state from localStorage', () => {
    it('loads persona from localStorage', async () => {
      vi.resetModules();
      localStorage.setItem('quizify:persona', 'curious');
      const { useSettingsStore: reloadedStore } = await import('@/shared/stores/settingsStore');
      const { persona } = reloadedStore.getState();
      expect(persona).toBe('curious');
    });
  });

  describe('setPersona', () => {
    it('updates persona in store and localStorage', () => {
      useSettingsStore.getState().setPersona('expert');
      expect(useSettingsStore.getState().persona).toBe('expert');
      expect(localStorage.getItem('quizify:persona')).toBe('expert');
    });
  });

  describe('hasPersona', () => {
    it('returns false when persona is null', () => {
      expect(useSettingsStore.getState().hasPersona()).toBe(false);
    });

    it('returns true when persona is set', () => {
      useSettingsStore.getState().setPersona('curious');
      expect(useSettingsStore.getState().hasPersona()).toBe(true);
    });
  });

  // Theme deliberately does not live here: /theme.js owns the shared `theme`
  // key, and the generated head bootstrap applies it before first paint. A
  // second store copy would be a second source of truth.
  it('does not carry theme state', () => {
    expect('theme' in useSettingsStore.getState()).toBe(false);
  });
});
