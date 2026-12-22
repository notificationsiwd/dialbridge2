import {
  boolean,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

export const commercialUsers = pgTable('commercial_users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // 'local:<uuid>' for email/password accounts
  email: text('email').notNull().unique(),
  name: text('name').notNull().default(''),
  phone: text('phone').notNull().default(''),
  passwordHash: text('password_hash'),
  role: text('role').notNull().default('customer'), // 'owner' | 'customer'
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const commercialSessions = pgTable('commercial_sessions', {
  id: serial('id').primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  userId: integer('user_id')
    .references(() => commercialUsers.id, { onDelete: 'cascade' })
    .notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const plans = pgTable('plans', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(), // 'single_trial' | 'single_onetime' | 'reseller_25_pack' | 'updates_renewal_single' | 'updates_renewal_reseller'
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceInrPaise: integer('price_inr_paise').notNull(), // 0 | 499900 | 1499900 | 149900 | 399900
  licenseCount: integer('license_count').notNull().default(1), // 1 | 1 | 25 | 0 | 0
  trialHours: integer('trial_hours'), // 24 for trial, null for paid
  updateDays: integer('update_days').notNull().default(365), // 0 for trial, 365 for paid/renewal
  isActive: boolean('is_active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: integer('user_id')
    .references(() => commercialUsers.id, { onDelete: 'cascade' })
    .notNull(),
  planCode: text('plan_code').notNull(),
  orderType: text('order_type').notNull().default('purchase'), // 'purchase' | 'renewal'
  targetLicenseId: uuid('target_license_id'),
  targetBatchId: text('target_batch_id'),
  razorpayOrderId: text('razorpay_order_id').notNull().unique(),
  razorpayPaymentId: text('razorpay_payment_id'),
  amountPaise: integer('amount_paise').notNull(),
  currency: text('currency').notNull().default('INR'),
  status: text('status').notNull().default('created'), // 'created' | 'paid' | 'failed'
  keyBatchId: text('key_batch_id'),
  paidAt: timestamp('paid_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const licenses = pgTable('licenses', {
  id: uuid('id').defaultRandom().primaryKey(),
  keyHash: text('key_hash').notNull().unique(), // SHA-256 hex for constant-time verification
  keyPrefix: text('key_prefix').notNull(), // e.g. 'DB-TRIAL-XXXX' or 'DB-PRO-XXXX'
  encryptedKey: text('encrypted_key').notNull(), // AES-256-GCM encrypted key for owner portal reveal
  keyBatchId: text('key_batch_id').notNull(), // Groups reseller's 25 keys together
  ownerUserId: integer('owner_user_id')
    .references(() => commercialUsers.id, { onDelete: 'cascade' })
    .notNull(),
  orderId: uuid('order_id').references(() => orders.id, { onDelete: 'set null' }),
  planCode: text('plan_code').notNull(),
  edition: text('edition').notNull(), // 'single' | 'reseller_key'
  status: text('status').notNull().default('active'), // 'trial' | 'active' | 'expired' | 'suspended'
  activatedAt: timestamp('activated_at', { withTimezone: true }),
  expiresAt: timestamp('expires_at', { withTimezone: true }), // Set ONLY for 24h trial; null for perpetual paid
  updatesUntil: timestamp('updates_until', { withTimezone: true }), // paid_at + 365 days
  machineIdHash: text('machine_id_hash'),
  machineLabel: text('machine_label'),
  resetCount: integer('reset_count').notNull().default(0),
  lastResetAt: timestamp('last_reset_at', { withTimezone: true }),
  lastCheckInAt: timestamp('last_check_in_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const machineTrialClaims = pgTable('machine_trial_claims', {
  id: serial('id').primaryKey(),
  machineIdHash: text('machine_id_hash').notNull().unique(),
  ownerUserId: integer('owner_user_id')
    .references(() => commercialUsers.id, { onDelete: 'cascade' })
    .notNull(),
  claimedAt: timestamp('claimed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const webhookEvents = pgTable('webhook_events', {
  id: serial('id').primaryKey(),
  eventId: text('event_id').notNull().unique(),
  eventType: text('event_type').notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const releases = pgTable('releases', {
  id: serial('id').primaryKey(),
  edition: text('edition').notNull(), // 'windows_bundle' | 'apk'
  version: text('version').notNull(),
  downloadUrl: text('download_url').notNull(),
  sha256: text('sha256').notNull().default(''),
  notes: text('notes').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  publishedAt: timestamp('published_at', { withTimezone: true }).defaultNow().notNull(),
});

export const downloadLogs = pgTable('download_logs', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => commercialUsers.id, { onDelete: 'cascade' })
    .notNull(),
  licenseId: uuid('license_id').references(() => licenses.id, { onDelete: 'set null' }),
  releaseId: integer('release_id')
    .references(() => releases.id, { onDelete: 'cascade' })
    .notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
