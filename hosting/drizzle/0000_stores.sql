CREATE TABLE stores (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, lanes INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
  settings TEXT NOT NULL, library TEXT NOT NULL, settingsRev INTEGER DEFAULT 0, gamesRev INTEGER DEFAULT 1,
  slidesRev INTEGER DEFAULT 0, recordsRev INTEGER DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE accounts (
  store TEXT, name TEXT, role TEXT NOT NULL, password TEXT NOT NULL, PRIMARY KEY(store,name)
);
--> statement-breakpoint
CREATE TABLE sessions (
  id TEXT PRIMARY KEY, digest TEXT NOT NULL, store TEXT, name TEXT, lane INTEGER, expires INTEGER,
  FOREIGN KEY(store,name) REFERENCES accounts(store,name) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX sessions_expiry ON sessions(expires);
--> statement-breakpoint
CREATE TABLE attempts (source TEXT PRIMARY KEY, start INTEGER, count INTEGER);
--> statement-breakpoint
CREATE TABLE ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT, store TEXT REFERENCES stores(id), name TEXT, mime TEXT, file TEXT, position INTEGER
);
--> statement-breakpoint
CREATE TABLE matches (
  store TEXT, lane INTEGER, started INTEGER, updated INTEGER, mode TEXT, title TEXT, elapsed INTEGER,
  score TEXT, maximum INTEGER, done INTEGER, PRIMARY KEY(store,lane,started)
);
--> statement-breakpoint
CREATE INDEX recent ON matches(store,updated);
--> statement-breakpoint
CREATE TABLE stations (
  store TEXT, lane INTEGER, sid TEXT REFERENCES sessions(id) ON DELETE CASCADE, connection TEXT,
  seen INTEGER, state TEXT, version INTEGER DEFAULT 0, revision INTEGER DEFAULT 0,
  pending TEXT, result TEXT, deadline INTEGER DEFAULT 0, command TEXT,
  PRIMARY KEY(store,lane)
);
--> statement-breakpoint
CREATE TABLE calls (
  store TEXT, lane INTEGER, connection TEXT, viewer TEXT, owner TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  seen INTEGER, offer TEXT DEFAULT '[]', answer TEXT DEFAULT '[]', PRIMARY KEY(store,lane), UNIQUE(store,viewer)
);
