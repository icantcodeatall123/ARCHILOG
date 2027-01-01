-- A root with picks tracks only the listed files (photos dropped in one at a time), not the
-- whole folder. NULL means the whole folder. JSON array of file names relative to the root.
ALTER TABLE roots ADD COLUMN picks TEXT;
