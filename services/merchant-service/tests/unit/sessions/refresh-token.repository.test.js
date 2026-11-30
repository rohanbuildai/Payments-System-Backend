
const { test, describe, beforeEach } = require("node:test");
const assert = require("node:assert/strict");

const {
    createRefreshToken,
    findRefreshTokenByHash,
    findRefreshTokenForUpdate,
    consumeRefreshToken,
    revokeRefreshToken,
    revokeAllRefreshTokensForSession
} = require("../../../src/features/sessions/refresh-token.repository");

describe("Refresh Token Repository", () => {

    let mockClient;

    const refreshTokenData = {
        session_id: "11111111-1111-4111-8111-111111111111",
        token_hash: "a".repeat(64),
        expires_at: new Date("2026-12-06T10:00:00.000Z")
    };

    const mockRefreshToken = {
        id: "22222222-2222-4222-8222-222222222222",
        ...refreshTokenData,
        created_at: new Date(),
        consumed_at: null,
        revoked_at: null,
        replaced_by_token_id: null
    };

    const replacementTokenId = "33333333-3333-4333-8333-333333333333";

    const consumedRefreshToken = {
        ...mockRefreshToken,
        consumed_at: new Date(),
        replaced_by_token_id: replacementTokenId
    };

    const revokedRefreshToken = {
        ...mockRefreshToken,
        revoked_at: new Date()
    };

    beforeEach(() => {

        mockClient = {
            query: async () => ({
                rows: [mockRefreshToken]
            })
        };
    });

    // CREATE REFRESH TOKEN

    describe("createRefreshToken", () => {

        test("should insert a refresh token and return the created record", async () => {

            const result = await createRefreshToken(
                refreshTokenData,
                mockClient
            );

            assert.deepEqual(result, mockRefreshToken);
        });

        test("should execute an INSERT query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockRefreshToken] };
            };

            await createRefreshToken(refreshTokenData, mockClient);

            assert.match(executedQuery, /INSERT INTO merchant_refresh_tokens/i);
            assert.match(executedQuery, /RETURNING/i);
        });

        test("should pass values in the correct order", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [mockRefreshToken] };
            };

            await createRefreshToken(refreshTokenData, mockClient);

            assert.deepEqual(executedValues, [
                refreshTokenData.session_id,
                refreshTokenData.token_hash,
                refreshTokenData.expires_at
            ]);
        });

        test("should return null when no record is returned", async () => {

            mockClient.query = async () => ({ rows: [] });

            const result = await createRefreshToken(
                refreshTokenData,
                mockClient
            );

            assert.equal(result, null);
        });

        test("should use the supplied transaction client", async () => {

            let queryCalled = false;

            const transactionClient = {
                query: async () => {
                    queryCalled = true;
                    return { rows: [mockRefreshToken] };
                }
            };

            await createRefreshToken(refreshTokenData, transactionClient);

            assert.equal(queryCalled, true);
        });
    });

    // FIND REFRESH TOKEN BY HASH

    describe("findRefreshTokenByHash", () => {

        test("should return the matching refresh token", async () => {

            const result = await findRefreshTokenByHash(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.deepEqual(result, mockRefreshToken);
        });

        test("should execute a SELECT query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockRefreshToken] };
            };

            await findRefreshTokenByHash(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.match(executedQuery, /SELECT/i);
            assert.match(executedQuery, /FROM merchant_refresh_tokens/i);
        });

        test("should not require FOR UPDATE", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockRefreshToken] };
            };

            await findRefreshTokenByHash(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.doesNotMatch(executedQuery, /FOR UPDATE/i);
        });

        test("should pass token hash as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [mockRefreshToken] };
            };

            await findRefreshTokenByHash(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.deepEqual(executedValues, [
                refreshTokenData.token_hash
            ]);
        });

        test("should return null when token is not found", async () => {

            mockClient.query = async () => ({ rows: [] });

            const result = await findRefreshTokenByHash(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.equal(result, null);
        });

        test("should use the supplied client", async () => {

            let queryCalled = false;

            const transactionClient = {
                query: async () => {
                    queryCalled = true;
                    return { rows: [mockRefreshToken] };
                }
            };

            await findRefreshTokenByHash(
                { token_hash: refreshTokenData.token_hash },
                transactionClient
            );

            assert.equal(queryCalled, true);
        });
    });

    // FIND REFRESH TOKEN FOR UPDATE

    describe("findRefreshTokenForUpdate", () => {

        test("should return the matching refresh token", async () => {

            const result = await findRefreshTokenForUpdate(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.deepEqual(result, mockRefreshToken);
        });

        test("should execute a SELECT query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockRefreshToken] };
            };

            await findRefreshTokenForUpdate(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.match(executedQuery, /SELECT/i);
            assert.match(executedQuery, /FROM merchant_refresh_tokens/i);
        });

        test("should include FOR UPDATE in the query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [mockRefreshToken] };
            };

            await findRefreshTokenForUpdate(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.match(executedQuery, /FOR UPDATE/i);
        });

        test("should pass token hash as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [mockRefreshToken] };
            };

            await findRefreshTokenForUpdate(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.deepEqual(executedValues, [
                refreshTokenData.token_hash
            ]);
        });

        test("should return null when token is not found", async () => {

            mockClient.query = async () => ({ rows: [] });

            const result = await findRefreshTokenForUpdate(
                { token_hash: refreshTokenData.token_hash },
                mockClient
            );

            assert.equal(result, null);
        });

        test("should use the supplied transaction client", async () => {

            let queryCalled = false;

            const transactionClient = {
                query: async () => {
                    queryCalled = true;
                    return { rows: [mockRefreshToken] };
                }
            };

            await findRefreshTokenForUpdate(
                { token_hash: refreshTokenData.token_hash },
                transactionClient
            );

            assert.equal(queryCalled, true);
        });
    });

    // CONSUME REFRESH TOKEN

    describe("consumeRefreshToken", () => {

        const consumeData = {
            tokenId: mockRefreshToken.id,
            replacementTokenId
        };

        test("should consume a refresh token and return the updated record", async () => {

            mockClient.query = async () => ({
                rows: [consumedRefreshToken]
            });

            const result = await consumeRefreshToken(
                consumeData,
                mockClient
            );

            assert.deepEqual(result, consumedRefreshToken);
        });

        test("should execute an UPDATE query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [consumedRefreshToken] };
            };

            await consumeRefreshToken(consumeData, mockClient);

            assert.match(executedQuery, /UPDATE merchant_refresh_tokens/i);
        });

        test("should set consumed_at using NOW()", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [consumedRefreshToken] };
            };

            await consumeRefreshToken(consumeData, mockClient);

            assert.match(executedQuery, /consumed_at\s*=\s*NOW\(\)/i);
        });

        test("should only consume tokens that are not already consumed or revoked", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [consumedRefreshToken] };
            };

            await consumeRefreshToken(consumeData, mockClient);

            assert.match(executedQuery, /consumed_at IS NULL/i);
            assert.match(executedQuery, /revoked_at IS NULL/i);
        });

        test("should pass token IDs in the correct order", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [consumedRefreshToken] };
            };

            await consumeRefreshToken(consumeData, mockClient);

            assert.deepEqual(executedValues, [
                consumeData.tokenId,
                consumeData.replacementTokenId
            ]);
        });

        test("should return null when token is already consumed or revoked", async () => {

            mockClient.query = async () => ({ rows: [] });

            const result = await consumeRefreshToken(
                consumeData,
                mockClient
            );

            assert.equal(result, null);
        });

        test("should use the supplied transaction client", async () => {

            let queryCalled = false;

            const transactionClient = {
                query: async () => {
                    queryCalled = true;
                    return { rows: [consumedRefreshToken] };
                }
            };

            await consumeRefreshToken(consumeData, transactionClient);

            assert.equal(queryCalled, true);
        });
    });

    // REVOKE REFRESH TOKEN

    describe("revokeRefreshToken", () => {

        const revokeData = {
            tokenId: mockRefreshToken.id
        };

        test("should revoke a refresh token and return the updated record", async () => {

            mockClient.query = async () => ({
                rows: [revokedRefreshToken]
            });

            const result = await revokeRefreshToken(
                revokeData,
                mockClient
            );

            assert.deepEqual(result, revokedRefreshToken);
        });

        test("should execute an UPDATE query", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [revokedRefreshToken] };
            };

            await revokeRefreshToken(revokeData, mockClient);

            assert.match(executedQuery, /UPDATE merchant_refresh_tokens/i);
        });

        test("should set revoked_at using NOW()", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [revokedRefreshToken] };
            };

            await revokeRefreshToken(revokeData, mockClient);

            assert.match(executedQuery, /revoked_at\s*=\s*NOW\(\)/i);
        });

        test("should only revoke tokens that are not already revoked", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [revokedRefreshToken] };
            };

            await revokeRefreshToken(revokeData, mockClient);

            assert.match(executedQuery, /revoked_at IS NULL/i);
        });

        test("should pass token ID as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [revokedRefreshToken] };
            };

            await revokeRefreshToken(revokeData, mockClient);

            assert.deepEqual(executedValues, [
                revokeData.tokenId
            ]);
        });

        test("should return null when token is already revoked", async () => {

            mockClient.query = async () => ({ rows: [] });

            const result = await revokeRefreshToken(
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
                    return { rows: [revokedRefreshToken] };
                }
            };

            await revokeRefreshToken(revokeData, transactionClient);

            assert.equal(queryCalled, true);
        });
    });

    // REVOKE ALL REFRESH TOKENS FOR SESSION

    describe("revokeAllRefreshTokensForSession", () => {

        const revokeData = {
            sessionId: refreshTokenData.session_id
        };

        test("should revoke all active refresh tokens for a session", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;

                return {
                    rows: [revokedRefreshToken]
                };
            };

            const result = await revokeAllRefreshTokensForSession(
                revokeData,
                mockClient
            );

            assert.deepEqual(result, [revokedRefreshToken]);
            assert.match(executedQuery, /UPDATE merchant_refresh_tokens/i);
        });

        test("should set revoked_at using NOW()", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [] };
            };

            await revokeAllRefreshTokensForSession(
                revokeData,
                mockClient
            );

            assert.match(executedQuery, /revoked_at\s*=\s*NOW\(\)/i);
        });

        test("should filter by session_id", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [] };
            };

            await revokeAllRefreshTokensForSession(
                revokeData,
                mockClient
            );

            assert.match(executedQuery, /session_id\s*=/i);
        });

        test("should only revoke tokens that are not already revoked", async () => {

            let executedQuery;

            mockClient.query = async (query) => {
                executedQuery = query;
                return { rows: [] };
            };

            await revokeAllRefreshTokensForSession(
                revokeData,
                mockClient
            );

            assert.match(executedQuery, /revoked_at IS NULL/i);
        });

        test("should pass session ID as the first parameter", async () => {

            let executedValues;

            mockClient.query = async (query, values) => {
                executedValues = values;
                return { rows: [] };
            };

            await revokeAllRefreshTokensForSession(
                revokeData,
                mockClient
            );

            assert.deepEqual(executedValues, [
                revokeData.sessionId
            ]);
        });

        test("should return an empty array when no tokens are updated", async () => {

            mockClient.query = async () => ({ rows: [] });

            const result = await revokeAllRefreshTokensForSession(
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

            await revokeAllRefreshTokensForSession(
                revokeData,
                transactionClient
            );

            assert.equal(queryCalled, true);
        });
    });
});
