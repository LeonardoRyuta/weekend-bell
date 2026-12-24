import { BellMark } from './BellMark';
import { PreHero } from '../home/PreHero';

/** What shows while the deployment and the contract client load: the header, and a live practice hero. */
export function BootShell({ practice, home }: { practice: boolean; home: boolean }) {
  return (
    <>
      <header className="site-head">
        <div className="container site-head-in">
          <a className="brand" href="#/" aria-label="Weekend Bell, markets">
            <BellMark size={24} />
            <span className="brand-name">Weekend Bell</span>
          </a>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <div className="page home">
          {practice && home ? (
            <PreHero />
          ) : (
            <div className="card hero hero-skel" aria-busy="true" aria-label="Loading">
              <span className="skeleton" style={{ height: 18, width: '40%' }} />
              <span className="skeleton" style={{ height: 36, width: '80%' }} />
              <span className="skeleton" style={{ height: 48, width: '50%' }} />
              <span className="skeleton" style={{ height: 56 }} />
            </div>
          )}
        </div>
      </main>
    </>
  );
}
