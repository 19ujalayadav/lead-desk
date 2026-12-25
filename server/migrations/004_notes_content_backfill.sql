-- Migration 003 added `content` but copied `body` only when content was already set,
-- so every existing note kept a NULL content value. Restore the text.
UPDATE notes SET content = body WHERE content IS NULL;
