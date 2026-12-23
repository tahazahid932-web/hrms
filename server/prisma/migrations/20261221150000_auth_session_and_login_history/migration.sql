-- CreateEnum
CREATE TYPE "LoginFailureReason" AS ENUM ('INVALID_CREDENTIALS', 'LOCKED', 'INACTIVE', 'MFA_FAILED', 'IP_BLOCKED');

-- CreateTable
CREATE TABLE "auth_session" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "ip_address" INET,
    "user_agent" VARCHAR(300),
    "issued_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "revoked_at" TIMESTAMPTZ(6),
    "revoke_reason" VARCHAR(120),

    CONSTRAINT "auth_session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_login_history" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "email_attempted" VARCHAR(160) NOT NULL,
    "success" BOOLEAN NOT NULL,
    "failure_reason" "LoginFailureReason",
    "ip_address" INET,
    "user_agent" VARCHAR(300),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "auth_login_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "auth_session_token_hash_key" ON "auth_session"("token_hash");

-- CreateIndex
CREATE INDEX "auth_session_user_id_expires_at_idx" ON "auth_session"("user_id", "expires_at");

-- CreateIndex
CREATE INDEX "auth_login_history_user_id_occurred_at_idx" ON "auth_login_history"("user_id", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "auth_login_history_email_attempted_occurred_at_idx" ON "auth_login_history"("email_attempted", "occurred_at" DESC);

-- CreateIndex
CREATE INDEX "auth_login_history_ip_address_idx" ON "auth_login_history"("ip_address");

-- AddForeignKey
ALTER TABLE "auth_session" ADD CONSTRAINT "auth_session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "auth_login_history" ADD CONSTRAINT "auth_login_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ===========================================================================
-- Indexes that Prisma cannot express in the schema.
-- Source of truth: docs/database/DATABASE_SCHEMA_DESIGN.md (auth_session).
-- ===========================================================================

-- auth_session: the session service only ever scans live rows, so the expiry index is
-- partial. A full index on expires_at is deliberately absent from the schema: it would
-- duplicate this one and would be larger for no benefit.
CREATE INDEX "ix_auth_session_live_expires_at"
  ON "auth_session" ("expires_at")
  WHERE "revoked_at" IS NULL;
