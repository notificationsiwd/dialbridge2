import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  commercialSessions,
  commercialUsers,
  downloadLogs,
  licenses,
  machineTrialClaims,
  orders,
  plans,
  releases,
  webhookEvents,
} from '../src/db/schema.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SCHEMA_SQL_PATH = path.resolve(__dirname, '../src/db/schema.sql');
const RELEASES_DIR = path.resolve(__dirname, '../data/releases');
const LOCAL_RELEASE_PREFIX = '/api/release-files/';
const MAX_RELEASE_UPLOAD_BYTES = 300 * 1024 * 1024; // 300 MB max per installer
const UPLOAD_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks to bypass proxy body limits
const UPLOAD_TTL_MS = 30 * 60 * 1000;
const ALLOWED_RELEASE_EXTS: Record<'windows_bundle' | 'apk', string[]> = {
  windows_bundle: ['.exe', '.zip', '.msi'],
  apk: ['.apk'],
};

interface PendingReleaseUpload {
  uploadId: string;
  userId: number;
  edition: 'windows_bundle' | 'apk';
  version: string;
  notes: string;
  originalName: string;
  storedName: string;
  partPath: string;
  totalBytes: number;
  bytesReceived: number;
  createdAt: number;
}

const pendingUploads = new Map<string, PendingReleaseUpload>();

const DOWNLOAD_TOKEN_TTL_MS = 15 * 60 * 1000;
const MACHINE_RESET_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'db_portal_session';
const AUTH_WINDOW_MS = 60 * 1000;
const AUTH_MAX_ATTEMPTS = 15;

// Ephemeral fallback strictly in memory when env secrets are not configured yet
const EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

const authAttempts = new Map<string, number[]>();

type CommercialUserRow = typeof commercialUsers.$inferSelect;

interface PortalAuthRequest extends Request {
  portalUser?: CommercialUserRow;
  portalSessionToken?: string;
  portalAuthViaCookie?: boolean;
}

function getSigningSecret(): string {
  return (
    process.env.DOWNLOAD_SIGNING_SECRET ||
    process.env.RAZORPAY_KEY_SECRET ||
    process.env.SQL_PASSWORD ||
    EPHEMERAL_SECRET
  );
}

function getEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(`aes:${getSigningSecret()}`).digest();
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function safeDigestEqual(a: string, b: string): boolean {
  const digestA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

function getEnvOwnerConfig(): { email: string; password: string } | null {
  const password = (process.env.MASTER_ADMIN_PASSWORD || '').trim();
  if (!password) return null;
  const email = (process.env.MASTER_ADMIN_EMAIL || 'admin@dialbridge.local').trim().toLowerCase();
  return { email, password };
}

function ensureReleasesDir(): void {
  if (!fs.existsSync(RELEASES_DIR)) {
    fs.mkdirSync(RELEASES_DIR, { recursive: true });
  }
}

function sanitizeDownloadFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/g, '/'));
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned.slice(0, 120) || 'dialbridge-installer';
}

function resolveUploadedReleasePath(downloadUrl: string): string | null {
  if (!downloadUrl.startsWith(LOCAL_RELEASE_PREFIX)) return null;
  const fileName = downloadUrl.slice(LOCAL_RELEASE_PREFIX.length);
  if (!fileName || fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    return null;
  }
  if (!/^[A-Za-z0-9._-]+$/.test(fileName)) return null;
  const resolved = path.resolve(RELEASES_DIR, fileName);
  if (!resolved.startsWith(RELEASES_DIR + path.sep)) return null;
  return resolved;
}

function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function cleanupExpiredUploads(): void {
  const now = Date.now();
  for (const [id, session] of pendingUploads.entries()) {
    if (now - session.createdAt > UPLOAD_TTL_MS) {
      pendingUploads.delete(id);
      try {
        if (fs.existsSync(session.partPath)) fs.unlinkSync(session.partPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored || !stored.includes(':')) return false;
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function checkRateLimit(bucketKey: string): boolean {
  const now = Date.now();
  const list = (authAttempts.get(bucketKey) || []).filter((t) => now - t < AUTH_WINDOW_MS);
  if (list.length >= AUTH_MAX_ATTEMPTS) {
    authAttempts.set(bucketKey, list);
    return false;
  }
  list.push(now);
  authAttempts.set(bucketKey, list);
  return true;
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function isHttpsRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto.includes('https');
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

function isCsrfSafe(req: Request): boolean {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return true;
  }
  if (String(req.headers['x-requested-with'] || '').toLowerCase() === 'dialbridge') {
    return true;
  }
  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
  if (typeof origin === 'string' && host) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }
  return false;
}

function sanitizePublicUser(user: CommercialUserRow) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone,
    role: user.role,
    createdAt: user.createdAt.toISOString(),
  };
}

function validateEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 160) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return null;
  return email;
}

function validatePhone(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!/^[+\d][\d\s\-()]{8,20}$/.test(cleaned)) return null;
  const digits = cleaned.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return null;
  return cleaned;
}

function validateName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) return null;
  return name;
}

async function createPortalSession(userId: number): Promise<string> {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = sha256Hex(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(commercialSessions).values({
    tokenHash,
    userId,
    expiresAt,
  });
  return token;
}

async function requirePortalAuth(
  req: PortalAuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    let token = '';
    let viaCookie = false;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice('Bearer '.length).trim();
    } else {
      const cookies = parseCookies(req.headers.cookie);
      if (cookies[SESSION_COOKIE_NAME]) {
        token = cookies[SESSION_COOKIE_NAME];
        viaCookie = true;
      }
    }

    if (!token) {
      res.status(401).json({ error: 'Please sign in to your customer portal to continue.' });
      return;
    }

    if (viaCookie && !isCsrfSafe(req)) {
      res.status(403).json({ error: 'Request verification failed. Refresh and try again.' });
      return;
    }

    const tokenHash = sha256Hex(token);
    const now = new Date();
    const rows = await db
      .select({
        sessionId: commercialSessions.id,
        user: commercialUsers,
      })
      .from(commercialSessions)
      .innerJoin(commercialUsers, eq(commercialSessions.userId, commercialUsers.id))
      .where(
        and(eq(commercialSessions.tokenHash, tokenHash), gt(commercialSessions.expiresAt, now))
      )
      .limit(1);

    if (rows.length === 0) {
      if (viaCookie) clearSessionCookie(req, res);
      res.status(401).json({ error: 'Your session has expired. Please log in again.' });
      return;
    }

    req.portalUser = rows[0].user;
    req.portalSessionToken = token;
    req.portalAuthViaCookie = viaCookie;
    next();
  } catch (error) {
    console.error('Portal auth verification failed:', error);
    res.status(500).json({ error: 'Could not verify your session right now.' });
  }
}

