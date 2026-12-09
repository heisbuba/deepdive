-- Better Auth tables: user, session, account, verification, rateLimit.

CREATE TABLE "user" (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  email          TEXT NOT NULL UNIQUE,
  emailVerified  INTEGER NOT NULL DEFAULT 0,
  image          TEXT,
  createdAt      DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt      DATE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE session (
  id         TEXT PRIMARY KEY,
  userId     TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  token      TEXT NOT NULL UNIQUE,
  expiresAt  DATE NOT NULL,
  ipAddress  TEXT,
  userAgent  TEXT,
  createdAt  DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt  DATE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE account (
  id                     TEXT PRIMARY KEY,
  userId                 TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  accountId              TEXT NOT NULL,
  providerId             TEXT NOT NULL,
  accessToken            TEXT,
  refreshToken           TEXT,
  idToken                TEXT,
  accessTokenExpiresAt   DATE,
  refreshTokenExpiresAt  DATE,
  scope                  TEXT,
  password               TEXT,
  createdAt              DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt              DATE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE verification (
  id          TEXT PRIMARY KEY,
  identifier  TEXT NOT NULL,
  value       TEXT NOT NULL,
  expiresAt   DATE NOT NULL,
  createdAt   DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt   DATE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE rateLimit (
  id           TEXT PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE,
  count        INTEGER NOT NULL,
  lastRequest  INTEGER NOT NULL
);

CREATE INDEX idx_session_user ON session (userId);
CREATE INDEX idx_account_user ON account (userId);
CREATE INDEX idx_verification_identifier ON verification (identifier);
