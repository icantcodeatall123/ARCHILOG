-- Prominent architecture (D-151): a work the user marks as one of the famous ones (Fallingwater,
-- the Flatiron Building). Set by hand only; `is:prominent` finds their images, and the title
-- image of a prominent work wears a medal.
ALTER TABLE projects ADD COLUMN prominent INTEGER NOT NULL DEFAULT 0;
