import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ActiveCall,
  AdminOverview,
  AdminUserSummary,
  AiCallJobPayload,
  AiCallRecord,
  AiTranscriptTurn,
  AudioRoute,
  BridgeEventLog,
  BulkCampaignJobPayload,
  BulkDtmfRecord,
  CallDirection,
  CallLogEntry,
  CallState,
  ClientRole,
  CommandPayload,
  DeviceCommandType,
  DeviceEventPayload,
  DeviceInfo,
  InboundIvrRecord,
  IvrMode,
  LlmModelSlot,
  PublicUser,
  RoomSnapshot,
  ServerToClientMessage,
  SmsDirection,
  SmsMessage,
  SmsStatus,
  UserRole,
  UserStatus,
} from './src/shared/types.ts';
import {
  DEFAULT_FISH_STT_MODEL,
  DEFAULT_FISH_TTS_MODEL,
  DEFAULT_FISH_VOICE_ID,
  DEFAULT_VOICE_SYSTEM_PROMPT,
  RECOMMENDED_LLM_CHAIN,
} from './src/shared/voiceCatalog.ts';
import {
  generateVoiceReply,
  getAiProviderStatus,
  synthesizeWithFishAudio,
  transcribeWithFishAudio,
} from './server/voiceAi.ts';
import { registerLicensingRoutes } from './server/licensing.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_LOGS_PER_ROOM = 100;
const MAX_EVENTS_PER_ROOM = 80;
const AUTH_WINDOW_MS = 1000 * 60;
const AUTH_MAX_ATTEMPTS = 12;
const PAIR_WINDOW_MS = 1000 * 60;
const PAIR_MAX_ATTEMPTS = 10;
const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

const MAX_SMS_PER_ROOM = 200;
const MAX_SMS_BODY_LENGTH = 1000;
const MAX_BULK_SMS_BATCH = 100;
const MAX_AI_RECORDS_PER_ROOM = 100;
const MAX_DTMF_RECORDS_PER_ROOM = 500;
const MAX_IVR_RECORDS_PER_ROOM = 100;
const MAX_IVR_RECORDINGS_PER_ROOM = 12;
const MAX_IVR_RECORDING_BYTES = 6 * 1024 * 1024;
const ALLOWED_RECORDING_MIME: ReadonlySet<string> = new Set([
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
]);
const API_WINDOW_MS = 1000 * 60;
const API_MAX_ATTEMPTS = 60;
const AI_MAX_ATTEMPTS = 45;

const VALID_COMMANDS: ReadonlySet<DeviceCommandType> = new Set([
  'PLACE_CALL',
  'ANSWER_CALL',
  'REJECT_CALL',
  'END_CALL',
  'SET_MUTE',
  'SET_SPEAKER',
  'SET_HOLD',
  'SET_AUDIO_ROUTE',
  'SEND_DTMF',
  'SYNC_LOGS',
  'SEND_SMS',
  'SYNC_SMS',
  'MERGE_CALLS',
]);

const VALID_SMS_STATUSES: ReadonlySet<SmsStatus> = new Set([
  'queued',
  'sent',
  'delivered',
  'received',
  'failed',
]);

const VALID_SMS_DIRECTIONS: ReadonlySet<SmsDirection> = new Set([
  'incoming',
  'outgoing',
]);

const VALID_AUDIO_ROUTES: ReadonlySet<AudioRoute> = new Set([
  'earpiece',
  'speaker',
  'wired',
  'bluetooth',
]);

const VALID_CALL_STATES: ReadonlySet<CallState> = new Set([
  'IDLE',
  'RINGING_INCOMING',
  'DIALING',
  'ACTIVE',
  'HOLD',
]);

const VALID_DIRECTIONS: ReadonlySet<CallDirection> = new Set([
  'incoming',
  'outgoing',
  'missed',
  'rejected',
]);

