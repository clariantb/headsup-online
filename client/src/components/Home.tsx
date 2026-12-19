import { useEffect, useState } from 'react';
import { ArrowIcon, GitHubIcon, Mark } from './Icons.tsx';

const DEMO_CARDS = ['Capybara', 'Taylor Swift', 'Durian', 'Pikachu', 'Astronaut', 'Napoleon'];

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

/** Cards dealt on the table: two you can read, and the face-down one that's yours. */
function TableArt() {
  const [i, setI] = useState(0);
  useEffect(() => {
    // The middle card keeps being re-dealt, unless the person asked for less motion.
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let t: ReturnType<typeof setInterval> | undefined;
    const sync = () => {
      clearInterval(t);
      if (!reduce.matches) t = setInterval(() => setI((n) => (n + 1) % DEMO_CARDS.length), 2600);
    };
    sync();
    reduce.addEventListener('change', sync);
    return () => {
      clearInterval(t);
      reduce.removeEventListener('change', sync);
    };
  }, []);
  return (
    <div className="table-art" aria-hidden="true">
      <div className="table-art__fan">
        <div className="table-card table-card--a">
          <small>Budi's card</small>
          <strong>Napoleon</strong>
          <small>guessed in 9</small>
        </div>
        <div className="table-card table-card--b">
          <small>Sari's card</small>
          <strong key={i} className="table-card__deal">
            {DEMO_CARDS[i]}
          </strong>
          <small>still asking…</small>
        </div>
        <div className="table-card table-card--back">
          <strong>?</strong>
          <small>Your card</small>
        </div>
      </div>
    </div>
  );
}

function HowItWorks() {
  return (
    <section className="home-steps" aria-labelledby="home-steps-title">
      <h2 id="home-steps-title">How a round goes</h2>
      <ol>
        <li>
          <span>1</span>
          <p>Everyone picks a card for the next person. Paste any picture, or draw one from the deck.</p>
        </li>
        <li>
          <span>2</span>
          <p>Your card sits on your forehead on camera. You see everyone's card but your own.</p>
        </li>
        <li>
          <span>3</span>
          <p>Take turns asking yes-or-no questions. First to guess scores the most.</p>
        </li>
      </ol>
    </section>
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
          <section className="home__pitch">
            <p className="home__kicker">A guessing game for video calls</p>
            <h1 className="home__headline">
              <span>Am I alive?</span> <span>Am I famous?</span> <span className="hl">Am I Shrek?</span>
            </h1>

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

          <TableArt />
          <HowItWorks />
        </div>
      </main>
    </div>
  );
}
