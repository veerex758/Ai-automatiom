/**
 * Allow only same-origin application paths when preserving an auth return
 * destination. This prevents login/signup callbacks from becoming open redirects.
 */
export function safeInternalPath(
  candidate: string | null | undefined,
  fallback = '/dashboard'
): string {
  if (!candidate || candidate.length > 2048 || !candidate.startsWith('/')
    || candidate.startsWith('//') || candidate.includes('\\')
    || /[\u0000-\u001f\u007f]/.test(candidate)) {
    return fallback;
  }

  try {
    const parsed = new URL(candidate, 'https://commerce.invalid');
    if (parsed.origin !== 'https://commerce.invalid') return fallback;
    return parsed.pathname + parsed.search + parsed.hash;
  } catch {
    return fallback;
  }
}
