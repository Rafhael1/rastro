CREATE TABLE openai_profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    model TEXT NOT NULL,
    api_key TEXT
);
