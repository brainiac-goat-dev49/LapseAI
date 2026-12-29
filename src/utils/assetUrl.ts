/**
 * Resolves a project-relative static asset path against Vite's BASE_URL so
 * assets work both at "/" (local / AI Studio) and under GitHub Pages subpaths
 * like "/LapseAI/".
 */
export function assetUrl(path: string): string {
  const base =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  const cleanPath = path.startsWith('/') ? path.slice(1) : path;
  return `${normalizedBase}${cleanPath}`;
}
