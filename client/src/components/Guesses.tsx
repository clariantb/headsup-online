import { useEffect, useRef, useState } from 'react';
import { MAX_LABEL_LENGTH, type ClientMessage, type PlayerView, type RoomView } from '../../../shared/protocol.ts';
import { CheckIcon } from './Icons.tsx';

interface Props {
  room: RoomView;
  me: PlayerView;
  send(msg: ClientMessage): void;
}

/** Guesses waiting for the table's verdict, on everyone's screen. */
export function GuessStrips({ room, me, send }: Props) {
  const pending = room.players.filter((p) => p.guess);
  if (!pending.length) return null;
  return (
    <div className="guesses" aria-live="assertive">
      {pending.map((p) => {
        const others = room.players.filter((q) => q.connected && q.id !== p.id).length;
        const needed = Math.max(1, Math.ceil(others / 2));
        const count = (votes: string[]) => (needed > 1 ? ` ${votes.length}/${needed}` : '');
        const mine = p.id === me.id;
        return (
          <div key={p.id} className="guess" style={{ '--player-color': p.color } as React.CSSProperties}>
            <span className="guess__who">{mine ? 'Your guess' : `${p.name} guesses`}</span>
            <strong className="guess__text">{p.guess}</strong>
            {mine ? (
              <span className="guess__actions">
                <span className="guess__wait">
                  Yes {p.gotItVotes.length} · No {p.nopeVotes.length}
                </span>
                <button className="btn btn--sm" onClick={() => send({ type: 'guess', text: '' })}>
                  Take it back
                </button>
              </span>
            ) : (
              <span className="guess__actions">
                <button
                  className={`btn btn--sm ${p.gotItVotes.includes(me.id) ? 'btn--selected' : 'btn--go'}`}
                  aria-pressed={p.gotItVotes.includes(me.id)}
                  onClick={() => send({ type: 'got-it', playerId: p.id })}
                >
                  <CheckIcon size={16} /> Got it{count(p.gotItVotes)}
                </button>
                <button
                  className={`btn btn--sm ${p.nopeVotes.includes(me.id) ? 'btn--selected' : ''}`}
                  aria-pressed={p.nopeVotes.includes(me.id)}
                  onClick={() => send({ type: 'nope', playerId: p.id })}
                >
                  Nope{count(p.nopeVotes)}
                </button>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Where you type your guess. */
export function GuessDialog({ wrong, onGuess, onClose }: { wrong: string[]; onGuess(text: string): void; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog ref={ref} className="sheet guess-dialog" onCancel={onClose} onClick={(e) => e.target === ref.current && onClose()} aria-labelledby="guess-title">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onGuess(text);
          onClose();
        }}
      >
        <h2 id="guess-title">Who or what are you?</h2>
        <input value={text} maxLength={MAX_LABEL_LENGTH} onChange={(e) => setText(e.target.value)} autoFocus autoComplete="off" aria-labelledby="guess-title" />
        {wrong.length > 0 && <p className="guess-dialog__wrong">Not: {wrong.join(', ')}</p>}
        <div className="guess-dialog__actions">
          <button className="btn btn--primary" disabled={!text.trim()}>
            Show my guess
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  );
}
