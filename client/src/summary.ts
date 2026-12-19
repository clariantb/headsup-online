// The end-of-round picture: everyone's card, when they got it, and the scores, drawn on a canvas
// in the card-table look so it can be shared to Discord, a group chat or anywhere else.
import type { Card, PlayerView, RoomView } from '../../shared/protocol.ts';
import { formatDuration } from './components/Elapsed.tsx';

const FELT = '#123a2c';
const DOTS = 'rgba(244,236,216,0.08)';
const PAPER = '#f4ecd8';
const PAPER_2 = '#ebe1c7';
const INK = '#17140f';
const INK_SOFT = '#5c5446';
const SHADOW = '#0b0a07';
const RED = '#c23f28';
const YELLOW = '#ffcf4a';
const CREAM = '#f6efdd';

const DISPLAY = '"Bricolage Grotesque", "Arial Narrow", system-ui, sans-serif';
const MONO = '"DM Mono", ui-monospace, monospace';

const W = 1080;
const PAD = 64;
const COLS = 3;
const CARD_W = 236;
const CARD_H = 318;
const META_H = 118;
const ROW_GAP = 34;
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

type Ctx = CanvasRenderingContext2D;

export async function drawSummary(room: RoomView, cards: Record<string, Card>): Promise<HTMLCanvasElement> {
  await Promise.all([
    document.fonts?.load(`800 40px ${DISPLAY}`),
    document.fonts?.load(`600 20px ${DISPLAY}`),
    document.fonts?.load(`500 20px ${MONO}`),
  ]).catch(() => {});

  const players = room.players.filter((p) => cards[p.id]);
  const ranked = [...room.players].sort((a, b) => b.score - a.score);
  const images = await Promise.all(players.map((p) => (cards[p.id].image ? loadImage(cards[p.id].image!) : null)));

  const rows = Math.ceil(players.length / COLS);
  const cardsTop = 250;
  const boardTop = cardsTop + rows * (CARD_H + META_H) + (rows - 1) * ROW_GAP + 56;
  const ROW_H = 62;
  const boardH = 74 + ranked.length * ROW_H + 18;
  const H = boardTop + boardH + 110;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  // Felt with the same dot grid as the app.
  ctx.fillStyle = FELT;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = DOTS;
  for (let y = 12; y < H; y += 24) for (let x = 12; x < W; x += 24) ctx.fillRect(x, y, 2, 2);

  // ---- header ----
  drawMark(ctx, PAD, 56, 46);
  ctx.fillStyle = CREAM;
  ctx.font = `800 34px ${DISPLAY}`;
  ctx.textBaseline = 'middle';
  ctx.fillText('On Your Mind', PAD + 62, 80);

  ctx.font = `500 20px ${MONO}`;
  ctx.fillStyle = YELLOW;
  ctx.textAlign = 'right';
  ctx.fillText(`ROOM ${room.code} · ROUND ${room.round}`, W - PAD, 80);
  if (room.theme) {
    ctx.fillStyle = 'rgba(244,236,216,0.75)';
    ctx.font = `500 17px ${MONO}`;
    ctx.fillText(clip(ctx, `THEME: EVERY CARD ${room.theme.toUpperCase()}`, 560), W - PAD, 110);
  }
  ctx.textAlign = 'left';

  const duration = room.playStartedAt && room.playEndedAt ? formatDuration(room.playEndedAt - room.playStartedAt) : '–';
  const stats: [string, string][] = [
    ['TIME', duration],
    ['LAPS', String(room.lap)],
    ['QUESTIONS', String(room.questions)],
  ];
  const statW = (W - PAD * 2) / 3;
  stats.forEach(([label, value], i) => {
    const x = PAD + i * statW;
    ctx.fillStyle = 'rgba(244,236,216,0.6)';
    ctx.font = `500 17px ${MONO}`;
    ctx.fillText(label, x, 148);
    ctx.fillStyle = CREAM;
    ctx.font = `800 52px ${DISPLAY}`;
    ctx.fillText(value, x, 192);
  });

  // ---- cards ----
  const colW = (W - PAD * 2) / COLS;
  players.forEach((p, i) => {
    const row = Math.floor(i / COLS);
    const inRow = Math.min(COLS, players.length - row * COLS);
    // Centre a short last row.
    const col = (i % COLS) + (COLS - inRow) / 2;
    const cx = PAD + col * colW + colW / 2;
    const top = cardsTop + row * (CARD_H + META_H + ROW_GAP);
    const tilt = ((i % 2 ? 2.5 : -3) * Math.PI) / 180;
    drawCard(ctx, cards[p.id], images[i], cx, top + CARD_H / 2, tilt);
    drawMeta(ctx, room, p, cx, top + CARD_H + 22);
  });

  // ---- leaderboard ----
  const bx = PAD;
  const bw = W - PAD * 2;
  sheet(ctx, bx, boardTop, bw, boardH, 18, PAPER, 7);
  ctx.fillStyle = INK;
  ctx.font = `800 30px ${DISPLAY}`;
  ctx.fillText('Scores', bx + 32, boardTop + 44);
  ctx.font = `500 17px ${MONO}`;
  ctx.fillStyle = INK_SOFT;
  ctx.textAlign = 'right';
  ctx.fillText(room.round > 1 ? `AFTER ${room.round} ROUNDS` : 'AFTER 1 ROUND', bx + bw - 32, boardTop + 44);
  ctx.textAlign = 'left';
  ranked.forEach((p, i) => {
    const y = boardTop + 74 + i * ROW_H;
    const winner = i === 0 && p.score > 0;
    roundRect(ctx, bx + 22, y, bw - 44, ROW_H - 10, 10);
    ctx.fillStyle = winner ? YELLOW : PAPER_2;
    ctx.fill();
    ctx.lineWidth = winner ? 2.5 : 1.5;
    ctx.strokeStyle = winner ? INK : '#c2b69b';
    ctx.stroke();
    const mid = y + (ROW_H - 10) / 2;
    ctx.fillStyle = winner ? INK : INK_SOFT;
    ctx.font = `500 19px ${MONO}`;
    ctx.fillText(ORDINALS[i] ?? `${i + 1}th`, bx + 44, mid);
    roundRect(ctx, bx + 104, mid - 9, 18, 18, 4);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = INK;
    ctx.font = `700 25px ${DISPLAY}`;
    ctx.fillText(clip(ctx, p.name, bw - 300), bx + 140, mid);
    ctx.font = `500 26px ${MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(String(p.score), bx + bw - 46, mid);
    ctx.textAlign = 'left';
  });

  // ---- footer ----
  ctx.fillStyle = 'rgba(244,236,216,0.7)';
  ctx.font = `500 19px ${MONO}`;
  ctx.textAlign = 'center';
  ctx.fillText(`Play at ${location.host}`, W / 2, H - 52);
  ctx.textAlign = 'left';

  return canvas;
}

/** Make the picture and share, copy or save it. Returns a message for the toast, if any. */
export async function shareSummary(room: RoomView, cards: Record<string, Card>, how: 'share' | 'copy' | 'download'): Promise<string | null> {
  const canvas = await drawSummary(room, cards);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('the browser could not save it'))), 'image/png'),
  );
  const name = `on-your-mind-round-${room.round}.png`;

  if (how === 'share') {
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: `On Your Mind, round ${room.round}` });
      } catch (err) {
        if ((err as Error).name !== 'AbortError') throw err;
      }
      return null;
    }
    how = 'download';
  }

  if (how === 'copy') {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        return 'Picture copied. Paste it into Discord or any chat.';
      } catch {
        // Clipboard refused (permissions, older browser): save it instead.
      }
    }
    how = 'download';
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'Picture saved.';
}

// ---- drawing helpers ----

function drawCard(ctx: Ctx, card: Card, img: HTMLImageElement | null, cx: number, cy: number, tilt: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(tilt);
  const x = -CARD_W / 2;
  const y = -CARD_H / 2;
  sheet(ctx, x, y, CARD_W, CARD_H, 16, PAPER, 7);
  // Printed inner frame.
  roundRect(ctx, x + 12, y + 12, CARD_W - 24, CARD_H - 24, 9);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(23,20,15,0.28)';
  ctx.stroke();

  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (img) {
    const iw = CARD_W - 40;
    const ih = CARD_H - 120;
    ctx.save();
    roundRect(ctx, x + 20, y + 20, iw, ih, 6);
    ctx.clip();
    const s = Math.max(iw / img.naturalWidth, ih / img.naturalHeight);
    ctx.drawImage(img, x + 20 + (iw - img.naturalWidth * s) / 2, y + 20 + (ih - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
    ctx.restore();
    fitText(ctx, card.label, 0, y + CARD_H - 50, CARD_W - 40, 64, 30, 2);
  } else {
    fitText(ctx, card.label, 0, 0, CARD_W - 52, CARD_H - 80, 46, 5);
  }
  ctx.restore();
  ctx.textAlign = 'left';
}

function drawMeta(ctx: Ctx, room: RoomView, p: PlayerView, cx: number, top: number) {
  // Name on a strip of tape in the player's colour, like the video tiles.
  ctx.font = `700 22px ${DISPLAY}`;
  const name = clip(ctx, p.name, CARD_W + 30);
  const tw = ctx.measureText(name).width + 26;
  ctx.save();
  ctx.translate(cx, top + 18);
  ctx.rotate((-1.5 * Math.PI) / 180);
  ctx.fillStyle = p.color;
  ctx.fillRect(-tw / 2, -18, tw, 36);
  ctx.lineWidth = 2;
  ctx.strokeStyle = INK;
  ctx.strokeRect(-tw / 2, -18, tw, 36);
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 0, 1);
  ctx.restore();

  const at = p.solvedAt && room.playStartedAt ? formatDuration(p.solvedAt - room.playStartedAt) : '';
  const outcome = p.solved === 'guessed' ? `GOT IT #${p.solvedRank} · ${at}` : p.solved === 'gave-up' ? `GAVE UP · ${at}` : 'NOT GUESSED';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `500 18px ${MONO}`;
  ctx.fillStyle = p.solved === 'guessed' ? YELLOW : 'rgba(244,236,216,0.75)';
  ctx.fillText(outcome, cx, top + 62);
  ctx.fillStyle = 'rgba(244,236,216,0.6)';
  ctx.font = `500 16px ${MONO}`;
  ctx.fillText(`${p.asked} QUESTION${p.asked === 1 ? '' : 'S'}`, cx, top + 90);
  ctx.textAlign = 'left';
}

/** A cream sheet with an ink outline and a hard offset shadow. */
function sheet(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string, drop: number) {
  roundRect(ctx, x + drop, y + drop, w, h, r);
  ctx.fillStyle = SHADOW;
  ctx.fill();
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = SHADOW;
  ctx.stroke();
}

/** The logo: a tilted cream card with a red question mark. */
function drawMark(ctx: Ctx, x: number, y: number, size: number) {
  const k = size / 32;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.translate(16, 16);
  ctx.rotate((-9 * Math.PI) / 180);
  ctx.translate(-16, -16);
  roundRect(ctx, 9.5, 5.5, 15, 21, 2.5);
  ctx.fillStyle = SHADOW;
  ctx.fill();
  roundRect(ctx, 7.5, 3.5, 15, 21, 2.5);
  ctx.fillStyle = CREAM;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = SHADOW;
  ctx.stroke();
  ctx.strokeStyle = RED;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.stroke(new Path2D('M12 11.5c0-2 1.5-3.2 3.2-3.2s3.2 1.1 3.2 2.9c0 2.3-3 2.4-3 4.6M15.4 19.2v.4'));
  ctx.restore();
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Word-wrap `text` centred on (cx, cy), shrinking until it fits the box. */
function fitText(ctx: Ctx, text: string, cx: number, cy: number, maxW: number, maxH: number, start: number, maxLines: number) {
  let size = start;
  let lines: string[] = [];
  for (; size >= 12; size -= 2) {
    ctx.font = `800 ${size}px ${DISPLAY}`;
    lines = wrap(ctx, text, maxW);
    const fitsWide = lines.every((l) => ctx.measureText(l).width <= maxW);
    if (fitsWide && lines.length <= maxLines && lines.length * size * 1.05 <= maxH) break;
  }
  const lh = size * 1.05;
  lines.forEach((l, i) => ctx.fillText(clip(ctx, l, maxW), cx, cy + (i - (lines.length - 1) / 2) * lh));
}

function wrap(ctx: Ctx, text: string, maxW: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > maxW) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/** Cut text with an ellipsis so it fits `maxW` in the current font. */
function clip(ctx: Ctx, text: string, maxW: number) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
