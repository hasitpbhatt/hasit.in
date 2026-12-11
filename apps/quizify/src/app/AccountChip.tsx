import { useEffect, useState } from 'react';
import { silentLearnerEmail, signOutLearner, useSignInPrompt } from '@/lib/learnerSession';
import styles from './AccountChip.module.css';

/**
 * Signed-in state at a glance: the account email (with a liveness dot) when
 * a Hasit session exists, or a Sign in button when it does not. The check is
 * silent — it never opens the sign-in prompt on its own.
 */
export function AccountChip() {
  const [email, setEmail] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let alive = true;
    void silentLearnerEmail().then((value) => {
      if (alive) setEmail(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (email === undefined) return null;

  if (!email) {
    return (
      <button
        className={styles.signIn}
        type="button"
        onClick={() => useSignInPrompt.setState({ open: true, draft: null })}
      >
        Sign in
      </button>
    );
  }

  return (
    <span className={styles.wrap}>
      <span className={styles.chip} title={email}>
        <span className={styles.dot} aria-hidden="true" />
        <span className={styles.email}>{email}</span>
      </span>
      <button
        className={styles.signOut}
        type="button"
        aria-label="Sign out"
        title="Sign out"
        onClick={async () => {
          await signOutLearner();
          setEmail(null);
        }}
      >
        Sign out
      </button>
    </span>
  );
}
