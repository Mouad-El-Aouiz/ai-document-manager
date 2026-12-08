-- ────────────────────────────────────────────────────────────────
-- 1. Enum MessageRole
-- ────────────────────────────────────────────────────────────────
CREATE TYPE "MessageRole" AS ENUM ('USER', 'ASSISTANT', 'SYSTEM');

-- ────────────────────────────────────────────────────────────────
-- 2. Table Conversation
-- ────────────────────────────────────────────────────────────────
CREATE TABLE "Conversation" (
  "id"             TEXT         NOT NULL,
  "organizationId" TEXT         NOT NULL,
  "userId"         TEXT         NOT NULL,
  "title"          TEXT         NOT NULL,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL,
  "deletedAt"      TIMESTAMP(3),
  CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Conversation_organizationId_userId_idx"
  ON "Conversation"("organizationId", "userId");
CREATE INDEX "Conversation_organizationId_createdAt_idx"
  ON "Conversation"("organizationId", "createdAt");

ALTER TABLE "Conversation"
  ADD CONSTRAINT "Conversation_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Conversation"
  ADD CONSTRAINT "Conversation_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- ────────────────────────────────────────────────────────────────
-- 3. Table Message
-- ────────────────────────────────────────────────────────────────
CREATE TABLE "Message" (
  "id"             TEXT          NOT NULL,
  "conversationId" TEXT          NOT NULL,
  "organizationId" TEXT          NOT NULL,
  "role"           "MessageRole" NOT NULL,
  "content"        TEXT          NOT NULL,
  "citations"      JSONB,
  "createdAt"      TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Message_conversationId_createdAt_idx"
  ON "Message"("conversationId", "createdAt");
CREATE INDEX "Message_organizationId_idx"
  ON "Message"("organizationId");

ALTER TABLE "Message"
  ADD CONSTRAINT "Message_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Message"
  ADD CONSTRAINT "Message_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;