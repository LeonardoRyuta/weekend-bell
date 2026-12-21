// Theme choice: a stored choice wins; otherwise follow the OS (light "Morning" when it prefers
// light, dark "Blue hour" otherwise). index.html runs the same rule inline before first paint.
export type Theme = 'dark' | 'light';
export const THEME_KEY = 'wb-theme';

export function resolveTheme(stored: string | null, prefersLight: boolean): Theme {
  if (stored === 'dark' || stored === 'light') return stored;
  return prefersLight ? 'light' : 'dark';
}

export const THEME_COLOR: Record<Theme, string> = { dark: '#1C2B45', light: '#DDE5EE' };
