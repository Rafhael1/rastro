CREATE TABLE reports (
    id TEXT PRIMARY KEY NOT NULL,
    kind TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    created_on TEXT NOT NULL,
    data TEXT NOT NULL CHECK (json_valid(data))
) STRICT;
