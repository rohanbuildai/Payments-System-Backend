
const {
    test,
    describe,
    beforeEach
} = require("node:test");

const assert = require("node:assert/strict");

const {
    createSession
} = require("../../../src/features/sessions/session.repository");

describe("Session Repository", () => {
    let mockClient;

    const sessionData = {
        merchant_id: "11111111-1111-4111-8111-111111111111",
        absolute_expires_at: new Date("2026-12-29T10:00:00.000Z"),
        ip_address: "127.0.0.1",
        user_agent: "PostmanRuntime/7.0"
    };

    const mockSession = {
        id: "22222222-2222-4222-8222-222222222222",
        ...sessionData,
        created_at: new Date(),
        last_seen_at: new Date(),
        revoked_at: null
    };

    beforeEach(() => {
        mockClient = {
            query: async () => ({
                rows: [mockSession]
            })
        };
    });

    test("should insert a session and return the created session", async () => {
        const result = await createSession(sessionData, mockClient);

        assert.deepEqual(result, mockSession);
    });

    test("should execute an INSERT query", async () => {
        let executedQuery;

        mockClient.query = async (query) => {
            executedQuery = query;
            return { rows: [mockSession] };
        };

        await createSession(sessionData, mockClient);

        assert.match(executedQuery, /INSERT INTO merchant_sessions/i);
        assert.match(executedQuery, /RETURNING/i);
    });

    test("should pass session values in the correct order", async () => {
        let executedValues;

        mockClient.query = async (query, values) => {
            executedValues = values;
            return { rows: [mockSession] };
        };

        await createSession(sessionData, mockClient);

        assert.deepEqual(executedValues, [
            sessionData.merchant_id,
            sessionData.absolute_expires_at,
            sessionData.ip_address,
            sessionData.user_agent
        ]);
    });

    test("should return null when no session is returned", async () => {
        mockClient.query = async () => ({
            rows: []
        });

        const result = await createSession(sessionData, mockClient);

        assert.equal(result, null);
    });

    test("should use the supplied transaction client", async () => {
        let queryCalled = false;

        const transactionClient = {
            query: async () => {
                queryCalled = true;
                return { rows: [mockSession] };
            }
        };

        await createSession(sessionData, transactionClient);

        assert.equal(queryCalled, true);
    });
});
