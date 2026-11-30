
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const PRIVATE_KEY_PATH = path.resolve(
    __dirname,
    "../../../keys/private.pem"
);

const PUBLIC_KEY_PATH = path.resolve(
    __dirname,
    "../../../keys/public.pem"
);

const PRIVATE_KEY = fs.readFileSync(PRIVATE_KEY_PATH, "utf8");
const PUBLIC_KEY = fs.readFileSync(PUBLIC_KEY_PATH, "utf8");

const ISSUER = process.env.JWT_ISSUER || "merchant-service";
const AUDIENCE = process.env.JWT_AUDIENCE || "payment-gateway-api";
const KEY_ID = process.env.JWT_KEY_ID || "merchant-rsa-2026-01";

const ACCESS_TOKEN_EXPIRY = "15m";

class AccessTokenError extends Error {
    constructor(message = "Invalid access token") {
        super(message);
        this.name = "AccessTokenError";
        this.code = "INVALID_ACCESS_TOKEN";
        this.statusCode = 401;
    }
}

const createAccessToken = ({ merchantId, sessionId } = {}) => {
    if (
        typeof merchantId !== "string" ||
        !merchantId.trim() ||
        typeof sessionId !== "string" ||
        !sessionId.trim()
    ) {
        throw new TypeError("Valid merchantId and sessionId are required");
    }

    return jwt.sign(
        {
            sid: sessionId
        },
        PRIVATE_KEY,
        {
            algorithm: "RS256",
            expiresIn: ACCESS_TOKEN_EXPIRY,
            issuer: ISSUER,
            audience: AUDIENCE,
            subject: merchantId,
            jwtid: crypto.randomUUID(),
            keyid: KEY_ID
        }
    );
};

const verifyAccessToken = (token) => {
    if (typeof token !== "string" || !token.trim()) {
        throw new AccessTokenError();
    }

    try {
        const decoded = jwt.verify(token, PUBLIC_KEY, {
            algorithms: ["RS256"],
            issuer: ISSUER,
            audience: AUDIENCE
        });

        if (
            typeof decoded === "string" ||
            typeof decoded.sub !== "string" ||
            typeof decoded.sid !== "string" ||
            typeof decoded.jti !== "string" ||
            typeof decoded.iat !== "number" ||
            typeof decoded.exp !== "number"
        ) {
            throw new AccessTokenError();
        }

        if (decoded.exp - decoded.iat !== 15 * 60) {
            throw new AccessTokenError();
        }

        const header = jwt.decode(token, { complete: true })?.header;

        if (!header || header.kid !== KEY_ID || header.typ !== "JWT") {
            throw new AccessTokenError();
        }

        return {
            merchantId: decoded.sub,
            sessionId: decoded.sid,
            tokenId: decoded.jti,
            issuedAt: decoded.iat,
            expiresAt: decoded.exp
        };
    } catch (error) {
        if (error instanceof AccessTokenError) {
            throw error;
        }

        throw new AccessTokenError();
    }
};

module.exports = {
    createAccessToken,
    verifyAccessToken,
    AccessTokenError
};
