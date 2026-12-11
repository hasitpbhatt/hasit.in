import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/global.css';
import '@/styles/notebook.css';
import { App } from '@/app/App';
import { exchangeLogin, useSignInPrompt } from '@/lib/learnerSession';
import { takeSignInDraft } from '@/lib/signInDraft';
import { useToastStore } from '@/shared/stores/toastStore';

window.addEventListener('unhandledrejection', (event) => {
  console.error('[unhandledrejection]', event.reason);
});

const root = createRoot(document.getElementById('root')!);
const draft = takeSignInDraft();
function openNotebook() {
  root.render(<StrictMode><App signInDraft={draft} /></StrictMode>);
}
const url = new URL(location.href);
const code = url.searchParams.get('code');
if (code && url.searchParams.has('session')) {
  url.searchParams.delete('code');
  url.searchParams.delete('session');
  history.replaceState(null, '', url);
  root.render(<main role="status">Finishing Google sign-in…</main>);
  void exchangeLogin(code).then(
    () => {
      useToastStore.getState().add(draft ? 'Signed in. Submit your answer when ready.' : 'Signed in. Continue when you’re ready.', 'success');
      openNotebook();
    },
    () => {
      useToastStore.getState().add('Sign-in could not be completed. You can try again.', 'error');
      useSignInPrompt.setState({ open: true, draft });
      openNotebook();
    },
  );
} else {
  if (url.searchParams.has('error')) {
    useToastStore.getState().add('Google sign-in was not completed. Your draft is ready when you are.', 'info');
    url.searchParams.delete('error');
    history.replaceState(null, '', url);
  }
  openNotebook();
}
