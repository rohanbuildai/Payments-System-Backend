
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const {
    createAccessToken
} = require("../../../src/security/tokens/access-token.service");

const sessionRepository = require("../../../src/features/sessions/session.repository");

const {
    authenticateMerchant
} = require("../../../src/middleware/authenticate-merchant");

const { AuthError } = require("../../../src/features/auth/errors/auth.errors");

const merchantId = crypto.randomUUID();
const sessionId = crypto.randomUUID();

const createToken = () => {
    return createAccessToken({
        merchantId,
        sessionId
    });
};

const createSession = (overrides = {}) => ({
    id: sessionId,
    merchant_id: merchantId,
    created_at: new Date(),
    last_seen_at: new Date(),
    absolute_expires_at: new Date(Date.now() + 86400000),
    revoked_at: null,
    ...overrides
});

const runMiddleware = async (req) => {
    let nextError = null;
    let nextCalls = 0;

    await authenticateMerchant(req, {}, (error) => {
        nextCalls++;
        nextError = error || null;
    });

    return {
        nextError,
        nextCalls
    };
};


// 1. Missing authorization header

test("should reject request when authorization header is missing", async () => {
    const req = {
        headers: {}
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.ok(nextError instanceof AuthError);
    assert.equal(nextError.code, "ACCESS_TOKEN_MISSING");
});


// 2. Invalid access token

test("should reject request when access token is invalid", async () => {
    const req = {
        headers: {
            authorization: "Bearer invalid.token"
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.ok(nextError);
    assert.equal(nextError.statusCode, 401);
    assert.equal(nextError.code, "INVALID_ACCESS_TOKEN");
});


// 3. Session does not exist

test("should reject request when session does not exist", async (t) => {
    t.mock.method(
        sessionRepository,
        "findSessionById",
        async () => null
    );

    const req = {
        headers: {
            authorization: `Bearer ${createToken()}`
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.ok(nextError instanceof AuthError);
    assert.equal(nextError.code, "INVALID_SESSION");
});


// 4. Merchant ID mismatch

test("should reject request when merchant ID does not match", async (t) => {
    t.mock.method(
        sessionRepository,
        "findSessionById",
        async () => createSession({
            merchant_id: crypto.randomUUID()
        })
    );

    const req = {
        headers: {
            authorization: `Bearer ${createToken()}`
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.ok(nextError instanceof AuthError);
    assert.equal(nextError.code, "INVALID_SESSION");
});


// 5. Revoked session

test("should reject request when session is revoked", async (t) => {
    t.mock.method(
        sessionRepository,
        "findSessionById",
        async () => createSession({
            revoked_at: new Date()
        })
    );

    const req = {
        headers: {
            authorization: `Bearer ${createToken()}`
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.ok(nextError instanceof AuthError);
    assert.equal(nextError.code, "SESSION_REVOKED");
});


// 6. Expired session

test("should reject request when session has expired", async (t) => {
    t.mock.method(
        sessionRepository,
        "findSessionById",
        async () => createSession({
            absolute_expires_at: new Date(Date.now() - 1000)
        })
    );

    const req = {
        headers: {
            authorization: `Bearer ${createToken()}`
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.ok(nextError instanceof AuthError);
    assert.equal(nextError.code, "SESSION_EXPIRED");
});


// 7. Successful authentication

test("should authenticate merchant with valid access token and session", async (t) => {
    t.mock.method(
        sessionRepository,
        "findSessionById",
        async () => createSession()
    );

    const req = {
        headers: {
            authorization: `Bearer ${createToken()}`
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextError, null);
    assert.equal(nextCalls, 1);

    assert.deepEqual(req.auth, {
        merchantId,
        sessionId,
        tokenId: req.auth.tokenId
    });

    assert.ok(req.auth.tokenId);
});


// 8. Database error

test("should pass unexpected database errors to next", async (t) => {
    const databaseError = new Error("Database connection failed");

    t.mock.method(
        sessionRepository,
        "findSessionById",
        async () => {
            throw databaseError;
        }
    );

    const req = {
        headers: {
            authorization: `Bearer ${createToken()}`
        }
    };

    const { nextError, nextCalls } = await runMiddleware(req);

    assert.equal(nextCalls, 1);
    assert.equal(nextError, databaseError);
});
