// Theme choice: a stored choice wins; otherwise follow the OS (light when it prefers light,
// dark otherwise). index.html runs the same rule inline before first paint.
export type Theme = 'dark' | 'light';
export const THEME_KEY = 'wb-theme';

export function resolveTheme(stored: string | null, prefersLight: boolean): Theme {
  if (stored === 'dark' || stored === 'light') return stored;
  return prefersLight ? 'light' : 'dark';
}

export const THEME_COLOR: Record<Theme, string> = { dark: '#0B0D10', light: '#F6F7F9' };
