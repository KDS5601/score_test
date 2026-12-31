ALTER TABLE matches ADD COLUMN sheet TEXT;
--> statement-breakpoint
CREATE INDEX by_round ON matches(store,started);
