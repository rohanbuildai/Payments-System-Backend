
-- Up Migration

CREATE TABLE payment_attempts (
    id UUID PRIMARY KEY,

    payment_id UUID NOT NULL,

    attempt_number INTEGER NOT NULL,

    provider_name VARCHAR(50) NOT NULL,
    provider_payment_id VARCHAR(150),

    provider_idempotency_key VARCHAR(150) NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'PENDING',

    failure_code VARCHAR(100),
    failure_message TEXT,

    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT payment_attempts_payment_fk
        FOREIGN KEY (payment_id)
        REFERENCES payments(id)
        ON DELETE RESTRICT,

    CONSTRAINT payment_attempts_number_positive
        CHECK (attempt_number > 0),

    CONSTRAINT payment_attempts_status_valid
        CHECK (
            status IN (
                'PENDING',
                'PROCESSING',
                'SUCCEEDED',
                'FAILED',
                'UNKNOWN'
            )
        ),

    CONSTRAINT payment_attempts_completion_time_valid
        CHECK (
            completed_at IS NULL
            OR status IN ('SUCCEEDED', 'FAILED')
        ),

    CONSTRAINT payment_attempts_unique_number
        UNIQUE (payment_id, attempt_number),

    CONSTRAINT payment_attempts_provider_reference_unique
        UNIQUE (provider_name, provider_payment_id),

    CONSTRAINT payment_attempts_provider_idempotency_unique
        UNIQUE (provider_name, provider_idempotency_key)
);

CREATE INDEX payment_attempts_payment_created_idx
ON payment_attempts (payment_id, created_at);


-- Down Migration

DROP TABLE payment_attempts;
