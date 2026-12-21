import { useState } from 'react';
import { useApp } from '../state';
import { oracleKind } from '../lib/oracle';

/**
 * Attribution required by Pyth's terms (§2.5) wherever Pyth-verified prices are shown.
 * Uses the official logo if it is placed at public/pyth-logo.svg; otherwise a neutral inline mark.
 * In mock mode no Pyth data is shown, so this labels the synthetic data instead.
 */
export function PythCredit({ what = 'Price data', real = false }: { what?: string; /** Content is real Pyth data even in mock mode. */ real?: boolean }) {
  const { client } = useApp();
  const [official, setOfficial] = useState(true);
  const kind = oracleKind(client);
  // Practice and mock screens show no Pyth data; the mode line under the header already says so.
  if ((kind === 'synthetic' || kind === 'mock') && !real) return null;
  return (
    <p className="credit">
      <a href="https://pyth.network" target="_blank" rel="noreferrer" className="credit-link">
        <span>{what} from </span>
        {official ? (
          <img src={`${import.meta.env.BASE_URL}pyth-logo.svg`} alt="" width={16} height={16} onError={() => setOfficial(false)} />
        ) : (
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
            <rect width="16" height="16" rx="4" fill="#7142cf" />
            <path d="M5 12V4h3.6a2.6 2.6 0 0 1 0 5.2H7" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        )}
        <span>Pyth Network</span>
      </a>
    </p>
  );
}
