import { useEffect, useRef } from 'react';
import { useSignInPrompt } from '@/lib/learnerSession';
import { saveSignInDraft } from '@/lib/signInDraft';
import { GoogleSignInButton } from '../../../ai/src/components/GoogleButton';
import { googleLoginUrl } from '../../../../src/lib/auth/browser';

export function LearnerSignIn() {
  const open = useSignInPrompt((state) => state.open);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className="learnerSignIn" aria-labelledby="learner-sign-in" onKeyDown={(event) => event.stopPropagation()} onClose={() => useSignInPrompt.setState({ open: false, draft: null })}>
      <h2 id="learner-sign-in">Sign in to use Hasit AI</h2>
      <p>Generating a lesson or grading a written answer uses your Hasit AI credits.</p>
      <p>You’ll return here with your draft ready. Sign-in alone uses no credits.</p>
      <GoogleSignInButton href={googleLoginUrl('quizify')} onContinue={() => saveSignInDraft(useSignInPrompt.getState().draft)} />
      <button type="button" onClick={() => ref.current?.close()}>Keep studying locally</button>
    </dialog>
  );
}
