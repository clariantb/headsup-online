import { useEffect, useState } from 'react';
import { ANSWERS, QUESTION_GAP_MS, REACTIONS, type RoomView } from '../../../shared/protocol.ts';

/**
 * How the table answered the asker's current question: "Yes 2 · No 1".
 * Goes faint once answers have gone quiet, since the next answer will start a new question.
 */
export function AnswerTally({ room, serverOffset, size = 'sm' }: { room: RoomView; serverOffset: number; size?: 'sm' | 'lg' }) {
  const stale = useStale(room.answersAt, serverOffset);
  const counts = ANSWERS.map((a) => {
    const who = Object.entries(room.answers)
      .filter(([, ans]) => ans === a)
      .map(([id]) => room.players.find((p) => p.id === id)?.name ?? '?');
    return { a, who };
  }).filter((c) => c.who.length);

  if (!counts.length) return null;
  return (
    <div className={`tally tally--${size} ${stale ? 'tally--stale' : ''}`} aria-live="polite" aria-label="The table's answers">
      {counts.map(({ a, who }) => (
        <span key={a} className={`tally__chip tally__chip--${a}`} title={who.join(', ')}>
          {REACTIONS[a].text}
          <b>{who.length}</b>
        </span>
      ))}
    </div>
  );
}

function useStale(answersAt: number | null, serverOffset: number) {
  const [now, setNow] = useState(() => Date.now());
  const staleAt = answersAt === null ? null : answersAt - serverOffset + QUESTION_GAP_MS;
  useEffect(() => {
    if (staleAt === null) return;
    const wait = staleAt - Date.now();
    if (wait <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), wait + 50);
    return () => clearTimeout(t);
  }, [staleAt]);
  return staleAt !== null && Math.max(now, Date.now()) >= staleAt;
}
