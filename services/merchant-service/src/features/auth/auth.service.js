
const crypto = require("crypto");

const { pool } = require("../../database/connection");

const sessionRepository = require("../sessions/session.repository");
const refreshTokenRepository = require("../sessions/refresh-token.repository");

const createMerchantSession = async ({
    merchantId,
    ipAddress,
    userAgent
}) => {
    const now = Date.now();

    const refreshToken = crypto.randomBytes(32).toString("base64url");

    const tokenHash = crypto
        .createHash("sha256")
        .update(refreshToken)
        .digest("hex");

    const sessionExpiresAt = new Date(
        now + 30 * 24 * 60 * 60 * 1000
    );

    const refreshTokenExpiresAt = new Date(
        Math.min(
            now + 7 * 24 * 60 * 60 * 1000,
            sessionExpiresAt.getTime()
        )
    );

    const client = await pool.connect();
    let clientDestroyed = false;

    try {
        await client.query("BEGIN");

        const session = await sessionRepository.createSession(
            {
                merchant_id: merchantId,
                absolute_expires_at: sessionExpiresAt,
                ip_address: ipAddress || null,
                user_agent: userAgent || null
            },
            client
        );

        if (!session) {
            throw new Error("Failed to create merchant session");
        }

        const refreshTokenRecord =
            await refreshTokenRepository.createRefreshToken(
                {
                    session_id: session.id,
                    token_hash: tokenHash,
                    expires_at: refreshTokenExpiresAt
                },
                client
            );

        if (!refreshTokenRecord) {
            throw new Error("Failed to create refresh token");
        }

        await client.query("COMMIT");

        return {
            sessionId: session.id,
            refreshToken,
            refreshTokenExpiresAt
        };

    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackError) {
            client.release(true);
            clientDestroyed = true;
            throw new AggregateError(
                [error, rollbackError],
                "Session creation failed and transaction rollback also failed"
            );
        }

        throw error;

    } finally {
        if (!clientDestroyed) {
            client.release();
        }
    }
};

module.exports = {
    createMerchantSession
};
