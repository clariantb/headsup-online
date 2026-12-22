import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { kickVotesNeeded, type PlayerView, type RoomView } from '../../../shared/protocol.ts';
import { MoreIcon, SpeakerIcon, SpeakerOffIcon } from './Icons.tsx';

interface Props {
  room: RoomView;
  me: PlayerView;
  player: PlayerView;
  /** 0..1, or null when there's no sound to control (no video server). */
  volume: number | null;
  onVolume(volume: number): void;
  onKickVote(): void;
}

/** The corner button on another player's tile: how loud they are for you, and voting them out. */
export function PlayerMenu({ room, me, player, volume, onVolume, onKickVote }: Props) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const beforeMute = useRef(1);

  const needed = kickVotesNeeded(room.players, player.id);
  const votes = player.kickVotes.length;
  const voted = player.kickVotes.includes(me.id);
  const percent = Math.round((volume ?? 1) * 100);

  // Tiles clip their contents, so the menu sits on the page and follows its button: tiles move
  // when players come and go or a banner appears.
  useLayoutEffect(() => {
    if (!open) return;
    let frame = 0;
    const place = () => {
      frame = requestAnimationFrame(place);
      const button = buttonRef.current;
      const menu = menuRef.current;
      if (!button || !menu) return;
      const b = button.parentElement!.getBoundingClientRect(); // clear of the vote count too
      menu.style.left = `${Math.max(8, Math.min(b.left, innerWidth - menu.offsetWidth - 12))}px`;
      menu.style.top = `${Math.max(8, Math.min(b.bottom + 8, innerHeight - menu.offsetHeight - 12))}px`;
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('input, button')?.focus();
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !buttonRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const label = volume === null ? `Options for ${player.name}` : `Volume and options for ${player.name}`;
  return (
    <div className="tile__menu">
      <button ref={buttonRef} className="icon-btn tile__menu-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={label} title={label}>
        {volume === null ? <MoreIcon size={16} /> : volume === 0 ? <SpeakerOffIcon size={16} /> : <SpeakerIcon size={16} />}
      </button>
      {votes > 0 && needed !== null && (
        <span className="tile__kick">
          Kick {votes}/{needed}
        </span>
      )}
      {open &&
        createPortal(
          <div ref={menuRef} className="sheet player-menu" role="dialog" aria-label={label}>
            <strong className="player-menu__name">{player.name}</strong>
            {volume !== null && (
              <div className="player-menu__volume">
                <label>
                  <span>
                    Volume <em>only for you</em>
                  </span>
                  <output>{percent}%</output>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={percent}
                    onChange={(e) => onVolume(+e.target.value / 100)}
                    aria-valuetext={`${percent}%`}
                  />
                </label>
                <button
                  className="btn btn--sm"
                  onClick={() => {
                    if (volume > 0) beforeMute.current = volume;
                    onVolume(volume > 0 ? 0 : beforeMute.current);
                  }}
                >
                  {volume > 0 ? 'Mute' : 'Unmute'}
                </button>
              </div>
            )}
            {needed === null ? (
              <p className="player-menu__note">Voting someone out takes at least three players.</p>
            ) : (
              <>
                <button className={`btn btn--sm ${voted ? 'btn--selected' : ''}`} onClick={onKickVote} aria-pressed={voted}>
                  {voted ? 'Take back my vote' : 'Vote to kick'} · {votes}/{needed}
                </button>
                <p className="player-menu__note">With {needed} votes they're out and can't rejoin this room.</p>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
