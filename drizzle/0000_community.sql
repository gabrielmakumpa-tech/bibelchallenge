CREATE TABLE users (id TEXT PRIMARY KEY, auth_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 40), created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE TABLE progress (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, chapter INTEGER NOT NULL CHECK(chapter BETWEEN 1 AND 24), read_at TEXT NOT NULL, read_date TEXT NOT NULL, PRIMARY KEY(user_id, chapter));
--> statement-breakpoint
CREATE TABLE likes (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, chapter INTEGER NOT NULL CHECK(chapter BETWEEN 1 AND 24), verse TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id, chapter, verse));
--> statement-breakpoint
CREATE TABLE comments (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, chapter INTEGER NOT NULL CHECK(chapter BETWEEN 1 AND 24), verse TEXT NOT NULL, body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000), created_at TEXT NOT NULL);
--> statement-breakpoint
CREATE INDEX comments_chapter_verse ON comments(chapter, verse, created_at);
--> statement-breakpoint
CREATE INDEX likes_chapter_verse ON likes(chapter, verse);
