
const {
    test,
    describe,
    beforeEach
} = require("node:test");

const assert = require("node:assert/strict");

const {
    createSession,
    findSessionForUpdate,
    revokeSession,
    revokeAllMerchantSessions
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

    // CREATE SESSION

    describe("createSession", () => {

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

    // FIND SESSION FOR UPDATE

    describe("findSessionForUpdate", () => {

        const findData = {
            sessionId: mockSession.id
        };

        test("should return the matching session", async () => {

            const result = await findSessionForUpdate(
                findData,
                mockClient
            );

            assert.deepEqual(result, mockSession);
        });

        test("should execute a SELECT query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockSession] };
            };

            await findSessionForUpdate(findData, mockClient);

            assert.match(executedQuery, /SELECT/i);
            assert.match(executedQuery, /FROM merchant_sessions/i);
        });

        test("should include FOR UPDATE in the query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockSession] };
            };

            await findSessionForUpdate(findData, mockClient);

            assert.match(executedQuery, /FOR UPDATE/i);
        });

        test("should pass session ID as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [mockSession] };
            };

            await findSessionForUpdate(findData, mockClient);

            assert.deepEqual(executedValues, [
                findData.sessionId
            ]);
        });

        test("should return null when session is not found", async () => {

            mockClient.query = async () => ({
                rows: []
            });

            const result = await findSessionForUpdate(
                findData,
                mockClient
            );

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

            await findSessionForUpdate(findData, transactionClient);

            assert.equal(queryCalled, true);
        });
    });

    // REVOKE SESSION

    describe("revokeSession", () => {

        const revokeData = {
            sessionId: mockSession.id
        };

        const revokedSession = {
            ...mockSession,
            revoked_at: new Date()
        };

        test("should revoke a session and return the updated record", async () => {

            mockClient.query = async () => ({
                rows: [revokedSession]
            });

            const result = await revokeSession(
                revokeData,
                mockClient
            );

            assert.deepEqual(result, revokedSession);
        });

        test("should execute an UPDATE query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [revokedSession] };
            };

            await revokeSession(revokeData, mockClient);

            assert.match(executedQuery, /UPDATE merchant_sessions/i);
        });

        test("should set revoked_at using NOW()", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [revokedSession] };
            };

            await revokeSession(revokeData, mockClient);

            assert.match(executedQuery, /revoked_at\s*=\s*NOW\(\)/i);
        });

        test("should only revoke sessions that are not already revoked", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [revokedSession] };
            };

            await revokeSession(revokeData, mockClient);

            assert.match(executedQuery, /revoked_at IS NULL/i);
        });

        test("should pass session ID as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [revokedSession] };
            };

            await revokeSession(revokeData, mockClient);

            assert.deepEqual(executedValues, [
                revokeData.sessionId
            ]);
        });

        test("should return null when session is already revoked", async () => {

            mockClient.query = async () => ({
                rows: []
            });

            const result = await revokeSession(
                revokeData,
                mockClient
            );

            assert.equal(result, null);
        });

        test("should use the supplied transaction client", async () => {

            let queryCalled = false;

            const transactionClient = {
                query: async () => {
                    queryCalled = true;
                    return { rows: [revokedSession] };
                }
            };

            await revokeSession(revokeData, transactionClient);

            assert.equal(queryCalled, true);
        });
    });

    // REVOKE ALL MERCHANT SESSIONS

    describe("revokeAllMerchantSessions", () => {

        const revokeData = {
            merchantId: sessionData.merchant_id
        };

        test("should revoke all active sessions for a merchant", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;

                return {
                    rows: [
                        {
                            ...mockSession,
                            revoked_at: new Date()
                        }
                    ]
                };
            };

            const result = await revokeAllMerchantSessions(
                revokeData,
                mockClient
            );

            assert.equal(result.length, 1);
            assert.match(executedQuery, /UPDATE merchant_sessions/i);
        });

        test("should set revoked_at using NOW()", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [] };
            };

            await revokeAllMerchantSessions(
                revokeData,
                mockClient
            );

            assert.match(executedQuery, /revoked_at\s*=\s*NOW\(\)/i);
        });

        test("should filter by merchant_id", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [] };
            };

            await revokeAllMerchantSessions(
                revokeData,
                mockClient
            );

            assert.match(executedQuery, /merchant_id\s*=/i);
        });

        test("should only revoke sessions that are not already revoked", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [] };
            };

            await revokeAllMerchantSessions(
                revokeData,
                mockClient
            );

            assert.match(executedQuery, /revoked_at IS NULL/i);
        });

        test("should pass merchant ID as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [] };
            };

            await revokeAllMerchantSessions(
                revokeData,
                mockClient
            );

            assert.deepEqual(executedValues, [
                revokeData.merchantId
            ]);
        });

        test("should return an empty array when no sessions are updated", async () => {

            mockClient.query = async () => ({
                rows: []
            });

            const result = await revokeAllMerchantSessions(
                revokeData,
                mockClient
            );

            assert.deepEqual(result, []);
        });

        test("should use the supplied transaction client", async () => {

            let queryCalled = false;

            const transactionClient = {
                query: async () => {
                    queryCalled = true;
                    return { rows: [] };
                }
            };

            await revokeAllMerchantSessions(
                revokeData,
                transactionClient
            );

            assert.equal(queryCalled, true);
        });
    });
});
