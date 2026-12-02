CREATE TABLE days (
    date TEXT PRIMARY KEY NOT NULL,
    notes TEXT NOT NULL
) STRICT;

CREATE TABLE tasks (
    id TEXT PRIMARY KEY NOT NULL,
    day TEXT NOT NULL REFERENCES days(date) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    data TEXT NOT NULL CHECK (json_valid(data)),
    UNIQUE (day, position)
) STRICT;

CREATE TABLE closing_items (
    day TEXT NOT NULL REFERENCES days(date) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('decision', 'task', 'blocker')),
    text TEXT NOT NULL,
    PRIMARY KEY (day, position)
) STRICT;
