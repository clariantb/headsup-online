import { useEffect, useState } from 'react';
import { ArrowIcon, GitHubIcon, Mark } from './Icons.tsx';
import { CardFace } from './CardFace.tsx';

const DEMO_CARDS = ['Pikachu', 'Napoleon', 'Durian', 'Astronaut', 'Taylor Swift', 'Shrek', 'Capybara'];

export function Brand({ onClick }: { onClick?: () => void }) {
  return (
    <button className="brand" onClick={onClick} aria-label="On Your Mind — home">
      <Mark />
      <span className="brand__word">On Your Mind</span>
    </button>
  );
}

export const REPO_URL = 'https://github.com/clariantb/headsup-online';

export function GitHubLink() {
  return (
    <a className="icon-btn" href={REPO_URL} target="_blank" rel="noreferrer" aria-label="Source code on GitHub" title="Source code on GitHub">
      <GitHubIcon />
    </a>
  );
}

/** A face looking up at the card on its forehead, which keeps changing. */
function FaceArt() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % DEMO_CARDS.length), 2200);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="face-art" aria-hidden="true">
      <svg viewBox="0 0 200 190">
        <ellipse cx="100" cy="182" rx="62" ry="6" fill="rgba(23,20,15,0.12)" />
        <circle cx="34" cy="118" r="13" fill="var(--yellow)" stroke="var(--print-ink)" strokeWidth="4" />
        <circle cx="166" cy="118" r="13" fill="var(--yellow)" stroke="var(--print-ink)" strokeWidth="4" />
        <circle cx="100" cy="112" r="68" fill="var(--yellow)" stroke="var(--print-ink)" strokeWidth="4" />
        {/* eyes looking up at the card they can't see */}
        <ellipse cx="76" cy="118" rx="13" ry="15" fill="var(--print)" stroke="var(--print-ink)" strokeWidth="3.5" />
        <ellipse cx="124" cy="118" rx="13" ry="15" fill="var(--print)" stroke="var(--print-ink)" strokeWidth="3.5" />
        <circle cx="78" cy="110" r="5.5" fill="var(--print-ink)" />
        <circle cx="126" cy="110" r="5.5" fill="var(--print-ink)" />
        <path d="M60 96c6-6 14-8 22-6M118 90c8-2 16 0 22 6" fill="none" stroke="var(--print-ink)" strokeWidth="4" strokeLinecap="round" />
        <ellipse cx="100" cy="152" rx="8" ry="9" fill="var(--print-ink)" />
        <circle cx="58" cy="142" r="8" fill="var(--pink)" opacity="0.55" />
        <circle cx="142" cy="142" r="8" fill="var(--pink)" opacity="0.55" />
      </svg>
      <div className="face-art__card">
        <CardFace key={i} card={{ label: DEMO_CARDS[i], image: null }} />
      </div>
    </div>
  );
}

export function Home({
  code,
  name,
  notice,
  setName,
  onEnter,
  onHome,
}: {
  code: string | null;
  name: string;
  notice?: string | null;
  setName(n: string): void;
  onEnter(code: string): void;
  onHome(): void;
}) {
  const [joinCode, setJoinCode] = useState(code ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nameOk = name.trim().length > 0;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/rooms', { method: 'POST' });
      const body = await res.json();
      if (!res.ok) return setError(body.error ?? "Couldn't make a room. Try again in a moment.");
      onEnter(body.code);
    } catch {
      setError("Couldn't reach the game server. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  const join = async (raw: string) => {
    const c = raw.trim().toUpperCase();
    if (!/^[A-Z]{4}$/.test(c)) return setError('Room codes are 4 letters.');
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/rooms/${c}`);
      const { exists, error } = await res.json();
      if (!res.ok) setError(error ?? "Couldn't check that room. Try again in a moment.");
      else if (exists) onEnter(c);
      else setError(`No room called ${c}. It may have expired.`);
    } catch {
      setError("Couldn't reach the game server. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="screen">
      <header className="bar">
        <Brand onClick={onHome} />
        <span className="bar__spacer" />
        <GitHubLink />
      </header>
      <main className="screen__body">
        <div className={`home ${code ? 'home--invite' : ''}`}>
          <section>
            <h1 className="home__headline">
              Stick a card on your forehead — a celebrity, a cartoon, that photo of your cousin — and ask yes-or-no questions until
              you work out <span className="hl">who you are.</span>
            </h1>
            <ul className="home__facts">
              <li>2–6 players</li>
              <li>No sign-up</li>
              <li>Images never saved</li>
            </ul>
          </section>

          <section className="home__right">
            <FaceArt />
            <form
              className="sheet home__panel"
              onSubmit={(e) => {
                e.preventDefault();
                if (!nameOk || busy) return;
                void (code ? join(code) : create());
              }}
            >
              {notice && (
                <p className="notice small" role="status">
                  {notice}
                </p>
              )}
              <h2>{code ? `Join room ${code}` : 'Start a game'}</h2>
              {code && <p className="muted small home__invited">You've been invited to a game of On Your Mind.</p>}
              <label className="field">
                <span className="field__label">Your name</span>
                <input value={name} maxLength={20} placeholder="What should we call you?" onChange={(e) => setName(e.target.value)} autoFocus />
              </label>

              <button type="submit" className="btn btn--primary btn--block" disabled={!nameOk || busy}>
                {code ? 'Continue' : 'Create a room'} <ArrowIcon size={18} />
              </button>

              {!code && (
                <>
                  <div className="home__or">or join with a code</div>
                  <div className="join-row">
                    <input
                      className="code-input"
                      value={joinCode}
                      maxLength={4}
                      placeholder="ABCD"
                      aria-label="Room code"
                      onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (nameOk) void join(joinCode);
                        }
                      }}
                    />
                    <button type="button" className="btn" disabled={!nameOk || busy || joinCode.length !== 4} onClick={() => void join(joinCode)}>
                      Join
                    </button>
                  </div>
                </>
              )}
              {error && <p className="error small">{error}</p>}
            </form>
          </section>
        </div>
      </main>
    </div>
  );
}