const PHONE_REGEX = /^[0-9+*#,\-()\s]{1,32}$/;
const DTMF_REGEX = /^[0-9*#A-D]$/;
const ROOM_ID_REGEX = /^[a-f0-9]{8}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface UserRecord {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  roomId: string;
  createdAt: number;
  passwordSalt: string;
  passwordHash: string;
  isEnvAdmin: boolean;
}

interface SessionRecord {
  token: string;
  userId: string;
  expiresAt: number;
}

interface SocketClient {
  ws: WebSocket;
  role: ClientRole;
  userId: string | null;
  alive: boolean;
}

interface BulkSmsJob {
  id: string;
  queue: Array<{ number: string; body: string; simSlot: 1 | 2 }>;
  delayMs: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface RoomState {
  roomId: string;
  ownerUserId: string;
  deviceToken: string | null;
  pairingCode: string;
  apiKeyHash: string | null;
  apiKeyPrefix: string | null;
  apiKeyCreatedAt: number | null;
  webhookUrl: string;
  webhookSecret: string | null;
  bulkSmsJob: BulkSmsJob | null;
  createdAt: number;
  updatedAt: number;
  device: DeviceInfo | null;
  activeCall: ActiveCall | null;
  callLogs: CallLogEntry[];
  smsMessages: SmsMessage[];
  aiCallRecords: AiCallRecord[];
  bulkDtmfRecords: BulkDtmfRecord[];
  inboundIvrRecords: InboundIvrRecord[];
  inboundRecordings: Map<string, { buffer: Buffer; mimeType: string }>;
  events: BridgeEventLog[];
  sockets: Set<SocketClient>;
}

const usersById = new Map<string, UserRecord>();
const userIdByEmail = new Map<string, string>();
const sessionsByToken = new Map<string, SessionRecord>();
const rooms = new Map<string, RoomState>();
const rateLimits = new Map<string, { count: number; resetAt: number }>();

let allowSelfRegistration = true;
let adminBootstrapped = false;

function getEnvAdminConfig(): { email: string; password: string } | null {
  const password = (process.env.MASTER_ADMIN_PASSWORD || '').trim();
  if (!password) return null;
  const email = (process.env.MASTER_ADMIN_EMAIL || 'admin@dialbridge.local').trim().toLowerCase();
  return { email, password };
}

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashPassword(password: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { salt: actualSalt, hash: derived };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function generateRoomId(): string {
  let id = crypto.randomBytes(4).toString('hex');
  while (rooms.has(id)) {
    id = crypto.randomBytes(4).toString('hex');
  }
  return id;
}

function generateToken(): string {
  return crypto.randomBytes(24).toString('hex');
}

function generatePairingCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function sanitizeText(input: unknown, maxLen: number, fallback = ''): string {
  if (typeof input !== 'string') return fallback;
  const trimmed = input.trim().replace(/[\u0000-\u001F\u007F]/g, '');
  return trimmed.slice(0, maxLen) || fallback;
}

function sanitizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim().toLowerCase();
  if (cleaned.length > 120 || !EMAIL_REGEX.test(cleaned)) return null;
  return cleaned;
}

function sanitizePhone(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const cleaned = input.trim();
  if (!PHONE_REGEX.test(cleaned)) return null;
  return cleaned;
}

function hashApiKey(rawKey: string): string {
  return crypto.createHash('sha256').update(rawKey, 'utf8').digest('hex');
}

function generateApiKey(): { rawKey: string; hash: string; prefix: string } {
  const secret = crypto.randomBytes(24).toString('hex');
  const rawKey = `dbk_${secret}`;
  return {
    rawKey,
    hash: hashApiKey(rawKey),
    prefix: `${rawKey.slice(0, 12)}...${rawKey.slice(-4)}`,
  };
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return true;
  }
  if (host === '::1' || host === '0.0.0.0' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
    return true;
  }
  // Reject integer/hex shorthand IPv4 encodings
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }
  return false;
}

function sanitizeWebhookUrl(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (trimmed.length > 300) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (isPrivateOrBlockedHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function dispatchWebhook(room: RoomState, eventName: string, data: unknown): void {
  if (!room.webhookUrl) return;
  const payload = JSON.stringify({
    event: eventName,
    roomId: room.roomId,
    timestamp: Date.now(),
    data,
  });
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'DialBridge-Webhook/1.0',
  };
  if (room.webhookSecret) {
    const sig = crypto.createHmac('sha256', room.webhookSecret).update(payload, 'utf8').digest('hex');
    headers['X-DialBridge-Signature'] = `sha256=${sig}`;
  }
  fetch(room.webhookUrl, {
    method: 'POST',
    headers,
    body: payload,
    redirect: 'manual',
    signal: AbortSignal.timeout(5000),
  }).catch(() => {
    // Ignore transient webhook delivery errors cleanly
  });
}

function extractApiKey(req: Request): string | null {
  const xKey = req.headers['x-api-key'];
  if (typeof xKey === 'string' && xKey.trim().startsWith('dbk_')) {
    return xKey.trim();
  }
  const bearer = extractBearer(req);
  if (bearer && bearer.startsWith('dbk_')) return bearer;
  return null;
}

const SESSION_COOKIE_NAME = 'dialbridge_session';

function extractBearer(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function parseCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === SESSION_COOKIE_NAME) {
      const value = decodeURIComponent(part.slice(eqIdx + 1).trim());
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

function buildCookieAttributes(req: Request, maxAgeSec: number): string {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  const isHttps = req.secure || forwardedProto.split(',')[0].trim() === 'https';
  const isCrossSite = req.headers['sec-fetch-site'] === 'cross-site';
  const parts = ['HttpOnly', 'Path=/', `Max-Age=${maxAgeSec}`];
  if (isHttps) {
    parts.push('Secure');
    if (isCrossSite) {
      parts.push('SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; ${buildCookieAttributes(req, maxAgeSec)}`
  );
}

function clearSessionCookie(req: Request, res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; ${buildCookieAttributes(req, 0)}`
  );
}

function passesCsrfCheck(req: Request): boolean {
  if (req.headers['x-requested-with'] === 'DialBridge') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    return Boolean(expectedHost && originHost === expectedHost);
  } catch {
    return false;
  }
}

function checkRateLimit(bucket: string, key: string, maxAttempts: number, windowMs: number): boolean {
  const fullKey = `${bucket}:${key}`;
  const now = Date.now();
  const entry = rateLimits.get(fullKey);
  if (!entry || now > entry.resetAt) {
    rateLimits.set(fullKey, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) return false;
  entry.count += 1;
  return true;
}

function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    roomId: user.roomId,
    createdAt: user.createdAt,
  };
}

function createRoomForUser(userId: string): RoomState {
  const roomId = generateRoomId();
  const now = Date.now();
  const room: RoomState = {
    roomId,
    ownerUserId: userId,
    deviceToken: null,
    pairingCode: generatePairingCode(),
    apiKeyHash: null,
    apiKeyPrefix: null,
    apiKeyCreatedAt: null,
    webhookUrl: '',
    webhookSecret: null,
    bulkSmsJob: null,
    createdAt: now,
    updatedAt: now,
    device: null,
    activeCall: null,
    callLogs: [],
    smsMessages: [],
    aiCallRecords: [],
    bulkDtmfRecords: [],
    inboundIvrRecords: [],
    inboundRecordings: new Map(),
    events: [],
    sockets: new Set(),
  };
  pushEvent(room, 'server', 'Private Bridge Ready', 'Isolated workspace created for your account');
  rooms.set(roomId, room);
  return room;
}

function createUserRecord(params: {
  name: string;
  email: string;
  password: string;
  role: UserRole;
  isEnvAdmin?: boolean;
}): UserRecord {
  const id = crypto.randomUUID();
  const room = createRoomForUser(id);
  const { salt, hash } = hashPassword(params.password);
  const user: UserRecord = {
    id,
    name: sanitizeText(params.name, 60, params.email.split('@')[0]),
    email: params.email,
    role: params.role,
    status: 'active',
    roomId: room.roomId,
    createdAt: Date.now(),
    passwordSalt: salt,
    passwordHash: hash,
    isEnvAdmin: Boolean(params.isEnvAdmin),
  };
  usersById.set(user.id, user);
  userIdByEmail.set(user.email, user.id);
  return user;
}

function createSession(userId: string): string {
  const token = generateToken();
  sessionsByToken.set(token, {
    token,
    userId,
    expiresAt: Date.now() + SESSION_TTL_MS,
  });
  return token;
}

function getAuthenticatedUserFromToken(token: string | null): UserRecord | null {
  if (!token) return null;
  const session = sessionsByToken.get(token);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    sessionsByToken.delete(token);
    return null;
  }
  const user = usersById.get(session.userId);
  if (!user || user.status !== 'active') {
    sessionsByToken.delete(token);
    return null;
  }
  return user;
}

function revokeUserSessions(userId: string): void {
  for (const [token, session] of sessionsByToken.entries()) {
    if (session.userId === userId) {
      sessionsByToken.delete(token);
    }
  }
  const user = usersById.get(userId);
  if (!user) return;
  const room = rooms.get(user.roomId);
  if (!room) return;
  for (const client of Array.from(room.sockets)) {
    if (client.role === 'controller' && client.userId === userId) {
      client.ws.close(1008, 'Session revoked');
      room.sockets.delete(client);
    }
  }
}

function disconnectRoomDevices(room: RoomState): void {
  room.deviceToken = null;
  if (room.device) {
    room.device.connected = false;
    room.device.lastSeen = Date.now();
  }
  for (const client of Array.from(room.sockets)) {
    if (client.role === 'device') {
      client.ws.close(1008, 'Disconnected by administrator');
      room.sockets.delete(client);
    }
  }
  pushEvent(room, 'server', 'Device Disconnected', 'Paired phone session was cleared');
  broadcastSnapshot(room);
}

function pushEvent(
  room: RoomState,
  source: BridgeEventLog['source'],
  action: string,
  detail: string
): void {
  const entry: BridgeEventLog = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    source,
    action,
    detail: sanitizeText(detail, 140),
  };
  room.events.unshift(entry);
  if (room.events.length > MAX_EVENTS_PER_ROOM) {
    room.events.length = MAX_EVENTS_PER_ROOM;
  }
}

function upsertCallLog(room: RoomState, entry: CallLogEntry): void {
  const existingIndex = room.callLogs.findIndex((item) => item.id === entry.id);
  if (existingIndex >= 0) {
    room.callLogs[existingIndex] = entry;
  } else {
    room.callLogs.unshift(entry);
  }
  room.callLogs.sort((a, b) => b.timestamp - a.timestamp);
  if (room.callLogs.length > MAX_LOGS_PER_ROOM) {
    room.callLogs.length = MAX_LOGS_PER_ROOM;
  }
}

function upsertSmsMessage(room: RoomState, entry: SmsMessage): void {
  const existingIndex = room.smsMessages.findIndex((item) => item.id === entry.id);
  if (existingIndex >= 0) {
    room.smsMessages[existingIndex] = { ...room.smsMessages[existingIndex], ...entry };
  } else {
    room.smsMessages.unshift(entry);
  }
  room.smsMessages.sort((a, b) => b.timestamp - a.timestamp);
  if (room.smsMessages.length > MAX_SMS_PER_ROOM) {
    room.smsMessages.length = MAX_SMS_PER_ROOM;
  }
}

function stopBulkSmsJob(room: RoomState): void {
  if (room.bulkSmsJob?.timer) {
    clearTimeout(room.bulkSmsJob.timer);
  }
  room.bulkSmsJob = null;
}

function queueAndDispatchSms(
  room: RoomState,
  params: { number: string; body: string; simSlot: 1 | 2; source?: 'controller' | 'server' }
): { sms: SmsMessage; delivered: number } {
  const smsId = crypto.randomUUID();
  const now = Date.now();
  const sms: SmsMessage = {
    id: smsId,
    number: params.number,
    body: params.body,
    direction: 'outgoing',
    status: 'queued',
    simSlot: params.simSlot,
    timestamp: now,
  };
  upsertSmsMessage(room, sms);
  pushEvent(
    room,
    params.source || 'controller',
    'Send SMS',
    `${params.number} (SIM ${params.simSlot}) · ${params.body.length} chars`
  );
  const delivered = forwardCommandToDevice(room, {
    type: 'SEND_SMS',
    commandId: crypto.randomUUID(),
    smsId,
    number: params.number,
    body: params.body,
    simSlot: params.simSlot,
  });
  if (delivered === 0) {
    sms.status = 'failed';
    sms.error = 'No paired phone connected';
    upsertSmsMessage(room, sms);
    pushEvent(room, 'server', 'SMS Not Sent', 'No active paired phone connected');
  }
  room.updatedAt = now;
  broadcastSnapshot(room);
  return { sms, delivered };
}

function startBulkSmsBatch(
  room: RoomState,
  messages: Array<{ number: string; body: string; simSlot: 1 | 2 }>,
  delayMs: number
): string {
  stopBulkSmsJob(room);
  const jobId = crypto.randomUUID();
  const job: BulkSmsJob = {
    id: jobId,
    queue: [...messages],
    delayMs: Math.max(1000, Math.min(30000, delayMs)),
    timer: null,
  };
  room.bulkSmsJob = job;

  const dispatchNext = () => {
    if (!rooms.has(room.roomId) || room.bulkSmsJob?.id !== jobId) return;
    const next = job.queue.shift();
    if (!next) {
      room.bulkSmsJob = null;
      pushEvent(room, 'server', 'Bulk SMS Completed', 'All queued SMS messages processed');
      broadcastSnapshot(room);
      return;
    }
    queueAndDispatchSms(room, {
      number: next.number,
      body: next.body,
      simSlot: next.simSlot,
      source: 'server',
    });
    if (job.queue.length > 0) {
      job.timer = setTimeout(dispatchNext, job.delayMs);
    } else {
      room.bulkSmsJob = null;
    }
  };

  dispatchNext();
  return jobId;
}

function buildSnapshot(room: RoomState, role: ClientRole): RoomSnapshot {
  let controllerCount = 0;
  for (const client of room.sockets) {
    if (client.role === 'controller') controllerCount += 1;
  }
  return {
    roomId: room.roomId,
    pairingCode: role === 'controller' ? room.pairingCode : '',
    controllerCount,
    device: room.device ? { ...room.device } : null,
    activeCall: room.activeCall ? { ...room.activeCall } : null,
    callLogs: room.callLogs.slice(0, MAX_LOGS_PER_ROOM),
    smsMessages: room.smsMessages.slice(0, MAX_SMS_PER_ROOM),
    aiCallRecords: room.aiCallRecords.slice(0, MAX_AI_RECORDS_PER_ROOM),
    bulkDtmfRecords: room.bulkDtmfRecords.slice(0, MAX_DTMF_RECORDS_PER_ROOM),
    inboundIvrRecords: room.inboundIvrRecords.slice(0, MAX_IVR_RECORDS_PER_ROOM),
    events: room.events.slice(0, MAX_EVENTS_PER_ROOM),
  };
}

function forwardJobToControllers(room: RoomState, msg: ServerToClientMessage): number {
  let delivered = 0;
  for (const client of room.sockets) {
    if (client.role === 'controller' && client.ws.readyState === WebSocket.OPEN) {
      sendWs(client.ws, msg);
      delivered += 1;
    }
  }
  return delivered;
}

function sendWs(ws: WebSocket, msg: ServerToClientMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastSnapshot(room: RoomState): void {
  const controllerPayload: ServerToClientMessage = {
    type: 'SNAPSHOT',
    snapshot: buildSnapshot(room, 'controller'),
  };
  const devicePayload: ServerToClientMessage = {
    type: 'SNAPSHOT',
    snapshot: buildSnapshot(room, 'device'),
  };
  for (const client of room.sockets) {
    sendWs(client.ws, client.role === 'controller' ? controllerPayload : devicePayload);
  }
}

function forwardCommandToDevice(room: RoomState, command: CommandPayload): number {
  let delivered = 0;
  const payload: ServerToClientMessage = {
    type: 'COMMAND',
    command,
    from: 'controller',
  };
  for (const client of room.sockets) {
    if (client.role === 'device' && client.ws.readyState === WebSocket.OPEN) {
      sendWs(client.ws, payload);
      delivered += 1;
    }
  }
  return delivered;
}

function applyCommand(room: RoomState, raw: unknown): { ok: true; delivered: number } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid command payload.' };
  }
  const body = raw as Record<string, unknown>;
  const type = body.type as DeviceCommandType;
  if (!VALID_COMMANDS.has(type)) {
    return { ok: false, error: 'Unsupported command type.' };
  }

  const command: CommandPayload = {
    type,
    commandId: crypto.randomUUID(),
  };

  if (type === 'PLACE_CALL') {
    const num = sanitizePhone(body.number);
    if (!num) return { ok: false, error: 'Enter a valid phone number.' };
    command.number = num;
    command.contactName = sanitizeText(body.contactName, 60, '');
    command.simSlot = body.simSlot === 2 ? 2 : 1;
    pushEvent(room, 'controller', 'Place Call', `${num} (SIM ${command.simSlot})`);
  } else if (type === 'ANSWER_CALL') {
    pushEvent(room, 'controller', 'Answer Call', room.activeCall?.number || 'Active incoming call');
  } else if (type === 'REJECT_CALL') {
    pushEvent(room, 'controller', 'Reject Call', room.activeCall?.number || 'Incoming call');
  } else if (type === 'END_CALL') {
    pushEvent(room, 'controller', 'End Call', room.activeCall?.number || 'Current call');
  } else if (type === 'SET_MUTE') {
    command.enabled = Boolean(body.enabled);
    pushEvent(room, 'controller', command.enabled ? 'Mute On' : 'Mute Off', 'Microphone control');
  } else if (type === 'SET_SPEAKER') {
    command.enabled = Boolean(body.enabled);
    pushEvent(room, 'controller', command.enabled ? 'Speaker On' : 'Speaker Off', 'Audio route');
  } else if (type === 'SET_HOLD') {
    command.enabled = Boolean(body.enabled);
    pushEvent(room, 'controller', command.enabled ? 'Hold Call' : 'Resume Call', room.activeCall?.number || 'Line');
  } else if (type === 'SET_AUDIO_ROUTE') {
    const route = body.audioRoute as AudioRoute;
    if (!VALID_AUDIO_ROUTES.has(route)) {
      return { ok: false, error: 'Invalid audio route.' };
    }
    command.audioRoute = route;
    pushEvent(room, 'controller', 'Audio Route', `Switched phone audio to ${route}`);
  } else if (type === 'SEND_DTMF') {
    const digit = typeof body.digit === 'string' ? body.digit.trim().toUpperCase() : '';
    if (!DTMF_REGEX.test(digit)) {
      return { ok: false, error: 'Invalid DTMF digit.' };
    }
    command.digit = digit;
    if (room.activeCall) room.activeCall.lastDtmf = digit;
    pushEvent(room, 'controller', 'DTMF Tone', `Sent tone ${digit}`);
  } else if (type === 'SYNC_LOGS') {
    pushEvent(room, 'controller', 'Sync Logs', 'Requested call log refresh');
  } else if (type === 'SYNC_SMS') {
    pushEvent(room, 'controller', 'Sync SMS', 'Requested SMS inbox/outbox refresh');
  } else if (type === 'MERGE_CALLS') {
    pushEvent(room, 'controller', 'Merge 3-Way Call', 'Requested carrier conference merge');
  } else if (type === 'SEND_SMS') {
    const num = sanitizePhone(body.number);
    const text = typeof body.body === 'string' ? body.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
    if (!num) return { ok: false, error: 'Enter a valid phone number.' };
    if (!text) return { ok: false, error: 'Enter an SMS message body.' };
    const simSlot: 1 | 2 = body.simSlot === 2 ? 2 : 1;
    const { delivered } = queueAndDispatchSms(room, { number: num, body: text, simSlot });
    return { ok: true, delivered };
  }

  room.updatedAt = Date.now();
  const delivered = forwardCommandToDevice(room, command);
  if (delivered === 0) {
    pushEvent(room, 'server', 'No Device Connected', `Command ${type} requires an active paired phone`);
  }
  broadcastSnapshot(room);
  return { ok: true, delivered };
}

function applyDeviceEvent(room: RoomState, raw: unknown): { ok: true } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Invalid event payload.' };
  }
  const event = raw as DeviceEventPayload;
  const now = Date.now();
  room.updatedAt = now;

  if (event.device && room.device) {
    if (typeof event.device.name === 'string') {
      room.device.name = sanitizeText(event.device.name, 60, room.device.name);
    }
    if (typeof event.device.androidVersion === 'string') {
      room.device.androidVersion = sanitizeText(event.device.androidVersion, 24, room.device.androidVersion);
    }
    if (typeof event.device.carrierName === 'string') {
      room.device.carrierName = sanitizeText(event.device.carrierName, 40, room.device.carrierName);
    }
    if (typeof event.device.batteryLevel === 'number' && Number.isFinite(event.device.batteryLevel)) {
      room.device.batteryLevel = Math.max(0, Math.min(100, Math.round(event.device.batteryLevel)));
    }
    if (typeof event.device.isDefaultDialer === 'boolean') {
      room.device.isDefaultDialer = event.device.isDefaultDialer;
    }
    if (typeof event.device.isVirtual === 'boolean') {
      room.device.isVirtual = event.device.isVirtual;
    }
    room.device.lastSeen = now;
  }

  if (event.type === 'DEVICE_STATUS') {
    if (room.device) {
      pushEvent(room, 'device', 'Device Updated', `${room.device.name} · ${room.device.batteryLevel}% battery`);
    }
    broadcastSnapshot(room);
    return { ok: true };
  }

  if (event.type === 'HEARTBEAT') {
    if (room.device) room.device.lastSeen = now;
    broadcastSnapshot(room);
    return { ok: true };
  }

  if (event.type === 'CALL_LOG_SYNC' && Array.isArray(event.logs)) {
    for (const item of event.logs.slice(0, 50)) {
      const num = sanitizePhone(item?.number);
      if (!num || !VALID_DIRECTIONS.has(item.direction)) continue;
      upsertCallLog(room, {
        id: sanitizeText(item.id, 64, crypto.randomUUID()),
        number: num,
        contactName: sanitizeText(item.contactName, 60, ''),
        direction: item.direction,
        timestamp: typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) ? item.timestamp : now,
        durationSec:
          typeof item.durationSec === 'number' && Number.isFinite(item.durationSec)
            ? Math.max(0, Math.min(86400, Math.round(item.durationSec)))
            : 0,
        simSlot: item.simSlot === 2 ? 2 : 1,
      });
    }
    pushEvent(room, 'device', 'Call Logs Synced', `${Math.min(event.logs.length, 50)} records updated`);
    broadcastSnapshot(room);
    return { ok: true };
  }

  if (event.type === 'SMS_RECEIVED' && event.sms) {
    const num = sanitizePhone(event.sms.number);
    const bodyText =
      typeof event.sms.body === 'string' ? event.sms.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
    if (!num || !bodyText) {
      return { ok: false, error: 'Incoming SMS requires valid number and body.' };
    }
    const sms: SmsMessage = {
      id: sanitizeText(event.sms.id, 64, crypto.randomUUID()),
      number: num,
      body: bodyText,
      direction: 'incoming',
      status: 'received',
      simSlot: event.sms.simSlot === 2 ? 2 : 1,
      timestamp:
        typeof event.sms.timestamp === 'number' && Number.isFinite(event.sms.timestamp)
          ? event.sms.timestamp
          : now,
    };
    upsertSmsMessage(room, sms);
    pushEvent(room, 'device', 'SMS Received', `${num} · ${bodyText.slice(0, 60)}`);
    broadcastSnapshot(room);
    dispatchWebhook(room, 'sms.received', sms);
    return { ok: true };
  }

  if (event.type === 'SMS_STATUS' && event.sms?.id) {
    const smsId = sanitizeText(event.sms.id, 64);
    const status = event.sms.status as SmsStatus;
    if (!VALID_SMS_STATUSES.has(status)) {
      return { ok: false, error: 'Invalid SMS status.' };
    }
    const existing = room.smsMessages.find((item) => item.id === smsId);
    if (existing) {
      existing.status = status;
      if (event.sms.error) {
        existing.error = sanitizeText(event.sms.error, 140);
      }
      pushEvent(room, 'device', `SMS ${status}`, `${existing.number}`);
      broadcastSnapshot(room);
      dispatchWebhook(room, 'sms.status', existing);
    }
    return { ok: true };
  }

  if (event.type === 'SMS_SYNC' && Array.isArray(event.smsList)) {
    let added = 0;
    for (const item of event.smsList.slice(0, 60)) {
      const num = sanitizePhone(item?.number);
      const bodyText = typeof item?.body === 'string' ? item.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
      if (!num || !bodyText || !VALID_SMS_DIRECTIONS.has(item.direction)) continue;
      upsertSmsMessage(room, {
        id: sanitizeText(item.id, 64, crypto.randomUUID()),
        number: num,
        body: bodyText,
        direction: item.direction,
        status:
          item.status && VALID_SMS_STATUSES.has(item.status)
            ? item.status
            : item.direction === 'incoming'
              ? 'received'
              : 'sent',
        simSlot: item.simSlot === 2 ? 2 : 1,
        timestamp:
          typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
            ? item.timestamp
            : now,
      });
      added += 1;
    }
    pushEvent(room, 'device', 'SMS Synced', `${added} messages updated`);
    broadcastSnapshot(room);
    return { ok: true };
  }

  if (event.type === 'CALL_STATE' && event.call) {
    const nextState = event.call.state;
    if (!VALID_CALL_STATES.has(nextState)) {
      return { ok: false, error: 'Invalid call state.' };
    }

    if (nextState === 'IDLE') {
      if (room.activeCall) {
        const finished = room.activeCall;
        const durationSec =
          finished.answeredAt !== null ? Math.max(0, Math.floor((now - finished.answeredAt) / 1000)) : 0;
        let direction: CallDirection = finished.direction;
        if (event.call.endReason === 'rejected') direction = 'rejected';
        else if (event.call.endReason === 'missed') direction = 'missed';
        else if (finished.direction === 'incoming' && durationSec === 0) direction = 'missed';

        upsertCallLog(room, {
          id: finished.id,
          number: finished.number,
          contactName: finished.contactName,
          direction,
          timestamp: finished.startedAt,
          durationSec,
          simSlot: finished.simSlot,
        });
        pushEvent(room, 'device', 'Call Ended', `${finished.number} · ${durationSec}s`);
        dispatchWebhook(room, 'call.state', { ...finished, state: 'IDLE', durationSec, direction });
      }
      room.activeCall = null;
      broadcastSnapshot(room);
      return { ok: true };
    }

    const sanitizedNum = event.call.number ? sanitizePhone(event.call.number) : room.activeCall?.number || null;
    if (!sanitizedNum) {
      return { ok: false, error: 'Call event requires a valid phone number.' };
    }

    const prev = room.activeCall;
    const isSameCall = prev && (!event.call.id || prev.id === event.call.id);
    const direction: 'incoming' | 'outgoing' =
      event.call.direction === 'incoming' || event.call.direction === 'outgoing'
        ? event.call.direction
        : isSameCall
          ? prev.direction
          : nextState === 'RINGING_INCOMING'
            ? 'incoming'
            : 'outgoing';

    const answeredAt =
      nextState === 'ACTIVE' || nextState === 'HOLD'
        ? (isSameCall && prev.answeredAt !== null ? prev.answeredAt : now)
        : null;

    room.activeCall = {
      id: isSameCall ? prev.id : sanitizeText(event.call.id, 64, crypto.randomUUID()),
      number: sanitizedNum,
      contactName: sanitizeText(event.call.contactName, 60, isSameCall ? prev.contactName : ''),
      direction,
      state: nextState,
      startedAt: isSameCall ? prev.startedAt : now,
      answeredAt,
      muted: typeof event.call.muted === 'boolean' ? event.call.muted : (isSameCall ? prev.muted : false),
      speaker: typeof event.call.speaker === 'boolean' ? event.call.speaker : (isSameCall ? prev.speaker : false),
      onHold: nextState === 'HOLD' ? true : typeof event.call.onHold === 'boolean' ? event.call.onHold : false,
      simSlot: event.call.simSlot === 2 ? 2 : (isSameCall ? prev.simSlot : 1),
      lastDtmf: isSameCall ? prev.lastDtmf : '',
    };

    const labelMap: Record<CallState, string> = {
      IDLE: 'Call Idle',
      RINGING_INCOMING: 'Incoming Call',
      DIALING: 'Dialing Out',
      ACTIVE: 'Call Connected',
      HOLD: 'Call On Hold',
    };
    pushEvent(room, 'device', labelMap[nextState], sanitizedNum);
    broadcastSnapshot(room);
    dispatchWebhook(room, 'call.state', room.activeCall);
    return { ok: true };
  }

  return { ok: false, error: 'Unsupported device event payload.' };
}

function buildAdminOverview(): AdminOverview {
  const users: AdminUserSummary[] = [];
  let activeUsers = 0;
  let suspendedUsers = 0;
  let onlinePhones = 0;
  let totalCalls = 0;

  for (const user of usersById.values()) {
    const room = rooms.get(user.roomId);
    const callCount = room ? room.callLogs.length : 0;
    const isOnline = Boolean(room?.device?.connected);
    if (user.status === 'active') activeUsers += 1;
    else suspendedUsers += 1;
    if (isOnline) onlinePhones += 1;
    totalCalls += callCount;

    users.push({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      status: user.status,
      roomId: user.roomId,
      createdAt: user.createdAt,
      deviceName: room?.device?.name || null,
      deviceConnected: isOnline,
      deviceIsVirtual: Boolean(room?.device?.isVirtual),
      deviceBattery: room?.device ? room.device.batteryLevel : null,
      activeCallState: room?.activeCall?.state || null,
      totalCalls: callCount,
      pairingCode: room?.pairingCode || '',
    });
  }

  users.sort((a, b) => {
    if (a.role !== b.role) return a.role === 'admin' ? -1 : 1;
    return b.createdAt - a.createdAt;
  });

  return {
    totalUsers: users.length,
    activeUsers,
    suspendedUsers,
    onlinePhones,
    totalCalls,
    allowSelfRegistration,
    users,
  };
}

function ensureAdminFromEnv(): void {
  const envAdmin = getEnvAdminConfig();
  if (!envAdmin) return;
  const existingId = userIdByEmail.get(envAdmin.email);
  if (existingId) {
    const existing = usersById.get(existingId);
    if (existing) {
      const { salt, hash } = hashPassword(envAdmin.password);
      existing.passwordSalt = salt;
      existing.passwordHash = hash;
      existing.role = 'admin';
      existing.status = 'active';
      existing.isEnvAdmin = true;
      return;
    }
  }
  createUserRecord({
    name: 'Master Admin',
    email: envAdmin.email,
    password: envAdmin.password,
    role: 'admin',
    isEnvAdmin: true,
  });
}

function requireAuth(req: Request, res: Response): UserRecord | null {
  const bearer = extractBearer(req);
  const cookieToken = bearer ? null : parseCookieToken(req.headers.cookie);
  const token = bearer || cookieToken;
  if (!bearer && cookieToken && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    if (!passesCsrfCheck(req)) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return null;
    }
  }
  const user = getAuthenticatedUserFromToken(token);
  if (!user) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  return user;
}

function requireAdmin(req: Request, res: Response): UserRecord | null {
  const user = requireAuth(req, res);
  if (!user) return null;
  if (user.role !== 'admin') {
    res.status(403).json({ error: 'Master Admin access required.' });
    return null;
  }
  return user;
}

function getOwnedRoom(user: UserRecord, reqRoomId: string): RoomState | null {
  if (!ROOM_ID_REGEX.test(reqRoomId)) return null;
  if (user.roomId !== reqRoomId) return null;
  return rooms.get(reqRoomId) || null;
}

function requireApiKey(req: Request, res: Response): RoomState | null {
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  if (!checkRateLimit('api', ip, API_MAX_ATTEMPTS, API_WINDOW_MS)) {
    res.status(429).json({ error: 'API rate limit exceeded. Wait one minute.' });
    return null;
  }
  const rawKey = extractApiKey(req);
  if (!rawKey) {
    res.status(401).json({ error: 'Missing API key. Pass Authorization: Bearer dbk_... or X-API-Key header.' });
    return null;
  }
  const incomingHash = hashApiKey(rawKey);
  let matchedRoom: RoomState | null = null;
  for (const room of rooms.values()) {
    if (room.apiKeyHash && safeEqual(incomingHash, room.apiKeyHash)) {
      matchedRoom = room;
      break;
    }
  }
  if (!matchedRoom) {
    res.status(401).json({ error: 'Invalid or revoked API key.' });
    return null;
  }
  const owner = usersById.get(matchedRoom.ownerUserId);
  if (!owner || owner.status !== 'active') {
    res.status(403).json({ error: 'Account owning this API key is inactive.' });
    return null;
  }
  return matchedRoom;
}

async function startServer(): Promise<void> {
  ensureAdminFromEnv();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // Allow larger base64 audio payloads strictly on STT transcription endpoints
  app.use('/api/payments/razorpay/webhook', express.raw({ type: 'application/json', limit: '512kb' }));
  app.use('/api/ai/stt', express.json({ limit: '15mb' }));
  app.use('/api/v1/ai/stt', express.json({ limit: '15mb' }));
  app.use('/api/rooms/:roomId/records/ivr', express.json({ limit: '10mb' }));
  app.use(express.json({ limit: '64kb' }));

  // Mount Cloud SQL PostgreSQL commercial licensing, 24h trial, Razorpay & signed download routes
  registerLicensingRoutes(app);

  // Commercial build mode flag (used to hide APK source viewer in packaged Windows builds)
  app.get('/api/app-mode', (_req: Request, res: Response) => {
    const commercial = process.env.COMMERCIAL_MODE === 'true';
    res.json({
      commercialMode: commercial,
      hasLocalLicenseKey: Boolean(process.env.LICENSE_KEY),
      licenseServerUrl: process.env.LICENSE_SERVER_URL || '',
    });
  });

  // Check authentication setup state
  app.get('/api/auth/status', (_req: Request, res: Response) => {
    const envAdmin = getEnvAdminConfig();
    res.json({
      needsAdminSetup: !envAdmin && !adminBootstrapped,
      adminConfiguredViaEnv: Boolean(envAdmin),
      allowSelfRegistration,
    });
  });

  // One-time atomic Master Admin bootstrap (locks immediately once claimed or when env secret is set)
  app.post('/api/auth/bootstrap-admin', (req: Request, res: Response) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit('auth', ip, AUTH_MAX_ATTEMPTS, AUTH_WINDOW_MS)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      return;
    }

    if (getEnvAdminConfig() || adminBootstrapped) {
      res.status(403).json({ error: 'Master Admin account has already been configured.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const name = sanitizeText(body.name, 60);
    const email = sanitizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!name || !email) {
      res.status(400).json({ error: 'Enter a valid name and email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    adminBootstrapped = true;
    const admin = createUserRecord({ name, email, password, role: 'admin' });
    const sessionToken = createSession(admin.id);
    const room = rooms.get(admin.roomId)!;

    setSessionCookie(req, res, sessionToken);
    res.status(201).json({
      sessionToken,
      user: toPublicUser(admin),
      snapshot: buildSnapshot(room, 'controller'),
    });
  });

  // Self-service user registration (controlled by Master Admin toggle)
  app.post('/api/auth/register', (req: Request, res: Response) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit('auth', ip, AUTH_MAX_ATTEMPTS, AUTH_WINDOW_MS)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      return;
    }

    if (!allowSelfRegistration) {
      res.status(403).json({ error: 'Self-registration is disabled. Ask your Master Admin for an account.' });
      return;
    }
    if (!getEnvAdminConfig() && !adminBootstrapped) {
      res.status(400).json({ error: 'Set up the Master Admin account first.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const name = sanitizeText(body.name, 60);
    const email = sanitizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!name || !email) {
      res.status(400).json({ error: 'Enter a valid name and email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    if (userIdByEmail.has(email)) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const user = createUserRecord({ name, email, password, role: 'user' });
    const sessionToken = createSession(user.id);
    const room = rooms.get(user.roomId)!;

    setSessionCookie(req, res, sessionToken);
    res.status(201).json({
      sessionToken,
      user: toPublicUser(user),
      snapshot: buildSnapshot(room, 'controller'),
    });
  });

  // Sign in with email and password
  app.post('/api/auth/login', (req: Request, res: Response) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit('auth', ip, AUTH_MAX_ATTEMPTS, AUTH_WINDOW_MS)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const email = sanitizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      res.status(400).json({ error: 'Enter your email and password.' });
      return;
    }

    // Env Master Admin always overrides claimed credentials if configured
    const envAdmin = getEnvAdminConfig();
    if (envAdmin && safeEqual(email, envAdmin.email) && safeEqual(password, envAdmin.password)) {
      ensureAdminFromEnv();
      const adminId = userIdByEmail.get(envAdmin.email)!;
      const admin = usersById.get(adminId)!;
      const sessionToken = createSession(admin.id);
      const room = rooms.get(admin.roomId)!;
      setSessionCookie(req, res, sessionToken);
      res.json({
        sessionToken,
        user: toPublicUser(admin),
        snapshot: buildSnapshot(room, 'controller'),
      });
      return;
    }

    const userId = userIdByEmail.get(email);
    const user = userId ? usersById.get(userId) : undefined;
    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }
    if (user.status === 'suspended') {
      res.status(403).json({ error: 'This account is suspended. Contact the Master Admin.' });
      return;
    }

    const sessionToken = createSession(user.id);
    const room = rooms.get(user.roomId) || createRoomForUser(user.id);
    user.roomId = room.roomId;

    setSessionCookie(req, res, sessionToken);
    res.json({
      sessionToken,
      user: toPublicUser(user),
      snapshot: buildSnapshot(room, 'controller'),
    });
  });

  // Logout & invalidate bearer token + cookie
  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractBearer(req) || parseCookieToken(req.headers.cookie);
    if (token) {
      sessionsByToken.delete(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Get current authenticated user & private room snapshot (restores session after hard refresh)
  app.get('/api/auth/me', (req: Request, res: Response) => {
    const cookieToken = parseCookieToken(req.headers.cookie);
    const token = extractBearer(req) || cookieToken;
    const user = getAuthenticatedUserFromToken(token);
    if (!user || !token) {
      if (cookieToken) {
        clearSessionCookie(req, res);
      }
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    const room = rooms.get(user.roomId) || createRoomForUser(user.id);
    user.roomId = room.roomId;
    res.json({
      sessionToken: token,
      user: toPublicUser(user),
      snapshot: buildSnapshot(room, 'controller'),
    });
  });

  // Rotate pairing code (strictly owner only)
  app.post('/api/rooms/:roomId/rotate-code', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    room.pairingCode = generatePairingCode();
    room.updatedAt = Date.now();
    pushEvent(room, 'controller', 'Pairing Code Rotated', 'New 6-digit code generated');
    broadcastSnapshot(room);
    res.json({ pairingCode: room.pairingCode });
  });

  // Read private room snapshot (strictly owner only)
  app.get('/api/rooms/:roomId/state', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    res.json(buildSnapshot(room, 'controller'));
  });

  // Dispatch call command (strictly owner only)
  app.post('/api/rooms/:roomId/command', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const result = applyCommand(room, req.body);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, delivered: result.delivered });
  });

  // SMS send & bulk send (owner dashboard)
  app.post('/api/rooms/:roomId/sms/send', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const num = sanitizePhone(body.number);
    const text = typeof body.body === 'string' ? body.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
    if (!num) {
      res.status(400).json({ error: 'Enter a valid recipient phone number.' });
      return;
    }
    if (!text) {
      res.status(400).json({ error: 'Enter a message body.' });
      return;
    }
    const simSlot: 1 | 2 = body.simSlot === 2 ? 2 : 1;
    const { sms, delivered } = queueAndDispatchSms(room, { number: num, body: text, simSlot });
    res.json({ ok: true, sms, delivered });
  });

  app.post('/api/rooms/:roomId/sms/bulk', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const simSlot: 1 | 2 = body.simSlot === 2 ? 2 : 1;
    const delaySec =
      typeof body.delaySec === 'number' && Number.isFinite(body.delaySec)
        ? Math.max(1, Math.min(30, body.delaySec))
        : 4;

    const prepared: Array<{ number: string; body: string; simSlot: 1 | 2 }> = [];
    for (const entry of rawMessages.slice(0, MAX_BULK_SMS_BATCH)) {
      if (!entry || typeof entry !== 'object') continue;
      const item = entry as Record<string, unknown>;
      const num = sanitizePhone(item.number);
      const text = typeof item.body === 'string' ? item.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
      if (!num || !text) continue;
      prepared.push({ number: num, body: text, simSlot: item.simSlot === 2 ? 2 : simSlot });
    }
    if (prepared.length === 0) {
      res.status(400).json({ error: 'Provide at least one valid recipient and message body.' });
      return;
    }
    const jobId = startBulkSmsBatch(room, prepared, Math.round(delaySec * 1000));
    res.json({ ok: true, jobId, queuedCount: prepared.length, delaySec });
  });

  app.post('/api/rooms/:roomId/sms/bulk/stop', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    stopBulkSmsJob(room);
    pushEvent(room, 'controller', 'Bulk SMS Stopped', 'Remaining queued SMS cleared');
    broadcastSnapshot(room);
    res.json({ ok: true });
  });

  // Third-party integration settings (API key & HTTPS webhook)
  app.get('/api/rooms/:roomId/integrations', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    res.json({
      hasApiKey: Boolean(room.apiKeyHash),
      apiKeyPrefix: room.apiKeyPrefix,
      apiKeyCreatedAt: room.apiKeyCreatedAt,
      webhookUrl: room.webhookUrl,
      webhookHasSecret: Boolean(room.webhookSecret),
    });
  });

  app.post('/api/rooms/:roomId/api-key', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const generated = generateApiKey();
    room.apiKeyHash = generated.hash;
    room.apiKeyPrefix = generated.prefix;
    room.apiKeyCreatedAt = Date.now();
    pushEvent(room, 'controller', 'API Key Generated', generated.prefix);
    res.json({
      apiKey: generated.rawKey,
      apiKeyPrefix: generated.prefix,
      apiKeyCreatedAt: room.apiKeyCreatedAt,
    });
  });

  app.delete('/api/rooms/:roomId/api-key', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    room.apiKeyHash = null;
    room.apiKeyPrefix = null;
    room.apiKeyCreatedAt = null;
    pushEvent(room, 'controller', 'API Key Revoked', 'Third-party REST access disabled');
    res.json({ ok: true });
  });

  app.post('/api/rooms/:roomId/webhook', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const cleanedUrl = sanitizeWebhookUrl(body.webhookUrl ?? '');
    if (cleanedUrl === null) {
      res.status(400).json({ error: 'Enter a valid public HTTPS webhook URL (no localhost or private IPs).' });
      return;
    }
    room.webhookUrl = cleanedUrl;
    let newSecret: string | undefined;
    if (body.rotateSecret === true || (cleanedUrl && !room.webhookSecret)) {
      newSecret = `whsec_${crypto.randomBytes(20).toString('hex')}`;
      room.webhookSecret = newSecret;
    }
    pushEvent(room, 'controller', 'Webhook Updated', cleanedUrl ? 'HTTPS webhook saved' : 'Webhook cleared');
    res.json({
      webhookUrl: room.webhookUrl,
      webhookHasSecret: Boolean(room.webhookSecret),
      ...(newSecret ? { webhookSecret: newSecret } : {}),
    });
  });

  // Public Third-Party REST API (/api/v1/*) authenticated via per-room API key
  app.get('/api/v1/status', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    res.json({
      roomId: room.roomId,
      device: room.device ? { ...room.device } : null,
      activeCall: room.activeCall ? { ...room.activeCall } : null,
      smsCount: room.smsMessages.length,
      callLogCount: room.callLogs.length,
    });
  });

  app.post('/api/v1/calls', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const result = applyCommand(room, {
      type: 'PLACE_CALL',
      number: body.number,
      contactName: body.contactName,
      simSlot: body.simSlot === 2 ? 2 : 1,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, delivered: result.delivered });
  });

  app.post('/api/v1/calls/answer', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const result = applyCommand(room, { type: 'ANSWER_CALL' });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, delivered: result.delivered });
  });

  app.post('/api/v1/calls/end', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const result = applyCommand(room, { type: 'END_CALL' });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true, delivered: result.delivered });
  });

  app.get('/api/v1/calls/logs', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit) || 50));
    res.json({ logs: room.callLogs.slice(0, limit) });
  });

  app.post('/api/v1/sms/send', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const num = sanitizePhone(body.number);
    const text = typeof body.body === 'string' ? body.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
    if (!num) {
      res.status(400).json({ error: 'Enter a valid recipient phone number.' });
      return;
    }
    if (!text) {
      res.status(400).json({ error: 'Enter an SMS message body.' });
      return;
    }
    const simSlot: 1 | 2 = body.simSlot === 2 ? 2 : 1;
    const { sms, delivered } = queueAndDispatchSms(room, { number: num, body: text, simSlot, source: 'server' });
    res.json({ ok: true, sms, delivered });
  });

  app.post('/api/v1/sms/bulk', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const simSlot: 1 | 2 = body.simSlot === 2 ? 2 : 1;
    const delaySec =
      typeof body.delaySec === 'number' && Number.isFinite(body.delaySec)
        ? Math.max(1, Math.min(30, body.delaySec))
        : 4;

    const prepared: Array<{ number: string; body: string; simSlot: 1 | 2 }> = [];
    if (Array.isArray(body.messages)) {
      for (const entry of body.messages.slice(0, MAX_BULK_SMS_BATCH)) {
        if (!entry || typeof entry !== 'object') continue;
        const item = entry as Record<string, unknown>;
        const num = sanitizePhone(item.number);
        const text = typeof item.body === 'string' ? item.body.trim().slice(0, MAX_SMS_BODY_LENGTH) : '';
        if (!num || !text) continue;
        prepared.push({ number: num, body: text, simSlot: item.simSlot === 2 ? 2 : simSlot });
      }
    } else if (Array.isArray(body.numbers) && typeof body.body === 'string') {
      const text = body.body.trim().slice(0, MAX_SMS_BODY_LENGTH);
      if (text) {
        for (const rawNum of body.numbers.slice(0, MAX_BULK_SMS_BATCH)) {
          const num = sanitizePhone(rawNum);
          if (num) prepared.push({ number: num, body: text, simSlot });
        }
      }
    }

    if (prepared.length === 0) {
      res.status(400).json({
        error: 'Provide { numbers: [...], body: "..." } or { messages: [{ number, body }] }.',
      });
      return;
    }
    const jobId = startBulkSmsBatch(room, prepared, Math.round(delaySec * 1000));
    res.json({ ok: true, jobId, queuedCount: prepared.length, delaySec });
  });

  app.get('/api/v1/sms', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const direction = typeof req.query.direction === 'string' ? req.query.direction : 'all';
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    const filtered =
      direction === 'incoming' || direction === 'outgoing'
        ? room.smsMessages.filter((m) => m.direction === direction)
        : room.smsMessages;
    res.json({ messages: filtered.slice(0, limit) });
  });

  // =========================================================================
  // Fish Audio STT/TTS + Multi-Model LLM Voice AI (Owner-authenticated)
  // =========================================================================
  app.get('/api/ai/status', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    res.json({ providers: getAiProviderStatus() });
  });

  app.post('/api/ai/stt', async (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!checkRateLimit('ai-stt', user.id, AI_MAX_ATTEMPTS, API_WINDOW_MS)) {
      res.status(429).json({ error: 'STT rate limit reached. Please wait a moment.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : '';
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType : undefined;
    const model = typeof body.model === 'string' ? body.model : undefined;
    const language =
      body.language === 'en' || body.language === 'hi' || body.language === 'auto'
        ? body.language
        : 'auto';
    const vocabulary = Array.isArray(body.vocabulary)
      ? body.vocabulary.filter((v): v is string => typeof v === 'string').slice(0, 60)
      : [];

    const result = await transcribeWithFishAudio({
      audioBase64,
      mimeType,
      model,
      language,
      vocabulary,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/ai/tts', async (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!checkRateLimit('ai-tts', user.id, AI_MAX_ATTEMPTS, API_WINDOW_MS)) {
      res.status(429).json({ error: 'TTS rate limit reached. Please wait a moment.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const text = typeof body.text === 'string' ? body.text : '';
    const voiceId = typeof body.voiceId === 'string' ? body.voiceId : undefined;
    const model = typeof body.model === 'string' ? body.model : undefined;

    const result = await synthesizeWithFishAudio({ text, voiceId, model });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('X-Voice-Model', result.model);
    res.setHeader('X-Latency-Ms', String(result.latencyMs));
    res.send(result.audioBuffer);
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    if (!checkRateLimit('ai-chat', user.id, AI_MAX_ATTEMPTS, API_WINDOW_MS)) {
      res.status(429).json({ error: 'AI chat rate limit reached. Please wait a moment.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    const systemPrompt =
      typeof body.systemPrompt === 'string' && body.systemPrompt.trim()
        ? body.systemPrompt.slice(0, 4000)
        : DEFAULT_VOICE_SYSTEM_PROMPT;
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .filter((m): m is { role: 'user' | 'assistant'; content: string } => {
        if (!m || typeof m !== 'object') return false;
        const obj = m as Record<string, unknown>;
        return (obj.role === 'user' || obj.role === 'assistant') && typeof obj.content === 'string';
      })
      .slice(-14);
    const vocabulary = Array.isArray(body.vocabulary)
      ? body.vocabulary.filter((v): v is string => typeof v === 'string').slice(0, 60)
      : [];
    const chain = Array.isArray(body.chain) ? (body.chain as LlmModelSlot[]) : RECOMMENDED_LLM_CHAIN;

    const result = await generateVoiceReply({
      systemPrompt,
      messages,
      chain,
      enableThinking: Boolean(body.enableThinking),
      vocabulary,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, attempted: result.attempted });
      return;
    }
    res.json(result);
  });

  // Save & clear 1-to-1 AI Call Transcripts and Bulk DTMF Keypad Records
  app.post('/api/rooms/:roomId/records/ai', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const number = typeof b.number === 'string' ? b.number.trim().slice(0, 32) : '';
    if (!number) {
      res.status(400).json({ error: 'Phone number is required.' });
      return;
    }
    const rawTranscript = Array.isArray(b.transcript) ? b.transcript : [];
    const transcript: AiTranscriptTurn[] = rawTranscript
      .slice(0, 120)
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => ({
        role: t.role === 'assistant' || t.role === 'system' ? t.role : 'user',
        text: String(t.text || '').slice(0, 2000),
        rawStt: typeof t.rawStt === 'string' ? t.rawStt.slice(0, 2000) : undefined,
        provider: typeof t.provider === 'string' ? t.provider.slice(0, 40) : undefined,
        model: typeof t.model === 'string' ? t.model.slice(0, 100) : undefined,
        latencyMs: typeof t.latencyMs === 'number' ? Math.round(t.latencyMs) : undefined,
        timestamp: typeof t.timestamp === 'number' ? t.timestamp : Date.now(),
      }));

    const record: AiCallRecord = {
      id: typeof b.id === 'string' && b.id.trim() ? b.id.trim().slice(0, 64) : crypto.randomUUID(),
      number,
      contactName: typeof b.contactName === 'string' ? b.contactName.trim().slice(0, 80) : '',
      simSlot: b.simSlot === 2 ? 2 : 1,
      source: b.source === 'api' ? 'api' : 'web',
      status: b.status === 'no_answer' || b.status === 'failed' ? b.status : 'completed',
      startedAt: typeof b.startedAt === 'number' ? b.startedAt : Date.now(),
      endedAt: typeof b.endedAt === 'number' ? b.endedAt : Date.now(),
      durationSec: Math.max(0, Math.round(Number(b.durationSec) || 0)),
      voiceId: typeof b.voiceId === 'string' ? b.voiceId.slice(0, 40) : DEFAULT_FISH_VOICE_ID,
      sttModel: typeof b.sttModel === 'string' ? b.sttModel.slice(0, 80) : DEFAULT_FISH_STT_MODEL,
      ttsModel: typeof b.ttsModel === 'string' ? b.ttsModel.slice(0, 80) : DEFAULT_FISH_TTS_MODEL,
      language: b.language === 'en' || b.language === 'hi' ? b.language : 'auto',
      systemPrompt: typeof b.systemPrompt === 'string' ? b.systemPrompt.slice(0, 2000) : '',
      summary: typeof b.summary === 'string' ? b.summary.slice(0, 500) : '',
      transcript,
    };

    room.aiCallRecords = [record, ...room.aiCallRecords.filter((r) => r.id !== record.id)].slice(
      0,
      MAX_AI_RECORDS_PER_ROOM
    );
    pushEvent(room, 'controller', 'AI Call Recorded', `${record.number} (${record.transcript.length} turns)`);
    broadcastSnapshot(room);
    dispatchWebhook(room, 'ai_call.completed', record);
    res.json({ ok: true, record });
  });

  app.delete('/api/rooms/:roomId/records/ai', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    room.aiCallRecords = [];
    broadcastSnapshot(room);
    res.json({ ok: true });
  });

  app.post('/api/rooms/:roomId/records/dtmf', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const number = typeof b.number === 'string' ? b.number.trim().slice(0, 32) : '';
    if (!number) {
      res.status(400).json({ error: 'Phone number is required.' });
      return;
    }
    const digit = typeof b.dtmfDigit === 'string' && DTMF_REGEX.test(b.dtmfDigit) ? b.dtmfDigit : null;
    const record: BulkDtmfRecord = {
      id: typeof b.id === 'string' && b.id.trim() ? b.id.trim().slice(0, 64) : crypto.randomUUID(),
      campaignId: typeof b.campaignId === 'string' ? b.campaignId.slice(0, 64) : 'manual',
      campaignName: typeof b.campaignName === 'string' ? b.campaignName.slice(0, 80) : 'Bulk Campaign',
      number,
      contactName: typeof b.contactName === 'string' ? b.contactName.trim().slice(0, 80) : '',
      simSlot: b.simSlot === 2 ? 2 : 1,
      source: b.source === 'api' ? 'api' : 'web',
      status:
        b.status === 'no_answer' || b.status === 'skipped' || b.status === 'failed'
          ? b.status
          : 'completed',
      dtmfDigit: digit,
      dtmfLabel: typeof b.dtmfLabel === 'string' ? b.dtmfLabel.slice(0, 60) : null,
      dtmfAt: typeof b.dtmfAt === 'number' ? b.dtmfAt : digit ? Date.now() : null,
      durationSec: Math.max(0, Math.round(Number(b.durationSec) || 0)),
      timestamp: typeof b.timestamp === 'number' ? b.timestamp : Date.now(),
    };

    room.bulkDtmfRecords = [
      record,
      ...room.bulkDtmfRecords.filter((r) => r.id !== record.id),
    ].slice(0, MAX_DTMF_RECORDS_PER_ROOM);
    pushEvent(
      room,
      'controller',
      digit ? `Caller Pressed ${digit}` : 'Bulk Call Logged',
      `${record.number}${record.dtmfLabel ? ` · ${record.dtmfLabel}` : ''}`
    );
    broadcastSnapshot(room);
    if (digit) {
      dispatchWebhook(room, 'call.dtmf', record);
    } else {
      dispatchWebhook(room, 'call.bulk_completed', record);
    }
    res.json({ ok: true, record });
  });

  app.delete('/api/rooms/:roomId/records/dtmf', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    room.bulkDtmfRecords = [];
    broadcastSnapshot(room);
    res.json({ ok: true });
  });

  // Save, stream recordings & clear Incoming IVR / AI Receptionist call records
  app.post('/api/rooms/:roomId/records/ivr', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const callerNumber =
      typeof b.callerNumber === 'string' && b.callerNumber.trim()
        ? b.callerNumber.trim().slice(0, 32)
        : 'Unknown';
    const recordId =
      typeof b.id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(b.id.trim())
        ? b.id.trim()
        : crypto.randomUUID();
    const mode: IvrMode = b.mode === 'ai_voice' ? 'ai_voice' : 'dtmf_route';
    const digit =
      typeof b.dtmfDigit === 'string' && DTMF_REGEX.test(b.dtmfDigit) ? b.dtmfDigit : null;

    const rawTranscript = Array.isArray(b.transcript) ? b.transcript : [];
    const transcript: AiTranscriptTurn[] = rawTranscript
      .slice(0, 120)
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t) => ({
        role: t.role === 'assistant' || t.role === 'system' ? t.role : 'user',
        text: String(t.text || '').slice(0, 2000),
        rawStt: typeof t.rawStt === 'string' ? t.rawStt.slice(0, 2000) : undefined,
        provider: typeof t.provider === 'string' ? t.provider.slice(0, 40) : undefined,
        model: typeof t.model === 'string' ? t.model.slice(0, 100) : undefined,
        latencyMs: typeof t.latencyMs === 'number' ? Math.round(t.latencyMs) : undefined,
        timestamp: typeof t.timestamp === 'number' ? t.timestamp : Date.now(),
      }));

    let hasRecording = false;
    let recordingMimeType: string | null = null;
    let recordingSizeBytes = 0;

    if (typeof b.recordingBase64 === 'string' && b.recordingBase64.length > 0) {
      let cleanBase64 = b.recordingBase64;
      let detectedMime =
        typeof b.recordingMimeType === 'string'
          ? b.recordingMimeType.split(';')[0].trim().toLowerCase()
          : 'audio/webm';
      const dataUrlMatch = /^data:([^;,]+)(?:;[^,]*)?;base64,(.+)$/i.exec(cleanBase64);
      if (dataUrlMatch) {
        detectedMime = dataUrlMatch[1].trim().toLowerCase();
        cleanBase64 = dataUrlMatch[2];
      }
      if (ALLOWED_RECORDING_MIME.has(detectedMime)) {
        const buffer = Buffer.from(cleanBase64, 'base64');
        if (buffer.length > 0 && buffer.length <= MAX_IVR_RECORDING_BYTES) {
          room.inboundRecordings.set(recordId, { buffer, mimeType: detectedMime });
          hasRecording = true;
          recordingMimeType = detectedMime;
          recordingSizeBytes = buffer.length;

          // Evict oldest recordings beyond bounded per-room limit
          while (room.inboundRecordings.size > MAX_IVR_RECORDINGS_PER_ROOM) {
            const oldestKey = room.inboundRecordings.keys().next().value;
            if (!oldestKey) break;
            room.inboundRecordings.delete(oldestKey);
            const target = room.inboundIvrRecords.find((r) => r.id === oldestKey);
            if (target) {
              target.hasRecording = false;
              target.recordingMimeType = null;
              target.recordingSizeBytes = 0;
            }
          }
        }
      }
    }

    const validStatuses: ReadonlySet<InboundIvrRecord['status']> = new Set([
      'routed_conference',
      'sms_alert_sent',
      'ai_completed',
      'no_input',
      'ended',
    ]);
    const rawStatus = typeof b.status === 'string' ? (b.status as InboundIvrRecord['status']) : 'ended';
    const status: InboundIvrRecord['status'] = validStatuses.has(rawStatus) ? rawStatus : 'ended';

    const record: InboundIvrRecord = {
      id: recordId,
      callerNumber,
      callerName: typeof b.callerName === 'string' ? b.callerName.trim().slice(0, 80) : '',
      simSlot: b.simSlot === 2 ? 2 : 1,
      mode,
      status,
      dtmfDigit: digit,
      dtmfLabel: typeof b.dtmfLabel === 'string' ? b.dtmfLabel.trim().slice(0, 60) : null,
      forwardedTo: typeof b.forwardedTo === 'string' && b.forwardedTo.trim()
        ? sanitizePhone(b.forwardedTo) || b.forwardedTo.trim().slice(0, 32)
        : null,
      startedAt: typeof b.startedAt === 'number' ? b.startedAt : Date.now(),
      endedAt: typeof b.endedAt === 'number' ? b.endedAt : Date.now(),
      durationSec: Math.max(0, Math.round(Number(b.durationSec) || 0)),
      hasRecording,
      recordingMimeType,
      recordingSizeBytes,
      summary: typeof b.summary === 'string' ? b.summary.trim().slice(0, 500) : '',
      transcript,
    };

    room.inboundIvrRecords = [
      record,
      ...room.inboundIvrRecords.filter((r) => r.id !== record.id),
    ].slice(0, MAX_IVR_RECORDS_PER_ROOM);

    pushEvent(
      room,
      'controller',
      mode === 'ai_voice' ? 'Inbound AI Call Logged' : digit ? `Inbound Pressed ${digit}` : 'Inbound IVR Logged',
      `${record.callerNumber}${record.forwardedTo ? ` → ${record.forwardedTo}` : ''}${hasRecording ? ' · recorded' : ''}`
    );
    broadcastSnapshot(room);
    dispatchWebhook(room, digit ? 'ivr.routed' : 'ivr.completed', record);
    res.json({ ok: true, record });
  });

  app.get('/api/rooms/:roomId/records/ivr/:recordId/recording', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    const recordId = String(req.params.recordId || '');
    const rec = room.inboundRecordings.get(recordId);
    if (!rec) {
      res.status(404).json({ error: 'Recording not found or evicted from memory.' });
      return;
    }
    const ext =
      rec.mimeType.includes('ogg')
        ? 'ogg'
        : rec.mimeType.includes('mp4')
          ? 'm4a'
          : rec.mimeType.includes('mpeg')
            ? 'mp3'
            : rec.mimeType.includes('wav')
              ? 'wav'
              : 'webm';
    const isDownload = req.query.download === '1';
    res.setHeader('Content-Type', rec.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `${isDownload ? 'attachment' : 'inline'}; filename="ivr-${recordId.replace(/[^a-zA-Z0-9_-]/g, '')}.${ext}"`
    );
    res.setHeader('Content-Length', String(rec.buffer.length));
    res.send(rec.buffer);
  });

  app.delete('/api/rooms/:roomId/records/ivr', (req: Request, res: Response) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const room = getOwnedRoom(user, String(req.params.roomId || ''));
    if (!room) {
      res.status(403).json({ error: 'You do not have access to this workspace.' });
      return;
    }
    room.inboundIvrRecords = [];
    room.inboundRecordings.clear();
    broadcastSnapshot(room);
    res.json({ ok: true });
  });

  // =========================================================================
  // Third-Party REST API for Both Calling Modes & Voice AI
  // =========================================================================
  // Mode 1: Bulk broadcast calling + caller keypad (press 1/2/3) recording
  app.post('/api/v1/campaigns/bulk', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const b = (req.body || {}) as Record<string, unknown>;
    const rawContacts = Array.isArray(b.contacts)
      ? b.contacts
      : Array.isArray(b.numbers)
        ? b.numbers
        : [];
    const contacts: Array<{ number: string; contactName: string }> = [];
    for (const item of rawContacts) {
      if (typeof item === 'string') {
        const cleaned = item.trim();
        if (PHONE_REGEX.test(cleaned)) contacts.push({ number: cleaned, contactName: '' });
      } else if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        const num = String(obj.number || '').trim();
        if (PHONE_REGEX.test(num)) {
          contacts.push({
            number: num,
            contactName: String(obj.contactName || obj.name || '').trim().slice(0, 80),
          });
        }
      }
      if (contacts.length >= 200) break;
    }
    if (contacts.length === 0) {
      res.status(400).json({ error: 'Provide at least one valid phone number in contacts or numbers.' });
      return;
    }
    const rawLabels =
      b.dtmfLabels && typeof b.dtmfLabels === 'object' ? (b.dtmfLabels as Record<string, unknown>) : {};
    const dtmfLabels: Record<string, string> = {
      '1': typeof rawLabels['1'] === 'string' ? rawLabels['1'].slice(0, 60) : 'Interested',
      '2': typeof rawLabels['2'] === 'string' ? rawLabels['2'].slice(0, 60) : 'Call back later',
      '3': typeof rawLabels['3'] === 'string' ? rawLabels['3'].slice(0, 60) : 'Not interested',
    };
    const job: BulkCampaignJobPayload = {
      campaignId: `camp-${crypto.randomUUID().slice(0, 8)}`,
      campaignName:
        typeof b.campaignName === 'string' && b.campaignName.trim()
          ? b.campaignName.trim().slice(0, 80)
          : 'API Bulk Campaign',
      contacts,
      simSlot: b.simSlot === 2 ? 2 : 1,
      messageText: typeof b.messageText === 'string' ? b.messageText.trim().slice(0, 1200) : undefined,
      voiceId: typeof b.voiceId === 'string' ? b.voiceId.trim() : DEFAULT_FISH_VOICE_ID,
      ttsModel: typeof b.ttsModel === 'string' ? b.ttsModel.trim() : DEFAULT_FISH_TTS_MODEL,
      delaySec: Math.max(0, Math.min(10, Number(b.delaySec ?? 1))),
      autoCutSec: Math.max(10, Math.min(600, Number(b.autoCutSec ?? 45))),
      ringTimeoutSec: Math.max(10, Math.min(90, Number(b.ringTimeoutSec ?? 30))),
      cooldownSec: Math.max(2, Math.min(60, Number(b.cooldownSec ?? 5))),
      dtmfLabels,
      hangupOnDtmf: b.hangupOnDtmf !== false,
    };
    const deliveredToControllers = forwardJobToControllers(room, {
      type: 'BULK_CAMPAIGN_JOB',
      job,
    });
    pushEvent(
      room,
      'controller',
      'API Bulk Campaign',
      `${job.campaignName} (${contacts.length} contacts -> ${deliveredToControllers} browser tab${deliveredToControllers === 1 ? '' : 's'})`
    );
    broadcastSnapshot(room);
    res.json({
      ok: true,
      campaignId: job.campaignId,
      queuedContacts: contacts.length,
      deliveredToControllers,
      note:
        deliveredToControllers > 0
          ? 'Dispatched to your open DialBridge browser tab with audio bridge.'
          : 'No DialBridge browser tab is open right now — open Call Queue in your browser so audio & DTMF detection can run.',
    });
  });

  // Mode 2: Direct 1-to-1 live AI voice call
  app.post('/api/v1/calls/ai', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const b = (req.body || {}) as Record<string, unknown>;
    const number = typeof b.number === 'string' ? b.number.trim() : '';
    if (!PHONE_REGEX.test(number)) {
      res.status(400).json({ error: 'Provide a valid phone number.' });
      return;
    }
    const job: AiCallJobPayload = {
      jobId: `ai-${crypto.randomUUID().slice(0, 8)}`,
      number,
      contactName: typeof b.contactName === 'string' ? b.contactName.trim().slice(0, 80) : '',
      simSlot: b.simSlot === 2 ? 2 : 1,
      systemPrompt:
        typeof b.systemPrompt === 'string' && b.systemPrompt.trim()
          ? b.systemPrompt.trim().slice(0, 4000)
          : DEFAULT_VOICE_SYSTEM_PROMPT,
      greeting: typeof b.greeting === 'string' ? b.greeting.trim().slice(0, 600) : '',
      voiceId: typeof b.voiceId === 'string' ? b.voiceId.trim() : DEFAULT_FISH_VOICE_ID,
      sttModel: typeof b.sttModel === 'string' ? b.sttModel.trim() : DEFAULT_FISH_STT_MODEL,
      ttsModel: typeof b.ttsModel === 'string' ? b.ttsModel.trim() : DEFAULT_FISH_TTS_MODEL,
      language: b.language === 'en' || b.language === 'hi' ? b.language : 'auto',
      vocabulary: Array.isArray(b.vocabulary)
        ? b.vocabulary.filter((v): v is string => typeof v === 'string').slice(0, 60)
        : [],
      llmChain: Array.isArray(b.llmChain) ? (b.llmChain as LlmModelSlot[]) : RECOMMENDED_LLM_CHAIN,
      maxDurationSec: Math.max(30, Math.min(900, Number(b.maxDurationSec ?? 180))),
    };
    const deliveredToControllers = forwardJobToControllers(room, {
      type: 'AI_CALL_JOB',
      job,
    });
    pushEvent(
      room,
      'controller',
      'API 1-to-1 AI Call',
      `${number} (${deliveredToControllers} browser tab${deliveredToControllers === 1 ? '' : 's'})`
    );
    broadcastSnapshot(room);
    res.json({
      ok: true,
      jobId: job.jobId,
      number: job.number,
      deliveredToControllers,
      note:
        deliveredToControllers > 0
          ? 'Dispatched to your open DialBridge browser tab with Fish Audio AI bridge.'
          : 'No DialBridge browser tab is open right now — open the AI Voice Agent tab in your browser to run two-way audio.',
    });
  });

  // Read recorded DTMF campaign logs & full 1-to-1 AI transcripts
  app.get('/api/v1/calls/records', (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const type = typeof req.query.type === 'string' ? req.query.type : 'all';
    const limit = Math.max(1, Math.min(200, Number(req.query.limit) || 50));
    res.json({
      aiCalls: type === 'dtmf' || type === 'ivr' ? [] : room.aiCallRecords.slice(0, limit),
      dtmfResponses: type === 'ai' || type === 'ivr' ? [] : room.bulkDtmfRecords.slice(0, limit),
      inboundIvr: type === 'ai' || type === 'dtmf' ? [] : room.inboundIvrRecords.slice(0, limit),
    });
  });

  // Optional direct Fish Audio STT/TTS & LLM proxy endpoints for external software
  app.post('/api/v1/ai/stt', async (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const b = (req.body || {}) as Record<string, unknown>;
    const result = await transcribeWithFishAudio({
      audioBase64: typeof b.audioBase64 === 'string' ? b.audioBase64 : '',
      mimeType: typeof b.mimeType === 'string' ? b.mimeType : undefined,
      model: typeof b.model === 'string' ? b.model : undefined,
      language: b.language === 'en' || b.language === 'hi' ? b.language : 'auto',
      vocabulary: Array.isArray(b.vocabulary)
        ? b.vocabulary.filter((v): v is string => typeof v === 'string').slice(0, 60)
        : [],
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/v1/ai/tts', async (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const b = (req.body || {}) as Record<string, unknown>;
    const result = await synthesizeWithFishAudio({
      text: typeof b.text === 'string' ? b.text : '',
      voiceId: typeof b.voiceId === 'string' ? b.voiceId : undefined,
      model: typeof b.model === 'string' ? b.model : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('X-Voice-Model', result.model);
    res.send(result.audioBuffer);
  });

  app.post('/api/v1/ai/chat', async (req: Request, res: Response) => {
    const room = requireApiKey(req, res);
    if (!room) return;
    const b = (req.body || {}) as Record<string, unknown>;
    const rawMessages = Array.isArray(b.messages) ? b.messages : [];
    const messages = rawMessages
      .filter((m): m is { role: 'user' | 'assistant'; content: string } => {
        if (!m || typeof m !== 'object') return false;
        const obj = m as Record<string, unknown>;
        return (obj.role === 'user' || obj.role === 'assistant') && typeof obj.content === 'string';
      })
      .slice(-14);
    const result = await generateVoiceReply({
      systemPrompt:
        typeof b.systemPrompt === 'string' && b.systemPrompt.trim()
          ? b.systemPrompt.slice(0, 4000)
          : DEFAULT_VOICE_SYSTEM_PROMPT,
      messages,
      chain: Array.isArray(b.chain) ? (b.chain as LlmModelSlot[]) : RECOMMENDED_LLM_CHAIN,
      enableThinking: Boolean(b.enableThinking),
      vocabulary: Array.isArray(b.vocabulary)
        ? b.vocabulary.filter((v): v is string => typeof v === 'string').slice(0, 60)
        : [],
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, attempted: result.attempted });
      return;
    }
    res.json(result);
  });

  // Master Admin endpoints (strictly admin role verified on server)
  app.get('/api/admin/overview', (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    res.json(buildAdminOverview());
  });

  app.post('/api/admin/settings', (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body || {}) as Record<string, unknown>;
    if (typeof body.allowSelfRegistration === 'boolean') {
      allowSelfRegistration = body.allowSelfRegistration;
    }
    res.json({ allowSelfRegistration });
  });

  app.post('/api/admin/users', (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const body = (req.body || {}) as Record<string, unknown>;
    const name = sanitizeText(body.name, 60);
    const email = sanitizeEmail(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    const role: UserRole = body.role === 'admin' ? 'admin' : 'user';

    if (!name || !email) {
      res.status(400).json({ error: 'Enter a valid name and email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    if (userIdByEmail.has(email)) {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }

    createUserRecord({ name, email, password, role });
    res.status(201).json(buildAdminOverview());
  });

  app.patch('/api/admin/users/:userId', (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const targetId = String(req.params.userId || '');
    const target = usersById.get(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;

    if (body.status === 'active' || body.status === 'suspended') {
      if (target.id === admin.id && body.status === 'suspended') {
        res.status(400).json({ error: 'You cannot suspend your own Master Admin account.' });
        return;
      }
      target.status = body.status;
      if (body.status === 'suspended') {
        revokeUserSessions(target.id);
      }
    }

    if (body.role === 'admin' || body.role === 'user') {
      if (target.id === admin.id && body.role === 'user') {
        res.status(400).json({ error: 'You cannot remove your own Master Admin role.' });
        return;
      }
      target.role = body.role;
    }

    if (body.rotatePairingCode === true) {
      const room = rooms.get(target.roomId);
      if (room) {
        room.pairingCode = generatePairingCode();
        pushEvent(room, 'server', 'Pairing Code Reset', 'Master Admin rotated pairing code');
        broadcastSnapshot(room);
      }
    }

    if (body.disconnectPhone === true) {
      const room = rooms.get(target.roomId);
      if (room) {
        disconnectRoomDevices(room);
      }
    }

    res.json(buildAdminOverview());
  });

  app.delete('/api/admin/users/:userId', (req: Request, res: Response) => {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const targetId = String(req.params.userId || '');
    const target = usersById.get(targetId);
    if (!target) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    if (target.id === admin.id) {
      res.status(400).json({ error: 'You cannot delete your own Master Admin account.' });
      return;
    }
    if (target.isEnvAdmin) {
      res.status(400).json({ error: 'Environment-configured Master Admin cannot be deleted here.' });
      return;
    }

    revokeUserSessions(target.id);
    const room = rooms.get(target.roomId);
    if (room) {
      stopBulkSmsJob(room);
      disconnectRoomDevices(room);
      rooms.delete(target.roomId);
    }
    userIdByEmail.delete(target.email);
    usersById.delete(target.id);

    res.json(buildAdminOverview());
  });

  // Pair Android APK or Virtual Phone Tester using owner's Room ID + 6-digit pairing code
  app.post('/api/device/pair', (req: Request, res: Response) => {
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkRateLimit('pair', ip, PAIR_MAX_ATTEMPTS, PAIR_WINDOW_MS)) {
      res.status(429).json({ error: 'Too many pairing attempts. Wait one minute and try again.' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim().toLowerCase() : '';
    const pairingCode = typeof body.pairingCode === 'string' ? body.pairingCode.trim() : '';

    if (!ROOM_ID_REGEX.test(roomId) || !/^[0-9]{6}$/.test(pairingCode)) {
      res.status(400).json({ error: 'Enter a valid Room ID and 6-digit Pairing Code.' });
      return;
    }

    const room = rooms.get(roomId);
    if (!room || !safeEqual(pairingCode, room.pairingCode)) {
      res.status(401).json({ error: 'Invalid Room ID or Pairing Code.' });
      return;
    }

    const owner = usersById.get(room.ownerUserId);
    if (!owner || owner.status !== 'active') {
      res.status(403).json({ error: 'Account owning this room is inactive.' });
      return;
    }

    const deviceToken = generateToken();
    room.deviceToken = deviceToken;
    room.device = {
      id: crypto.randomUUID(),
      name: sanitizeText(body.deviceName, 60, 'Android Phone'),
      androidVersion: sanitizeText(body.androidVersion, 24, 'Android 14'),
      carrierName: sanitizeText(body.carrierName, 40, 'SIM 1'),
      batteryLevel:
        typeof body.batteryLevel === 'number' && Number.isFinite(body.batteryLevel)
          ? Math.max(0, Math.min(100, Math.round(body.batteryLevel)))
          : 100,
      isDefaultDialer: Boolean(body.isDefaultDialer),
      isVirtual: Boolean(body.isVirtual),
      connected: false,
      lastSeen: Date.now(),
    };
    room.updatedAt = Date.now();
    pushEvent(room, 'device', 'Device Paired', `${room.device.name} authorized via pairing code`);
    broadcastSnapshot(room);

    res.json({
      roomId: room.roomId,
      deviceToken,
      wsPath: `/ws?role=device&roomId=${encodeURIComponent(room.roomId)}`,
    });
  });

  // REST webhook alternative for Android devices pushing call events
  app.post('/api/device/event', (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const roomId = typeof body.roomId === 'string' ? body.roomId.trim().toLowerCase() : '';
    const room = ROOM_ID_REGEX.test(roomId) ? rooms.get(roomId) : undefined;
    const token = extractBearer(req);
    if (!room || !room.deviceToken || !token || !safeEqual(token, room.deviceToken)) {
      res.status(401).json({ error: 'Unauthorized device token.' });
      return;
    }
    const result = applyDeviceEvent(room, body.event ?? body);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok', activeRooms: rooms.size, totalUsers: usersById.size });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 64 * 1024,
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const requestUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const role = requestUrl.searchParams.get('role');
    const roomId = (requestUrl.searchParams.get('roomId') || '').toLowerCase();
    const queryToken = requestUrl.searchParams.get('token') || '';
    const token =
      queryToken || (role === 'controller' ? parseCookieToken(req.headers.cookie) || '' : '');

    if ((role !== 'controller' && role !== 'device') || !ROOM_ID_REGEX.test(roomId) || !token) {
      sendWs(ws, { type: 'ERROR', message: 'Missing or invalid connection parameters.' });
      ws.close(1008, 'Unauthorized');
      return;
    }

    const room = rooms.get(roomId);
    if (!room) {
      sendWs(ws, { type: 'ERROR', message: 'Workspace room not found.' });
      ws.close(1008, 'Room not found');
      return;
    }

    let connectedUserId: string | null = null;
    if (role === 'controller') {
      const user = getAuthenticatedUserFromToken(token);
      if (!user || user.roomId !== roomId) {
        sendWs(ws, { type: 'ERROR', message: 'Unauthorized for this workspace.' });
        ws.close(1008, 'Unauthorized');
        return;
      }
      connectedUserId = user.id;
    } else {
      if (!room.deviceToken || !safeEqual(token, room.deviceToken)) {
        sendWs(ws, { type: 'ERROR', message: 'Invalid device token.' });
        ws.close(1008, 'Unauthorized');
        return;
      }
    }

    const client: SocketClient = { ws, role, userId: connectedUserId, alive: true };
    room.sockets.add(client);
    room.updatedAt = Date.now();

    if (role === 'device' && room.device) {
      room.device.connected = true;
      room.device.lastSeen = Date.now();
      pushEvent(room, 'device', 'Device Connected', `${room.device.name} joined real-time bridge`);
    }

    sendWs(ws, { type: 'INIT', snapshot: buildSnapshot(room, role) });
    broadcastSnapshot(room);

    ws.on('pong', () => {
      client.alive = true;
    });

    ws.on('message', (data) => {
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const parsed = JSON.parse(text) as Record<string, unknown>;
        if (parsed.type === 'PING') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'PONG' }));
          }
          return;
        }
        if (role === 'controller' && parsed.type === 'COMMAND') {
          const result = applyCommand(room, parsed.command);
          if (!result.ok) {
            sendWs(ws, { type: 'ERROR', message: result.error });
          }
        } else if (role === 'device' && parsed.type === 'DEVICE_EVENT') {
          const result = applyDeviceEvent(room, parsed.event);
          if (!result.ok) {
            sendWs(ws, { type: 'ERROR', message: result.error });
          }
        }
      } catch {
        sendWs(ws, { type: 'ERROR', message: 'Malformed JSON message.' });
      }
    });

    ws.on('close', () => {
      room.sockets.delete(client);
      if (role === 'device' && room.device) {
        let stillHasDevice = false;
        for (const other of room.sockets) {
          if (other.role === 'device') {
            stillHasDevice = true;
            break;
          }
        }
        if (!stillHasDevice) {
          room.device.connected = false;
          room.device.lastSeen = Date.now();
          pushEvent(room, 'device', 'Device Disconnected', `${room.device.name} left the bridge`);
          broadcastSnapshot(room);
        }
      } else {
        broadcastSnapshot(room);
      }
    });
  });

  const heartbeatInterval = setInterval(() => {
    for (const room of rooms.values()) {
      for (const client of room.sockets) {
        if (!client.alive) {
          client.ws.terminate();
          room.sockets.delete(client);
          continue;
        }
        client.alive = false;
        client.ws.ping();
      }
    }
    const now = Date.now();
    for (const [token, session] of sessionsByToken.entries()) {
      if (now > session.expiresAt) sessionsByToken.delete(token);
    }
  }, 25000);

  server.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  if (process.env.NODE_ENV !== 'production' && process.env.COMMERCIAL_MODE !== 'true') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const candidates = [
      path.resolve(process.cwd(), 'dist'),
      path.resolve(path.dirname(process.execPath), 'dist'),
      path.resolve(__dirname, 'dist'),
    ];
    const distPath = candidates.find((p) => fs.existsSync(path.join(p, 'index.html'))) || candidates[0];
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`DialBridge server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DialBridge server:', err);
  process.exit(1);
});
