import { useState, useCallback, useEffect, useRef } from 'react';
import { useSettingsStore } from '@/shared/stores/settingsStore';
import { useSessionStore } from '@/shared/stores/sessionStore';
import { useNotebookStore } from '@/shared/stores/notebookStore';
import { WelcomeModal } from '@/features/welcome/WelcomeModal';
import { Toolbar } from '@/features/toolbar/Toolbar';
import { CanvasPage } from '@/features/canvas/CanvasPage';

import { ProgressScreen } from './ProgressScreen';
import { LearnerSignIn } from './LearnerSignIn';
import { learnerToken } from '@/lib/learnerSession';
import type { SignInDraft } from '@/lib/signInDraft';
import { Toaster } from './Toaster';
import { fetchSourceContent } from '@/lib/fetchSourceContent';
import { executePromptTask } from '@/lib/llm/promptTask';
import { outlineTask } from '@/lib/tasks/outlineTask';
import { runPipeline, type PipelineStep } from '@/lib/pipeline';
import { useToastStore } from '@/shared/stores/toastStore';
import { isDebugMode } from '@/lib/debug';
import { useLatencyStore } from '@/shared/stores/latencyStore';
import { LatencyPanel } from './LatencyPanel';
import { ErrorBoundary } from '@/lib/components/ErrorBoundary';
import { trackEvent } from '@/lib/analytics/events';
import { GoalSetupModal } from '@/features/goal/GoalSetupModal';
import { TodayPage } from '@/features/today/TodayPage';
import { useGoalStore } from '@/shared/stores/goalStore';
import type { SourceProvenance } from '@/shared/types';
import '@/styles/global.css';

export type JourneyStage = 'fetch' | 'outline' | PipelineStep;
export type JourneyState = 'pending' | 'active' | 'done' | 'error';

export interface JourneyProgress {
  stage: JourneyStage;
  label: string;
}

function extractHostname(url: string): string {
  try {
    const u = new URL(url.startsWith('http') ? url : `https://${url}`);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return url.split('/')[0] || url;
  }
}

