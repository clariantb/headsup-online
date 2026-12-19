import { useEffect, useState } from 'react';

/** "4:07", or "1:02:15" past an hour. */
export function formatDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** A clock counting up from `since` (server time), stopped at `until` once that's set. */
export function Elapsed({ since, until, serverOffset }: { since: number | null; until?: number | null; serverOffset: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since || until) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [since, until]);
  if (!since) return null;
  const ms = (until ?? now + serverOffset) - since;
  return (
    <span className="elapsed" aria-label="Time played this round">
      {formatDuration(ms)}
    </span>
  );
}
