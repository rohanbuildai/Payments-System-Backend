
const { test, assert } = require("@payment-gateway/testing");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const {
    createAccessToken,
    verifyAccessToken,
    AccessTokenError
} = require("../../../src/security/tokens/access-token.service");

// Load RSA keys from merchant-service/keys
const privateKey = fs.readFileSync(
    path.resolve(__dirname, "../../../keys/private.pem"),
    "utf8"
);

const publicKey = fs.readFileSync(
    path.resolve(__dirname, "../../../keys/public.pem"),
    "utf8"
);

const merchantId = crypto.randomUUID();
const sessionId = crypto.randomUUID();

const ISSUER = process.env.JWT_ISSUER || "merchant-service";
const AUDIENCE = process.env.JWT_AUDIENCE || "payment-gateway-api";
const KEY_ID = process.env.JWT_KEY_ID || "merchant-rsa-2026-01";

// Helper to generate custom JWTs for negative tests
const createCustomToken = (payload = {}, options = {}) => {
    return jwt.sign(payload, options.privateKey || privateKey, {
        algorithm: options.algorithm || "RS256",
        issuer: options.issuer || ISSUER,
        audience: options.audience || AUDIENCE,
        subject: options.subject || merchantId,
        jwtid: options.jwtid || crypto.randomUUID(),
        keyid: options.keyid || KEY_ID,
        expiresIn: options.expiresIn || "15m"
    });
};

// 1. Successful token generation
test("creates a valid RS256 access token", () => {
    const token = createAccessToken({ merchantId, sessionId });

    assert.equal(typeof token, "string");

    const decoded = jwt.verify(token, publicKey, {
        algorithms: ["RS256"],
        issuer: ISSUER,
        audience: AUDIENCE
    });

    assert.equal(decoded.sub, merchantId);
    assert.equal(decoded.sid, sessionId);
    assert.equal(typeof decoded.jti, "string");
});

// 2. Successful token verification
test("verifies a valid access token", () => {
    const token = createAccessToken({ merchantId, sessionId });
    const result = verifyAccessToken(token);
    const decoded = jwt.decode(token);

    assert.deepEqual(result, {
        merchantId,
        sessionId,
        tokenId: decoded.jti,
        issuedAt: decoded.iat,
        expiresAt: decoded.exp
    });
});

// 3. Expiry validation
test("creates access tokens with 15-minute expiry", () => {
    const token = createAccessToken({ merchantId, sessionId });
    const decoded = jwt.decode(token);

    assert.equal(decoded.exp - decoded.iat, 900);
});

// 4. Algorithm and key ID validation
test("creates tokens with RS256 algorithm and correct key ID", () => {
    const token = createAccessToken({ merchantId, sessionId });
    const decoded = jwt.decode(token, { complete: true });

    assert.equal(decoded.header.alg, "RS256");
    assert.equal(decoded.header.typ, "JWT");
    assert.equal(decoded.header.kid, KEY_ID);
});

// 5. Invalid merchant ID
test("rejects invalid merchant ID", () => {
    assert.throws(
        () => createAccessToken({ merchantId: "", sessionId }),
        TypeError
    );
});

// 6. Invalid session ID
test("rejects invalid session ID", () => {
    assert.throws(
        () => createAccessToken({ merchantId, sessionId: "" }),
        TypeError
    );
});

// 7. Missing token
test("rejects missing token", () => {
    assert.throws(
        () => verifyAccessToken(),
        AccessTokenError
    );
});

// 8. Malformed token
test("rejects malformed token", () => {
    assert.throws(
        () => verifyAccessToken("invalid.jwt.token"),
        AccessTokenError
    );
});

// 9. Tampered payload
test("rejects tampered token payload", () => {
    const token = createAccessToken({ merchantId, sessionId });
    const parts = token.split(".");

    parts[1] = Buffer.from(
        JSON.stringify({
            sub: crypto.randomUUID(),
            sid: sessionId
        })
    ).toString("base64url");

    assert.throws(
        () => verifyAccessToken(parts.join(".")),
        AccessTokenError
    );
});

// 10. Different signing key
test("rejects token signed with another private key", () => {
    const anotherKey = crypto.generateKeyPairSync("rsa", {
        modulusLength: 2048,
        privateKeyEncoding: {
            type: "pkcs8",
            format: "pem"
        }
    }).privateKey;

    const token = createCustomToken(
        { sid: sessionId },
        { privateKey: anotherKey }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 11. Expired token
test("rejects expired token", () => {
    const token = createCustomToken(
        { sid: sessionId },
        { expiresIn: "-1s" }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 12. Wrong issuer
test("rejects wrong issuer", () => {
    const token = createCustomToken(
        { sid: sessionId },
        { issuer: "another-service" }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 13. Wrong audience
test("rejects wrong audience", () => {
    const token = createCustomToken(
        { sid: sessionId },
        { audience: "another-api" }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 14. Wrong algorithm
test("rejects HS256 algorithm", () => {
    const token = jwt.sign(
        { sid: sessionId },
        "test-secret",
        {
            algorithm: "HS256",
            issuer: ISSUER,
            audience: AUDIENCE,
            subject: merchantId,
            jwtid: crypto.randomUUID()
        }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 15. Missing session ID
test("rejects token with missing session ID", () => {
    const token = createCustomToken({});

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 16. Missing JWT ID
test("rejects token with missing JWT ID", () => {
    const token = jwt.sign(
        { sid: sessionId },
        privateKey,
        {
            algorithm: "RS256",
            issuer: ISSUER,
            audience: AUDIENCE,
            subject: merchantId,
            keyid: KEY_ID,
            expiresIn: "15m"
        }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});

// 17. Incorrect key ID
test("rejects token with incorrect key ID", () => {
    const token = createCustomToken(
        { sid: sessionId },
        { keyid: "unknown-key" }
    );

    assert.throws(
        () => verifyAccessToken(token),
        AccessTokenError
    );
});
