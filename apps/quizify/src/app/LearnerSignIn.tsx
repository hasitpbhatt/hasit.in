import { useEffect, useRef } from 'react';
import { googleLoginUrl, useSignInPrompt } from '@/lib/learnerSession';

export function LearnerSignIn() {
  const open = useSignInPrompt((state) => state.open);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (open) ref.current?.showModal();
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} className="learnerSignIn" aria-labelledby="learner-sign-in" onClose={() => useSignInPrompt.setState({ open: false })}>
      <h2 id="learner-sign-in">Sign in to use Hasit AI</h2>
      <p>Generating a lesson or grading a written answer uses your Hasit AI credits.</p>
      <p>Sign in in a new tab, then return here and try again. Your notebook stays open.</p>
      <a href={googleLoginUrl} target="_blank" rel="noopener noreferrer" onClick={() => ref.current?.close()}>Sign in with Google</a>{' '}
      <button type="button" onClick={() => ref.current?.close()}>Keep studying locally</button>
    </dialog>
  );
}
