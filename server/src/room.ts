import { randomBytes, randomUUID } from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  MAX_HINT_LENGTH,
  MAX_IMAGE_BYTES,
  MAX_LABEL_LENGTH,
  MAX_PLAYERS,
  MIN_PLAYERS,
  ANSWERS,
  QUESTION_GAP_MS,
  kickVotesNeeded,
  type Answer,
  type Card,
  type ClientMessage,
  REACTIONS,
  type Phase,
  type PlayerView,
  type RoomView,
  type ServerMessage,
  type Settings,
} from '../../shared/protocol.ts';
import { randomDeckCard } from '../../shared/decks.ts';
import { isTheme, randomTheme } from '../../shared/themes.ts';

// Print-style colours; all readable with black ink text on top.
const COLORS = ['#f5b700', '#ff7a59', '#5b8def', '#3cc48a', '#b38cf5', '#f27aa6', '#ffa62b', '#2ec4c4'];
const HOST_HANDOFF_MS = 20_000;
const LOBBY_DROP_MS = 60_000;
// Longer grace mid-round, so a flaky connection doesn't cost someone their card.
const ROUND_DROP_MS = 120_000;
const REACTION_COOLDOWN_MS = 400;
const MAX_WRONG_GUESSES = 20;
// Someone who stops reading while cards keep coming would otherwise pile them up in memory.
const MAX_BACKLOG_BYTES = 10_000_000;
const VOTED_OUT = 'The other players voted you out of this room.';

interface Player {
  id: string;
  token: string;
  name: string;
  color: string;
  socket: WebSocket | null;
  score: number;
  inRound: boolean;
  assignedFor: string | null;
  solved: 'no' | 'guessed' | 'gave-up';
  solvedRank: number | null;
  solvedAt: number | null;
  asked: number;
  gotItVotes: Set<string>;
  guess: string | null;
  nopeVotes: Set<string>;
  wrongGuesses: string[];
  kickVotes: Set<string>;
  dropTimer: NodeJS.Timeout | null;
  lastReactionAt: number;
}

export class Room {
  readonly code: string;
  // The video room's own name. Codes get reused, so an old video pass must not open a later game.
  readonly videoRoom = `headsup-${randomUUID()}`;
  readonly expelledIds = new Set<string>(); // kept out of the video call for as long as the room lives
  private players = new Map<string, Player>();
  private order: string[] = []; // join order in the lobby, turn order during a round
  private phase: Phase = 'lobby';
  private locked = false;
  private hostId = '';
  private settings: Settings = { assignSeconds: 90, turnSeconds: 0, theme: '' };
  private theme: string | null = null;
  private assignTimeUp = false;
  private cards = new Map<string, Card>(); // keyed by the player wearing the card
  private turnIndex = 0;
  private turnEndsAt: number | null = null;
  private assignEndsAt: number | null = null;
  private skipVotes = new Set<string>();
  private answers = new Map<string, Answer>(); // the table's answers to the current question
  private lastAnswerAt = 0;
  private solvedCount = 0;
  private round = 0;
  private playStartedAt: number | null = null;
  private playEndedAt: number | null = null;
  private lap = 0;
  private questions = 0;
  private phaseTimer: NodeJS.Timeout | null = null;
  private hostTimer: NodeJS.Timeout | null = null;

  private votedOut = new Set<string>(); // seat tokens of players the table voted out

  constructor(
    code: string,
    private onEmpty: (room: Room) => void,
    private onExpelled: (room: Room, playerId: string) => void = () => {},
  ) {
    this.code = code;
  }

  get connectedCount() {
    return [...this.players.values()].filter((p) => p.socket).length;
  }

  /** Whether the table voted this seat out; they can't come back to this room with it. */
  wasVotedOut(token: string) {
    return this.votedOut.has(token);
  }

  /** Whether a reconnect token still has a seat here (it's gone once the player was dropped). */
  hasSeat(token: string) {
    return [...this.players.values()].some((p) => p.token === token);
  }

