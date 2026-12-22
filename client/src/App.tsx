import { useEffect, useState } from 'react';
import { CODE_LENGTH } from '../../shared/protocol.ts';
import { RoomScreen } from './components/RoomScreen.tsx';
import { PreJoin, lastPrefs } from './components/PreJoin.tsx';
import { Brand, Home } from './components/Home.tsx';
import { forgetSeat, savedSeat } from './useGame.ts';
import type { MediaPrefs } from './useMedia.ts';

const NAME_KEY = 'headsup:name';

function codeFromPath() {
  const m = location.pathname.match(new RegExp(`^/r/([A-Za-z]{${CODE_LENGTH}})/?$`));
  return m ? m[1].toUpperCase() : null;
}

function loadName() {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

type Stage = 'checking' | 'home' | 'prejoin' | 'room';

export function App() {
  const [code, setCode] = useState(codeFromPath);
  // Opening a room link checks the room first: players who still hold a seat go straight back in.
  const [stage, setStage] = useState<Stage>(() => (codeFromPath() ? 'checking' : 'home'));
  const [prefs, setPrefs] = useState<MediaPrefs>({ camOn: true, micOn: true });
  const [name, setName] = useState(loadName);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const onPop = () => {
      const next = codeFromPath();
      setCode(next);
      setNotice(null);
      setStage(next ? 'checking' : 'home');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (stage !== 'checking' || !code) return;
    let cancelled = false;
    const seat = savedSeat(code);
    fetch(`/api/rooms/${code}`, { headers: seat ? { 'X-Seat': seat } : {} })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { exists: boolean; seat: boolean; votedOut: boolean } | null) => {
        if (cancelled) return;
        if (body && !body.exists) {
          // The link is stale: say so now, not after they've typed a name.
          forgetSeat(code);
          history.replaceState(null, '', '/');
          setCode(null);
          setNotice(`Room ${code} has ended. Start a new game, or ask for a fresh link.`);
          return setStage('home');
        }
        if (body?.votedOut) {
          history.replaceState(null, '', '/');
          setCode(null);
          setNotice(`The other players voted you out of room ${code}. You can start your own game.`);
          return setStage('home');
        }
        if (body?.seat && loadName().trim()) {
          setPrefs(lastPrefs());
          return setStage('room');
        }
        if (body && seat && !body.seat) forgetSeat(code); // dropped while away: join as new
        setStage('home');
      })
      .catch(() => !cancelled && setStage('home')); // the form reports server trouble itself
    return () => {
      cancelled = true;
    };
  }, [stage, code]);

  const go = (next: string | null) => {
    history.pushState(null, '', next ? `/r/${next}` : '/');
    setCode(next);
  };

  const leave = () => {
    setStage('home');
    go(null);
  };

  if (code && stage === 'checking') {
    // Returning players see a brief holding screen instead of a flash of the join form.
    if (savedSeat(code)) return <Rejoining code={code} />;
  }
  if (code && stage === 'room') return <RoomScreen code={code} name={name} prefs={prefs} onLeave={leave} />;
  if (code && stage === 'prejoin') {
    return (
      <PreJoin
        code={code}
        name={name.trim()}
        onBack={() => setStage('home')}
        onJoin={(p) => {
          setPrefs(p);
          setStage('room');
        }}
      />
    );
  }

  return (
    <Home
      code={code}
      name={name}
      notice={notice}
      setName={(n) => {
        setName(n);
        try {
          localStorage.setItem(NAME_KEY, n);
        } catch {}
      }}
      onEnter={(c) => {
        if (c !== code) go(c);
        setNotice(null);
        setStage('prejoin');
      }}
      onHome={() => {
        setNotice(null);
        go(null);
      }}
    />
  );
}

function Rejoining({ code }: { code: string }) {
  return (
    <div className="screen">
      <header className="bar">
        <Brand />
      </header>
      <main className="screen__body">
        <p className="rejoining" role="status">
          Getting your seat back in room <strong>{code}</strong>…
        </p>
      </main>
    </div>
  );
}
