import { randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { Room, type Player } from './room.ts';
import { allow, blocked, clientIp, ConnectionCounter, createLimiter, joinLimiter, MessageBudget, missLimiter } from './limits.ts';
import { CODE_LENGTH, MAX_IMAGE_BYTES, type ClientMessage, type ServerMessage } from '../../shared/protocol.ts';

const PORT = Number(process.env.PORT ?? 3001);
const LIVEKIT_URL = process.env.LIVEKIT_URL ?? '';
const LIVEKIT_API_KEY = process.env.LIVEKIT_API_KEY ?? '';
const LIVEKIT_API_SECRET = process.env.LIVEKIT_API_SECRET ?? '';
const livekitEnabled = !!(LIVEKIT_URL && LIVEKIT_API_KEY && LIVEKIT_API_SECRET);
// Where the server itself reaches LiveKit, if that isn't the address browsers use.
const LIVEKIT_API_URL = process.env.LIVEKIT_API_URL || LIVEKIT_URL;
const livekitApi = livekitEnabled ? new RoomServiceClient(LIVEKIT_API_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET) : null;
const EMPTY_ROOM_TTL_MS = 5 * 60_000;
const MAX_ROOMS = 2000;
const JOIN_TIMEOUT_MS = 10_000; // the game joins as soon as it connects
const PING_MS = 30_000;
const VIDEO_SWEEP_MS = 1000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O

const rooms = new Map<string, Room>();
const emptyTimers = new Map<string, NodeJS.Timeout>();

function onRoomEmpty(room: Room) {
  clearTimeout(emptyTimers.get(room.code));
  emptyTimers.set(
    room.code,
    setTimeout(() => {
      emptyTimers.delete(room.code);
      if (!room.isEmpty()) return;
      room.dispose(); // drops every card and image from memory
      rooms.delete(room.code);
      livekitApi?.deleteRoom(room.videoRoom).catch(() => {}); // usually gone already
    }, EMPTY_ROOM_TTL_MS),
  );
}

/** Cut a removed player's camera and mic too, not just their seat in the game. */
function onExpelled(room: Room, playerId: string) {
  livekitApi
    ?.removeParticipant(room.videoRoom, playerId)
    .catch((err) => {
      console.warn('Could not remove player from video:', (err as Error).message); // e.g. they never connected video
    });
}

// A modified client could reconnect with the video pass it already has, and a self-hosted LiveKit
// can't cancel passes. So in rooms that removed someone, keep checking and cut them off again
// before their camera and sound get going.
if (livekitApi) {
  const checking = new Set<Room>();
  setInterval(() => {
    for (const room of rooms.values()) {
      if (!room.expelledIds.size || checking.has(room)) continue;
      checking.add(room);
      livekitApi
        .listParticipants(room.videoRoom)
        .then((list) => list.forEach((p) => room.expelledIds.has(p.identity) && onExpelled(room, p.identity)))
        .catch(() => {}) // nobody has video on
        .finally(() => checking.delete(room));
    }
  }, VIDEO_SWEEP_MS).unref();
}

function newCode() {
  for (;;) {
    const code = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    if (!rooms.has(code)) return code;
  }
}

async function livekitToken(room: Room, player: Player) {
  if (!livekitEnabled) return null;
  // Only needed to connect: LiveKit renews the pass itself for people who are in the call.
  const at = new AccessToken(LIVEKIT_API_KEY, LIVEKIT_API_SECRET, { identity: player.id, name: player.name, ttl: '10m' });
  at.addGrant({
    roomJoin: true,
    room: room.videoRoom,
    canPublish: true,
    canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE],
    canSubscribe: true,
    canPublishData: true,
  });
  return { url: LIVEKIT_URL, token: await at.toJwt() };
}

const app = express();
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    // Nobody else's page may show the game inside itself: it asks for the camera.
    'Content-Security-Policy': "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
    'X-Frame-Options': 'DENY',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000',
  });
  next();
});
app.use(express.json());

const TOO_MANY = 'Too many tries from your network. Wait a few minutes and try again.';

