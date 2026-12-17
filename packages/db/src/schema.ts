import {
  pgTable,
  jsonb,
  uuid,
  text,
  integer,
  bigint,
  boolean,
  primaryKey,
  uniqueIndex,
  doublePrecision,
} from 'drizzle-orm/pg-core';
export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  avatarId: text('avatar_id').notNull().default('fox'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  isMatchAlias: boolean('is_match_alias').notNull().default(false),
});
export const matches = pgTable('matches', {
  id: uuid('id').primaryKey(),
  hostId: uuid('host_id')
    .notNull()
    .references(() => profiles.id),
  guestId: uuid('guest_id').references(() => profiles.id),
  mode: text('mode').notNull(),
  gameId: text('game_id').notNull(),
  rulesVersion: integer('rules_version').notNull(),
  inviteToken: text('invite_token').unique(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});
export const rounds = pgTable(
  'rounds',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id),
    number: integer('number').notNull(),
    seed: text('seed').notNull(),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.number] })],
);
export const attempts = pgTable(
  'attempts',
  {
    matchId: uuid('match_id')
      .notNull()
      .references(() => matches.id),
    round: integer('round').notNull(),
    playerId: uuid('player_id')
      .notNull()
      .references(() => profiles.id),
    startedAt: bigint('started_at', { mode: 'number' }).notNull(),
    displayUntil: bigint('display_until', { mode: 'number' }).notNull(),
    deadline: bigint('deadline', { mode: 'number' }),
    submittedAt: bigint('submitted_at', { mode: 'number' }),
    submissionId: uuid('submission_id'),
    answer: integer('answer'),
    score: integer('score'),
    correct: boolean('correct'),
    timedOut: boolean('timed_out'),
  },
  (t) => [
    primaryKey({ columns: [t.matchId, t.round, t.playerId] }),
    uniqueIndex('attempt_submission_id').on(t.playerId, t.submissionId),
  ],
);

// Versioned private aggregates are locked transactionally by LiveService.
export const liveRooms = pgTable('live_rooms', {
  id: uuid('id').primaryKey(),
  code: text('code').notNull().unique(),
  state: jsonb('state').notNull(),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  nextWakeAt: bigint('next_wake_at', { mode: 'number' }).default(0),
});

// One row per completed Solo run (migration 0016); bests and Solo history read it.
export const soloRuns = pgTable('solo_runs', {
  roomId: uuid('room_id').primaryKey().references(() => liveRooms.id, { onDelete: 'cascade' }),
  guestId: uuid('guest_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  code: text('code').notNull(),
  format: text('format').notNull(),
  experienceVersion: integer('experience_version'),
  roundCount: integer('round_count'),
  score: integer('score'),
  level: integer('level'),
  correct: integer('correct'),
  incorrect: integer('incorrect'),
  averageMs: doublePrecision('average_ms'),
  fastestMs: integer('fastest_ms'),
  completedAt: bigint('completed_at', { mode: 'number' }).notNull(),
});

export const guestDeletions = pgTable('guest_deletions', {
  guestDigest: text('guest_digest').primaryKey(),
  receiptDigest: text('receipt_digest').unique(),
  pendingUserId: uuid('pending_user_id'),
  requestedAt: bigint('requested_at', { mode: 'number' }).notNull(),
  nextAttemptAt: bigint('next_attempt_at', { mode: 'number' }).notNull(),
  completedAt: bigint('completed_at', { mode: 'number' }),
});

export const playerBlocks = pgTable('player_blocks', {
  blockerId: uuid('blocker_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  blockedId: uuid('blocked_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
}, (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] })]);

export const playerReports = pgTable('player_reports', {
  id: uuid('id').primaryKey(),
  reporterId: uuid('reporter_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  targetId: uuid('target_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  contextId: uuid('context_id').notNull(),
  contextKind: text('context_kind').notNull(),
  category: text('category').notNull(),
  evidenceName: text('evidence_name'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  decision: text('decision'),
});

export const guestRestrictions = pgTable('guest_restrictions', {
  guestId: uuid('guest_id').primaryKey().references(() => profiles.id, { onDelete: 'cascade' }),
});

export const moderationActions = pgTable('moderation_actions', {
  id: uuid('id').primaryKey(),
  targetId: uuid('target_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  reportId: uuid('report_id').references(() => playerReports.id, { onDelete: 'set null' }),
  operatorLabel: text('operator_label').notNull(),
  action: text('action').notNull(),
  reason: text('reason').notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
});

export const guestEnrollments = pgTable('guest_enrollments', {
  proofDigest: text('proof_digest').primaryKey(),
  guestId: uuid('guest_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  sessionCiphertext: text('session_ciphertext').notNull(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
});

export const allocationRetries = pgTable('allocation_retries', {
  guestId: uuid('guest_id').notNull().references(() => profiles.id, { onDelete: 'cascade' }),
  requestKey: uuid('request_key').notNull(),
  fingerprint: text('fingerprint').notNull(),
  resource: text('resource').notNull(),
  expiresAt: bigint('expires_at', { mode: 'number' }).notNull(),
}, (t) => [primaryKey({ columns: [t.guestId, t.requestKey] })]);
