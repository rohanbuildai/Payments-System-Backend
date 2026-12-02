
-- Up Migration

CREATE TABLE payments (
    id UUID PRIMARY KEY,
    merchant_id UUID NOT NULL,

    amount BIGINT NOT NULL,
    currency VARCHAR(3) NOT NULL DEFAULT 'INR',

    status VARCHAR(20) NOT NULL DEFAULT 'CREATED',

    merchant_reference VARCHAR(100),
    description TEXT,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    succeeded_at TIMESTAMPTZ,
    failed_at TIMESTAMPTZ,

    CONSTRAINT payments_amount_positive
        CHECK (amount > 0),

    CONSTRAINT payments_currency_valid
        CHECK (currency = 'INR'),

    CONSTRAINT payments_status_valid
        CHECK (
            status IN (
                'CREATED',
                'PROCESSING',
                'SUCCEEDED',
                'FAILED'
            )
        ),

    CONSTRAINT payments_metadata_object
        CHECK (jsonb_typeof(metadata) = 'object')
);

CREATE INDEX payments_merchant_created_idx
ON payments (merchant_id, created_at DESC);

CREATE INDEX payments_status_created_idx
ON payments (status, created_at);


-- Down Migration

DROP TABLE payments;
