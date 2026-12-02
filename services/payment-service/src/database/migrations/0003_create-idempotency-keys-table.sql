
-- Up Migration

CREATE TABLE idempotency_keys (
    id UUID PRIMARY KEY,

    merchant_id UUID NOT NULL,

    idempotency_key VARCHAR(255) NOT NULL,

    request_hash VARCHAR(64) NOT NULL,

    payment_id UUID NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    expires_at TIMESTAMPTZ NOT NULL,

    CONSTRAINT idempotency_keys_payment_fk
        FOREIGN KEY (payment_id)
        REFERENCES payments(id)
        ON DELETE RESTRICT,

    CONSTRAINT idempotency_key_unique_per_merchant
        UNIQUE (merchant_id, idempotency_key),

    CONSTRAINT idempotency_expiry_after_creation
        CHECK (expires_at > created_at)
);

CREATE INDEX idempotency_keys_expires_idx
ON idempotency_keys (expires_at);


-- Down Migration

DROP TABLE idempotency_keys;
