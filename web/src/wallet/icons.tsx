// Line icons for the sign-in list and the account menu (24 grid, 2px stroke, lucide-like).
const PATHS = {
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  key: 'M14 10a4 4 0 1 0-3.5 3.97L10 14v3h2v2h3v-3l1.03-1.03A4 4 0 0 0 14 10ZM15 9h.01',
  fingerprint: 'M12 11v3a8 8 0 0 1-1 4M8 10a4 4 0 0 1 8 0v2a12 12 0 0 1-.6 3.8M5 12V10a7 7 0 0 1 12.3-4.6M19 10v1a16 16 0 0 1-.5 4M8.5 15a10 10 0 0 1-.5 3.5',
  zap: 'M13 3 5 14h6l-1 7 8-11h-6z',
  wallet: 'M4 7a2 2 0 0 1 2-2h12v4M4 7v10a2 2 0 0 0 2 2h14V9H6a2 2 0 0 1-2-2ZM16 14h.01',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  check: 'M5 12l5 5 9-10',
  coins: 'M12 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16ZM12 7v8M9.5 9.5c0-1 1.1-1.5 2.5-1.5s2.5.6 2.5 1.6-1 1.4-2.5 1.4-2.5.5-2.5 1.5 1.1 1.5 2.5 1.5 2.5-.5 2.5-1.5',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  chevron: 'M6 9l6 6 6-6',
  x: 'M6 6l12 12M18 6 6 18',
  alert: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8v5M12 16h.01',
} as const;

export type WalletIconName = keyof typeof PATHS;

export function WIcon({ name, size = 20 }: { name: WalletIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The Google "G" in its four colours (sign-in rows show the provider's own mark). */
export function GoogleMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3Z" />
      <path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22Z" />
      <path fill="#FBBC05" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2L6.4 14Z" />
      <path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.8 9.4 6 12 6Z" />
    </svg>
  );
}
