
const express = require("express");
const { test, assert, request } = require("@payment-gateway/testing");
const { before, beforeEach, after } = require("node:test");
const { randomUUID } = require("node:crypto");

if (!process.env.MERCHANT_TEST_DATABASE_URL) {
    test("authentication middleware integration tests require MERCHANT_TEST_DATABASE_URL", {
        skip: "Configure a dedicated test database."
    }, () => {});
} else {
    const { createLogger } = require("@payment-gateway/logger");

    const { createMerchantApp } = require("../../src/app");

    const {
        pool,
        closeDatabaseConnection
    } = require("../../src/database/connection");

    const authService = require("../../src/features/auth/auth.service");

    const {
        createAccessToken
    } = require("../../src/security/tokens/access-token.service");

    const {
        initializeDummyPasswordHash
    } = require("../../src/security/password/dummy-password.service");

    const {
        authenticateMerchant
    } = require("../../src/middleware/authenticate-merchant");

    const logger = createLogger({
        serviceName: "merchant-auth-middleware-integration-test",
        level: "silent"
    });

    const merchantService = createMerchantApp({ logger });

    const REGISTER_URL = "/api/v1/merchants/register";

    // ==================================================
    // PROTECTED TEST APPLICATION
    // ==================================================

    const protectedApp = express();

    protectedApp.get(
        "/protected",
        authenticateMerchant,
        (req, res) => {
            return res.status(200).json({
                success: true,
                data: {
                    authentication: req.auth
                }
            });
        }
    );

    // Error handler for the protected test application.
    protectedApp.use((error, req, res, next) => {
        if (res.headersSent) {
            return next(error);
        }

        const statusCode =
            Number.isInteger(error.statusCode) &&
            error.statusCode >= 400 &&
            error.statusCode < 500
                ? error.statusCode
                : 500;

        return res.status(statusCode).json({
            success: false,
            error: {
                code: error.code || "INTERNAL_SERVER_ERROR",
                message: statusCode === 500
                    ? "Internal server error"
                    : error.message
            }
        });
    });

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

    async function registerMerchant() {
        const response = await request(merchantService.app)
            .post(REGISTER_URL)
            .send(createMerchantPayload());

        assert.equal(response.status, 201);

        return response.body.data.merchant;
    }

    async function createSession(merchantId) {
        return authService.createMerchantSession({
            merchantId,
            ipAddress: "127.0.0.1",
            userAgent: "integration-test"
        });
    }

    function createToken(merchantId, sessionId) {
        return createAccessToken({
            merchantId,
            sessionId
        });
    }

    async function createAuthenticatedMerchant() {
        const merchant = await registerMerchant();

        const session = await createSession(merchant.id);

        const accessToken = createToken(
            merchant.id,
            session.sessionId
        );

        return {
            merchant,
            session,
            accessToken
        };
    }

    async function protectedRequest(accessToken) {
        return request(protectedApp)
            .get("/protected")
            .set("Authorization", `Bearer ${accessToken}`);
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
    // AUTHENTICATION INTEGRATION TESTS
    // ==================================================

    test("allows access with a valid access token and active session", async () => {
        const {
            merchant,
            session,
            accessToken
        } = await createAuthenticatedMerchant();

        const response = await protectedRequest(accessToken);

        assert.equal(response.status, 200);
        assert.equal(response.body.success, true);

        assert.equal(
            response.body.data.authentication.merchantId,
            merchant.id
        );

        assert.equal(
            response.body.data.authentication.sessionId,
            session.sessionId
        );

        assert.ok(
            response.body.data.authentication.tokenId
        );
    });

    test("rejects request when authorization header is missing", async () => {
        const response = await request(protectedApp)
            .get("/protected");

        assert.equal(response.status, 401);
        assert.equal(
            response.body.error.code,
            "ACCESS_TOKEN_MISSING"
        );
    });

    test("rejects request when access token is invalid", async () => {
        const response = await protectedRequest("invalid.token.value");

        assert.equal(response.status, 401);
        assert.equal(
            response.body.error.code,
            "INVALID_ACCESS_TOKEN"
        );
    });

    test("rejects request when session does not exist", async () => {
        const merchant = await registerMerchant();

        const accessToken = createToken(
            merchant.id,
            randomUUID()
        );

        const response = await protectedRequest(accessToken);

        assert.equal(response.status, 401);
        assert.equal(
            response.body.error.code,
            "INVALID_SESSION"
        );
    });

    test("rejects request when session belongs to another merchant", async () => {
        const merchantA = await registerMerchant();
        const merchantB = await registerMerchant();

        const session = await createSession(merchantB.id);

        const accessToken = createToken(
            merchantA.id,
            session.sessionId
        );

        const response = await protectedRequest(accessToken);

        assert.equal(response.status, 401);
        assert.equal(
            response.body.error.code,
            "INVALID_SESSION"
        );
    });

    test("rejects request when session has been revoked", async () => {
        const {
            session,
            accessToken
        } = await createAuthenticatedMerchant();

        await pool.query(
            `UPDATE public.merchant_sessions
             SET revoked_at = NOW()
             WHERE id = $1`,
            [session.sessionId]
        );

        const response = await protectedRequest(accessToken);

        assert.equal(response.status, 401);
        assert.equal(
            response.body.error.code,
            "SESSION_REVOKED"
        );
    });

    
    test("rejects request when session has expired", async () => {
        const {
            session,
            accessToken
        } = await createAuthenticatedMerchant();

        await pool.query(
            `UPDATE public.merchant_sessions
            SET absolute_expires_at = NOW() + INTERVAL '1 second'
            WHERE id = $1`,
            [session.sessionId]
        );

        await new Promise(resolve => setTimeout(resolve, 1200));

        const response = await protectedRequest(accessToken);

        assert.equal(response.status, 401);
        assert.equal(
            response.body.error.code,
            "SESSION_EXPIRED"
        );
    });

}
