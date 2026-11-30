
const {
    verifyAccessToken,
    AccessTokenError
} = require("../security/tokens/access-token.service");

const sessionRepository = require("../features/sessions/session.repository");

const { AuthError } = require("../features/auth/errors/auth.errors");

const authenticateMerchant = async (req, res, next) => {
    try {
        const authorization = req.headers.authorization;

        if (!authorization || !authorization.startsWith("Bearer ")) {
            throw new AuthError(
                "Access token is required",
                "ACCESS_TOKEN_MISSING"
            );
        }

        const accessToken = authorization.slice(7).trim();

        if (!accessToken) {
            throw new AuthError(
                "Access token is required",
                "ACCESS_TOKEN_MISSING"
            );
        }

        const decodedToken = verifyAccessToken(accessToken);

        const session = await sessionRepository.findSessionById({
            sessionId: decodedToken.sessionId
        });

        if (!session) {
            throw new AuthError(
                "Session not found",
                "INVALID_SESSION"
            );
        }

        if (session.merchant_id !== decodedToken.merchantId) {
            throw new AuthError(
                "Invalid session",
                "INVALID_SESSION"
            );
        }

        if (session.revoked_at) {
            throw new AuthError(
                "Session has been revoked",
                "SESSION_REVOKED"
            );
        }

        if (new Date(session.absolute_expires_at) <= new Date()) {
            throw new AuthError(
                "Session has expired",
                "SESSION_EXPIRED"
            );
        }

        req.auth = {
            merchantId: decodedToken.merchantId,
            sessionId: decodedToken.sessionId,
            tokenId: decodedToken.tokenId
        };

        return next();

    } catch (error) {
        if (
            error instanceof AuthError ||
            error instanceof AccessTokenError
        ) {
            return next(error);
        }

        return next(error);
    }
};

module.exports = {
    authenticateMerchant
};
