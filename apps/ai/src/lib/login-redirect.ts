/** Builds a login URL that returns the user to the page they were trying to open. */
export function loginHref(pathname: string, search = '', hash = ''): string {
  return `/login?next=${encodeURIComponent(`${pathname}${search}${hash}`)}`
}
