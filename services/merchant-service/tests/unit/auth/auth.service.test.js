
const { test, describe } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { pool } = require("../../../src/database/connection");

const sessionRepository = require(
    "../../../src/features/sessions/session.repository"
);

const refreshTokenRepository = require(
    "../../../src/features/sessions/refresh-token.repository"
);

const {
    createMerchantSession,
    refreshMerchantSession
} = require("../../../src/features/auth/auth.service");

describe("Auth Service", () => {

    const fixedNow = new Date("2026-11-29T10:00:00.000Z").getTime();

    const sessionData = {
        merchantId: "11111111-1111-4111-8111-111111111111",
        ipAddress: "127.0.0.1",
        userAgent: "Mozilla/5.0"
    };

    const mockSession = {
        id: "22222222-2222-4222-8222-222222222222",
        merchant_id: sessionData.merchantId,
        absolute_expires_at: new Date(
            fixedNow + 30 * 24 * 60 * 60 * 1000
        ),
        revoked_at: null
    };

    const mockRefreshTokenRecord = {
        id: "33333333-3333-4333-8333-333333333333"
    };

    const setupSessionCreation = (t, options = {}) => {

        const queries = [];
        const releaseCalls = [];
        const sessionCalls = [];
        const refreshTokenCalls = [];

        const mockClient = {
            query: async (query) => {
                queries.push(query);

                if (
                    query === "ROLLBACK" &&
                    options.rollbackError
                ) {
                    throw options.rollbackError;
                }

                return { rows: [] };
            },

            release: (...args) => {
                releaseCalls.push(args);
            }
        };

        t.mock.method(Date, "now", () => fixedNow);

        t.mock.method(pool, "connect", async () => mockClient);

        t.mock.method(
            sessionRepository,
            "createSession",
            async (data, client) => {
                sessionCalls.push({ data, client });

                if (options.sessionError) {
                    throw options.sessionError;
                }

                return options.sessionResult === undefined
                    ? mockSession
                    : options.sessionResult;
            }
        );

        t.mock.method(
            refreshTokenRepository,
            "createRefreshToken",
            async (data, client) => {
                refreshTokenCalls.push({ data, client });

                if (options.refreshTokenError) {
                    throw options.refreshTokenError;
                }

                return options.refreshTokenResult === undefined
                    ? mockRefreshTokenRecord
                    : options.refreshTokenResult;
            }
        );

        return {
            mockClient,
            queries,
            releaseCalls,
            sessionCalls,
            refreshTokenCalls
        };
    };

    // CREATE MERCHANT SESSION

    describe("createMerchantSession", () => {

        test("should create a session and return authentication data", async (t) => {

            setupSessionCreation(t);

            const result = await createMerchantSession(sessionData);

            assert.equal(result.sessionId, mockSession.id);
            assert.equal(typeof result.refreshToken, "string");
            assert.ok(result.refreshTokenExpiresAt instanceof Date);
        });

        test("should pass correct merchant data to session repository", async (t) => {

            const { sessionCalls, mockClient } = setupSessionCreation(t);

            await createMerchantSession(sessionData);

            assert.equal(sessionCalls.length, 1);

            assert.deepEqual(sessionCalls[0].data, {
                merchant_id: sessionData.merchantId,
                absolute_expires_at: new Date(
                    fixedNow + 30 * 24 * 60 * 60 * 1000
                ),
                ip_address: sessionData.ipAddress,
                user_agent: sessionData.userAgent
            });

            assert.equal(sessionCalls[0].client, mockClient);
        });

        test("should generate a cryptographically random refresh token", async (t) => {

            setupSessionCreation(t);

            const result = await createMerchantSession(sessionData);

            assert.match(result.refreshToken, /^[A-Za-z0-9_-]{43}$/);
        });

        test("should store only the SHA-256 hash of the refresh token", async (t) => {

            const { refreshTokenCalls } = setupSessionCreation(t);

            const result = await createMerchantSession(sessionData);

            const storedHash = refreshTokenCalls[0].data.token_hash;

            const expectedHash = crypto
                .createHash("sha256")
                .update(result.refreshToken)
                .digest("hex");

            assert.equal(storedHash, expectedHash);
            assert.equal(storedHash.length, 64);
            assert.notEqual(storedHash, result.refreshToken);
        });

        test("should associate refresh token with created session", async (t) => {

            const { refreshTokenCalls, mockClient } = setupSessionCreation(t);

            await createMerchantSession(sessionData);

            assert.equal(
                refreshTokenCalls[0].data.session_id,
                mockSession.id
            );

            assert.equal(refreshTokenCalls[0].client, mockClient);
        });

        test("should calculate session expiry as 30 days", async (t) => {

            const { sessionCalls } = setupSessionCreation(t);

            await createMerchantSession(sessionData);

            assert.deepEqual(
                sessionCalls[0].data.absolute_expires_at,
                new Date(fixedNow + 30 * 24 * 60 * 60 * 1000)
            );
        });

        test("should calculate refresh token expiry as 7 days", async (t) => {

            const { refreshTokenCalls } = setupSessionCreation(t);

            const result = await createMerchantSession(sessionData);

            const expectedExpiry = new Date(
                fixedNow + 7 * 24 * 60 * 60 * 1000
            );

            assert.deepEqual(
                refreshTokenCalls[0].data.expires_at,
                expectedExpiry
            );

            assert.deepEqual(
                result.refreshTokenExpiresAt,
                expectedExpiry
            );
        });

        test("should execute transaction in correct order", async (t) => {

            const { queries } = setupSessionCreation(t);

            await createMerchantSession(sessionData);

            assert.deepEqual(queries, ["BEGIN", "COMMIT"]);
        });

        test("should rollback if session creation fails", async (t) => {

            const { queries, refreshTokenCalls } = setupSessionCreation(t, {
                sessionError: new Error("Session insertion failed")
            });

            await assert.rejects(
                createMerchantSession(sessionData),
                /Session insertion failed/
            );

            assert.ok(queries.includes("ROLLBACK"));
            assert.ok(!queries.includes("COMMIT"));
            assert.equal(refreshTokenCalls.length, 0);
        });

        test("should rollback if refresh token creation fails", async (t) => {

            const { queries, releaseCalls } = setupSessionCreation(t, {
                refreshTokenError: new Error("Refresh token insertion failed")
            });

            await assert.rejects(
                createMerchantSession(sessionData),
                /Refresh token insertion failed/
            );

            assert.ok(queries.includes("ROLLBACK"));
            assert.ok(!queries.includes("COMMIT"));
            assert.deepEqual(releaseCalls, [[]]);
        });

        test("should rollback if refresh token repository returns null", async (t) => {

            const { queries } = setupSessionCreation(t, {
                refreshTokenResult: null
            });

            await assert.rejects(
                createMerchantSession(sessionData),
                /Failed to create refresh token/
            );

            assert.ok(queries.includes("ROLLBACK"));
            assert.ok(!queries.includes("COMMIT"));
        });

        test("should release database client after successful creation", async (t) => {

            const { releaseCalls } = setupSessionCreation(t);

            await createMerchantSession(sessionData);

            assert.equal(releaseCalls.length, 1);
            assert.deepEqual(releaseCalls[0], []);
        });

        test("should release database client after transaction failure", async (t) => {

            const { releaseCalls } = setupSessionCreation(t, {
                refreshTokenError: new Error("Database error")
            });

            await assert.rejects(
                createMerchantSession(sessionData)
            );

            assert.equal(releaseCalls.length, 1);
        });

        test("should destroy client if rollback itself fails", async (t) => {

            const { releaseCalls } = setupSessionCreation(t, {
                refreshTokenError: new Error("Refresh token insertion failed"),
                rollbackError: new Error("Rollback failed")
            });

            await assert.rejects(
                createMerchantSession(sessionData),
                AggregateError
            );

            assert.deepEqual(releaseCalls[0], [true]);
        });
    });

    // REFRESH MERCHANT SESSION

    describe("refreshMerchantSession", () => {

        const rawRefreshToken = "test_refresh_token_123456789";

        const tokenHash = crypto
            .createHash("sha256")
            .update(rawRefreshToken)
            .digest("hex");

        const validSession = {
            ...mockSession,
            absolute_expires_at: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        };

        const validRefreshToken = {
            id: "44444444-4444-4444-8444-444444444444",
            session_id: validSession.id,
            token_hash: tokenHash,
            expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            consumed_at: null,
            revoked_at: null
        };

        const replacementToken = {
            id: "55555555-5555-4555-8555-555555555555"
        };

        const setupRefresh = (t, options = {}) => {

            const queries = [];
            const calls = [];
            const releaseCalls = [];

            const mockClient = {
                query: async (query) => {
                    queries.push(query);

                    if (
                        query === "ROLLBACK" &&
                        options.rollbackError
                    ) {
                        throw options.rollbackError;
                    }

                    return { rows: [] };
                },

                release: (...args) => {
                    releaseCalls.push(args);
                }
            };

            t.mock.method(pool, "connect", async () => mockClient);

            t.mock.method(
                refreshTokenRepository,
                "findRefreshTokenByHash",
                async (data) => {
                    calls.push({
                        method: "findRefreshTokenByHash",
                        data
                    });

                    return options.initialToken === undefined
                        ? validRefreshToken
                        : options.initialToken;
                }
            );

            t.mock.method(
                sessionRepository,
                "findSessionForUpdate",
                async (data, client) => {
                    calls.push({
                        method: "findSessionForUpdate",
                        data,
                        client
                    });

                    return options.session === undefined
                        ? validSession
                        : options.session;
                }
            );

            t.mock.method(
                refreshTokenRepository,
                "findRefreshTokenForUpdate",
                async (data, client) => {
                    calls.push({
                        method: "findRefreshTokenForUpdate",
                        data,
                        client
                    });

                    return options.lockedToken === undefined
                        ? validRefreshToken
                        : options.lockedToken;
                }
            );

            t.mock.method(
                sessionRepository,
                "revokeSession",
                async (data, client) => {
                    calls.push({
                        method: "revokeSession",
                        data,
                        client
                    });

                    return { ...validSession, revoked_at: new Date() };
                }
            );

            t.mock.method(
                refreshTokenRepository,
                "revokeAllRefreshTokensForSession",
                async (data, client) => {
                    calls.push({
                        method: "revokeAllRefreshTokensForSession",
                        data,
                        client
                    });

                    return [];
                }
            );

            t.mock.method(
                refreshTokenRepository,
                "createRefreshToken",
                async (data, client) => {
                    calls.push({
                        method: "createRefreshToken",
                        data,
                        client
                    });

                    if (options.createError) {
                        throw options.createError;
                    }

                    return options.createdToken === undefined
                        ? replacementToken
                        : options.createdToken;
                }
            );

            t.mock.method(
                refreshTokenRepository,
                "consumeRefreshToken",
                async (data, client) => {
                    calls.push({
                        method: "consumeRefreshToken",
                        data,
                        client
                    });

                    if (options.consumeResult !== undefined) {
                        return options.consumeResult;
                    }

                    return {
                        ...validRefreshToken,
                        consumed_at: new Date(),
                        replaced_by_token_id: replacementToken.id
                    };
                }
            );

            return {
                mockClient,
                queries,
                calls,
                releaseCalls
            };
        };

        test("should reject when refresh token does not exist", async (t) => {

            const { calls } = setupRefresh(t, {
                initialToken: null
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Refresh token not found/
            );

            assert.equal(
                calls.some(call => call.method === "findSessionForUpdate"),
                false
            );
        });

        test("should hash the raw refresh token before lookup", async (t) => {

            const { calls } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            assert.equal(
                calls[0].data.token_hash,
                tokenHash
            );
        });

        test("should lock session before locking refresh token", async (t) => {

            const { calls } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            const sessionLockIndex = calls.findIndex(
                call => call.method === "findSessionForUpdate"
            );

            const tokenLockIndex = calls.findIndex(
                call => call.method === "findRefreshTokenForUpdate"
            );

            assert.ok(sessionLockIndex >= 0);
            assert.ok(tokenLockIndex > sessionLockIndex);
        });

        test("should use the same transaction client for locked repository calls", async (t) => {

            const { calls, mockClient } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            const transactionCalls = calls.filter(
                call => [
                    "findSessionForUpdate",
                    "findRefreshTokenForUpdate",
                    "createRefreshToken",
                    "consumeRefreshToken"
                ].includes(call.method)
            );

            for (const call of transactionCalls) {
                assert.equal(call.client, mockClient);
            }
        });

        test("should rotate a valid refresh token", async (t) => {

            setupRefresh(t);

            const result = await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            assert.equal(result.sessionId, validSession.id);
            assert.equal(typeof result.accessToken, "string");
            assert.equal(typeof result.refreshToken, "string");
            assert.ok(result.refreshTokenExpiresAt instanceof Date);
            assert.notEqual(result.refreshToken, rawRefreshToken);
        });

        test("should store only the hash of the replacement token", async (t) => {

            const { calls } = setupRefresh(t);

            const result = await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            const createCall = calls.find(
                call => call.method === "createRefreshToken"
            );

            const expectedHash = crypto
                .createHash("sha256")
                .update(result.refreshToken)
                .digest("hex");

            assert.equal(
                createCall.data.token_hash,
                expectedHash
            );
        });

        test("should associate replacement token with the same session", async (t) => {

            const { calls } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            const createCall = calls.find(
                call => call.method === "createRefreshToken"
            );

            assert.equal(
                createCall.data.session_id,
                validSession.id
            );
        });

        test("should consume old token and link replacement token", async (t) => {

            const { calls } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            const consumeCall = calls.find(
                call => call.method === "consumeRefreshToken"
            );

            assert.equal(
                consumeCall.data.tokenId,
                validRefreshToken.id
            );

            assert.equal(
                consumeCall.data.replacementTokenId,
                replacementToken.id
            );
        });

        test("should commit after successful rotation", async (t) => {

            const { queries } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            assert.equal(queries[0], "BEGIN");
            assert.equal(queries[queries.length - 1], "COMMIT");
        });

        test("should reject when session does not exist", async (t) => {

            const { queries } = setupRefresh(t, {
                session: null
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Session not found/
            );

            assert.ok(queries.includes("ROLLBACK"));
        });

        test("should reject an already revoked session", async (t) => {

            const { queries } = setupRefresh(t, {
                session: {
                    ...validSession,
                    revoked_at: new Date()
                }
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Session has been revoked/
            );

            assert.ok(queries.includes("ROLLBACK"));
        });

        test("should reject an already revoked refresh token", async (t) => {

            const { queries } = setupRefresh(t, {
                lockedToken: {
                    ...validRefreshToken,
                    revoked_at: new Date()
                }
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Refresh token has been revoked/
            );

            assert.ok(queries.includes("ROLLBACK"));
        });

        test("should reject an expired refresh token", async (t) => {

            const { queries } = setupRefresh(t, {
                lockedToken: {
                    ...validRefreshToken,
                    expires_at: new Date(Date.now() - 1000)
                }
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Refresh token has expired/
            );

            assert.ok(queries.includes("ROLLBACK"));
        });

        test("should reject an expired absolute session", async (t) => {

            const { queries } = setupRefresh(t, {
                session: {
                    ...validSession,
                    absolute_expires_at: new Date(Date.now() - 1000)
                }
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Session has expired/
            );

            assert.ok(queries.includes("ROLLBACK"));
        });

        test("should detect refresh token reuse", async (t) => {

            const { queries, calls } = setupRefresh(t, {
                lockedToken: {
                    ...validRefreshToken,
                    consumed_at: new Date()
                }
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Refresh token reuse detected/
            );

            assert.ok(queries.includes("COMMIT"));
            assert.ok(!queries.includes("ROLLBACK"));

            assert.ok(
                calls.some(call => call.method === "revokeSession")
            );

            assert.ok(
                calls.some(
                    call => call.method === "revokeAllRefreshTokensForSession"
                )
            );
        });

        test("should rollback if replacement token creation fails", async (t) => {

            const { queries } = setupRefresh(t, {
                createError: new Error("Replacement token insertion failed")
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Replacement token insertion failed/
            );

            assert.ok(queries.includes("ROLLBACK"));
            assert.ok(!queries.includes("COMMIT"));
        });

        test("should rollback if old token consumption fails", async (t) => {

            const { queries } = setupRefresh(t, {
                consumeResult: null
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                }),
                /Unable to rotate refresh token/
            );

            assert.ok(queries.includes("ROLLBACK"));
            assert.ok(!queries.includes("COMMIT"));
        });

        test("should release database client after successful rotation", async (t) => {

            const { releaseCalls } = setupRefresh(t);

            await refreshMerchantSession({
                refreshToken: rawRefreshToken
            });

            assert.equal(releaseCalls.length, 1);
            assert.deepEqual(releaseCalls[0], []);
        });

        test("should release database client after transaction failure", async (t) => {

            const { releaseCalls } = setupRefresh(t, {
                createError: new Error("Database error")
            });

            await assert.rejects(
                refreshMerchantSession({
                    refreshToken: rawRefreshToken
                })
            );

            assert.equal(releaseCalls.length, 1);
        });
    });
});
