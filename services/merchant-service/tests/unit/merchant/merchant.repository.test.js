
const test = require("node:test");
const assert = require("node:assert/strict");

const { pool } = require("../../../src/database/connection");
const {
    findMerchantForLogin,
} = require("../../../src/features/merchants/merchant.repository");

// Mock pool.query without connecting to PostgreSQL
const withPoolQueryStub = async (stub, callback) => {
    const originalQuery = pool.query;

    pool.query = stub;

    try {
        return await callback();
    } finally {
        pool.query = originalQuery;
    }
};

const merchantEmail = "merchant@example.com";

const mockMerchant = {
    id: "d5a7b4c2-1234-4567-8901-123456789abc",
    business_name: "Test Business",
    contact_name: "John Doe",
    email: merchantEmail,
    phone: "+919876543210",
    business_type: "PRIVATE_LIMITED",
    status: "PENDING",
    created_at: new Date(),
    password_hash: "$argon2id$v=19$m=65536,t=3,p=1$mockhash",
    password_changed_at: new Date(),
};

// 1. Existing merchant with credentials
test("finds merchant with credentials using INNER JOIN", async () => {
    await withPoolQueryStub(
        async (query, values) => {
            assert.equal(values[0], merchantEmail);

            const normalizedQuery = query.replace(/\s+/g, " ");

            assert.match(
                normalizedQuery,
                /INNER JOIN merchant_credentials/i
            );

            assert.match(
                normalizedQuery,
                /m\.id\s*=\s*mc\.merchant_id/i
            );

            assert.match(
                normalizedQuery,
                /WHERE m\.email = \$1/i
            );

            return {
                rows: [mockMerchant],
            };
        },
        async () => {
            const result = await findMerchantForLogin(merchantEmail);

            assert.deepEqual(result, mockMerchant);
            assert.equal(result.id, mockMerchant.id);
            assert.equal(result.password_hash, mockMerchant.password_hash);
        }
    );
});

// 2. Merchant does not exist
test("returns null when merchant does not exist", async () => {
    await withPoolQueryStub(
        async () => ({
            rows: [],
        }),
        async () => {
            const result = await findMerchantForLogin(
                "unknown@example.com"
            );

            assert.equal(result, null);
        }
    );
});

// 3. Merchant exists but credentials are missing
test("returns null when merchant has no credentials record", async () => {
    await withPoolQueryStub(
        async () => ({
            rows: [],
        }),
        async () => {
            const result = await findMerchantForLogin(merchantEmail);

            assert.equal(result, null);
        }
    );
});

// 4. Database errors must propagate
test("propagates database errors unchanged", async () => {
    const databaseError = new Error("Database connection failed");

    await withPoolQueryStub(
        async () => {
            throw databaseError;
        },
        async () => {
            await assert.rejects(
                findMerchantForLogin(merchantEmail),
                (error) => {
                    assert.equal(error, databaseError);
                    return true;
                }
            );
        }
    );
});

// 5. SQL injection safety
test("treats SQL injection input as parameter data", async () => {
    const maliciousEmail = "' OR 1=1 --";

    await withPoolQueryStub(
        async (query, values) => {
            assert.deepEqual(values, [maliciousEmail]);

            // User input must not be interpolated into SQL.
            assert.equal(query.includes(maliciousEmail), false);

            assert.match(query, /WHERE m\.email = \$1/i);

            return {
                rows: [],
            };
        },
        async () => {
            const result = await findMerchantForLogin(maliciousEmail);

            assert.equal(result, null);
        }
    );
});
