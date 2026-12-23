/** Switch between the two lender pages, #/lab and #/fake, which share one nav item. */
export function LabSwitch({ current }: { current: 'lab' | 'fake' }) {
  return (
    <nav className="segmented lab-switch" aria-label="Lender pages">
      <a className="seg" href="#/lab" aria-current={current === 'lab' ? 'page' : undefined}>
        Lender lab
      </a>
      <a className="seg" href="#/fake" aria-current={current === 'fake' ? 'page' : undefined}>
        Try to fake it
      </a>
    </nav>
  );
}
