/** Clear the session cookie on the Worker, then return to the login screen. */
export async function signOut(): Promise<void> {
  try {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
  } finally {
    localStorage.removeItem('user')
    window.location.href = '/login'
  }
}
