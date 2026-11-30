
const crypto = require("crypto");

const { pool } = require("../../database/connection");
const { createAccessToken } = require("../../security/tokens/access-token.service");

const { AuthError } = require("./errors/auth.errors");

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


const refreshMerchantSession = async ({
    refreshToken
}) => {
    const refreshTokenHash = crypto
        .createHash("sha256")
        .update(refreshToken)
        .digest("hex");

    const existingRefreshToken =
        await refreshTokenRepository.findRefreshTokenByHash({
            token_hash: refreshTokenHash
        });

    if (!existingRefreshToken) {
        throw new AuthError(
            "Refresh token not found",
            "INVALID_REFRESH_TOKEN"
        );
    }

    const client = await pool.connect();

    let transactionStarted = false;
    let reuseDetected = false;
    let result = null;

    try {
        await client.query("BEGIN");
        transactionStarted = true;

        const session = await sessionRepository.findSessionForUpdate({
            sessionId: existingRefreshToken.session_id
        }, client);

        if (!session) {
            throw new AuthError(
                "Session not found",
                "INVALID_SESSION"
            );
        }

        const userRefreshToken =
            await refreshTokenRepository.findRefreshTokenForUpdate({
                token_hash: refreshTokenHash
            }, client);

        if (!userRefreshToken) {
            throw new AuthError(
                "Refresh token not found",
                "INVALID_REFRESH_TOKEN"
            );
        }

        if (userRefreshToken.consumed_at) {
            await sessionRepository.revokeSession({
                sessionId: session.id
            }, client);

            await refreshTokenRepository.revokeAllRefreshTokensForSession({
                sessionId: session.id
            }, client);

            await client.query("COMMIT");
            transactionStarted = false;
            reuseDetected = true;

        } else {
            if (session.revoked_at) {
                throw new AuthError(
                    "Session has been revoked",
                    "SESSION_REVOKED"
                );
            }

            if (userRefreshToken.revoked_at) {
                throw new AuthError(
                    "Refresh token has been revoked",
                    "REFRESH_TOKEN_REVOKED"
                );
            }

            const now = new Date();

            if (new Date(userRefreshToken.expires_at) <= now) {
                throw new AuthError(
                    "Refresh token has expired",
                    "REFRESH_TOKEN_EXPIRED"
                );
            }

            if (new Date(session.absolute_expires_at) <= now) {
                throw new AuthError(
                    "Session has expired",
                    "SESSION_EXPIRED"
                );
            }

            const newRefreshToken = crypto.randomBytes(32).toString("base64url");

            const newRefreshTokenHash = crypto
                .createHash("sha256")
                .update(newRefreshToken)
                .digest("hex");

            const sevenDays = 7 * 24 * 60 * 60 * 1000;

            const refreshTokenExpiresAt = new Date(
                Math.min(
                    now.getTime() + sevenDays,
                    new Date(session.absolute_expires_at).getTime()
                )
            );

            const createdRefreshToken =
                await refreshTokenRepository.createRefreshToken({
                    session_id: session.id,
                    token_hash: newRefreshTokenHash,
                    expires_at: refreshTokenExpiresAt
                }, client);

            if (!createdRefreshToken) {
                throw new Error("Failed to create replacement refresh token");
            }

            const consumed = await refreshTokenRepository.consumeRefreshToken({
                tokenId: userRefreshToken.id,
                replacementTokenId: createdRefreshToken.id
            }, client);

            if (!consumed) {
                throw new Error("Unable to rotate refresh token");
            }

            const accessToken = createAccessToken({
                merchantId: session.merchant_id,
                sessionId: session.id
            });

            await client.query("COMMIT");
            transactionStarted = false;

            result = {
                sessionId: session.id,
                accessToken,
                refreshToken: newRefreshToken,
                refreshTokenExpiresAt
            };
        }

    } catch (error) {
        if (transactionStarted) {
            await client.query("ROLLBACK");
        }

        throw error;

    } finally {
        client.release();
    }

    if (reuseDetected) {
        throw new AuthError(
            "Refresh token reuse detected. Session has been revoked.",
            "REFRESH_TOKEN_REUSE_DETECTED"
        );
    }

    return result;
};


module.exports = {
    createMerchantSession,
    refreshMerchantSession
};