function requireOwner(req: PortalAuthRequest, res: Response): CommercialUserRow | null {
  if (!req.portalUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  if (req.portalUser.role !== 'owner') {
    res.status(403).json({ error: 'Owner access required.' });
    return null;
  }
  return req.portalUser;
}

function encryptLicenseKey(rawKey: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(rawKey, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decryptLicenseKey(payload: string): string {
  try {
    const [ivB64, tagB64, dataB64] = payload.split('.');
    if (!ivB64 || !tagB64 || !dataB64) return 'HIDDEN';
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getEncryptionKey(),
      Buffer.from(ivB64, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return 'UNAVAILABLE';
  }
}

function generateLicenseKey(prefix: 'TRIAL' | 'PRO' | 'RS'): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const group = () => {
    const bytes = crypto.randomBytes(4);
    let out = '';
    for (let i = 0; i < 4; i += 1) {
      out += alphabet[bytes[i] % alphabet.length];
    }
    return out;
  };
  return `DB-${prefix}-${group()}-${group()}-${group()}`;
}

function normalizeLicenseKey(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

function isSafeDownloadUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith(LOCAL_RELEASE_PREFIX)) {
    return resolveUploadedReleasePath(trimmed) !== null;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function createSignedDownloadToken(payload: {
  userId: number;
  releaseId: number;
  licenseId: string;
}): string {
  const body = Buffer.from(
    JSON.stringify({
      ...payload,
      exp: Date.now() + DOWNLOAD_TOKEN_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifySignedDownloadToken(token: string): {
  userId: number;
  releaseId: number;
  licenseId: string;
  exp: number;
} | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      userId: number;
      releaseId: number;
      licenseId: string;
      exp: number;
    };
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getRazorpayConfig() {
  const keyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const webhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  return {
    keyId,
    keySecret,
    webhookSecret,
    configured: Boolean(keyId && keySecret),
  };
}

async function ensureDefaultPlans() {
  try {
    await db
      .insert(plans)
      .values([
        {
          code: 'single_trial',
          name: 'Single-User Free Trial (24 Hours)',
          description:
            'Try DialBridge for 24 hours on 1 PC. Locks automatically after 24 hours UTC time.',
          priceInrPaise: 0,
          licenseCount: 1,
          trialHours: 24,
          updateDays: 0,
          isActive: true,
        },
        {
          code: 'single_onetime',
          name: 'Single-User License',
          description:
            '1 perpetual license key for 1 PC/workspace. Includes 1 year of software updates and support.',
          priceInrPaise: 499900,
          licenseCount: 1,
          trialHours: null,
          updateDays: 365,
          isActive: true,
        },
        {
          code: 'reseller_25_pack',
          name: 'Reseller 25-Key Pack',
          description:
            '25 individual perpetual license keys plus the compiled software only. Includes 1 year of updates and support.',
          priceInrPaise: 1499900,
          licenseCount: 25,
          trialHours: null,
          updateDays: 365,
          isActive: true,
        },
        {
          code: 'updates_renewal_single',
          name: 'Single-User Updates & Support Renewal (1 Year)',
          description:
            'Extend software updates and support by 1 year for an existing Single-User license key.',
          priceInrPaise: 149900,
          licenseCount: 0,
          trialHours: null,
          updateDays: 365,
          isActive: true,
        },
        {
          code: 'updates_renewal_reseller',
          name: 'Reseller 25-Key Updates & Support Renewal (1 Year)',
          description:
            'Extend software updates and support by 1 year for all 25 keys in a Reseller license batch.',
          priceInrPaise: 399900,
          licenseCount: 0,
          trialHours: null,
          updateDays: 365,
          isActive: true,
        },
      ])
      .onConflictDoNothing({ target: plans.code });
  } catch (error) {
    console.error('Could not ensure default plans:', error);
  }
}

async function fulfillPaidOrder(razorpayOrderId: string, razorpayPaymentId: string) {
  return await db.transaction(async (tx) => {
    const orderRows = await tx
      .select()
      .from(orders)
      .where(eq(orders.razorpayOrderId, razorpayOrderId))
      .limit(1);

    const order = orderRows[0];
    if (!order) {
      return { ok: false as const, error: 'Order not found.' };
    }
    if (order.status === 'paid') {
      const existingKeys = order.keyBatchId
        ? await tx.select().from(licenses).where(eq(licenses.keyBatchId, order.keyBatchId))
        : [];
      return {
        ok: true as const,
        order,
        orderType: order.orderType,
        keysCount: existingKeys.length,
        alreadyPaid: true,
      };
    }

    const planRows = await tx
      .select()
      .from(plans)
      .where(eq(plans.code, order.planCode))
      .limit(1);
    const plan = planRows[0];
    const updateDays = plan?.updateDays ?? 365;
    const now = new Date();
    const addMs = updateDays * 24 * 60 * 60 * 1000;

    // Renewal flow: extend updatesUntil by +updateDays on existing Single-User key or Reseller batch
    if (order.orderType === 'renewal') {
      const updatedOrder = await tx
        .update(orders)
        .set({
          status: 'paid',
          razorpayPaymentId,
          paidAt: now,
        })
        .where(and(eq(orders.id, order.id), sql`${orders.status} <> 'paid'`))
        .returning();

      if (updatedOrder.length === 0) {
        return {
          ok: true as const,
          order,
          orderType: 'renewal',
          keysCount: 0,
          alreadyPaid: true,
        };
      }

      let renewedCount = 0;
      if (order.planCode === 'updates_renewal_single' && order.targetLicenseId) {
        const targetRows = await tx
          .select()
          .from(licenses)
          .where(
            and(eq(licenses.id, order.targetLicenseId), eq(licenses.ownerUserId, order.userId))
          )
          .limit(1);
        if (targetRows[0]) {
          const base =
            targetRows[0].updatesUntil && targetRows[0].updatesUntil.getTime() > now.getTime()
              ? targetRows[0].updatesUntil.getTime()
              : now.getTime();
          await tx
            .update(licenses)
            .set({
              updatesUntil: new Date(base + addMs),
              status: targetRows[0].status === 'suspended' ? 'suspended' : 'active',
            })
            .where(eq(licenses.id, targetRows[0].id));
          renewedCount = 1;
        }
      } else if (order.planCode === 'updates_renewal_reseller' && order.targetBatchId) {
        const batchRows = await tx
          .select()
          .from(licenses)
          .where(
            and(
              eq(licenses.keyBatchId, order.targetBatchId),
              eq(licenses.ownerUserId, order.userId)
            )
          );
        for (const lic of batchRows) {
          const base =
            lic.updatesUntil && lic.updatesUntil.getTime() > now.getTime()
              ? lic.updatesUntil.getTime()
              : now.getTime();
          await tx
            .update(licenses)
            .set({
              updatesUntil: new Date(base + addMs),
              status: lic.status === 'suspended' ? 'suspended' : 'active',
            })
            .where(eq(licenses.id, lic.id));
          renewedCount += 1;
        }
      }

      return {
        ok: true as const,
        order: updatedOrder[0],
        orderType: 'renewal',
        keysCount: renewedCount,
        alreadyPaid: false,
      };
    }

    // New license purchase flow
    const licenseCount = plan?.licenseCount ?? (order.planCode === 'reseller_25_pack' ? 25 : 1);
    const isReseller = order.planCode === 'reseller_25_pack';
    const batchId = crypto.randomUUID();
    const updatesUntil = new Date(now.getTime() + addMs);

    const updated = await tx
      .update(orders)
      .set({
        status: 'paid',
        razorpayPaymentId,
        keyBatchId: batchId,
        paidAt: now,
      })
      .where(and(eq(orders.id, order.id), sql`${orders.status} <> 'paid'`))
      .returning();

    if (updated.length === 0) {
      return {
        ok: true as const,
        order,
        orderType: 'purchase',
        keysCount: licenseCount,
        alreadyPaid: true,
      };
    }

    const newRows = [];
    for (let i = 0; i < licenseCount; i += 1) {
      const rawKey = generateLicenseKey(isReseller ? 'RS' : 'PRO');
      newRows.push({
        keyHash: sha256Hex(rawKey),
        keyPrefix: rawKey.slice(0, 12),
        encryptedKey: encryptLicenseKey(rawKey),
        keyBatchId: batchId,
        ownerUserId: order.userId,
        orderId: order.id,
        planCode: order.planCode,
        edition: isReseller ? 'reseller_key' : 'single',
        status: 'active',
        activatedAt: null,
        expiresAt: null, // Perpetual one-time license
        updatesUntil,
      });
    }

    await tx.insert(licenses).values(newRows);
    return {
      ok: true as const,
      order: updated[0],
      orderType: 'purchase',
      keysCount: newRows.length,
      alreadyPaid: false,
    };
  });
}

export function registerLicensingRoutes(app: express.Express): void {
  // =========================================================================
  // Customer Portal Auth (Register / Login with mandatory Name, Email, Phone)
  // =========================================================================
  app.get('/api/portal/auth/status', async (_req: Request, res: Response) => {
    try {
      const envOwner = getEnvOwnerConfig();
      const countRows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(commercialUsers);
      const totalUsers = countRows[0]?.count ?? 0;
      res.json({
        needsOwnerSetup: !envOwner && totalUsers === 0,
        ownerConfiguredViaEnv: Boolean(envOwner),
      });
    } catch {
      res.json({ needsOwnerSetup: false, ownerConfiguredViaEnv: false });
    }
  });

  app.post('/api/portal/auth/register', async (req: Request, res: Response) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`reg:${ip}`)) {
        res.status(429).json({ error: 'Too many attempts. Please wait a minute and retry.' });
        return;
      }

      const body = (req.body || {}) as {
        name?: string;
        email?: string;
        phone?: string;
        password?: string;
      };

      const name = typeof body.name === 'string' ? validateName(body.name) : null;
      const email = typeof body.email === 'string' ? validateEmail(body.email) : null;
      const phone = typeof body.phone === 'string' ? validatePhone(body.phone) : null;
      const password = typeof body.password === 'string' ? body.password : '';

      if (!name) {
        res.status(400).json({ error: 'Full name is required (at least 2 characters).' });
        return;
      }
      if (!email) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (!phone) {
        res.status(400).json({ error: 'A valid phone number (10–15 digits) is required.' });
        return;
      }
      if (password.length < 8 || password.length > 128) {
        res.status(400).json({ error: 'Password must be at least 8 characters long.' });
        return;
      }

      const existing = await db
        .select({ id: commercialUsers.id })
        .from(commercialUsers)
        .where(eq(commercialUsers.email, email))
        .limit(1);

      if (existing.length > 0) {
        res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
        return;
      }

      const envOwner = getEnvOwnerConfig();
      if (envOwner && safeDigestEqual(email, envOwner.email)) {
        res.status(403).json({
          error: 'This email is reserved for the Master Admin. Please sign in on the Log In tab.',
        });
        return;
      }

      let role = 'customer';
      if (!envOwner) {
        const countRows = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(commercialUsers);
        if ((countRows[0]?.count ?? 0) === 0) {
          role = 'owner';
        }
      }

      const inserted = await db
        .insert(commercialUsers)
        .values({
          uid: `local:${crypto.randomUUID()}`,
          email,
          name,
          phone,
          passwordHash: hashPassword(password),
          role,
        })
        .returning();

      const user = inserted[0];
      const token = await createPortalSession(user.id);
      setSessionCookie(req, res, token);

      res.status(201).json({
        sessionToken: token,
        user: sanitizePublicUser(user),
      });
    } catch (error) {
      const pgCode = (error as { code?: string; cause?: { code?: string } })?.code ||
        (error as { cause?: { code?: string } })?.cause?.code;
      if (pgCode === '23505') {
        res.status(409).json({ error: 'An account with this email already exists. Please log in.' });
        return;
      }
      console.error('Portal registration failed:', error);
      res.status(500).json({ error: 'Could not create your account right now.' });
    }
  });

  app.post('/api/portal/auth/login', async (req: Request, res: Response) => {
    try {
      const ip = getClientIp(req);
      if (!checkRateLimit(`login:${ip}`)) {
        res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
        return;
      }

      const body = (req.body || {}) as { email?: string; password?: string };
      const email = typeof body.email === 'string' ? validateEmail(body.email) : null;
      const password = typeof body.password === 'string' ? body.password : '';

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      // Always allow server-configured MASTER_ADMIN_EMAIL / MASTER_ADMIN_PASSWORD to sign in as Owner
      const envOwner = getEnvOwnerConfig();
      if (
        envOwner &&
        safeDigestEqual(email, envOwner.email) &&
        safeDigestEqual(password, envOwner.password)
      ) {
        const existingOwner = await db
          .select()
          .from(commercialUsers)
          .where(eq(commercialUsers.email, envOwner.email))
          .limit(1);

        let ownerUser: CommercialUserRow;
        if (existingOwner[0]) {
          const updated = await db
            .update(commercialUsers)
            .set({
              role: 'owner',
              passwordHash: hashPassword(envOwner.password),
              updatedAt: new Date(),
            })
            .where(eq(commercialUsers.id, existingOwner[0].id))
            .returning();
          ownerUser = updated[0];
        } else {
          const inserted = await db
            .insert(commercialUsers)
            .values({
              uid: `owner:${crypto.randomUUID()}`,
              email: envOwner.email,
              name: 'Master Admin',
              phone: '0000000000',
              passwordHash: hashPassword(envOwner.password),
              role: 'owner',
            })
            .returning();
          ownerUser = inserted[0];
        }

        const token = await createPortalSession(ownerUser.id);
        setSessionCookie(req, res, token);
        res.json({
          sessionToken: token,
          user: sanitizePublicUser(ownerUser),
        });
        return;
      }

      const rows = await db
        .select()
        .from(commercialUsers)
        .where(eq(commercialUsers.email, email))
        .limit(1);

      const user = rows[0];
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      const token = await createPortalSession(user.id);
      setSessionCookie(req, res, token);

      res.json({
        sessionToken: token,
        user: sanitizePublicUser(user),
      });
    } catch (error) {
      console.error('Portal login failed:', error);
      res.status(500).json({ error: 'Could not log in right now.' });
    }
  });

  app.post('/api/portal/auth/logout', async (req: Request, res: Response) => {
    try {
      const authHeader = req.headers.authorization;
      let token = '';
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice('Bearer '.length).trim();
      } else {
        const cookies = parseCookies(req.headers.cookie);
        token = cookies[SESSION_COOKIE_NAME] || '';
      }
      if (token) {
        await db
          .delete(commercialSessions)
          .where(eq(commercialSessions.tokenHash, sha256Hex(token)));
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch (error) {
      console.error('Portal logout failed:', error);
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  app.get('/api/portal/auth/me', requirePortalAuth, (req: PortalAuthRequest, res: Response) => {
    res.json({
      sessionToken: req.portalSessionToken,
      user: sanitizePublicUser(req.portalUser!),
    });
  });

  app.post(
    '/api/portal/auth/profile',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const body = (req.body || {}) as { name?: string; phone?: string };
        const name = typeof body.name === 'string' ? validateName(body.name) : null;
        const phone = typeof body.phone === 'string' ? validatePhone(body.phone) : null;
        if (!name) {
          res.status(400).json({ error: 'Full name is required (at least 2 characters).' });
          return;
        }
        if (!phone) {
          res.status(400).json({ error: 'A valid phone number (10–15 digits) is required.' });
          return;
        }
        const updated = await db
          .update(commercialUsers)
          .set({ name, phone, updatedAt: new Date() })
          .where(eq(commercialUsers.id, req.portalUser!.id))
          .returning();
        res.json({ ok: true, user: sanitizePublicUser(updated[0]) });
      } catch (error) {
        console.error('Profile update failed:', error);
        res.status(500).json({ error: 'Could not update your profile.' });
      }
    }
  );

  // =========================================================================
  // Public Storefront Plans & Releases
  // =========================================================================
  app.get('/api/store/plans', async (_req: Request, res: Response) => {
    try {
      await ensureDefaultPlans();
      const planRows = await db
        .select({
          code: plans.code,
          name: plans.name,
          description: plans.description,
          priceInrPaise: plans.priceInrPaise,
          licenseCount: plans.licenseCount,
          trialHours: plans.trialHours,
          updateDays: plans.updateDays,
          isActive: plans.isActive,
        })
        .from(plans)
        .where(eq(plans.isActive, true));

      const releaseRows = await db
        .select({
          id: releases.id,
          edition: releases.edition,
          version: releases.version,
          sha256: releases.sha256,
          notes: releases.notes,
          publishedAt: releases.publishedAt,
        })
        .from(releases)
        .where(eq(releases.isActive, true))
        .orderBy(desc(releases.publishedAt));

      const rzp = getRazorpayConfig();
      res.json({
        plans: planRows,
        releases: releaseRows,
        razorpayConfigured: rzp.configured,
        razorpayKeyId: rzp.configured ? rzp.keyId : null,
        serverNow: new Date().toISOString(),
      });
    } catch (error) {
      console.error('Failed to load storefront plans:', error);
      res.status(500).json({ error: 'Could not load pricing plans right now.' });
    }
  });

  // =========================================================================
  // Customer Portal Overview (Licenses, Orders, Renewals, Downloads)
  // =========================================================================
  app.get(
    '/api/portal/overview',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const user = req.portalUser!;
        const now = new Date();

        const userLicenses = await db
          .select()
          .from(licenses)
          .where(eq(licenses.ownerUserId, user.id))
          .orderBy(desc(licenses.createdAt));

        // Automatically expire overdue 24h trials on read (server UTC)
        for (const lic of userLicenses) {
          if (lic.status === 'trial' && lic.expiresAt && lic.expiresAt.getTime() <= now.getTime()) {
            await db
              .update(licenses)
              .set({ status: 'expired' })
              .where(eq(licenses.id, lic.id));
            lic.status = 'expired';
          }
        }

        const userOrders = await db
          .select()
          .from(orders)
          .where(eq(orders.userId, user.id))
          .orderBy(desc(orders.createdAt));

        const activeReleases = await db
          .select({
            id: releases.id,
            edition: releases.edition,
            version: releases.version,
            sha256: releases.sha256,
            notes: releases.notes,
            publishedAt: releases.publishedAt,
          })
          .from(releases)
          .where(eq(releases.isActive, true))
          .orderBy(desc(releases.publishedAt));

        const hasTrial = userLicenses.some((l) => l.planCode === 'single_trial');
        const hasDownloadAccess = userLicenses.some((l) => {
          if (l.status === 'trial' && l.expiresAt && l.expiresAt.getTime() > now.getTime()) {
            return true;
          }
          if (l.status === 'active' && l.updatesUntil && l.updatesUntil.getTime() > now.getTime()) {
            return true;
          }
          return false;
        });

        res.json({
          user: sanitizePublicUser(user),
          serverNow: now.toISOString(),
          hasClaimedTrial: hasTrial,
          hasDownloadAccess,
          licenses: userLicenses.map((l) => ({
            id: l.id,
            licenseKey: decryptLicenseKey(l.encryptedKey),
            keyPrefix: l.keyPrefix,
            keyBatchId: l.keyBatchId,
            planCode: l.planCode,
            edition: l.edition,
            status: l.status,
            activatedAt: l.activatedAt?.toISOString() ?? null,
            expiresAt: l.expiresAt?.toISOString() ?? null,
            updatesUntil: l.updatesUntil?.toISOString() ?? null,
            machineBound: Boolean(l.machineIdHash),
            machineLabel: l.machineLabel ?? null,
            resetCount: l.resetCount,
            lastResetAt: l.lastResetAt?.toISOString() ?? null,
            lastCheckInAt: l.lastCheckInAt?.toISOString() ?? null,
            createdAt: l.createdAt.toISOString(),
          })),
          orders: userOrders.map((o) => ({
            id: o.id,
            planCode: o.planCode,
            orderType: o.orderType,
            targetLicenseId: o.targetLicenseId,
            targetBatchId: o.targetBatchId,
            razorpayOrderId: o.razorpayOrderId,
            razorpayPaymentId: o.razorpayPaymentId,
            amountPaise: o.amountPaise,
            currency: o.currency,
            status: o.status,
            paidAt: o.paidAt?.toISOString() ?? null,
            createdAt: o.createdAt.toISOString(),
          })),
          releases: activeReleases,
        });
      } catch (error) {
        console.error('Portal overview failed:', error);
        res.status(500).json({ error: 'Could not load your license portal.' });
      }
    }
  );

  // Claim 24-hour Single-User Free Trial (strictly 1 per account + optional machine ID)
  app.post(
    '/api/portal/trial',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const user = req.portalUser!;
        const body = (req.body || {}) as { machineId?: string };
        const rawMachineId = typeof body.machineId === 'string' ? body.machineId.trim() : '';
        const machineIdHash = rawMachineId ? sha256Hex(`m:${rawMachineId}`) : null;

        const outcome = await db.transaction(async (tx) => {
          const existingTrial = await tx
            .select({ id: licenses.id })
            .from(licenses)
            .where(and(eq(licenses.ownerUserId, user.id), eq(licenses.planCode, 'single_trial')))
            .limit(1);

          if (existingTrial.length > 0) {
            return {
              ok: false as const,
              status: 409,
              error: 'You have already claimed your 24-hour free trial on this account.',
            };
          }

          if (machineIdHash) {
            const existingMachine = await tx
              .select({ id: machineTrialClaims.id })
              .from(machineTrialClaims)
              .where(eq(machineTrialClaims.machineIdHash, machineIdHash))
              .limit(1);
            if (existingMachine.length > 0) {
              return {
                ok: false as const,
                status: 409,
                error: 'A 24-hour free trial has already been used on this device.',
              };
            }
            await tx.insert(machineTrialClaims).values({
              machineIdHash,
              ownerUserId: user.id,
            });
          }

          const now = new Date();
          const expiresAt = new Date(now.getTime() + 24 * 60 * 60 * 1000);
          const rawKey = generateLicenseKey('TRIAL');

          const inserted = await tx
            .insert(licenses)
            .values({
              keyHash: sha256Hex(rawKey),
              keyPrefix: rawKey.slice(0, 14),
              encryptedKey: encryptLicenseKey(rawKey),
              keyBatchId: crypto.randomUUID(),
              ownerUserId: user.id,
              planCode: 'single_trial',
              edition: 'single',
              status: 'trial',
              activatedAt: now,
              expiresAt,
              updatesUntil: expiresAt,
              machineIdHash: null,
            })
            .returning();

          return {
            ok: true as const,
            license: inserted[0],
            rawKey,
            expiresAt,
          };
        });

        if (!outcome.ok) {
          res.status(outcome.status).json({ error: outcome.error });
          return;
        }

        res.json({
          ok: true,
          licenseKey: outcome.rawKey,
          expiresAt: outcome.expiresAt.toISOString(),
          serverNow: new Date().toISOString(),
        });
      } catch (error) {
        console.error('Trial activation failed:', error);
        res.status(500).json({ error: 'Could not start your 24-hour free trial.' });
      }
    }
  );

  // Self-service machine binding reset (1 per 30 days)
  app.post(
    '/api/portal/licenses/:licenseId/reset-machine',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const user = req.portalUser!;
        const licenseId = String(req.params.licenseId || '');
        const rows = await db
          .select()
          .from(licenses)
          .where(and(eq(licenses.id, licenseId), eq(licenses.ownerUserId, user.id)))
          .limit(1);

        const lic = rows[0];
        if (!lic) {
          res.status(404).json({ error: 'License key not found.' });
          return;
        }
        if (lic.status === 'trial' || lic.status === 'expired') {
          res.status(400).json({ error: 'Machine reset is only available for active paid keys.' });
          return;
        }
        if (
          lic.lastResetAt &&
          Date.now() - lic.lastResetAt.getTime() < MACHINE_RESET_COOLDOWN_MS
        ) {
          res.status(429).json({
            error: 'This key was already reset within the last 30 days. Contact support if needed.',
          });
          return;
        }

        await db
          .update(licenses)
          .set({
            machineIdHash: null,
            machineLabel: null,
            resetCount: lic.resetCount + 1,
            lastResetAt: new Date(),
          })
          .where(eq(licenses.id, lic.id));

        res.json({ ok: true });
      } catch (error) {
        console.error('Machine reset failed:', error);
        res.status(500).json({ error: 'Could not reset machine binding.' });
      }
    }
  );

  // Create Razorpay order for purchase OR annual updates renewal (authoritative server price)
  app.post(
    '/api/payments/razorpay/order',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const rzp = getRazorpayConfig();
        if (!rzp.configured) {
          res.status(503).json({
            error:
              'Online checkout is not configured yet. Add RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in server environment variables.',
          });
          return;
        }

        const user = req.portalUser!;
        const body = (req.body || {}) as {
          planCode?: string;
          licenseId?: string;
          keyBatchId?: string;
        };
        const planCode = typeof body.planCode === 'string' ? body.planCode.trim() : '';

        const validPlans = new Set([
          'single_onetime',
          'reseller_25_pack',
          'updates_renewal_single',
          'updates_renewal_reseller',
        ]);
        if (!validPlans.has(planCode)) {
          res.status(400).json({ error: 'Select a valid license or renewal option.' });
          return;
        }

        const isRenewal =
          planCode === 'updates_renewal_single' || planCode === 'updates_renewal_reseller';
        let targetLicenseId: string | null = null;
        let targetBatchId: string | null = null;

        if (planCode === 'updates_renewal_single') {
          const rawId = typeof body.licenseId === 'string' ? body.licenseId.trim() : '';
          if (!rawId) {
            res.status(400).json({ error: 'Select which Single-User license key to renew.' });
            return;
          }
          const targetRows = await db
            .select()
            .from(licenses)
            .where(and(eq(licenses.id, rawId), eq(licenses.ownerUserId, user.id)))
            .limit(1);
          const target = targetRows[0];
          if (!target || target.planCode === 'single_trial' || target.edition !== 'single') {
            res.status(404).json({ error: 'Single-User license key not found on your account.' });
            return;
          }
          targetLicenseId = target.id;
        } else if (planCode === 'updates_renewal_reseller') {
          const rawBatch = typeof body.keyBatchId === 'string' ? body.keyBatchId.trim() : '';
          if (!rawBatch) {
            res.status(400).json({ error: 'Select which Reseller 25-key batch to renew.' });
            return;
          }
          const batchRows = await db
            .select({ id: licenses.id })
            .from(licenses)
            .where(
              and(
                eq(licenses.keyBatchId, rawBatch),
                eq(licenses.ownerUserId, user.id),
                eq(licenses.edition, 'reseller_key')
              )
            )
            .limit(1);
          if (batchRows.length === 0) {
            res.status(404).json({ error: 'Reseller key batch not found on your account.' });
            return;
          }
          targetBatchId = rawBatch;
        }

        await ensureDefaultPlans();
        const planRows = await db
          .select()
          .from(plans)
          .where(and(eq(plans.code, planCode), eq(plans.isActive, true)))
          .limit(1);
        const plan = planRows[0];
        if (!plan || plan.priceInrPaise <= 0) {
          res.status(400).json({ error: 'Selected plan is unavailable.' });
          return;
        }

        const authHeader = Buffer.from(`${rzp.keyId}:${rzp.keySecret}`).toString('base64');
        const receipt = `db_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            amount: plan.priceInrPaise,
            currency: 'INR',
            receipt,
            notes: {
              planCode: plan.code,
              orderType: isRenewal ? 'renewal' : 'purchase',
              userId: String(user.id),
              email: user.email,
              phone: user.phone,
            },
          }),
        });

        if (!rzpRes.ok) {
          const errText = await rzpRes.text();
          console.error('Razorpay order API failed:', rzpRes.status, errText);
          res.status(502).json({ error: 'Could not start Razorpay checkout. Please retry.' });
          return;
        }

        const rzpOrder = (await rzpRes.json()) as {
          id: string;
          amount: number;
          currency: string;
        };

        await db.insert(orders).values({
          userId: user.id,
          planCode: plan.code,
          orderType: isRenewal ? 'renewal' : 'purchase',
          targetLicenseId,
          targetBatchId,
          razorpayOrderId: rzpOrder.id,
          amountPaise: rzpOrder.amount,
          currency: rzpOrder.currency || 'INR',
          status: 'created',
        });

        res.json({
          keyId: rzp.keyId,
          orderId: rzpOrder.id,
          amount: rzpOrder.amount,
          currency: rzpOrder.currency || 'INR',
          planName: plan.name,
          planCode: plan.code,
          orderType: isRenewal ? 'renewal' : 'purchase',
          customerEmail: user.email,
          customerName: user.name,
          customerPhone: user.phone,
        });
      } catch (error) {
        console.error('Razorpay order creation error:', error);
        res.status(500).json({ error: 'Could not create payment order.' });
      }
    }
  );

  // Verify Razorpay Checkout callback signature & fulfill purchase or renewal immediately
  app.post(
    '/api/payments/razorpay/verify',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const rzp = getRazorpayConfig();
        if (!rzp.configured) {
          res.status(503).json({ error: 'Razorpay is not configured.' });
          return;
        }

        const body = (req.body || {}) as {
          razorpay_order_id?: string;
          razorpay_payment_id?: string;
          razorpay_signature?: string;
        };
        const orderId = String(body.razorpay_order_id || '').trim();
        const paymentId = String(body.razorpay_payment_id || '').trim();
        const signature = String(body.razorpay_signature || '').trim();

        if (!orderId || !paymentId || !signature) {
          res.status(400).json({ error: 'Missing payment verification details.' });
          return;
        }

        const expected = crypto
          .createHmac('sha256', rzp.keySecret)
          .update(`${orderId}|${paymentId}`)
          .digest('hex');

        if (!timingSafeEqualStr(signature, expected)) {
          res.status(400).json({ error: 'Invalid payment signature.' });
          return;
        }

        const user = req.portalUser!;
        const owned = await db
          .select({ id: orders.id })
          .from(orders)
          .where(and(eq(orders.razorpayOrderId, orderId), eq(orders.userId, user.id)))
          .limit(1);

        if (owned.length === 0) {
          res.status(403).json({ error: 'Order does not belong to your account.' });
          return;
        }

        const result = await fulfillPaidOrder(orderId, paymentId);
        if (!result.ok) {
          res.status(404).json({ error: result.error });
          return;
        }

        res.json({
          ok: true,
          orderType: result.orderType,
          keysCount: result.keysCount,
          alreadyPaid: result.alreadyPaid,
        });
      } catch (error) {
        console.error('Razorpay verify failed:', error);
        res.status(500).json({ error: 'Payment verification failed.' });
      }
    }
  );

  // Idempotent Razorpay Webhook (mounted with raw body parser in server.ts)
  app.post('/api/payments/razorpay/webhook', async (req: Request, res: Response) => {
    try {
      const rzp = getRazorpayConfig();
      if (!rzp.webhookSecret) {
        res.status(503).json({ error: 'Webhook secret not configured.' });
        return;
      }

      const rawBody = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));
      const signature = String(req.headers['x-razorpay-signature'] || '');
      const eventId = String(req.headers['x-razorpay-event-id'] || sha256Hex(rawBody.toString('utf8')));

      const expected = crypto
        .createHmac('sha256', rzp.webhookSecret)
        .update(rawBody)
        .digest('hex');

      if (!signature || !timingSafeEqualStr(signature, expected)) {
        res.status(400).json({ error: 'Invalid webhook signature.' });
        return;
      }

      const event = JSON.parse(rawBody.toString('utf8')) as {
        event?: string;
        payload?: {
          payment?: { entity?: { id?: string; order_id?: string } };
          order?: { entity?: { id?: string } };
        };
      };

      const inserted = await db
        .insert(webhookEvents)
        .values({
          eventId: eventId.slice(0, 128),
          eventType: (event.event || 'unknown').slice(0, 64),
        })
        .onConflictDoNothing({ target: webhookEvents.eventId })
        .returning();

      if (inserted.length === 0) {
        res.json({ ok: true, duplicate: true });
        return;
      }

      if (event.event === 'payment.captured' || event.event === 'order.paid') {
        const orderId =
          event.payload?.payment?.entity?.order_id || event.payload?.order?.entity?.id || '';
        const paymentId = event.payload?.payment?.entity?.id || 'webhook_captured';
        if (orderId) {
          await fulfillPaidOrder(orderId, paymentId);
        }
      }

      res.json({ ok: true });
    } catch (error) {
      console.error('Razorpay webhook error:', error);
      res.status(500).json({ error: 'Webhook processing error.' });
    }
  });

  // Public License Verification Endpoint (called by self-hosted Windows EXE — NO SMS/OTP data!)
  app.post('/api/license/verify', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        licenseKey?: string;
        machineId?: string;
        machineLabel?: string;
      };
      const rawKey = typeof body.licenseKey === 'string' ? normalizeLicenseKey(body.licenseKey) : '';
      const rawMachine = typeof body.machineId === 'string' ? body.machineId.trim().slice(0, 128) : '';
      const machineLabel =
        typeof body.machineLabel === 'string' ? body.machineLabel.trim().slice(0, 80) : null;

      if (!rawKey) {
        res.status(400).json({ valid: false, reason: 'missing_key' });
        return;
      }

      const keyHash = sha256Hex(rawKey);
      const rows = await db
        .select()
        .from(licenses)
        .where(eq(licenses.keyHash, keyHash))
        .limit(1);

      const lic = rows[0];
      const now = new Date();
      if (!lic) {
        res.status(404).json({ valid: false, reason: 'invalid_key', serverNow: now.toISOString() });
        return;
      }

      if (lic.status === 'suspended') {
        res.status(403).json({ valid: false, reason: 'suspended', serverNow: now.toISOString() });
        return;
      }

      // Hard UTC lock for 24-hour free trials (zero grace period past 24 hours)
      if (lic.status === 'trial' || lic.expiresAt) {
        if (lic.expiresAt && lic.expiresAt.getTime() <= now.getTime()) {
          if (lic.status !== 'expired') {
            await db.update(licenses).set({ status: 'expired' }).where(eq(licenses.id, lic.id));
          }
          res.status(403).json({
            valid: false,
            isTrial: lic.planCode === 'single_trial',
            reason: 'trial_expired',
            expiresAt: lic.expiresAt.toISOString(),
            serverNow: now.toISOString(),
          });
          return;
        }
      }

      if (lic.status === 'expired') {
        res.status(403).json({ valid: false, reason: 'expired', serverNow: now.toISOString() });
        return;
      }

      // Machine binding (locks 1 license key to 1 PC)
      if (rawMachine) {
        const incomingHash = sha256Hex(`m:${rawMachine}`);
        if (lic.machineIdHash && lic.machineIdHash !== incomingHash) {
          res.status(403).json({
            valid: false,
            reason: 'machine_mismatch',
            serverNow: now.toISOString(),
          });
          return;
        }
        if (!lic.machineIdHash) {
          await db
            .update(licenses)
            .set({
              machineIdHash: incomingHash,
              machineLabel: machineLabel || 'Windows PC',
              activatedAt: lic.activatedAt || now,
              lastCheckInAt: now,
            })
            .where(and(eq(licenses.id, lic.id), isNull(licenses.machineIdHash)));
        } else {
          await db
            .update(licenses)
            .set({ lastCheckInAt: now })
            .where(eq(licenses.id, lic.id));
        }
      } else {
        await db
          .update(licenses)
          .set({ lastCheckInAt: now })
          .where(eq(licenses.id, lic.id));
      }

      res.json({
        valid: true,
        isTrial: lic.planCode === 'single_trial',
        edition: lic.edition,
        expiresAt: lic.expiresAt?.toISOString() ?? null,
        updatesUntil: lic.updatesUntil?.toISOString() ?? null,
        updatesActive: Boolean(lic.updatesUntil && lic.updatesUntil.getTime() > now.getTime()),
        serverNow: now.toISOString(),
      });
    } catch (error) {
      console.error('License verification error:', error);
      res.status(500).json({ valid: false, reason: 'server_error' });
    }
  });

  // Issue signed 15-minute download URL (gated by active 24h trial or active updates window)
  app.post(
    '/api/portal/download-link',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const user = req.portalUser!;
        const body = (req.body || {}) as { releaseId?: number };
        const releaseId = Number(body.releaseId);
        if (!Number.isInteger(releaseId) || releaseId <= 0) {
          res.status(400).json({ error: 'Select a valid release to download.' });
          return;
        }

        const relRows = await db
          .select()
          .from(releases)
          .where(and(eq(releases.id, releaseId), eq(releases.isActive, true)))
          .limit(1);
        const rel = relRows[0];
        if (!rel || !isSafeDownloadUrl(rel.downloadUrl)) {
          res.status(404).json({ error: 'Release download is not available yet.' });
          return;
        }

        const now = new Date();
        const userLicenses = await db
          .select()
          .from(licenses)
          .where(eq(licenses.ownerUserId, user.id));

        const eligible = userLicenses.find((l) => {
          if (user.role === 'owner') return true;
          if (l.status === 'trial' && l.expiresAt && l.expiresAt.getTime() > now.getTime()) {
            return true;
          }
          if (l.status === 'active' && l.updatesUntil && l.updatesUntil.getTime() > now.getTime()) {
            return true;
          }
          return false;
        });

        if (!eligible && user.role !== 'owner') {
          res.status(403).json({
            error:
              'An active 24-hour trial or license with active updates support is required to download.',
          });
          return;
        }

        const token = createSignedDownloadToken({
          userId: user.id,
          releaseId: rel.id,
          licenseId: eligible?.id || 'owner',
        });

        res.json({
          downloadUrl: `/api/downloads/${encodeURIComponent(token)}`,
          expiresInSec: Math.round(DOWNLOAD_TOKEN_TTL_MS / 1000),
          version: rel.version,
          edition: rel.edition,
        });
      } catch (error) {
        console.error('Download link error:', error);
        res.status(500).json({ error: 'Could not generate download link.' });
      }
    }
  );

  // Consume signed download token & redirect to hosted installer binary
  app.get('/api/downloads/:token', async (req: Request, res: Response) => {
    try {
      const payload = verifySignedDownloadToken(String(req.params.token || ''));
      if (!payload) {
        res
          .status(403)
          .send(
            'This download link has expired. Generate a fresh link from your Customer Portal.'
          );
        return;
      }

      const relRows = await db
        .select()
        .from(releases)
        .where(and(eq(releases.id, payload.releaseId), eq(releases.isActive, true)))
        .limit(1);
      const rel = relRows[0];
      if (!rel || !isSafeDownloadUrl(rel.downloadUrl)) {
        res.status(404).send('Release file not found.');
        return;
      }

      await db.insert(downloadLogs).values({
        userId: payload.userId,
        releaseId: rel.id,
        licenseId: payload.licenseId === 'owner' ? null : payload.licenseId,
      });

      // Serve directly uploaded releases securely through this signed endpoint (never exposed publicly)
      if (rel.downloadUrl.startsWith(LOCAL_RELEASE_PREFIX)) {
        const localPath = resolveUploadedReleasePath(rel.downloadUrl);
        if (!localPath || !fs.existsSync(localPath)) {
          res.status(404).send('Uploaded release file is missing on server.');
          return;
        }
        const ext = path.extname(localPath).toLowerCase() || (rel.edition === 'apk' ? '.apk' : '.exe');
        const friendlyName = sanitizeDownloadFilename(
          `DialBridge-${rel.edition === 'apk' ? 'Android' : 'Windows'}-v${rel.version}${ext}`
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.download(localPath, friendlyName);
        return;
      }

      res.redirect(302, rel.downloadUrl);
    } catch (error) {
      console.error('Download redirect failed:', error);
      res.status(500).send('Could not process download.');
    }
  });

  // =========================================================================
  // Owner Commercial Admin Console
  // =========================================================================
  app.get(
    '/api/store/admin/overview',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;

        await ensureDefaultPlans();
        const [planRows, licenseRows, orderRows, releaseRows, userRows] = await Promise.all([
          db.select().from(plans).orderBy(plans.id),
          db.select().from(licenses).orderBy(desc(licenses.createdAt)).limit(200),
          db.select().from(orders).orderBy(desc(orders.createdAt)).limit(100),
          db.select().from(releases).orderBy(desc(releases.publishedAt)),
          db.select().from(commercialUsers).orderBy(desc(commercialUsers.createdAt)).limit(200),
        ]);

        const userById = new Map(userRows.map((u) => [u.id, u]));

        res.json({
          stats: {
            totalCustomers: userRows.length,
            activeTrials: licenseRows.filter((l) => l.status === 'trial').length,
            activePaidKeys: licenseRows.filter((l) => l.status === 'active').length,
            paidRevenuePaise: orderRows
              .filter((o) => o.status === 'paid')
              .reduce((sum, o) => sum + o.amountPaise, 0),
          },
          plans: planRows,
          customers: userRows.map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            phone: u.phone,
            role: u.role,
            createdAt: u.createdAt.toISOString(),
          })),
          licenses: licenseRows.map((l) => {
            const ownerUser = userById.get(l.ownerUserId);
            return {
              id: l.id,
              keyPrefix: l.keyPrefix,
              planCode: l.planCode,
              edition: l.edition,
              status: l.status,
              ownerEmail: ownerUser?.email || 'Unknown',
              ownerName: ownerUser?.name || '',
              ownerPhone: ownerUser?.phone || '',
              machineBound: Boolean(l.machineIdHash),
              expiresAt: l.expiresAt?.toISOString() ?? null,
              updatesUntil: l.updatesUntil?.toISOString() ?? null,
              lastCheckInAt: l.lastCheckInAt?.toISOString() ?? null,
              createdAt: l.createdAt.toISOString(),
            };
          }),
          orders: orderRows.map((o) => {
            const ownerUser = userById.get(o.userId);
            return {
              id: o.id,
              ownerEmail: ownerUser?.email || 'Unknown',
              ownerPhone: ownerUser?.phone || '',
              planCode: o.planCode,
              orderType: o.orderType,
              razorpayOrderId: o.razorpayOrderId,
              razorpayPaymentId: o.razorpayPaymentId,
              amountPaise: o.amountPaise,
              status: o.status,
              paidAt: o.paidAt?.toISOString() ?? null,
              createdAt: o.createdAt.toISOString(),
            };
          }),
          releases: releaseRows,
        });
      } catch (error) {
        console.error('Commercial admin overview failed:', error);
        res.status(500).json({ error: 'Could not load commercial admin data.' });
      }
    }
  );

  app.post(
    '/api/store/admin/plans/:code',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;
        const code = String(req.params.code || '');
        const b = (req.body || {}) as {
          priceInr?: number;
          updateDays?: number;
          isActive?: boolean;
        };
        const patch: Partial<typeof plans.$inferInsert> = { updatedAt: new Date() };
        if (typeof b.priceInr === 'number' && Number.isFinite(b.priceInr) && b.priceInr >= 0) {
          patch.priceInrPaise = Math.round(b.priceInr * 100);
        }
        if (typeof b.updateDays === 'number' && Number.isFinite(b.updateDays) && b.updateDays >= 0) {
          patch.updateDays = Math.round(b.updateDays);
        }
        if (typeof b.isActive === 'boolean') {
          patch.isActive = b.isActive;
        }
        const updated = await db.update(plans).set(patch).where(eq(plans.code, code)).returning();
        if (updated.length === 0) {
          res.status(404).json({ error: 'Plan not found.' });
          return;
        }
        res.json({ ok: true, plan: updated[0] });
      } catch (error) {
        console.error('Plan update failed:', error);
        res.status(500).json({ error: 'Could not update plan.' });
      }
    }
  );

  app.post(
    '/api/store/admin/licenses/:licenseId/status',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;
        const licenseId = String(req.params.licenseId || '');
        const b = (req.body || {}) as {
          status?: string;
          resetMachine?: boolean;
          extendUpdateDays?: number;
        };

        const existingRows = await db
          .select()
          .from(licenses)
          .where(eq(licenses.id, licenseId))
          .limit(1);
        const existing = existingRows[0];
        if (!existing) {
          res.status(404).json({ error: 'License not found.' });
          return;
        }

        const patch: Partial<typeof licenses.$inferInsert> = {};
        if (b.status === 'active' || b.status === 'suspended' || b.status === 'expired') {
          patch.status = b.status;
        }
        if (b.resetMachine) {
          patch.machineIdHash = null;
          patch.machineLabel = null;
        }
        if (
          typeof b.extendUpdateDays === 'number' &&
          Number.isFinite(b.extendUpdateDays) &&
          b.extendUpdateDays > 0 &&
          b.extendUpdateDays <= 3650
        ) {
          const base =
            existing.updatesUntil && existing.updatesUntil.getTime() > Date.now()
              ? existing.updatesUntil.getTime()
              : Date.now();
          patch.updatesUntil = new Date(base + Math.round(b.extendUpdateDays) * 24 * 60 * 60 * 1000);
        }
        if (Object.keys(patch).length === 0) {
          res.status(400).json({ error: 'Nothing to update.' });
          return;
        }
        await db.update(licenses).set(patch).where(eq(licenses.id, licenseId));
        res.json({ ok: true });
      } catch (error) {
        console.error('License status update failed:', error);
        res.status(500).json({ error: 'Could not update license.' });
      }
    }
  );

  app.post(
    '/api/store/admin/releases',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;
        const b = (req.body || {}) as {
          edition?: string;
          version?: string;
          downloadUrl?: string;
          sha256?: string;
          notes?: string;
        };
        const edition = b.edition === 'apk' ? 'apk' : 'windows_bundle';
        const version = typeof b.version === 'string' ? b.version.trim().slice(0, 40) : '';
        const downloadUrl =
          typeof b.downloadUrl === 'string' ? b.downloadUrl.trim().slice(0, 500) : '';

        if (!version || !downloadUrl || !isSafeDownloadUrl(downloadUrl)) {
          res.status(400).json({ error: 'Provide a valid version and HTTPS download URL.' });
          return;
        }

        const inserted = await db
          .insert(releases)
          .values({
            edition,
            version,
            downloadUrl,
            sha256: typeof b.sha256 === 'string' ? b.sha256.trim().slice(0, 128) : '',
            notes: typeof b.notes === 'string' ? b.notes.trim().slice(0, 500) : '',
            isActive: true,
          })
          .returning();

        res.json({ ok: true, release: inserted[0] });
      } catch (error) {
        console.error('Release publish failed:', error);
        res.status(500).json({ error: 'Could not publish release.' });
      }
    }
  );

  // Chunked binary file upload for Windows EXE/ZIP/MSI and Android APK (Owner only)
  app.post(
    '/api/store/admin/releases/upload-init',
    requirePortalAuth,
    (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;
        cleanupExpiredUploads();
        ensureReleasesDir();

        const b = (req.body || {}) as {
          edition?: string;
          version?: string;
          filename?: string;
          totalBytes?: number;
          notes?: string;
        };

        const edition: 'windows_bundle' | 'apk' = b.edition === 'apk' ? 'apk' : 'windows_bundle';
        const version = typeof b.version === 'string' ? b.version.trim().slice(0, 40) : '';
        const rawName = typeof b.filename === 'string' ? b.filename.trim() : '';
        const totalBytes = Number(b.totalBytes);
        const notes = typeof b.notes === 'string' ? b.notes.trim().slice(0, 500) : '';

        if (!version) {
          res.status(400).json({ error: 'Enter a version number (for example 1.0.0).' });
          return;
        }
        if (!rawName || !Number.isFinite(totalBytes) || totalBytes <= 0) {
          res.status(400).json({ error: 'Choose a non-empty installer file to upload.' });
          return;
        }
        if (totalBytes > MAX_RELEASE_UPLOAD_BYTES) {
          res.status(400).json({ error: 'File exceeds the 300 MB upload limit.' });
          return;
        }

        const safeOriginal = sanitizeDownloadFilename(rawName);
        const ext = path.extname(safeOriginal).toLowerCase();
        if (!ALLOWED_RELEASE_EXTS[edition].includes(ext)) {
          const expected = ALLOWED_RELEASE_EXTS[edition].join(', ');
          res.status(400).json({
            error: `Invalid file type (${ext || 'unknown'}). Allowed for this edition: ${expected}`,
          });
          return;
        }

        const uploadId = crypto.randomUUID();
        const storedName = `${crypto.randomUUID()}${ext}`;
        const partPath = path.resolve(RELEASES_DIR, `${uploadId}.part`);
        if (!partPath.startsWith(RELEASES_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid upload path.' });
          return;
        }

        fs.writeFileSync(partPath, Buffer.alloc(0));
        pendingUploads.set(uploadId, {
          uploadId,
          userId: owner.id,
          edition,
          version,
          notes,
          originalName: safeOriginal,
          storedName,
          partPath,
          totalBytes: Math.round(totalBytes),
          bytesReceived: 0,
          createdAt: Date.now(),
        });

        res.json({ uploadId, chunkSizeBytes: UPLOAD_CHUNK_BYTES });
      } catch (error) {
        console.error('Release upload init failed:', error);
        res.status(500).json({ error: 'Could not start file upload.' });
      }
    }
  );

  app.put(
    '/api/store/admin/releases/upload-chunk/:uploadId',
    requirePortalAuth,
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;

        const uploadId = String(req.params.uploadId || '');
        const session = pendingUploads.get(uploadId);
        if (!session || session.userId !== owner.id) {
          res.status(404).json({ error: 'Upload session expired or not found.' });
          return;
        }

        const offset = Number(req.headers['x-upload-offset']);
        const chunk = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (!Number.isInteger(offset) || offset !== session.bytesReceived) {
          res.status(409).json({
            error: 'Upload chunk out of order. Please retry the upload.',
            expectedOffset: session.bytesReceived,
          });
          return;
        }
        if (chunk.length === 0 || session.bytesReceived + chunk.length > session.totalBytes) {
          res.status(400).json({ error: 'Invalid upload chunk size.' });
          return;
        }

        fs.appendFileSync(session.partPath, chunk);
        session.bytesReceived += chunk.length;
        res.json({ ok: true, bytesReceived: session.bytesReceived });
      } catch (error) {
        console.error('Release upload chunk failed:', error);
        res.status(500).json({ error: 'Could not write uploaded chunk.' });
      }
    }
  );

  app.post(
    '/api/store/admin/releases/upload-complete/:uploadId',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;

        const uploadId = String(req.params.uploadId || '');
        const session = pendingUploads.get(uploadId);
        if (!session || session.userId !== owner.id) {
          res.status(404).json({ error: 'Upload session expired or not found.' });
          return;
        }
        if (session.bytesReceived !== session.totalBytes || !fs.existsSync(session.partPath)) {
          res.status(400).json({ error: 'Upload is incomplete. Please retry uploading the file.' });
          return;
        }

        const finalPath = path.resolve(RELEASES_DIR, session.storedName);
        if (!finalPath.startsWith(RELEASES_DIR + path.sep)) {
          res.status(400).json({ error: 'Invalid destination file path.' });
          return;
        }

        const sha256 = await computeFileSha256(session.partPath);
        fs.renameSync(session.partPath, finalPath);
        pendingUploads.delete(uploadId);

        const inserted = await db
          .insert(releases)
          .values({
            edition: session.edition,
            version: session.version,
            downloadUrl: `${LOCAL_RELEASE_PREFIX}${session.storedName}`,
            sha256,
            notes: session.notes || `Uploaded file: ${session.originalName}`,
            isActive: true,
          })
          .returning();

        res.json({ ok: true, release: inserted[0], fileName: session.originalName, sha256 });
      } catch (error) {
        console.error('Release upload finalize failed:', error);
        res.status(500).json({ error: 'Could not finalize uploaded release.' });
      }
    }
  );

  app.delete(
    '/api/store/admin/releases/:id',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;
        const id = Number(req.params.id);
        const existing = await db
          .select()
          .from(releases)
          .where(eq(releases.id, id))
          .limit(1);
        await db.delete(releases).where(eq(releases.id, id));
        const downloadUrl = existing[0]?.downloadUrl || '';
        if (downloadUrl.startsWith(LOCAL_RELEASE_PREFIX)) {
          const localPath = resolveUploadedReleasePath(downloadUrl);
          if (localPath && fs.existsSync(localPath)) {
            try {
              fs.unlinkSync(localPath);
            } catch {
              // Ignore unlink failure
            }
          }
        }
        res.json({ ok: true });
      } catch (error) {
        console.error('Release delete failed:', error);
        res.status(500).json({ error: 'Could not delete release.' });
      }
    }
  );

  // Download standalone PostgreSQL schema.sql file for owner VPS use
  app.get(
    '/api/store/admin/schema.sql',
    requirePortalAuth,
    async (req: PortalAuthRequest, res: Response) => {
      try {
        const owner = requireOwner(req, res);
        if (!owner) return;
        if (!fs.existsSync(SCHEMA_SQL_PATH)) {
          res.status(404).json({ error: 'schema.sql file not found.' });
          return;
        }
        res.setHeader('Content-Type', 'application/sql; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="dialbridge-schema.sql"');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.sendFile(SCHEMA_SQL_PATH);
      } catch (error) {
        console.error('Schema download failed:', error);
        res.status(500).json({ error: 'Could not download schema file.' });
      }
    }
  );

  // Read-only Windows Sound endpoint lookup so local DialBridge.exe can list CABLE Input/Output before mic permission
  app.get('/api/audio/system-devices', (_req: Request, res: Response) => {
    const platform = process.platform;
    if (platform !== 'win32') {
      res.json({ isWindows: false, platform, inputs: [], outputs: [], endpoints: [] });
      return;
    }

    const psScript = [
      '$ErrorActionPreference = "Stop"',
      '$devices = Get-PnpDevice -Class AudioEndpoint -Status OK | Select-Object FriendlyName, InstanceId',
      '$devices | ConvertTo-Json -Compress',
    ].join('; ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { timeout: 4000, maxBuffer: 512 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout.trim()) {
          res.json({ isWindows: true, platform, inputs: [], outputs: [], endpoints: [] });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as
            | { FriendlyName?: string; InstanceId?: string }
            | Array<{ FriendlyName?: string; InstanceId?: string }>;
          const rows = Array.isArray(parsed) ? parsed : [parsed];
          const inputs: string[] = [];
          const outputs: string[] = [];
          const endpoints: string[] = [];

          for (const row of rows) {
            const name = typeof row?.FriendlyName === 'string' ? row.FriendlyName.trim() : '';
            const id = typeof row?.InstanceId === 'string' ? row.InstanceId.toLowerCase() : '';
            if (!name) continue;
            if (!endpoints.includes(name)) endpoints.push(name);
            // Windows MMDEVAPI convention: {0.0.1.00000000} = capture (input), {0.0.0.00000000} = render (output)
            if (id.includes('{0.0.1.00000000}')) {
              if (!inputs.includes(name)) inputs.push(name);
            } else if (id.includes('{0.0.0.00000000}')) {
              if (!outputs.includes(name)) outputs.push(name);
            }
          }

          res.json({ isWindows: true, platform, inputs, outputs, endpoints });
        } catch {
          res.json({ isWindows: true, platform, inputs: [], outputs: [], endpoints: [] });
        }
      }
    );
  });
}