app.post('/api/rooms', (req, res) => {
  if (!allow(createLimiter, clientIp(req))) return void res.status(429).json({ error: TOO_MANY });
  if (rooms.size >= MAX_ROOMS) return void res.status(503).json({ error: 'Every table is taken right now. Try again in a few minutes.' });
  const code = newCode();
  const room = new Room(code, onRoomEmpty, onExpelled);
  rooms.set(code, room);
  onRoomEmpty(room); // reaped if nobody ever joins
  res.json({ code });
});

app.get('/api/rooms/:code', (req, res) => {
  const ip = clientIp(req);
  if (blocked(missLimiter, ip)) return void res.status(429).json({ error: TOO_MANY });
  const room = rooms.get(req.params.code.toUpperCase());
  if (!room) allow(missLimiter, ip);
  // A returning player sends their reconnect token in a header (not the URL, so it stays out of
  // logs) to learn whether their seat is still held and they can skip straight back in.
  const token = req.get('x-seat');
  res.json({
    exists: !!room,
    seat: !!(room && token && room.hasSeat(token)),
    votedOut: !!(room && token && room.wasVotedOut(token)),
  });
});

app.get('/api/health', (_req, res) => res.json({ ok: true, rooms: rooms.size, video: livekitEnabled }));

// In production the server also serves the built client.
const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^\/(?!api|ws).*/, (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: MAX_IMAGE_BYTES + 10_000 });
const connections = new ConnectionCounter(100);
const alive = new WeakSet<WebSocket>();

// Drops connections that died without saying so, e.g. a phone that lost signal.
setInterval(() => {
  for (const socket of wss.clients) {
    if (!alive.has(socket)) socket.terminate();
    alive.delete(socket);
    if (socket.readyState === 1) socket.ping();
  }
}, PING_MS).unref();

wss.on('connection', (socket: WebSocket, req) => {
  // Without a listener, a broken or oversized message would crash the whole server.
  // ws closes the connection by itself afterwards.
  socket.on('error', () => {});
  const ip = clientIp(req);
  if (!connections.add(ip)) return socket.close(4002, 'Too many connections');
  alive.add(socket);
  socket.on('pong', () => alive.add(socket));
  const joinTimer = setTimeout(() => socket.close(4003, 'Did not join a room'), JOIN_TIMEOUT_MS);
  const budget = new MessageBudget();
  let room: Room | null = null;
  let player: Player | null = null;

  const send = (msg: ServerMessage) => socket.readyState === 1 && socket.send(JSON.stringify(msg));

  const onMessage = async (raw: string) => {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (player) return;
      if (!allow(joinLimiter, ip) || blocked(missLimiter, ip)) {
        send({ type: 'error', message: TOO_MANY, fatal: true });
        return socket.close(4002, 'Rate limited');
      }
      const code = typeof msg.code === 'string' ? msg.code.toUpperCase() : '';
      const target = rooms.get(code);
      if (!target) {
        allow(missLimiter, ip);
        return send({ type: 'error', message: 'That room does not exist (or it expired).', fatal: true });
      }
      const result = target.join(socket, msg.name, typeof msg.token === 'string' ? msg.token : undefined);
      if (typeof result === 'string') return send({ type: 'error', message: result, fatal: true });
      clearTimeout(joinTimer);
      room = target;
      player = result;
      clearTimeout(emptyTimers.get(code));
      emptyTimers.delete(code);
      room.sendWelcome(player, await livekitToken(room, player));
      room.broadcast();
      return;
    }

    if (room && player) room.handle(player, msg);
  };

  socket.on('message', (raw) => {
    const data = raw as Buffer; // ws's default: always one Buffer
    if (!budget.spend(data.length)) {
      if (budget.dropped > 200) socket.close(4002, 'Too many messages');
      return;
    }
    // Whatever a message manages to break, it only costs that message.
    onMessage(data.toString()).catch((err) => console.error('Error handling message', err));
  });

  socket.on('close', () => {
    clearTimeout(joinTimer);
    connections.remove(ip);
    if (room && player) room.leave(player, socket);
  });
});

server.listen(PORT, () => {
  console.log(`On Your Mind server on http://localhost:${PORT} (video: ${livekitEnabled ? LIVEKIT_URL : 'off'})`);
});