  /** Returns the player for this socket, or an error message. */
  join(socket: WebSocket, name: string, token?: string): Player | string {
    if (token && this.wasVotedOut(token)) return VOTED_OUT;
    const existing = token ? [...this.players.values()].find((p) => p.token === token) : undefined;
    if (existing) {
      existing.socket?.close(4000, 'Replaced by a new connection');
      existing.socket = socket;
      existing.name = cleanName(name) || existing.name;
      if (existing.dropTimer) clearTimeout(existing.dropTimer);
      existing.dropTimer = null;
      if (existing.id === this.hostId && this.hostTimer) {
        clearTimeout(this.hostTimer);
        this.hostTimer = null;
      }
      // If nobody could take a turn while this player was away, hand the turns out again.
      if (this.phase === 'play' && this.turnPlayerId() === null) this.advanceTurn();
      return existing;
    }
    if (this.locked) return 'This room is locked. Ask the host to unlock it.';
    if (this.players.size >= MAX_PLAYERS) return `Room is full (max ${MAX_PLAYERS} players).`;
    const used = new Set([...this.players.values()].map((p) => p.color));
    const player: Player = {
      id: randomBytes(6).toString('hex'),
      token: randomUUID(),
      name: cleanName(name) || 'Player',
      color: COLORS.find((c) => !used.has(c)) ?? COLORS[0],
      socket,
      score: 0,
      inRound: false,
      assignedFor: null,
      solved: 'no',
      solvedRank: null,
      solvedAt: null,
      asked: 0,
      gotItVotes: new Set(),
      guess: null,
      nopeVotes: new Set(),
      wrongGuesses: [],
      kickVotes: new Set(),
      dropTimer: null,
      lastReactionAt: 0,
    };
    this.players.set(player.id, player);
    this.order.push(player.id);
    if (!this.hostId) this.hostId = player.id;
    return player;
  }

  leave(player: Player, socket: WebSocket) {
    if (player.socket !== socket) return; // an older connection closing after a reconnect
    player.socket = null;

    if (player.id === this.hostId) {
      this.hostTimer = setTimeout(() => this.handOffHost(), HOST_HANDOFF_MS);
    }
    // Everyone who disconnects is dropped if they don't come back, including players in a round:
    // otherwise someone who closed their tab stays unsolved forever and the round never ends.
    if (player.dropTimer) clearTimeout(player.dropTimer);
    const grace = this.phase === 'lobby' || !player.inRound ? LOBBY_DROP_MS : ROUND_DROP_MS;
    player.dropTimer = setTimeout(() => this.remove(player.id), grace);
    if (this.phase === 'play' && this.turnPlayerId() === player.id) this.advanceTurn();

    if (this.connectedCount === 0) this.onEmpty(this);
    else if (!this.countKickVotes()) this.broadcast(); // fewer players may mean fewer votes needed
  }

