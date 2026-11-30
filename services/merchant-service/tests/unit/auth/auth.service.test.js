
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
    createMerchantSession
} = require("../../../src/features/auth/auth.service");

describe("Auth Service - createMerchantSession", () => {
    const fixedNow = new Date("2026-11-29T10:00:00.000Z").getTime();

    const sessionData = {
        merchantId: "11111111-1111-4111-8111-111111111111",
        ipAddress: "127.0.0.1",
        userAgent: "Mozilla/5.0"
    };

    const mockSession = {
        id: "22222222-2222-4222-8222-222222222222"
    };

    const mockRefreshTokenRecord = {
        id: "33333333-3333-4333-8333-333333333333"
    };

    const setup = (t, options = {}) => {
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

    // SUCCESSFUL SESSION CREATION

    test("should create a session and return authentication data", async (t) => {
        setup(t);

        const result = await createMerchantSession(sessionData);

        assert.equal(result.sessionId, mockSession.id);
        assert.equal(typeof result.refreshToken, "string");
        assert.ok(result.refreshTokenExpiresAt instanceof Date);
    });

    // SESSION CREATION

    test("should pass correct merchant data to session repository", async (t) => {
        const { sessionCalls, mockClient } = setup(t);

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
        setup(t);

        const result = await createMerchantSession(sessionData);

        assert.match(result.refreshToken, /^[A-Za-z0-9_-]{43}$/);
    });

    // REFRESH TOKEN HASHING

    test("should store only the SHA-256 hash of the refresh token", async (t) => {
        const { refreshTokenCalls } = setup(t);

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

    test("should associate the refresh token with the created session", async (t) => {
        const { refreshTokenCalls, mockClient } = setup(t);

        await createMerchantSession(sessionData);

        assert.equal(
            refreshTokenCalls[0].data.session_id,
            mockSession.id
        );

        assert.equal(refreshTokenCalls[0].client, mockClient);
    });

    // EXPIRY CALCULATIONS

    test("should calculate session expiry as 30 days", async (t) => {
        const { sessionCalls } = setup(t);

        await createMerchantSession(sessionData);

        const expectedExpiry = new Date(
            fixedNow + 30 * 24 * 60 * 60 * 1000
        );

        assert.deepEqual(
            sessionCalls[0].data.absolute_expires_at,
            expectedExpiry
        );
    });

    test("should calculate refresh token expiry as 7 days", async (t) => {
        const { refreshTokenCalls } = setup(t);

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

    // TRANSACTION MANAGEMENT

    test("should execute BEGIN before inserts and COMMIT after inserts", async (t) => {
        const {
            queries,
            sessionCalls,
            refreshTokenCalls
        } = setup(t);

        await createMerchantSession(sessionData);

        assert.equal(queries[0], "BEGIN");
        assert.equal(queries[1], "COMMIT");

        assert.equal(sessionCalls.length, 1);
        assert.equal(refreshTokenCalls.length, 1);
    });

    test("should rollback if session creation fails", async (t) => {
        const {
            queries,
            refreshTokenCalls
        } = setup(t, {
            sessionError: new Error("Session insertion failed")
        });

        await assert.rejects(
            createMerchantSession(sessionData),
            /Session insertion failed/
        );

        assert.ok(queries.includes("BEGIN"));
        assert.ok(queries.includes("ROLLBACK"));
        assert.ok(!queries.includes("COMMIT"));

        assert.equal(refreshTokenCalls.length, 0);
    });

    test("should rollback if refresh token creation fails", async (t) => {
        const {
            queries,
            releaseCalls
        } = setup(t, {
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
        const { queries } = setup(t, {
            refreshTokenResult: null
        });

        await assert.rejects(
            createMerchantSession(sessionData),
            /Failed to create refresh token/
        );

        assert.ok(queries.includes("ROLLBACK"));
        assert.ok(!queries.includes("COMMIT"));
    });

    test("should release the database client after successful creation", async (t) => {
        const { releaseCalls } = setup(t);

        await createMerchantSession(sessionData);

        assert.equal(releaseCalls.length, 1);
        assert.deepEqual(releaseCalls[0], []);
    });

    test("should release the database client after transaction failure", async (t) => {
        const { releaseCalls } = setup(t, {
            refreshTokenError: new Error("Database error")
        });

        await assert.rejects(
            createMerchantSession(sessionData)
        );

        assert.equal(releaseCalls.length, 1);
        assert.deepEqual(releaseCalls[0], []);
    });

    test("should destroy the client if rollback itself fails", async (t) => {
        const { releaseCalls } = setup(t, {
            refreshTokenError: new Error("Refresh token insertion failed"),
            rollbackError: new Error("Rollback failed")
        });

        await assert.rejects(
            createMerchantSession(sessionData),
            AggregateError
        );

        assert.equal(releaseCalls.length, 1);
        assert.deepEqual(releaseCalls[0], [true]);
    });
});
