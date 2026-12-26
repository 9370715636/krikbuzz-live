import { useState } from 'react';
import { useAuth } from '../lib/auth.tsx';
import { Sheet } from './States.tsx';

export function Header({ onMatches }: { onMatches: () => void }) {
  const { user, promptLogin, logout } = useAuth();
  const [confirmOut, setConfirmOut] = useState(false);
  return (
    <>
      <header className="top">
        <a className="brand" href="/" aria-label="Krikbuzz Live, home">
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <circle cx="14" cy="14" r="13" className="brand-ball" />
            <g className="brand-seam" transform="rotate(35 14 14)"><path d="M12 1.5c2 8 2 17 0 25M16.5 1.5c2 8 2 17 0 25" /></g>
          </svg>
          <span>Krikbuzz <b>Live</b></span>
        </a>
        <button type="button" className="text-button" onClick={onMatches}>Matches</button>
        {user && <span className="top-name"><span className="top-signed">Signed in as </span><b>{user.name}</b></span>}
        {user
          ? <button type="button" className="text-button" onClick={() => setConfirmOut(true)}>Sign out</button>
          : <button type="button" className="text-button" onClick={promptLogin}>Sign in</button>}
      </header>
      {confirmOut && user && (
        <Sheet title="Sign out?" onClose={() => setConfirmOut(false)}>
          {(close) => (
            <>
              <p>Signed in as <b>{user.name}</b>. You will need to sign in again to predict overs, chat, or manage wicket alerts.</p>
              <div className="sheet-actions">
                <button type="button" className="button" onClick={() => { close(); logout(); }}>Sign out</button>
                <button type="button" className="button button-quiet" onClick={close}>Cancel</button>
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}