  handle(player: Player, msg: ClientMessage) {
    const isHost = player.id === this.hostId;
    switch (msg.type) {
      case 'settings': {
        if (!isHost || this.phase !== 'lobby') return;
        const s = msg.settings;
        if (s.assignSeconds !== undefined) this.settings.assignSeconds = clamp(s.assignSeconds, 0, 300);
        if (s.turnSeconds !== undefined) this.settings.turnSeconds = clamp(s.turnSeconds, 0, 300);
        if (s.theme !== undefined && (s.theme === '' || s.theme === 'random' || isTheme(s.theme))) this.settings.theme = s.theme;
        break;
      }
      case 'lock': {
        if (!isHost || typeof msg.locked !== 'boolean') return;
        this.locked = msg.locked;
        break;
      }
      case 'start': {
        if (!isHost || this.phase === 'assign' || this.phase === 'play') return;
        const ready = this.order.filter((id) => this.players.get(id)!.socket);
        if (ready.length < MIN_PLAYERS) return this.send(player, { type: 'error', message: `Need at least ${MIN_PLAYERS} players.` });
        this.startAssign(ready);
        break;
      }
      case 'submit-card': {
        if (this.phase !== 'assign' || !player.inRound || !player.assignedFor) return;
        const label = msg.label.trim().slice(0, MAX_LABEL_LENGTH);
        if (!label) return this.send(player, { type: 'error', message: 'Give the card a name.' });
        const image = msg.image;
        if (image !== null && (typeof image !== 'string' || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(image) || image.length > MAX_IMAGE_BYTES)) {
          return this.send(player, { type: 'error', message: 'That image is too big or not a supported format.' });
        }
        const hint = typeof msg.hint === 'string' ? msg.hint.trim().slice(0, MAX_HINT_LENGTH) : '';
        this.cards.set(player.assignedFor, { label, image, hint, pickedBy: player.id });
        if (this.roundPlayers().every((p) => this.cards.has(p.id))) this.startPlay();
        else this.sendCards(player);
        break;
      }
      case 'react': {
        const now = Date.now();
        if (!Object.hasOwn(REACTIONS, msg.reaction) || now - player.lastReactionAt < REACTION_COOLDOWN_MS) return;
        player.lastReactionAt = now;
        const data = JSON.stringify({ type: 'reaction', playerId: player.id, reaction: msg.reaction } satisfies ServerMessage);
        for (const p of this.players.values()) this.push(p, data);

        // Answers to the asker also go into the tally; anything else changes nothing in the room state.
        const turnId = this.turnPlayerId();
        const answer = ANSWERS.find((a) => a === msg.reaction);
        if (!answer || !turnId || turnId === player.id) return;
        if (now - this.lastAnswerAt > QUESTION_GAP_MS) this.answers.clear();
        // The first answer to a question is what makes it count as asked.
        if (this.answers.size === 0) {
          this.questions++;
          const asker = this.players.get(turnId);
          if (asker) asker.asked++;
        }
        this.lastAnswerAt = now;
        this.answers.set(player.id, answer); // your latest answer replaces your earlier one
        break;
      }
      case 'new-question': {
        if (this.phase !== 'play' || this.turnPlayerId() !== player.id || this.answers.size === 0) return;
        this.answers.clear();
        break;
      }
      case 'end-turn': {
        if (this.phase === 'play' && this.turnPlayerId() === player.id) this.advanceTurn();
        break;
      }
      case 'skip-vote': {
        const turnId = this.turnPlayerId();
        if (this.phase !== 'play' || !turnId || turnId === player.id) return;
        toggle(this.skipVotes, player.id);
        if (this.skipVotes.size >= this.votesNeeded(turnId)) this.advanceTurn();
        break;
      }
      case 'got-it': {
        const target = this.players.get(msg.playerId);
        if (this.phase !== 'play' || !target || !target.inRound || target.solved !== 'no' || target.id === player.id) return;
        target.nopeVotes.delete(player.id);
        toggle(target.gotItVotes, player.id);
        if (target.gotItVotes.size >= this.votesNeeded(target.id)) this.markSolved(target, 'guessed');
        break;
      }
      case 'guess': {
        if (this.phase !== 'play' || !player.inRound || player.solved !== 'no' || typeof msg.text !== 'string') return;
        const text = msg.text.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH);
        if (text === (player.guess ?? '')) return;
        this.clearGuess(player); // votes were about the earlier guess
        player.guess = text || null;
        break;
      }
      case 'nope': {
        const target = this.players.get(msg.playerId);
        if (this.phase !== 'play' || !target?.guess || target.id === player.id) return;
        target.gotItVotes.delete(player.id);
        toggle(target.nopeVotes, player.id);
        if (target.nopeVotes.size >= this.votesNeeded(target.id)) {
          target.wrongGuesses = [...target.wrongGuesses, target.guess].slice(-MAX_WRONG_GUESSES);
          this.send(target, { type: 'error', message: `Not ${target.guess}. Keep asking!` });
          this.clearGuess(target);
        }
        break;
      }
      case 'give-up': {
        if (this.phase !== 'play' || !player.inRound || player.solved !== 'no') return;
        this.markSolved(player, 'gave-up');
        break;
      }
      case 'fill-cards': {
        // Host's way out when someone is stuck picking: deal them a card from the deck.
        if (!isHost || this.phase !== 'assign') return;
        this.fillMissingCards();
        this.startPlay();
        break;
      }
      case 'end-round': {
        if (isHost && this.phase === 'play') this.endRound();
        break;
      }
      case 'back-to-lobby': {
        if (!isHost || this.phase === 'lobby') return;
        this.clearPhaseTimer();
        this.phase = 'lobby';
        this.cards.clear();
        for (const p of this.players.values()) this.resetRoundState(p);
        this.broadcastCards();
        break;
      }
      case 'kick': {
        if (!isHost || msg.playerId === player.id) return;
        const target = this.players.get(msg.playerId);
        if (!target) return;
        this.expel(target, 'The host removed you from the room.');
        return;
      }
      case 'kick-vote': {
        const target = this.players.get(msg.playerId);
        if (!target || target.id === player.id || this.kickVotesNeeded(target) === null) return;
        toggle(target.kickVotes, player.id);
        if (this.countKickVotes()) return; // voted out: everyone has been told already
        break;
      }
      default:
        return;
    }
    this.broadcast();
  }

  // ---- phases ----

  private startAssign(ids: string[]) {
    this.clearPhaseTimer();
    this.round++;
    this.cards.clear();
    // Shuffle so the "who picks for whom" chain changes each round.
    this.order = shuffle(ids).concat(this.order.filter((id) => !ids.includes(id)));
    for (const p of this.players.values()) this.resetRoundState(p);
    for (const id of ids) this.players.get(id)!.inRound = true;
    const inRound = this.order.filter((id) => this.players.get(id)!.inRound);
    inRound.forEach((id, i) => (this.players.get(id)!.assignedFor = inRound[(i + 1) % inRound.length]));
    this.phase = 'assign';
    this.solvedCount = 0;
    this.theme = this.settings.theme === 'random' ? randomTheme() : this.settings.theme || null;
    this.assignTimeUp = false;
    this.playStartedAt = null;
    this.playEndedAt = null;
    this.lap = 0;
    this.questions = 0;
    if (this.settings.assignSeconds > 0) {
      this.assignEndsAt = Date.now() + this.settings.assignSeconds * 1000;
      this.phaseTimer = setTimeout(() => {
        if (this.theme) {
          // A random deck card wouldn't fit the theme, so wait for the pickers instead.
          this.phaseTimer = null;
          this.assignEndsAt = null;
          this.assignTimeUp = true;
        } else {
          // Anyone who didn't pick in time gets a random card from the built-in decks.
          this.fillMissingCards();
          this.startPlay();
        }
        this.broadcast();
      }, this.settings.assignSeconds * 1000);
    }
    this.broadcastCards();
  }

  private fillMissingCards() {
    for (const p of this.roundPlayers()) {
      if (!this.cards.has(p.id)) {
        const picker = this.roundPlayers().find((q) => q.assignedFor === p.id);
        this.cards.set(p.id, { ...randomDeckCard(), image: null, pickedBy: picker?.id ?? '' });
      }
    }
  }

  private startPlay() {
    this.clearPhaseTimer();
    this.phase = 'play';
    this.assignEndsAt = null;
    this.assignTimeUp = false;
    this.playStartedAt = Date.now();
    this.turnIndex = -1;
    this.advanceTurn();
    this.broadcastCards();
  }

  private advanceTurn() {
    if (this.phase !== 'play') return;
    this.clearPhaseTimer();
    this.skipVotes.clear();
    this.answers.clear();
    const n = this.order.length;
    for (let step = 1; step <= n; step++) {
      const idx = (this.turnIndex + step) % n;
      const p = this.players.get(this.order[idx])!;
      if (p.inRound && p.solved === 'no' && p.socket) {
        // Coming back round to the same seat or an earlier one starts a new lap.
        if (this.lap === 0 || idx <= this.turnIndex) this.lap++;
        this.turnIndex = idx;
        if (this.settings.turnSeconds > 0) {
          this.turnEndsAt = Date.now() + this.settings.turnSeconds * 1000;
          this.phaseTimer = setTimeout(() => {
            this.advanceTurn();
            this.broadcast();
          }, this.settings.turnSeconds * 1000);
        } else {
          this.turnEndsAt = null;
        }
        return;
      }
    }
    // Nobody left who can take a turn (everyone connected has solved).
    if (this.roundPlayers().every((p) => p.solved !== 'no')) this.endRound();
    else {
      this.turnIndex = -1;
      this.turnEndsAt = null;
    }
  }

  private markSolved(player: Player, how: 'guessed' | 'gave-up') {
    player.solved = how;
    player.solvedAt = Date.now();
    this.clearGuess(player);
    if (how === 'guessed') {
      player.solvedRank = ++this.solvedCount;
      // First to guess gets the most points; giving up scores nothing.
      player.score += this.roundPlayers().length - player.solvedRank + 1;
      // The picker earns a point too, for choosing something guessable.
      const picker = this.players.get(this.cards.get(player.id)?.pickedBy ?? '');
      if (picker) picker.score += 1;
    }
    if (this.roundPlayers().every((p) => p.solved !== 'no')) return this.endRound();
    if (this.turnPlayerId() === player.id) this.advanceTurn();
    this.broadcastCards();
  }

  private endRound() {
    this.clearPhaseTimer();
    this.phase = 'results';
    for (const p of this.players.values()) this.clearGuess(p);
    this.playEndedAt = this.playStartedAt ? Date.now() : null;
    this.turnEndsAt = null;
    this.skipVotes.clear();
    this.answers.clear();
    this.broadcastCards();
  }

  // ---- helpers ----

  private roundPlayers() {
    return [...this.players.values()].filter((p) => p.inRound);
  }

  private turnPlayerId(): string | null {
    if (this.phase !== 'play' || this.turnIndex < 0) return null;
    return this.order[this.turnIndex] ?? null;
  }

  /** Majority of the *other* connected players, at least one. */
  private votesNeeded(aboutId: string) {
    const others = [...this.players.values()].filter((p) => p.socket && p.id !== aboutId).length;
    return Math.max(1, Math.ceil(others / 2));
  }

  private kickVotesNeeded(target: Player) {
    return kickVotesNeeded([...this.players.values()].map((p) => ({ id: p.id, connected: !!p.socket })), target.id);
  }

  /** Votes from players who are here; someone who dropped off doesn't count until they're back. */
  private activeKickVotes(target: Player) {
    return [...target.kickVotes].filter((id) => this.players.get(id)?.socket);
  }

  /** Puts out the first player with enough votes against them. Returns whether anyone went. */
  private countKickVotes(): boolean {
    for (const target of this.players.values()) {
      const needed = this.kickVotesNeeded(target);
      if (needed === null || this.activeKickVotes(target).length < needed) continue;
      this.votedOut.add(target.token);
      for (const p of this.players.values()) {
        if (p !== target) this.send(p, { type: 'error', message: `${target.name} was voted out.` });
      }
      this.expel(target, VOTED_OUT);
      return true;
    }
    return false;
  }

  private expel(target: Player, message: string) {
    this.send(target, { type: 'error', message, fatal: true });
    const socket = target.socket;
    target.socket = null; // so the close below isn't treated as a dropped connection
    socket?.close(4001, 'Kicked');
    this.expelledIds.add(target.id);
    this.onExpelled(this, target.id);
    this.remove(target.id);
  }

  private clearGuess(p: Player) {
    p.guess = null;
    p.gotItVotes.clear();
    p.nopeVotes.clear();
  }

  private resetRoundState(p: Player) {
    p.kickVotes.clear();
    p.inRound = false;
    p.assignedFor = null;
    p.solved = 'no';
    p.solvedRank = null;
    p.solvedAt = null;
    p.asked = 0;
    p.wrongGuesses = [];
    this.clearGuess(p);
  }

  private handOffHost() {
    this.hostTimer = null;
    const next = this.order.map((id) => this.players.get(id)!).find((p) => p.socket);
    if (next) {
      this.hostId = next.id;
      this.broadcast();
    }
  }

  private remove(id: string) {
    const p = this.players.get(id);
    if (!p) return;
    if (p.dropTimer) clearTimeout(p.dropTimer);
    const wasTurn = this.turnPlayerId() === id;
    const turnId = this.turnPlayerId();
    this.players.delete(id);
    this.order = this.order.filter((x) => x !== id);
    this.cards.delete(id);
    for (const q of this.players.values()) {
      q.gotItVotes.delete(id);
      q.nopeVotes.delete(id);
      q.kickVotes.delete(id);
    }
    if (this.hostId === id && this.hostTimer) {
      clearTimeout(this.hostTimer);
      this.hostTimer = null;
    }
    this.skipVotes.delete(id);
    this.answers.delete(id);
    // Keep turnIndex pointing at the same player after the array shifted.
    if (turnId && !wasTurn) this.turnIndex = this.order.indexOf(turnId);
    else if (wasTurn) {
      this.turnIndex--;
      this.advanceTurn();
    }
    if (this.hostId === id) this.hostId = this.order.find((x) => this.players.get(x)!.socket) ?? this.order[0] ?? '';
    if (this.phase === 'assign' && p.inRound) {
      // Re-link the chain: whoever was picking for the leaver now picks for the leaver's target,
      // unless the leaver already picked that card.
      const picker = this.roundPlayers().find((q) => q.assignedFor === id);
      const orphan = p.assignedFor;
      if (picker) picker.assignedFor = orphan && orphan !== picker.id && !this.cards.has(orphan) ? orphan : null;
    }
    if ((this.phase === 'assign' || this.phase === 'play') && this.roundPlayers().length < MIN_PLAYERS) this.endRound();
    if (this.phase === 'assign' && this.roundPlayers().every((q) => this.cards.has(q.id))) this.startPlay();
    // The leaver may have been the last one still guessing, or the only one left to ask:
    // end the round, or give the turn to someone again.
    if (this.phase === 'play' && this.turnPlayerId() === null) this.advanceTurn();
    if (this.players.size === 0) return this.onEmpty(this);
    if (this.countKickVotes()) return;
    this.broadcast();
    this.broadcastCards();
  }

  private clearPhaseTimer() {
    if (this.phaseTimer) clearTimeout(this.phaseTimer);
    this.phaseTimer = null;
  }

  isEmpty() {
    return this.players.size === 0 || this.connectedCount === 0;
  }

  dispose() {
    this.clearPhaseTimer();
    if (this.hostTimer) clearTimeout(this.hostTimer);
    for (const p of this.players.values()) if (p.dropTimer) clearTimeout(p.dropTimer);
    this.cards.clear();
  }

  // ---- networking ----

  view(): RoomView {
    return {
      code: this.code,
      phase: this.phase,
      locked: this.locked,
      hostId: this.hostId,
      settings: this.settings,
      players: this.order.map((id) => {
        const p = this.players.get(id)!;
        const pv: PlayerView = {
          id: p.id,
          name: p.name,
          color: p.color,
          connected: !!p.socket,
          isHost: p.id === this.hostId,
          score: p.score,
          inRound: p.inRound,
          assignedFor: p.assignedFor,
          submitted: p.inRound && (!p.assignedFor || this.cards.get(p.assignedFor)?.pickedBy === p.id),
          solved: p.solved,
          solvedRank: p.solvedRank,
          solvedAt: p.solvedAt,
          asked: p.asked,
          gotItVotes: [...p.gotItVotes],
          guess: p.guess,
          nopeVotes: [...p.nopeVotes],
          wrongGuesses: p.wrongGuesses,
          kickVotes: this.activeKickVotes(p),
          hint: this.phase === 'play' || this.phase === 'results' ? this.cards.get(p.id)?.hint || null : null,
        };
        return pv;
      }),
      turnPlayerId: this.turnPlayerId(),
      turnEndsAt: this.turnEndsAt,
      assignEndsAt: this.assignEndsAt,
      skipVotes: [...this.skipVotes],
      answers: Object.fromEntries(this.answers),
      answersAt: this.answers.size ? this.lastAnswerAt : null,
      round: this.round,
      theme: this.phase === 'lobby' ? null : this.theme,
      assignTimeUp: this.assignTimeUp,
      playStartedAt: this.playStartedAt,
      playEndedAt: this.playEndedAt,
      lap: this.lap,
      questions: this.questions,
    };
  }

  /** The cards this player may see. The server never sends you your own unsolved card. */
  private visibleCards(viewer: Player): Record<string, Card> {
    const out: Record<string, Card> = {};
    for (const [wearer, card] of this.cards) {
      const p = this.players.get(wearer);
      if (!p) continue;
      const visible =
        this.phase === 'results' ||
        (this.phase === 'assign' && card.pickedBy === viewer.id) ||
        (this.phase === 'play' && (wearer !== viewer.id || p.solved !== 'no'));
      if (visible) out[wearer] = card;
    }
    return out;
  }

  sendWelcome(player: Player, livekit: { url: string; token: string } | null) {
    this.send(player, { type: 'welcome', playerId: player.id, token: player.token, livekit });
    this.sendCards(player);
  }

  sendCards(player: Player) {
    this.send(player, { type: 'cards', cards: this.visibleCards(player) });
  }

  broadcastCards() {
    for (const p of this.players.values()) this.sendCards(p);
  }

  broadcast() {
    const msg: ServerMessage = { type: 'state', room: this.view(), serverNow: Date.now() };
    const data = JSON.stringify(msg);
    for (const p of this.players.values()) this.push(p, data);
  }

  send(player: Player, msg: ServerMessage) {
    this.push(player, JSON.stringify(msg));
  }

  private push({ socket }: Player, data: string) {
    if (socket?.readyState !== 1) return;
    if (socket.bufferedAmount > MAX_BACKLOG_BYTES) return socket.terminate();
    socket.send(data);
  }
}

export type { Player };

function cleanName(name: unknown) {
  return typeof name === 'string' ? name.replace(/\s+/g, ' ').trim().slice(0, 20) : '';
}

function clamp(n: unknown, min: number, max: number) {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : min;
}

function toggle<T>(set: Set<T>, v: T) {
  if (set.has(v)) set.delete(v);
  else set.add(v);
}

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
