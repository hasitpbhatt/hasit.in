import { SUMMARY_NODE_ID } from '@/shared/types';

// Only the interrupted editor crosses the redirect. The notebook itself stays in IndexedDB.
export interface SignInDraft {
  sessionId: string;
  nodeId: string;
  answer: string;
  questionIndex?: number;
}

const key = 'quizify:sign-in-draft';

export function saveSignInDraft(draft: SignInDraft | null) {
  if (draft) sessionStorage.setItem(key, JSON.stringify(draft));
  else sessionStorage.removeItem(key);
}

export function takeSignInDraft(): SignInDraft | null {
  const raw = sessionStorage.getItem(key);
  if (!raw) return null;
  sessionStorage.removeItem(key);
  try {
    const draft = JSON.parse(raw);
    if (typeof draft?.sessionId !== 'string' || typeof draft.nodeId !== 'string' || typeof draft.answer !== 'string') return null;
    if (draft.nodeId === SUMMARY_NODE_ID && !(Number.isSafeInteger(draft.questionIndex) && draft.questionIndex >= 0)) return null;
    return draft;
  } catch {
    return null;
  }
}
