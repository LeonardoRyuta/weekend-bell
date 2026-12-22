import { useEffect, useState } from 'react';
import { Icon } from './Icon';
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

/** Icon button that switches between the dark and light themes. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(read);
  useEffect(() => apply(theme), [theme]);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      type="button"
      className={`btn btn-ghost btn-sm btn-icon theme-toggle ${className}`}
      aria-label={next === 'light' ? 'Switch to light theme' : 'Switch to dark theme'}
      title={next === 'light' ? 'Light theme' : 'Dark theme'}
      onClick={() => {
        try {
          localStorage.setItem(THEME_KEY, next);
        } catch {
          /* private mode: still switch for this visit */
        }
        setTheme(next);
      }}
    >
      <Icon name={next === 'light' ? 'sun' : 'moon'} size={18} />
    </button>
  );
}