export function App({ signInDraft = null }: { signInDraft?: SignInDraft | null }) {
  const [resumeDraft, setResumeDraft] = useState(signInDraft);
  const [page, setPage] = useState<'welcome' | 'today' | 'progress' | 'canvas'>('welcome');
  const [showGoalModal, setShowGoalModal] = useState(false);
  const [progress, setProgress] = useState<JourneyProgress>({
    stage: 'fetch',
    label: 'Reading the source\u2026',
  });
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reachedCanvasRef = useRef(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const loadSessions = useSessionStore((s) => s.load);
  const loadGoals = useGoalStore((s) => s.load);
  const sessions = useSessionStore((s) => s.sessions);
  const activeGoalId = useGoalStore((s) => s.activeGoalId);
  const addSessionToGoal = useGoalStore((s) => s.addSessionToGoal);
  const currentId = useSessionStore((s) => s.currentId);
  const select = useSessionStore((s) => s.select);
  const [previewData, setPreviewData] = useState<{
    title: string;
    snippet: string;
    provenance: SourceProvenance;
    url: string;
    onConfirm: () => void;
    onCancel: () => void;
  } | null>(null);

  // Restore canvas or today page on tab reload, and always load sessions & goals on mount
  useEffect(() => {
    const savedPage = sessionStorage.getItem('quizify:page');
    const savedId = signInDraft?.sessionId ?? sessionStorage.getItem('quizify:currentId');
    const needsRestoreCanvas = signInDraft || savedPage === 'canvas';

    (async () => {
      await Promise.all([loadSessions(), loadGoals()]);
      if (needsRestoreCanvas) {
        if (!savedId) return;
        const { select } = useSessionStore.getState();
        await select(savedId);
        if (useSessionStore.getState().currentId) {
          setPage('canvas');
        }
      } else if (savedPage === 'today') {
        setPage('today');
      }
    })();
  }, [loadSessions, loadGoals, signInDraft]);

  // Persist page to sessionStorage (skip 'progress' — can't resume mid-flight)
  useEffect(() => {
    if (page === 'progress') return;
    if (page === 'canvas' || page === 'today') {
      sessionStorage.setItem('quizify:page', page);
    } else {
      sessionStorage.removeItem('quizify:page');
    }
  }, [page]);

  // Persist currentId to sessionStorage for crash-recovery
  useEffect(() => {
    if (currentId) {
      sessionStorage.setItem('quizify:currentId', currentId);
    } else {
      sessionStorage.removeItem('quizify:currentId');
    }
  }, [currentId]);

  // Re-hydrate sessions when the tab becomes visible (handles stale IDB connection)
  useEffect(() => {
    const handler = () => {
      if (document.visibilityState === 'visible') loadSessions();
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [loadSessions]);

  // Warn only while generation is actually in flight. Canvas changes are
  // continuously persisted, so warning on every visit creates alert fatigue.
  useEffect(() => {
    if (!isGenerating) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isGenerating]);

  // Abort in-flight pipeline on unmount (navigating away mid-generation)
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, []);

  const goWelcome = useCallback(() => {
    setResumeDraft(null);
    abortRef.current?.abort();
    abortRef.current = null;
    setProgress({ stage: 'fetch', label: 'Reading the source\u2026' });
    setError(null);
    setPreviewData(null);
    setPage('welcome');
  }, []);

  const handleCancel = goWelcome;

  const handleSelectSession = useCallback(
    async (id: string) => {
      trackEvent('lesson_resumed', { sessionId: id });
      try {
        await select(id);
      } catch (err) {
        console.error('[app] failed to open session %s:', id, err);
        useToastStore
          .getState()
          .add(
            err instanceof Error ? `Couldn't open lesson: ${err.message}` : "Couldn't open lesson.",
            'error',
          );
        return;
      }
      // Typing-completion ids are not session-scoped; a concept id shared with
      // the previous lesson would otherwise skip its animation entirely.
      useNotebookStore.getState().resetTypingForSession();
      setPage('canvas');
    },
    [select],
  );

  const handleGenerate = useCallback(async (url: string) => {
    const { persona } = useSettingsStore.getState();
    if (!persona || abortRef.current) return;

    const abortController = new AbortController();
    abortRef.current = abortController;
    reachedCanvasRef.current = false;
    setError(null);

    const latency = useLatencyStore.getState();
    latency.reset();
    latency.setVisible(isDebugMode());

    try {
      await learnerToken();
      abortController.signal.throwIfAborted();
      trackEvent('generation_started', { source: url });
      setIsGenerating(true);
      setPage('progress');
      // Stage 1 — fetch the source
      latency.startStage('fetch', 'Reading the source\u2026');
      setProgress({ stage: 'fetch', label: 'Reading the source\u2026' });
      const src = await fetchSourceContent(url, { persona, signal: abortController.signal });
      latency.endStage('fetch');

      if (abortController.signal.aborted) throw new DOMException('Aborted', 'AbortError');

      // Fetched pages continue automatically. Only generated/unknown cached
      // material needs an explicit trust checkpoint.
      const isTest = typeof process !== 'undefined' && process.env.NODE_ENV === 'test';
      if (!isTest && src.provenance !== 'fetched') {
        await new Promise<void>((resolve, reject) => {
          const signal = abortController.signal;
          const abortError = () => new DOMException('Aborted', 'AbortError');

          // The Toolbar's "Cancel generation" (and unmount) abort the controller
          // without touching this dialog. Without this listener the promise never
          // settles: handleGenerate suspends forever, `finally` never runs, and
          // isGenerating / the beforeunload guard stay armed for the tab's life.
          if (signal.aborted) {
            setPreviewData(null);
            reject(abortError());
            return;
          }

          const settle = (finish: () => void) => {
            signal.removeEventListener('abort', onAbort);
            setPreviewData(null);
            finish();
          };

          const onAbort = () => settle(() => reject(abortError()));
          const onConfirm = () => settle(resolve);
          const onCancel = () =>
            settle(() => {
              handleCancel();
              reject(abortError());
            });

          signal.addEventListener('abort', onAbort, { once: true });

          let title = '';
          const lines = src.content.split('\n');
          for (const line of lines) {
            const match = line.match(/^#+\s+(.+)$/);
            if (match) {
              title = match[1].trim();
              break;
            }
          }
          if (!title) {
            title = extractHostname(src.url);
          }

          let cleanText = src.content
            .replace(/[#*`_]/g, '')
            .replace(/\[([^\]]+)\]\([^\)]+\)/g, '$1')
            .trim();
          const sentences = cleanText.split(/[.!?]\s+/);
          const snippet = sentences.slice(0, 3).join('. ') + (sentences.length > 3 ? '...' : '.');

          setPreviewData({
            title,
            snippet,
            provenance: src.provenance,
            url: src.url,
            onConfirm,
            onCancel,
          });
        });
      }

      if (abortController.signal.aborted) throw new DOMException('Aborted', 'AbortError');

      // Stage 2 — outline
      latency.startStage('outline', 'Sketching an outline\u2026');
      setProgress({ stage: 'outline', label: 'Sketching an outline\u2026' });
      const outline = await executePromptTask(
        outlineTask,
        {
          persona,
          signal: abortController.signal,
          context: { url },
          onRetry: (info) =>
            useToastStore
              .getState()
              .add(`API busy, retrying\u2026 (${info.attempt + 1}/${info.maxRetries + 1})`),
        },
        src.content,
      );
      latency.endStage('outline');

      if (abortController.signal.aborted) throw new DOMException('Aborted', 'AbortError');

      // Stage 3+ — pipeline (detail, quiz, summary, build)
      const { create: createSession, select } = useSessionStore.getState();
      useNotebookStore.setState({ notebookMode: true, completedTypingNodeIds: {} });
      const session = await createSession({
        url: src.url,
        hostname: extractHostname(src.url),
        name: outline.title,
        sourceProvenance: src.provenance,
        persona,
      });
      if (activeGoalId) {
        await addSessionToGoal(activeGoalId, session.id);
      }
      // Invariant (architecture doc): always `await createSession` then
      // `await select` — unconditionally.
      await select(session.id);

      // Navigate to canvas early so we can stream nodes in real-time
      reachedCanvasRef.current = true;
      setPage('canvas');

      let pipelineStage = '';
      await runPipeline(
        outline.title,
        outline.concepts.map((c) => ({ id: c.id, title: c.title, explanation: c.explanation })),
        persona,
        src.url,
        (p) => {
          // PipelineProgress carries `error` for non-fatal concept/summary
          // failures (pipeline funnels its onNotify('error', …) through here).
          if (p.error) {
            console.error('[app] pipeline error at step %s: %s', p.step, p.error);
            useToastStore.getState().add(`${p.label}: ${p.error}`, 'error');
          }
          setProgress({ stage: p.step, label: p.label });
          if (p.step !== pipelineStage) {
            if (pipelineStage) latency.endStage(pipelineStage);
            pipelineStage = p.step;
          }
          latency.startStage(p.step, p.label);
        },
        abortController.signal,
        session.id,
      );

      if (pipelineStage) latency.endStage(pipelineStage);
      latency.startStage('done', 'Canvas ready!');
      latency.endStage('done');

      if (abortController.signal.aborted) throw new DOMException('Aborted', 'AbortError');
      // Invariant: always `await select` after the pipeline completes.
      await select(session.id);
      trackEvent('generation_completed', { sessionId: session.id });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        console.error('[app] generation aborted by user', err);
        setPage('welcome');
        return;
      }
      console.error('[app] generate failed:', err);
      const msg = err instanceof Error ? err.message : 'Something went wrong.';
      setError(msg);
      if (reachedCanvasRef.current) {
        useToastStore.getState().add(`Generation paused: ${msg}`);
      } else {
        setPage('welcome');
      }
    } finally {
      setIsGenerating(false);
      abortRef.current = null;
    }
  }, []);

  const main =
    page === 'progress' ? (
      <div key="progress" className="pageEnter">
        <Toolbar isGenerating={isGenerating} onCancelGeneration={handleCancel} />
        <ProgressScreen
          progress={progress}
          error={error}
          onCancel={handleCancel}
          previewData={previewData}
        />
      </div>
    ) : page === 'canvas' ? (
      <div key="canvas" className={isGenerating ? 'pageEnterInstant' : 'pageEnter'}>
        <Toolbar isGenerating={isGenerating} onCancelGeneration={handleCancel} />
        <CanvasPage progress={progress} isGenerating={isGenerating} onHome={goWelcome} resumeDraft={resumeDraft?.sessionId === currentId ? resumeDraft : null} />
      </div>
    ) : page === 'today' ? (
      <div key="today" className="pageEnter">
        <Toolbar isGenerating={isGenerating} onCancelGeneration={handleCancel} />
        <TodayPage
          onSelectSession={handleSelectSession}
          onNewGoal={() => setShowGoalModal(true)}
          onNewSource={() => setPage('welcome')}
        />
      </div>
    ) : (
      <div key="welcome" className="pageEnter">
        <WelcomeModal
          onGenerate={handleGenerate}
          error={error ?? undefined}
          onClearError={() => setError(null)}
          sessions={sessions}
          onSelectSession={handleSelectSession}
        />
      </div>
    );

  return (
    <ErrorBoundary
      name="App"
      fallback={(error: Error, reset: () => void) => (
        <div style={{ padding: 40, textAlign: 'center', fontFamily: 'var(--font-ui, sans-serif)' }}>
          <h2 style={{ marginBottom: 8 }}>Something went wrong</h2>
          <p style={{ color: 'var(--text-secondary, #888)', marginBottom: 16 }}>{error.message}</p>
          <button
            onClick={() => {
              reset();
              window.location.reload();
            }}
            style={{
              padding: '8px 20px',
              borderRadius: 6,
              border: 'none',
              background: 'var(--accent, #4f46e5)',
              color: '#fff',
              cursor: 'pointer',
              fontSize: 14,
            }}
          >
            Reload
          </button>
        </div>
      )}
    >
      {main}
      <LearnerSignIn />
      {showGoalModal && (
        <GoalSetupModal
          onComplete={() => {
            setShowGoalModal(false);
            setPage('welcome');
          }}
          onSkip={() => setShowGoalModal(false)}
        />
      )}
      {import.meta.env.DEV && <LatencyPanel />}
      <Toaster />
    </ErrorBoundary>
  );
}
