import { useEffect, useState, type CSSProperties } from 'react';
import type { Card } from '../../../shared/protocol.ts';

let ctx: CanvasRenderingContext2D | null = null;
let fontFamily = '';

/** Width of `text` in the card font, in ems (1 = the font size). */
function emWidth(text: string): number {
  if (!ctx) {
    ctx = document.createElement('canvas').getContext('2d');
    fontFamily = getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim() || 'sans-serif';
  }
  if (!ctx) return text.length * 0.6;
  ctx.font = `800 100px ${fontFamily}`;
  ctx.letterSpacing = '-3px'; // the labels' -0.03em (ignored where unsupported, which only errs small)
  return ctx.measureText(text).width / 100;
}

/**
 * Font size for a card label, in cqw (percent of the card's width), so it scales with the card.
 * Shrinks so the longest word fits on one line (no "Influence / r") and so the whole label fits
 * in the lines the card has room for, starting from `base` for short labels.
 *   width: how much of the card's width the text may use, in cqw
 *   room:  for text cards, the text area (width × height × wrap slack) in cqw²; the label gets
 *          √(room / its width) cqw. For captions, the number of lines instead.
 */
function fitLabel(label: string, opts: { base: number; width: number; room: number; lines?: boolean }): CSSProperties {
  const text = label.trim() || '…';
  const longest = Math.max(...text.split(/\s+/).map(emWidth));
  const total = emWidth(text);
  const byWord = opts.width / longest; // the longest word fits across
  // 0.7: lines don't wrap exactly full, so leave room for the gaps word wrapping leaves.
  const byAll = opts.lines ? (opts.width * opts.room * 0.7) / total : Math.sqrt(opts.room / total);
  const size = Math.min(opts.base, byWord, byAll);
  return { fontSize: `${Math.max(5, size).toFixed(2)}cqw` };
}

/** Re-render once web fonts have loaded: measurements taken with the fallback font are off. */
function useFontsReady() {
  const [, setReady] = useState(() => document.fonts?.status === 'loaded');
  useEffect(() => {
    if (document.fonts?.status === 'loaded') return;
    let live = true;
    void document.fonts?.ready.then(() => live && setReady(true));
    return () => {
      live = false;
    };
  }, []);
}

export function CardFace({ card }: { card: Pick<Card, 'label' | 'image'> }) {
  useFontsReady();
  if (card.image) {
    return (
      <div className="card card--image">
        <img src={card.image} alt={card.label} draggable={false} />
        {/* two lines under the picture */}
        <div className="card__caption" style={fitLabel(card.label, { base: 12.8, width: 88, room: 2, lines: true })}>
          {card.label}
        </div>
      </div>
    );
  }
  return (
    <div className="card card--text">
      {/* about 82% of the width and 60% of the height are inside the printed frame */}
      <span style={fitLabel(card.label, { base: 18.3, width: 82, room: 82 * 60 * 0.75 })}>{card.label}</span>
    </div>
  );
}

/** The back of a card: what you see on your own forehead. */
export function CardBack({ hint }: { hint?: string | null }) {
  return (
    <div className="card card--back">
      <span className="card__q">?</span>
      {hint && <span className="card__hint">{hint}</span>}
    </div>
  );
}
