
-- Up Migration

CREATE TABLE outbox_events (
    id UUID PRIMARY KEY,

    aggregate_id UUID NOT NULL,

    event_type VARCHAR(100) NOT NULL,

    event_version INTEGER NOT NULL DEFAULT 1,

    payload JSONB NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    published_at TIMESTAMPTZ,

    retry_count INTEGER NOT NULL DEFAULT 0,

    last_error TEXT,

    next_retry_at TIMESTAMPTZ,

    locked_at TIMESTAMPTZ,

    locked_by VARCHAR(100),

    CONSTRAINT outbox_events_payment_fk
        FOREIGN KEY (aggregate_id)
        REFERENCES payments(id)
        ON DELETE RESTRICT,

    CONSTRAINT outbox_event_version_positive
        CHECK (event_version > 0),

    CONSTRAINT outbox_retry_count_nonnegative
        CHECK (retry_count >= 0),

    CONSTRAINT outbox_payload_object
        CHECK (jsonb_typeof(payload) = 'object'),

    CONSTRAINT outbox_lock_fields_consistent
        CHECK (
            (locked_at IS NULL AND locked_by IS NULL)
            OR
            (locked_at IS NOT NULL AND locked_by IS NOT NULL)
        )
);

CREATE INDEX outbox_events_created_idx
ON outbox_events (created_at);

CREATE INDEX outbox_events_unpublished_idx
ON outbox_events (next_retry_at, created_at)
WHERE published_at IS NULL;


-- Down Migration

DROP TABLE outbox_events;
