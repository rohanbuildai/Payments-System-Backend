
const { pool } = require("../../database/connection");

const merchantRepository = require("./merchant.repository");
const { MerchantError } = require("./errors/merchant.errors");

const { createAccessToken } = require("../../security/tokens/access-token.service") ;

const sessionRepository = require("../sessions/session.repository");
const refreshTokenRepository = require("../sessions/refresh-token.repository");

const { AuthError } = require("../auth/errors/auth.errors");

const {
    hashPassword,
    verifyPassword
} = require("../../security/password/password.service");

const {
    getDummyPasswordHash
} = require("../../security/password/dummy-password.service");

const authService = require("../auth/auth.service");

const { createLogger } = require("@payment-gateway/logger");

const logger = createLogger({
    serviceName: "merchant-service",
});

const registerMerchant = async (merchantData) => {
    let client = null;
    let transactionStarted = false;
    let destroyClient = false;

    try {
        const existingMerchant =
            await merchantRepository.findMerchantByEmail(merchantData.email);

        if (existingMerchant) {
            throw new MerchantError(
                "A merchant with this email already exists",
                "MERCHANT_ALREADY_EXISTS",
                409
            );
        }

        const hashedPassword = await hashPassword(merchantData.password);

        client = await pool.connect();

        await client.query("BEGIN");
        transactionStarted = true;

        const merchant = await merchantRepository.createMerchant({
            business_name: merchantData.business_name,
            contact_name: merchantData.contact_name,
            email: merchantData.email,
            phone: merchantData.phone,
            business_type: merchantData.business_type
        }, client);

        await merchantRepository.createMerchantCredentials({
            merchant_id: merchant.id,
            password_hash: hashedPassword
        }, client);

        await client.query("COMMIT");
        transactionStarted = false;

        return merchant;

    } catch (error) {
        if (client && transactionStarted) {
            try {
                await client.query("ROLLBACK");
                transactionStarted = false;

            } catch (rollbackError) {
                destroyClient = true;

                logger.error(
                    {
                        err: rollbackError,
                        originalError: error
                    },
                    "Failed to rollback merchant registration transaction"
                );
            }
        }

        if (
            error.code === "23505" &&
            error.constraint === "merchants_email_unique_idx"
        ) {
            throw new MerchantError(
                "A merchant with this email already exists",
                "MERCHANT_ALREADY_EXISTS",
                409
            );
        }

        throw error;

    } finally {
        if (client) {
            client.release(destroyClient);
        }
    }
};


const loginMerchant = async (
    merchantData,
    { ipAddress, userAgent } = {}
) => {
    const existingMerchant =
        await merchantRepository.findMerchantForLogin(merchantData.email);

    const passwordHash = existingMerchant
        ? existingMerchant.password_hash
        : getDummyPasswordHash();

    const isPasswordValid = await verifyPassword(
        merchantData.password,
        passwordHash
    );

    if (!isPasswordValid || !existingMerchant) {
        throw new MerchantError(
            "Invalid email or password",
            "INVALID_CREDENTIALS",
            401
        );
    }

    const merchantResponse = {
        id: existingMerchant.id,
        businessName: existingMerchant.business_name,
        contactName: existingMerchant.contact_name,
        email: existingMerchant.email,
        phone: existingMerchant.phone,
        businessType: existingMerchant.business_type,
        status: existingMerchant.status
    };

    let accessLevel;

    switch (existingMerchant.status) {
        case "ACTIVE":
            accessLevel = "FULL";
            break;

        case "PENDING":
            accessLevel = "ONBOARDING_ONLY";
            break;

        case "SUSPENDED":
            throw new MerchantError(
                "Your account is suspended, you cannot login",
                "SUSPENDED_ACCOUNT",
                403
            );

        case "REJECTED":
            throw new MerchantError(
                "Your account is rejected, you cannot login",
                "REJECTED_ACCOUNT",
                403
            );

        default:
            throw new MerchantError(
                "Invalid status",
                "INVALID_STATUS",
                403
            );
    }

    const session = await authService.createMerchantSession({
        merchantId: existingMerchant.id,
        ipAddress,
        userAgent
    });

    const accessToken = createAccessToken({
        merchantId: existingMerchant.id,
        sessionId: session.sessionId
    });

    return {
        accessLevel,
        merchant: merchantResponse,
        authentication: {
            accessToken,
            sessionId: session.sessionId,
            refreshToken: session.refreshToken,
            refreshTokenExpiresAt: session.refreshTokenExpiresAt
        }
    };
};

const logoutMerchantSession = async ({ merchantId, sessionId }) => {
    let client = null;
    let transactionStarted = false;
    let destroyClient = false;

    try {
        client = await pool.connect();

        await client.query("BEGIN");
        transactionStarted = true;

        const session = await sessionRepository.findSessionForUpdate(
            { sessionId },
            client
        );

        if (!session || session.merchant_id !== merchantId) {
            throw new AuthError(
                "Invalid session",
                "INVALID_SESSION"
            );
        }

        if (session.revoked_at) {
            throw new AuthError(
                "Session has already been revoked",
                "SESSION_REVOKED"
            );
        }

        if (new Date(session.absolute_expires_at) <= new Date()) {
            throw new AuthError(
                "Session has expired",
                "SESSION_EXPIRED"
            );
        }

        const revokedSession = await sessionRepository.revokeSession(
            { sessionId },
            client
        );

        if (!revokedSession) {
            throw new AuthError(
                "Session has already been revoked",
                "SESSION_REVOKED"
            );
        }

        await refreshTokenRepository.revokeAllRefreshTokensForSession(
            { sessionId },
            client
        );

        await client.query("COMMIT");
        transactionStarted = false;

        return {
            sessionId
        };

    } catch (error) {
        if (client && transactionStarted) {
            try {
                await client.query("ROLLBACK");
                transactionStarted = false;

            } catch (rollbackError) {
                destroyClient = true;

                logger.error(
                    {
                        err: rollbackError,
                        originalError: error
                    },
                    "Failed to rollback merchant logout transaction"
                );
            }
        }

        throw error;

    } finally {
        if (client) {
            client.release(destroyClient);
        }
    }
};

module.exports = {
    registerMerchant,
    loginMerchant ,
    logoutMerchantSession
};
