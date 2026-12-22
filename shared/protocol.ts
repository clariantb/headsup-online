// Types shared by the game server and the browser client.

export type Phase = 'lobby' | 'assign' | 'play' | 'results';

export const CODE_LENGTH = 6; // long enough that guessing codes never finds a stranger's room
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const MAX_IMAGE_BYTES = 400_000; // data URL length cap, after client-side resize
export const MAX_LABEL_LENGTH = 60;
export const MAX_HINT_LENGTH = 30;

// Quick answers to the asker's yes/no question, shown as bubbles on the sender's tile.
export const REACTIONS = {
  yes: { emoji: '👍', text: 'Yes' },
  no: { emoji: '👎', text: 'No' },
  maybe: { emoji: '🤷', text: 'Sort of' },
  close: { emoji: '🔥', text: 'So close!' },
  laugh: { emoji: '😂', text: 'Haha' },
} as const;
export type Reaction = keyof typeof REACTIONS;
// Reactions that answer the asker's question and count towards the tally ("Haha" doesn't).
export const ANSWERS = ['yes', 'no', 'maybe', 'close'] as const satisfies readonly Reaction[];
export type Answer = (typeof ANSWERS)[number];
// After this long with no new answer, the next answer starts a new question.
export const QUESTION_GAP_MS = 12_000;

/**
 * Votes to put someone out: more than half of the other connected players. With only one other
 * player that would be a one-person kick, so there's no vote (null).
 */
export function kickVotesNeeded(players: { id: string; connected: boolean }[], targetId: string): number | null {
  const others = players.filter((p) => p.connected && p.id !== targetId).length;
  return others < 2 ? null : Math.floor(others / 2) + 1;
}

export interface Settings {
  assignSeconds: number; // 0 = no timer
  turnSeconds: number; // 0 = no timer
  theme: string; // '' = no theme, 'random' = a new one each round, or one of THEMES
}

export interface PlayerView {
  id: string;
  name: string;
  color: string;
  connected: boolean;
  isHost: boolean;
  score: number;
  // Round state
  inRound: boolean; // false for people who joined mid-round; they play next round
  assignedFor: string | null; // id of the player this player picks a card for
  submitted: boolean; // has picked a card for assignedFor
  solved: 'no' | 'guessed' | 'gave-up';
  solvedRank: number | null;
  solvedAt: number | null; // epoch ms when they guessed or gave up
  asked: number; // questions they've asked this round (a question counts once someone answers it)
  gotItVotes: string[]; // ids of players who said this player guessed right
  guess: string | null; // typed guess waiting for the table to say Got it or Nope
  nopeVotes: string[]; // ids of players who said that guess is wrong
  wrongGuesses: string[]; // guesses the table turned down this round
  kickVotes: string[]; // ids of players who want this player out of the room
  hint: string | null; // optional category of the card they wear; the wearer sees it too
}

export interface RoomView {
  code: string;
  phase: Phase;
  locked: boolean; // nobody new can join; players with a seat can still come back
  hostId: string;
  settings: Settings;
  players: PlayerView[]; // in turn order once a round starts
  turnPlayerId: string | null;
  turnEndsAt: number | null; // epoch ms
  assignEndsAt: number | null;
  skipVotes: string[];
  // Each player's latest answer to the asker's current question, by player id.
  // Cleared when the turn passes, when the asker starts a new question, or when answers go quiet.
  answers: Record<string, Answer>;
  answersAt: number | null; // epoch ms of the latest answer
  round: number;
  theme: string | null; // this round's theme ("is green"): every card should fit it
  // The pick timer ran out with a theme on. Nobody gets a random card (it wouldn't fit the theme),
  // so the round waits, and the host can deal deck cards to whoever is still picking.
  assignTimeUp: boolean;
  // This round's play, for the clock and the summary.
  playStartedAt: number | null; // epoch ms the first question could be asked
  playEndedAt: number | null; // epoch ms the cards were revealed
  lap: number; // how many times the turn has gone around the table, counting the current one
  questions: number; // questions asked this round
}

export interface Card {
  label: string;
  image: string | null; // data URL, held in server memory only
  hint: string; // optional category ("Animal", "Movie character"); '' if none
  pickedBy: string;
}

export type ClientMessage =
  | { type: 'join'; code: string; name: string; token?: string }
  | { type: 'settings'; settings: Partial<Settings> }
  | { type: 'lock'; locked: boolean } // host only
  | { type: 'start' }
  | { type: 'submit-card'; label: string; image: string | null; hint?: string }
  | { type: 'react'; reaction: Reaction }
  | { type: 'end-turn' }
  | { type: 'new-question' }
  | { type: 'skip-vote' }
  | { type: 'got-it'; playerId: string }
  | { type: 'guess'; text: string } // '' takes it back
  | { type: 'nope'; playerId: string }
  | { type: 'give-up' }
  | { type: 'end-round' }
  | { type: 'fill-cards' }
  | { type: 'back-to-lobby' }
  | { type: 'kick'; playerId: string } // host only
  | { type: 'kick-vote'; playerId: string }; // anyone; a second one takes the vote back

export type ServerMessage =
  | {
      type: 'welcome';
      playerId: string;
      token: string;
      livekit: { url: string; token: string } | null;
    }
  | { type: 'state'; room: RoomView; serverNow: number }
  // Every card the recipient is allowed to see. Never includes their own unsolved card.
  | { type: 'cards'; cards: Record<string, Card> }
  | { type: 'reaction'; playerId: string; reaction: Reaction }
  | { type: 'error'; message: string; fatal?: boolean };

// Sent peer-to-peer over the LiveKit data channel by each player about their own face.
// Coordinates are normalized to the raw (unmirrored) camera frame.
export interface ForeheadPose {
  x: number;
  y: number;
  w: number; // card width as a fraction of frame width
  angle: number; // radians
}

export const FACE_TOPIC = 'face';
