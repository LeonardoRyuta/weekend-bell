export function BellMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" className="bellmark">
      <path d="M16 5c-4.6 0-7.2 3.4-7.2 7.8v5.4L6.5 21.6h19L23.2 18.2v-5.4C23.2 8.4 20.6 5 16 5z" fill="currentColor" />
      <circle cx="16" cy="25" r="2.3" fill="currentColor" />
    </svg>
  );
}
