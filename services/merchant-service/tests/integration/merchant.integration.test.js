const { test, assert, request } = require("@payment-gateway/testing");
const { before, beforeEach, after } = require("node:test");
const { randomUUID, createHash } = require("node:crypto");

if (!process.env.MERCHANT_TEST_DATABASE_URL) {
    test("merchant integration tests require MERCHANT_TEST_DATABASE_URL", {
        skip: "Configure a dedicated test database."
    }, () => {});
} else {
    const { createLogger } = require("@payment-gateway/logger");

    const { createMerchantApp } = require("../../src/app");

    const {
        pool,
        closeDatabaseConnection
    } = require("../../src/database/connection");

    const {
        verifyAccessToken
    } = require("../../src/security/tokens/access-token.service");

    const {
        initializeDummyPasswordHash
    } = require("../../src/security/password/dummy-password.service");

    const logger = createLogger({
        serviceName: "merchant-service-integration-test",
        level: "silent"
    });

    const service = createMerchantApp({ logger });

    const REGISTER_URL = "/api/v1/merchants/register";
    const LOGIN_URL = "/api/v1/merchants/login";
    const REFRESH_COOKIE = "merchant_refresh_token";

    // ==================================================
    // HELPERS
    // ==================================================

    function createMerchantPayload(overrides = {}) {
        return {
            business_name: "Integration Tech",
            contact_name: "Test Merchant",
            email: `merchant-${randomUUID()}@example.com`,
            phone: "+919876543210",
            business_type: "Technology",
            password: "SecurePassword@123",
            ...overrides
        };
    }

    function hashToken(token) {
        return createHash("sha256")
            .update(token)
            .digest("hex");
    }

    function getCookie(response, cookieName) {
        const cookies = response.headers["set-cookie"] || [];

        return cookies.find(cookie =>
            cookie.startsWith(`${cookieName}=`)
        );
    }

    function getCookieValue(cookie) {
        const cookiePair = cookie.split(";")[0];
        const separatorIndex = cookiePair.indexOf("=");

        return cookiePair.substring(separatorIndex + 1);
    }

    async function registerMerchant(payload) {
        const response = await request(service.app)
            .post(REGISTER_URL)
            .send(payload);

        assert.equal(response.status, 201);

        return response.body.data.merchant;
    }

    async function activateMerchant(merchantId) {
        await pool.query(
            `UPDATE public.merchants
             SET status = 'ACTIVE'
             WHERE id = $1`,
            [merchantId]
        );
    }

    async function suspendMerchant(merchantId) {
        await pool.query(
            `UPDATE public.merchants
             SET status = 'SUSPENDED'
             WHERE id = $1`,
            [merchantId]
        );
    }

    // ==================================================
    // TEST SETUP
    // ==================================================

    before(async () => {
        // The test creates the app directly instead of starting server.js.
        // Initialize the dummy hash for unknown-email login attempts.
        await initializeDummyPasswordHash();

        await pool.query("SELECT 1");
    });

    beforeEach(async () => {
        await pool.query(`
            TRUNCATE TABLE
                public.merchant_api_keys,
                public.merchant_refresh_tokens,
                public.merchant_sessions,
                public.merchant_credentials,
                public.merchants
            CASCADE
        `);
    });

    after(async () => {
        await closeDatabaseConnection();
    });

    // ==================================================
    // REGISTRATION TESTS
    // ==================================================

    test("creates a merchant and persists its password hash separately", async () => {
        const payload = createMerchantPayload();

        const response = await request(service.app)
            .post(REGISTER_URL)
            .send(payload);

        assert.equal(response.status, 201);
        assert.equal(response.body.success, true);

        assert.equal(
            response.body.data.merchant.email,
            payload.email
        );

        assert.equal(
            response.body.data.merchant.status,
            "PENDING"
        );

        assert.ok(response.body.data.merchant.id);

        assert.equal(response.body.data.merchant.password, undefined);
        assert.equal(response.body.data.merchant.password_hash, undefined);
        assert.equal(response.body.data.password, undefined);
        assert.equal(response.body.data.password_hash, undefined);

        const merchantResult = await pool.query(
            `SELECT id, email, status
             FROM public.merchants
             WHERE id = $1`,
            [response.body.data.merchant.id]
        );

        assert.equal(merchantResult.rowCount, 1);
        assert.equal(merchantResult.rows[0].email, payload.email);
        assert.equal(merchantResult.rows[0].status, "PENDING");

        const credentialsResult = await pool.query(
            `SELECT merchant_id, password_hash
             FROM public.merchant_credentials
             WHERE merchant_id = $1`,
            [response.body.data.merchant.id]
        );

        assert.equal(credentialsResult.rowCount, 1);

        assert.equal(
            credentialsResult.rows[0].merchant_id,
            response.body.data.merchant.id
        );

        assert.match(
            credentialsResult.rows[0].password_hash,
            /^\$argon2id\$/
        );

        assert.notEqual(
            credentialsResult.rows[0].password_hash,
            payload.password
        );
    });

    test("rejects duplicate email regardless of casing", async () => {
        const payload = createMerchantPayload({
            email: "duplicate@example.com"
        });

        const firstResponse = await request(service.app)
            .post(REGISTER_URL)
            .send(payload);

        const secondResponse = await request(service.app)
            .post(REGISTER_URL)
            .send({
                ...payload,
                email: "DUPLICATE@EXAMPLE.COM"
            });

        assert.equal(firstResponse.status, 201);
        assert.equal(secondResponse.status, 409);

        assert.equal(
            secondResponse.body.error.code,
            "MERCHANT_ALREADY_EXISTS"
        );

        const countResult = await pool.query(
            `SELECT COUNT(*)::int AS count
             FROM public.merchants
             WHERE LOWER(email) = $1`,
            ["duplicate@example.com"]
        );

        assert.equal(countResult.rows[0].count, 1);

        const credentialsCount = await pool.query(
            `SELECT COUNT(*)::int AS count
             FROM public.merchant_credentials mc
             JOIN public.merchants m ON m.id = mc.merchant_id
             WHERE LOWER(m.email) = $1`,
            ["duplicate@example.com"]
        );

        assert.equal(credentialsCount.rows[0].count, 1);
    });

    test("rejects invalid email and phone values", async () => {
        const response = await request(service.app)
            .post(REGISTER_URL)
            .send(createMerchantPayload({
                email: "not-an-email",
                phone: "9876543210"
            }));

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            "VALIDATION_ERROR"
        );

        assert.ok(
            response.body.error.details.some(
                item => item.field === "email"
            )
        );

        assert.ok(
            response.body.error.details.some(
                item => item.field === "phone"
            )
        );
    });

    test("rejects passwords shorter than 12 characters", async () => {
        const response = await request(service.app)
            .post(REGISTER_URL)
            .send(createMerchantPayload({
                password: "Short123!"
            }));

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            "VALIDATION_ERROR"
        );

        assert.ok(
            response.body.error.details.some(
                item => item.field === "password"
            )
        );
    });

    test("rejects a missing password", async () => {
        const payload = createMerchantPayload();

        delete payload.password;

        const response = await request(service.app)
            .post(REGISTER_URL)
            .send(payload);

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            "VALIDATION_ERROR"
        );

        assert.ok(
            response.body.error.details.some(
                item => item.field === "password"
            )
        );
    });

    test("rejects client-controlled merchant status", async () => {
        const response = await request(service.app)
            .post(REGISTER_URL)
            .send(createMerchantPayload({
                status: "ACTIVE"
            }));

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            "VALIDATION_ERROR"
        );
    });

    test("concurrent registrations create at most one merchant and credential", async () => {
        const payload = createMerchantPayload({
            email: "concurrent@example.com"
        });

        const responses = await Promise.all([
            request(service.app)
                .post(REGISTER_URL)
                .send(payload),

            request(service.app)
                .post(REGISTER_URL)
                .send(payload)
        ]);

        const statuses = responses
            .map(response => response.status)
            .sort();

        assert.deepEqual(statuses, [201, 409]);

        const merchantCount = await pool.query(
            `SELECT COUNT(*)::int AS count
             FROM public.merchants
             WHERE LOWER(email) = $1`,
            [payload.email]
        );

        assert.equal(merchantCount.rows[0].count, 1);

        const credentialsCount = await pool.query(
            `SELECT COUNT(*)::int AS count
             FROM public.merchant_credentials mc
             JOIN public.merchants m ON m.id = mc.merchant_id
             WHERE LOWER(m.email) = $1`,
            [payload.email]
        );

        assert.equal(credentialsCount.rows[0].count, 1);
    });

    // ==================================================
    // LOGIN TESTS
    // ==================================================

    test("ACTIVE merchant can login and receives FULL access", async () => {
        const payload = createMerchantPayload();

        const merchant = await registerMerchant(payload);

        await activateMerchant(merchant.id);

        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: payload.email,
                password: payload.password
            });

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);

        assert.equal(
            response.body.data.accessLevel,
            "FULL"
        );

        assert.equal(
            response.body.data.merchant.id,
            merchant.id
        );

        const authentication = response.body.data.authentication;

        assert.ok(authentication.accessToken);
        assert.ok(authentication.sessionId);
        assert.ok(authentication.refreshTokenExpiresAt);

        // Refresh token must never be exposed in JSON.
        assert.equal(authentication.refreshToken, undefined);
        assert.equal(response.body.data.refreshToken, undefined);

        const claims = verifyAccessToken(authentication.accessToken);

        // verifyAccessToken returns normalized claims.
        assert.equal(claims.merchantId, merchant.id);
        assert.equal(claims.sessionId, authentication.sessionId);

        assert.ok(claims.tokenId);
        assert.ok(claims.expiresAt > claims.issuedAt);

        const tokenLifetime = claims.expiresAt - claims.issuedAt;

        assert.equal(tokenLifetime, 900);

        const cookie = getCookie(response, REFRESH_COOKIE);

        assert.ok(
            cookie,
            "Refresh token cookie should be present"
        );

        assert.match(cookie, /HttpOnly/i);
        assert.match(cookie, /SameSite=Strict/i);
        assert.match(cookie, /Path=\/api\/v1/i);
        assert.match(cookie, /Max-Age=/i);
    });

    test("PENDING merchant can login with ONBOARDING_ONLY access", async () => {
        const payload = createMerchantPayload();

        const merchant = await registerMerchant(payload);

        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: payload.email,
                password: payload.password
            });

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);

        assert.equal(
            response.body.data.accessLevel,
            "ONBOARDING_ONLY"
        );

        assert.equal(
            response.body.data.merchant.id,
            merchant.id
        );

        const authentication = response.body.data.authentication;

        assert.ok(authentication.accessToken);
        assert.ok(authentication.sessionId);
        assert.ok(authentication.refreshTokenExpiresAt);

        assert.equal(authentication.refreshToken, undefined);

        const claims = verifyAccessToken(authentication.accessToken);

        assert.equal(claims.merchantId, merchant.id);
        assert.equal(claims.sessionId, authentication.sessionId);

        assert.ok(getCookie(response, REFRESH_COOKIE));
    });

    test("login persists a session and hashed refresh token", async () => {
        const payload = createMerchantPayload();

        const merchant = await registerMerchant(payload);

        await activateMerchant(merchant.id);

        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: payload.email,
                password: payload.password
            });

        assert.equal(response.status, 200);

        const authentication = response.body.data.authentication;

        const cookie = getCookie(response, REFRESH_COOKIE);

        assert.ok(cookie);

        const refreshToken = getCookieValue(cookie);
        const refreshTokenHash = hashToken(refreshToken);

        const sessionResult = await pool.query(
            `SELECT id, merchant_id, revoked_at, absolute_expires_at
             FROM public.merchant_sessions
             WHERE id = $1`,
            [authentication.sessionId]
        );

        assert.equal(sessionResult.rowCount, 1);

        assert.equal(
            sessionResult.rows[0].merchant_id,
            merchant.id
        );

        assert.equal(
            sessionResult.rows[0].revoked_at,
            null
        );

        assert.ok(
            new Date(
                sessionResult.rows[0].absolute_expires_at
            ).getTime() > Date.now()
        );

        const refreshResult = await pool.query(
            `SELECT id, session_id, token_hash, expires_at, consumed_at, revoked_at
             FROM public.merchant_refresh_tokens
             WHERE session_id = $1`,
            [authentication.sessionId]
        );

        assert.equal(refreshResult.rowCount, 1);

        const storedToken = refreshResult.rows[0];

        assert.equal(
            storedToken.session_id,
            authentication.sessionId
        );

        assert.equal(
            storedToken.token_hash,
            refreshTokenHash
        );

        assert.notEqual(
            storedToken.token_hash,
            refreshToken
        );

        assert.equal(storedToken.consumed_at, null);
        assert.equal(storedToken.revoked_at, null);

        assert.ok(
            new Date(storedToken.expires_at).getTime() > Date.now()
        );
    });

    test("rejects login with an incorrect password", async () => {
        const payload = createMerchantPayload();

        const merchant = await registerMerchant(payload);

        await activateMerchant(merchant.id);

        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: payload.email,
                password: "WrongPassword@123"
            });

        assert.equal(response.status, 401);
        assert.equal(response.body.success, false);

        assert.equal(
            response.body.error.code,
            "INVALID_CREDENTIALS"
        );

        assert.equal(
            getCookie(response, REFRESH_COOKIE),
            undefined
        );

        const sessionResult = await pool.query(
            `SELECT COUNT(*)::int AS count
             FROM public.merchant_sessions
             WHERE merchant_id = $1`,
            [merchant.id]
        );

        assert.equal(sessionResult.rows[0].count, 0);
    });

    test("rejects login for an unknown merchant with generic credentials error", async () => {
        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: "unknown@example.com",
                password: "SecurePassword@123"
            });

        assert.equal(response.status, 401);

        assert.equal(
            response.body.error.code,
            "INVALID_CREDENTIALS"
        );

        assert.equal(
            getCookie(response, REFRESH_COOKIE),
            undefined
        );
    });

    test("rejects login for a SUSPENDED merchant", async () => {
        const payload = createMerchantPayload();

        const merchant = await registerMerchant(payload);

        await activateMerchant(merchant.id);
        await suspendMerchant(merchant.id);

        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: payload.email,
                password: payload.password
            });

        assert.equal(response.status, 403);

        assert.equal(
            getCookie(response, REFRESH_COOKIE),
            undefined
        );

        const sessionResult = await pool.query(
            `SELECT COUNT(*)::int AS count
             FROM public.merchant_sessions
             WHERE merchant_id = $1`,
            [merchant.id]
        );

        assert.equal(sessionResult.rows[0].count, 0);
    });

    test("rejects login with invalid email", async () => {
        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: "invalid-email",
                password: "SecurePassword@123"
            });

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            "VALIDATION_ERROR"
        );
    });

    test("rejects login when password is missing", async () => {
        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: "merchant@example.com"
            });

        assert.equal(response.status, 400);

        assert.equal(
            response.body.error.code,
            "VALIDATION_ERROR"
        );
    });

    // ==================================================
    // HEALTH TESTS
    // ==================================================

    test("readiness returns 200 when PostgreSQL is reachable", async () => {
        const response = await request(service.app)
            .get("/health/ready");

        assert.equal(response.status, 200);
        assert.equal(response.body.status, "ready");
    });
}