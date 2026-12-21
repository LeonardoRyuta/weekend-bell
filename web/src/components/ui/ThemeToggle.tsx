import { useEffect, useState } from 'react';
import { resolveTheme, THEME_COLOR, THEME_KEY, type Theme } from './theme';

const read = (): Theme => {
  const set = document.documentElement.dataset.theme;
  if (set === 'dark' || set === 'light') return set;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(THEME_KEY);
  } catch {
    /* private mode */
  }
  return resolveTheme(stored, window.matchMedia?.('(prefers-color-scheme: light)').matches ?? false);
};

function apply(t: Theme) {
  document.documentElement.dataset.theme = t;
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', THEME_COLOR[t]));
}

/** A text button that switches between the dark "Blue hour" and light "Morning" themes. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(read);
  useEffect(() => apply(theme), [theme]);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className={`btn-text theme-toggle ${className}`}
      onClick={() => {
        try {
          localStorage.setItem(THEME_KEY, next);
        } catch {
          /* private mode: still switch for this visit */
        }
        setTheme(next);
      }}
    >
      {next === 'light' ? 'Light theme' : 'Dark theme'}
    </button>
  );
}
