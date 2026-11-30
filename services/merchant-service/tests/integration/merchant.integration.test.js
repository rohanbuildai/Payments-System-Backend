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
    const REFRESH_URL = "/api/v1/merchants/refresh";
    const LOGOUT_URL = "/api/v1/merchants/logout";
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

    async function loginMerchant(payload) {
        return request(service.app)
            .post(LOGIN_URL)
            .send({
                email: payload.email,
                password: payload.password
            });
    }

    async function createActiveMerchantSession() {
        const payload = createMerchantPayload();
        const merchant = await registerMerchant(payload);

        await activateMerchant(merchant.id);

        const response = await loginMerchant(payload);

        assert.equal(response.status, 200);

        const cookie = getCookie(response, REFRESH_COOKIE);

        assert.ok(cookie);

        return {
            payload,
            merchant,
            response,
            sessionId: response.body.data.authentication.sessionId,
            refreshToken: getCookieValue(cookie)
        };
    }

    // ==================================================
    // TEST SETUP
    // ==================================================

    before(async () => {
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

        assert.equal(response.body.data.merchant.email, payload.email);
        assert.equal(response.body.data.merchant.status, "PENDING");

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
        assert.equal(response.body.error.code, "VALIDATION_ERROR");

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
        assert.equal(response.body.error.code, "VALIDATION_ERROR");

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
        assert.equal(response.body.error.code, "VALIDATION_ERROR");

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
        assert.equal(response.body.error.code, "VALIDATION_ERROR");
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

        const response = await loginMerchant(payload);

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);
        assert.equal(response.body.data.accessLevel, "FULL");
        assert.equal(response.body.data.merchant.id, merchant.id);

        const authentication = response.body.data.authentication;

        assert.ok(authentication.accessToken);
        assert.ok(authentication.sessionId);
        assert.ok(authentication.refreshTokenExpiresAt);

        assert.equal(authentication.refreshToken, undefined);
        assert.equal(response.body.data.refreshToken, undefined);

        const claims = verifyAccessToken(authentication.accessToken);

        assert.equal(claims.merchantId, merchant.id);
        assert.equal(claims.sessionId, authentication.sessionId);

        assert.ok(claims.tokenId);
        assert.ok(claims.expiresAt > claims.issuedAt);

        assert.equal(
            claims.expiresAt - claims.issuedAt,
            900
        );

        const cookie = getCookie(response, REFRESH_COOKIE);

        assert.ok(cookie);
        assert.match(cookie, /HttpOnly/i);
        assert.match(cookie, /SameSite=Strict/i);
        assert.match(cookie, /Path=\/api\/v1/i);
        assert.match(cookie, /Max-Age=/i);
    });

    test("PENDING merchant can login with ONBOARDING_ONLY access", async () => {
        const payload = createMerchantPayload();
        const merchant = await registerMerchant(payload);

        const response = await loginMerchant(payload);

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);
        assert.equal(response.body.data.accessLevel, "ONBOARDING_ONLY");
        assert.equal(response.body.data.merchant.id, merchant.id);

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

        const response = await loginMerchant(payload);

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
        assert.equal(sessionResult.rows[0].merchant_id, merchant.id);
        assert.equal(sessionResult.rows[0].revoked_at, null);

        assert.ok(
            new Date(sessionResult.rows[0].absolute_expires_at).getTime()
            > Date.now()
        );

        const refreshResult = await pool.query(
            `SELECT id, session_id, token_hash, expires_at,
                    consumed_at, revoked_at
             FROM public.merchant_refresh_tokens
             WHERE session_id = $1`,
            [authentication.sessionId]
        );

        assert.equal(refreshResult.rowCount, 1);

        const storedToken = refreshResult.rows[0];

        assert.equal(storedToken.session_id, authentication.sessionId);
        assert.equal(storedToken.token_hash, refreshTokenHash);
        assert.notEqual(storedToken.token_hash, refreshToken);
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
        assert.equal(response.body.error.code, "INVALID_CREDENTIALS");
        assert.equal(getCookie(response, REFRESH_COOKIE), undefined);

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
        assert.equal(response.body.error.code, "INVALID_CREDENTIALS");
        assert.equal(getCookie(response, REFRESH_COOKIE), undefined);
    });

    test("rejects login for a SUSPENDED merchant", async () => {
        const payload = createMerchantPayload();
        const merchant = await registerMerchant(payload);

        await activateMerchant(merchant.id);
        await suspendMerchant(merchant.id);

        const response = await loginMerchant(payload);

        assert.equal(response.status, 403);
        assert.equal(getCookie(response, REFRESH_COOKIE), undefined);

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
        assert.equal(response.body.error.code, "VALIDATION_ERROR");
    });

    test("rejects login when password is missing", async () => {
        const response = await request(service.app)
            .post(LOGIN_URL)
            .send({
                email: "merchant@example.com"
            });

        assert.equal(response.status, 400);
        assert.equal(response.body.error.code, "VALIDATION_ERROR");
    });

    // ==================================================
    // REFRESH TOKEN TESTS
    // ==================================================

    test("successfully rotates refresh token and persists replacement", async () => {
        const {
            merchant,
            sessionId,
            refreshToken
        } = await createActiveMerchantSession();

        const oldRefreshTokenHash = hashToken(refreshToken);

        const response = await request(service.app)
            .post(REFRESH_URL)
            .set("Cookie", `${REFRESH_COOKIE}=${refreshToken}`);

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);

        const authentication = response.body.data.authentication;

        assert.equal(authentication.sessionId, sessionId);
        assert.ok(authentication.accessToken);
        assert.ok(authentication.refreshTokenExpiresAt);
        assert.equal(authentication.refreshToken, undefined);

        const newCookie = getCookie(response, REFRESH_COOKIE);

        assert.ok(newCookie);
        assert.match(newCookie, /HttpOnly/i);
        assert.match(newCookie, /SameSite=Strict/i);
        assert.match(newCookie, /Path=\/api\/v1/i);

        const newRefreshToken = getCookieValue(newCookie);
        const newRefreshTokenHash = hashToken(newRefreshToken);

        assert.notEqual(newRefreshToken, refreshToken);
        assert.notEqual(newRefreshTokenHash, oldRefreshTokenHash);

        const tokenResult = await pool.query(
            `SELECT id, token_hash, consumed_at, revoked_at,
                    replaced_by_token_id
             FROM public.merchant_refresh_tokens
             WHERE session_id = $1`,
            [sessionId]
        );

        assert.equal(tokenResult.rowCount, 2);

        const oldToken = tokenResult.rows.find(
            token => token.token_hash === oldRefreshTokenHash
        );

        const newToken = tokenResult.rows.find(
            token => token.token_hash === newRefreshTokenHash
        );

        assert.ok(oldToken);
        assert.ok(newToken);

        assert.ok(oldToken.consumed_at);
        assert.equal(oldToken.revoked_at, null);
        assert.equal(oldToken.replaced_by_token_id, newToken.id);

        assert.equal(newToken.consumed_at, null);
        assert.equal(newToken.revoked_at, null);

        const claims = verifyAccessToken(authentication.accessToken);

        assert.equal(claims.merchantId, merchant.id);
        assert.equal(claims.sessionId, sessionId);
    });

    test("rejects refresh request when refresh cookie is missing", async () => {
        const response = await request(service.app)
            .post(REFRESH_URL);

        assert.equal(response.status, 401);
        assert.equal(response.body.success, false);

        assert.equal(
            response.body.error.code,
            "REFRESH_TOKEN_MISSING"
        );
    });

    test("rejects an unknown refresh token", async () => {
        const response = await request(service.app)
            .post(REFRESH_URL)
            .set(
                "Cookie",
                `${REFRESH_COOKIE}=${randomUUID()}`
            );

        assert.equal(response.status, 401);
        assert.equal(response.body.success, false);

        assert.equal(
            response.body.error.code,
            "INVALID_REFRESH_TOKEN"
        );
    });

    test("detects refresh token reuse and revokes the session", async () => {
        const {
            sessionId,
            refreshToken
        } = await createActiveMerchantSession();

        // First use: token rotation should succeed.
        const firstResponse = await request(service.app)
            .post(REFRESH_URL)
            .set("Cookie", `${REFRESH_COOKIE}=${refreshToken}`);

        assert.equal(firstResponse.status, 200);

        // Second use: the original token has already been consumed.
        const reuseResponse = await request(service.app)
            .post(REFRESH_URL)
            .set("Cookie", `${REFRESH_COOKIE}=${refreshToken}`);

        assert.equal(reuseResponse.status, 401);
        assert.equal(reuseResponse.body.success, false);

        assert.equal(
            reuseResponse.body.error.code,
            "REFRESH_TOKEN_REUSE_DETECTED"
        );

        const sessionResult = await pool.query(
            `SELECT revoked_at
             FROM public.merchant_sessions
             WHERE id = $1`,
            [sessionId]
        );

        assert.equal(sessionResult.rowCount, 1);
        assert.ok(sessionResult.rows[0].revoked_at);

        const refreshTokensResult = await pool.query(
            `SELECT revoked_at
             FROM public.merchant_refresh_tokens
             WHERE session_id = $1`,
            [sessionId]
        );

        assert.ok(refreshTokensResult.rowCount >= 2);

        for (const token of refreshTokensResult.rows) {
            assert.ok(token.revoked_at);
        }
    });

    // ==================================================
    // LOGOUT TESTS
    // ==================================================

    test("successfully logs out merchant and revokes session and refresh tokens", async () => {
        const {
            merchant,
            sessionId,
            refreshToken,
            response: loginResponse
        } = await createActiveMerchantSession();

        const accessToken =
            loginResponse.body.data.authentication.accessToken;

        assert.ok(accessToken);

        const logoutResponse = await request(service.app)
            .post(LOGOUT_URL)
            .set("Authorization", `Bearer ${accessToken}`);

        assert.equal(logoutResponse.status, 200);
        assert.equal(logoutResponse.body.success, true);
        assert.equal(
            logoutResponse.body.message,
            "Logout successful"
        );

        // Verify refresh cookie was cleared.
        const clearedCookie = getCookie(
            logoutResponse,
            REFRESH_COOKIE
        );

        assert.ok(clearedCookie);
        assert.match(clearedCookie, /HttpOnly/i);
        assert.match(clearedCookie, /Path=\/api\/v1/i);
        assert.match(clearedCookie, /SameSite=Strict/i);

        // Verify session has been revoked.
        const sessionResult = await pool.query(
            `SELECT id, merchant_id, revoked_at
             FROM public.merchant_sessions
             WHERE id = $1`,
            [sessionId]
        );

        assert.equal(sessionResult.rowCount, 1);
        assert.equal(sessionResult.rows[0].merchant_id, merchant.id);
        assert.ok(sessionResult.rows[0].revoked_at);

        // Verify all refresh tokens belonging to this session
        // have been revoked.
        const refreshTokensResult = await pool.query(
            `SELECT id, token_hash, revoked_at
             FROM public.merchant_refresh_tokens
             WHERE session_id = $1`,
            [sessionId]
        );

        assert.ok(refreshTokensResult.rowCount >= 1);

        for (const token of refreshTokensResult.rows) {
            assert.ok(token.revoked_at);
        }

        // The original refresh token must no longer work.
        const refreshResponse = await request(service.app)
            .post(REFRESH_URL)
            .set(
                "Cookie",
                `${REFRESH_COOKIE}=${refreshToken}`
            );

        assert.equal(refreshResponse.status, 401);
        assert.equal(refreshResponse.body.success, false);
        assert.equal(
            refreshResponse.body.error.code,
            "SESSION_REVOKED"
        );
    });

    test("rejects logout when access token is missing", async () => {
        const response = await request(service.app)
            .post(LOGOUT_URL);

        assert.equal(response.status, 401);
        assert.equal(response.body.success, false);

        assert.equal(
            response.body.error.code,
            "ACCESS_TOKEN_MISSING"
        );
    });

    test("rejects logout when access token is invalid", async () => {
        const response = await request(service.app)
            .post(LOGOUT_URL)
            .set("Authorization", "Bearer invalid-access-token");

        assert.equal(response.status, 401);
        assert.equal(response.body.success, false);
    });

    test("rejects reuse of access token after logout", async () => {
        const {
            response: loginResponse,
            sessionId
        } = await createActiveMerchantSession();

        const accessToken =
            loginResponse.body.data.authentication.accessToken;

        // First logout should succeed.
        const firstLogoutResponse = await request(service.app)
            .post(LOGOUT_URL)
            .set("Authorization", `Bearer ${accessToken}`);

        assert.equal(firstLogoutResponse.status, 200);

        // The same access token must no longer authenticate.
        const secondLogoutResponse = await request(service.app)
            .post(LOGOUT_URL)
            .set("Authorization", `Bearer ${accessToken}`);

        assert.equal(secondLogoutResponse.status, 401);
        assert.equal(secondLogoutResponse.body.success, false);

        assert.equal(
            secondLogoutResponse.body.error.code,
            "SESSION_REVOKED"
        );

        const sessionResult = await pool.query(
            `SELECT revoked_at
             FROM public.merchant_sessions
             WHERE id = $1`,
            [sessionId]
        );

        assert.equal(sessionResult.rowCount, 1);
        assert.ok(sessionResult.rows[0].revoked_at);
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