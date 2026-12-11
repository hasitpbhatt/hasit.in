import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@/styles/global.css';
import '@/styles/notebook.css';
import { App } from '@/app/App';
import { exchangeLogin, googleLoginUrl } from '@/lib/learnerSession';

window.addEventListener('unhandledrejection', (event) => {
  console.error('[unhandledrejection]', event.reason);
});

const root = createRoot(document.getElementById('root')!);
const url = new URL(location.href);
const code = url.searchParams.get('code');
if (code && url.searchParams.has('session')) {
  url.searchParams.delete('code');
  url.searchParams.delete('session');
  history.replaceState(null, '', url);
  root.render(<main role="status">Finishing Google sign-in…</main>);
  void exchangeLogin(code).then(
    () => root.render(<main><h1>Signed in to Quizify</h1><p>Return to your notebook tab and retry the AI action.</p><a href="/">Open Quizify here</a></main>),
    () => root.render(<main><h1>Sign-in could not be completed</h1><a href={googleLoginUrl}>Try Google sign-in again</a></main>),
  );
} else {
  root.render(<StrictMode><App /></StrictMode>);
}
