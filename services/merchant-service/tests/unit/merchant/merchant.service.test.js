const { test, assert } = require("@payment-gateway/testing");
const argon2 = require("argon2");

const { pool } = require("../../../src/database/connection");

const merchantRepository = require(
    "../../../src/features/merchants/merchant.repository"
);

const authService = require(
    "../../../src/features/auth/auth.service"
);

const sessionRepository = require(
    "../../../src/features/sessions/session.repository"
);

const refreshTokenRepository = require(
    "../../../src/features/sessions/refresh-token.repository"
);

const {
    registerMerchant,
    loginMerchant,
    logoutMerchantSession
} = require("../../../src/features/merchants/merchant.service");

const {
    MerchantError
} = require("../../../src/features/merchants/errors/merchant.errors");

const {
    AuthError
} = require("../../../src/features/auth/errors/auth.errors");

const {
    verifyAccessToken
} = require("../../../src/security/tokens/access-token.service");

const merchantData = {
    business_name: "Tech Solutions",
    contact_name: "Rohan Singh",
    email: "rohan@example.com",
    phone: "+919876543210",
    business_type: "Technology",
    password: "SecurePassword@123"
};

const loginData = {
    email: merchantData.email,
    password: merchantData.password
};

const requestContext = {
    ipAddress: "127.0.0.1",
    userAgent: "Mozilla/5.0"
};

const mockSession = {
    sessionId: "22222222-2222-4222-8222-222222222222",
    refreshToken: "mock-refresh-token",
    refreshTokenExpiresAt: new Date("2026-12-06T10:00:00.000Z")
};

// Generate one inexpensive Argon2 test hash and reuse it.
let testPasswordHashPromise;

async function getTestPasswordHash() {
    if (!testPasswordHashPromise) {
        testPasswordHashPromise = argon2.hash(merchantData.password, {
            type: argon2.argon2id,
            memoryCost: 1024,
            timeCost: 1,
            parallelism: 1
        });
    }

    return testPasswordHashPromise;
}

async function createExistingMerchant(status = "ACTIVE") {
    return {
        id: "merchant-uuid",
        business_name: merchantData.business_name,
        contact_name: merchantData.contact_name,
        email: merchantData.email,
        phone: merchantData.phone,
        business_type: merchantData.business_type,
        status,
        password_hash: await getTestPasswordHash(),
        password_changed_at: new Date()
    };
}

// Validate the access token generated during login.
function assertValidLoginAuthentication(authentication, merchantId) {
    assert.equal(typeof authentication.accessToken, "string");
    assert.ok(authentication.accessToken.length > 0);

    assert.equal(authentication.sessionId, mockSession.sessionId);
    assert.equal(authentication.refreshToken, mockSession.refreshToken);

    assert.deepEqual(
        authentication.refreshTokenExpiresAt,
        mockSession.refreshTokenExpiresAt
    );

    const decodedToken = verifyAccessToken(authentication.accessToken);

    assert.equal(decodedToken.merchantId, merchantId);
    assert.equal(decodedToken.sessionId, mockSession.sessionId);

    assert.equal(typeof decodedToken.tokenId, "string");
    assert.equal(typeof decodedToken.issuedAt, "number");
    assert.equal(typeof decodedToken.expiresAt, "number");

    assert.equal(
        decodedToken.expiresAt - decodedToken.issuedAt,
        900
    );
}

async function withRepositoryStubs(stubs, callback) {
    const originals = {};

    for (const [methodName, implementation] of Object.entries(stubs)) {
        originals[methodName] = merchantRepository[methodName];
        merchantRepository[methodName] = implementation;
    }

    try {
        return await callback();
    } finally {
        for (const [methodName, original] of Object.entries(originals)) {
            merchantRepository[methodName] = original;
        }
    }
}

async function withAuthServiceStub(implementation, callback) {
    const original = authService.createMerchantSession;

    authService.createMerchantSession = implementation;

    try {
        return await callback();
    } finally {
        authService.createMerchantSession = original;
    }
}

async function withPoolClient(client, callback) {
    const originalConnect = pool.connect;
    pool.connect = async () => client;

    try {
        return await callback();
    } finally {
        pool.connect = originalConnect;
    }
}

function createFakeClient({ failRollback = false } = {}) {
    const queries = [];
    const releaseCalls = [];

    const client = {
        query: async query => {
            const normalizedQuery = query.trim().toUpperCase();
            queries.push(normalizedQuery);

            if (normalizedQuery === "ROLLBACK" && failRollback) {
                throw new Error("Rollback failed");
            }

            return { rows: [], rowCount: 0 };
        },

        release: destroy => {
            releaseCalls.push(destroy);
        }
    };

    return { client, queries, releaseCalls };
}

async function withLogoutRepositoryStubs(stubs, callback) {
    const repositories = {
        sessionRepository,
        refreshTokenRepository
    };

    const originals = {};

    for (const [repositoryName, methods] of Object.entries(stubs)) {
        const repository = repositories[repositoryName];

        for (const [methodName, implementation] of Object.entries(methods)) {
            originals[`${repositoryName}.${methodName}`] =
                repository[methodName];

            repository[methodName] = implementation;
        }
    }

    try {
        return await callback();
    } finally {
        for (const [key, original] of Object.entries(originals)) {
            const [repositoryName, methodName] = key.split(".");
            repositories[repositoryName][methodName] = original;
        }
    }
}

// ============================================================
// REGISTRATION TESTS
// ============================================================

test("rejects an email that already exists without opening a transaction", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    let connectCalled = false;
    let createMerchantCalled = false;

    await withPoolClient(client, async () => {
        const originalConnect = pool.connect;

        pool.connect = async () => {
            connectCalled = true;
            return client;
        };

        try {
            await withRepositoryStubs({
                findMerchantByEmail: async () => ({
                    id: "existing-merchant"
                }),

                createMerchant: async () => {
                    createMerchantCalled = true;
                }
            }, async () => {
                await assert.rejects(
                    registerMerchant(merchantData),
                    error => {
                        assert.ok(error instanceof MerchantError);
                        assert.equal(error.code, "MERCHANT_ALREADY_EXISTS");
                        assert.equal(error.statusCode, 409);
                        return true;
                    }
                );
            });
        } finally {
            pool.connect = originalConnect;
        }
    });

    assert.equal(connectCalled, false);
    assert.equal(createMerchantCalled, false);
    assert.deepEqual(queries, []);
    assert.deepEqual(releaseCalls, []);
});

test("creates merchant and credentials in one transaction and returns only the merchant", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    const createdMerchant = {
        id: "merchant-uuid",
        business_name: merchantData.business_name,
        contact_name: merchantData.contact_name,
        email: merchantData.email,
        phone: merchantData.phone,
        business_type: merchantData.business_type,
        status: "PENDING"
    };

    let receivedMerchantData;
    let receivedCredentialsData;
    let merchantClient;
    let credentialsClient;

    await withPoolClient(client, async () => {
        await withRepositoryStubs({
            findMerchantByEmail: async () => null,

            createMerchant: async (data, transactionClient) => {
                receivedMerchantData = data;
                merchantClient = transactionClient;
                return createdMerchant;
            },

            createMerchantCredentials: async (data, transactionClient) => {
                receivedCredentialsData = data;
                credentialsClient = transactionClient;

                return {
                    merchant_id: data.merchant_id
                };
            }
        }, async () => {
            const result = await registerMerchant(merchantData);

            assert.deepEqual(result, createdMerchant);
            assert.equal(result.password, undefined);
            assert.equal(result.password_hash, undefined);
        });
    });

    assert.deepEqual(receivedMerchantData, {
        business_name: merchantData.business_name,
        contact_name: merchantData.contact_name,
        email: merchantData.email,
        phone: merchantData.phone,
        business_type: merchantData.business_type
    });

    assert.equal(receivedMerchantData.password, undefined);
    assert.equal(receivedMerchantData.password_hash, undefined);

    assert.equal(receivedCredentialsData.merchant_id, createdMerchant.id);
    assert.match(receivedCredentialsData.password_hash, /^\$argon2id\$/);
    assert.notEqual(receivedCredentialsData.password_hash, merchantData.password);

    assert.equal(merchantClient, client);
    assert.equal(credentialsClient, client);

    assert.deepEqual(queries, ["BEGIN", "COMMIT"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("translates merchant email unique-index violation and rolls back", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    const databaseError = new Error("Duplicate email");
    databaseError.code = "23505";
    databaseError.constraint = "merchants_email_unique_idx";

    await withPoolClient(client, async () => {
        await withRepositoryStubs({
            findMerchantByEmail: async () => null,

            createMerchant: async () => {
                throw databaseError;
            }
        }, async () => {
            await assert.rejects(
                registerMerchant(merchantData),
                error => {
                    assert.ok(error instanceof MerchantError);
                    assert.equal(error.code, "MERCHANT_ALREADY_EXISTS");
                    assert.equal(error.statusCode, 409);
                    return true;
                }
            );
        });
    });

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("rolls back merchant insertion when credentials insertion fails", async () => {
    const { client, queries, releaseCalls } = createFakeClient();
    const credentialsError = new Error("Credentials insert failed");

    const createdMerchant = {
        id: "merchant-uuid",
        business_name: merchantData.business_name,
        email: merchantData.email,
        status: "PENDING"
    };

    await withPoolClient(client, async () => {
        await withRepositoryStubs({
            findMerchantByEmail: async () => null,

            createMerchant: async () => createdMerchant,

            createMerchantCredentials: async () => {
                throw credentialsError;
            }
        }, async () => {
            await assert.rejects(
                registerMerchant(merchantData),
                error => error === credentialsError
            );
        });
    });

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("propagates unrelated database errors unchanged", async () => {
    const databaseError = new Error("Database connection failed");
    databaseError.code = "ECONNREFUSED";

    await withRepositoryStubs({
        findMerchantByEmail: async () => {
            throw databaseError;
        }
    }, async () => {
        await assert.rejects(
            registerMerchant(merchantData),
            error => error === databaseError
        );
    });
});

test("destroys the database client when rollback fails", async () => {
    const { client, queries, releaseCalls } = createFakeClient({
        failRollback: true
    });

    const credentialsError = new Error("Credentials insert failed");

    await withPoolClient(client, async () => {
        await withRepositoryStubs({
            findMerchantByEmail: async () => null,

            createMerchant: async () => ({
                id: "merchant-uuid",
                status: "PENDING"
            }),

            createMerchantCredentials: async () => {
                throw credentialsError;
            }
        }, async () => {
            await assert.rejects(
                registerMerchant(merchantData),
                error => error === credentialsError
            );
        });
    });

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [true]);
});

// ============================================================
// LOGIN TESTS
// ============================================================

test("allows ACTIVE merchant login and creates a session with FULL access", async () => {
    const existingMerchant = await createExistingMerchant("ACTIVE");

    let receivedSessionData;
    let result;

    await withRepositoryStubs({
        findMerchantForLogin: async email => {
            assert.equal(email, loginData.email);
            return existingMerchant;
        }
    }, async () => {
        await withAuthServiceStub(async data => {
            receivedSessionData = data;
            return mockSession;
        }, async () => {
            result = await loginMerchant(loginData, requestContext);
        });
    });

    assert.equal(result.accessLevel, "FULL");
    assert.equal(result.merchant.id, existingMerchant.id);
    assert.equal(result.merchant.status, "ACTIVE");

    assertValidLoginAuthentication(
        result.authentication,
        existingMerchant.id
    );

    assert.deepEqual(receivedSessionData, {
        merchantId: existingMerchant.id,
        ipAddress: requestContext.ipAddress,
        userAgent: requestContext.userAgent
    });

    assert.equal(result.merchant.password_hash, undefined);
    assert.equal(result.merchant.password_changed_at, undefined);
});

test("allows PENDING merchant login with ONBOARDING_ONLY access", async () => {
    const existingMerchant = await createExistingMerchant("PENDING");

    let sessionCreationCalled = false;
    let result;

    await withRepositoryStubs({
        findMerchantForLogin: async () => existingMerchant
    }, async () => {
        await withAuthServiceStub(async () => {
            sessionCreationCalled = true;
            return mockSession;
        }, async () => {
            result = await loginMerchant(loginData, requestContext);
        });
    });

    assert.equal(result.accessLevel, "ONBOARDING_ONLY");
    assert.equal(result.merchant.status, "PENDING");

    assertValidLoginAuthentication(
        result.authentication,
        existingMerchant.id
    );

    assert.equal(sessionCreationCalled, true);
});

test("rejects incorrect password without creating a session", async () => {
    const existingMerchant = await createExistingMerchant("ACTIVE");

    let sessionCreationCalled = false;

    await withRepositoryStubs({
        findMerchantForLogin: async () => existingMerchant
    }, async () => {
        await withAuthServiceStub(async () => {
            sessionCreationCalled = true;
            return mockSession;
        }, async () => {
            await assert.rejects(
                loginMerchant({
                    email: loginData.email,
                    password: "IncorrectPassword@123"
                }, requestContext),
                error => {
                    assert.ok(error instanceof MerchantError);
                    assert.equal(error.code, "INVALID_CREDENTIALS");
                    assert.equal(error.statusCode, 401);
                    assert.equal(error.message, "Invalid email or password");
                    return true;
                }
            );
        });
    });

    assert.equal(sessionCreationCalled, false);
});

test("rejects SUSPENDED merchant without creating a session", async () => {
    const existingMerchant = await createExistingMerchant("SUSPENDED");

    let sessionCreationCalled = false;

    await withRepositoryStubs({
        findMerchantForLogin: async () => existingMerchant
    }, async () => {
        await withAuthServiceStub(async () => {
            sessionCreationCalled = true;
            return mockSession;
        }, async () => {
            await assert.rejects(
                loginMerchant(loginData, requestContext),
                error => {
                    assert.ok(error instanceof MerchantError);
                    assert.equal(error.code, "SUSPENDED_ACCOUNT");
                    assert.equal(error.statusCode, 403);
                    return true;
                }
            );
        });
    });

    assert.equal(sessionCreationCalled, false);
});

test("rejects REJECTED merchant without creating a session", async () => {
    const existingMerchant = await createExistingMerchant("REJECTED");

    let sessionCreationCalled = false;

    await withRepositoryStubs({
        findMerchantForLogin: async () => existingMerchant
    }, async () => {
        await withAuthServiceStub(async () => {
            sessionCreationCalled = true;
            return mockSession;
        }, async () => {
            await assert.rejects(
                loginMerchant(loginData, requestContext),
                error => {
                    assert.ok(error instanceof MerchantError);
                    assert.equal(error.code, "REJECTED_ACCOUNT");
                    assert.equal(error.statusCode, 403);
                    return true;
                }
            );
        });
    });

    assert.equal(sessionCreationCalled, false);
});

test("rejects an unknown merchant status without creating a session", async () => {
    const existingMerchant = await createExistingMerchant("UNKNOWN");

    let sessionCreationCalled = false;

    await withRepositoryStubs({
        findMerchantForLogin: async () => existingMerchant
    }, async () => {
        await withAuthServiceStub(async () => {
            sessionCreationCalled = true;
            return mockSession;
        }, async () => {
            await assert.rejects(
                loginMerchant(loginData, requestContext),
                error => {
                    assert.ok(error instanceof MerchantError);
                    assert.equal(error.code, "INVALID_STATUS");
                    assert.equal(error.statusCode, 403);
                    return true;
                }
            );
        });
    });

    assert.equal(sessionCreationCalled, false);
});

test("propagates session creation errors during login", async () => {
    const existingMerchant = await createExistingMerchant("ACTIVE");
    const sessionError = new Error("Session creation failed");

    await withRepositoryStubs({
        findMerchantForLogin: async () => existingMerchant
    }, async () => {
        await withAuthServiceStub(async () => {
            throw sessionError;
        }, async () => {
            await assert.rejects(
                loginMerchant(loginData, requestContext),
                error => error === sessionError
            );
        });
    });
});

// ============================================================
// LOGOUT TESTS
// ============================================================

const logoutData = {
    merchantId: "merchant-uuid",
    sessionId: "22222222-2222-4222-8222-222222222222"
};

function createActiveLogoutSession() {
    return {
        id: logoutData.sessionId,
        merchant_id: logoutData.merchantId,
        revoked_at: null,
        absolute_expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000)
    };
}

test("successfully revokes session and all refresh tokens in one transaction", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    let receivedSessionId;
    let receivedRefreshSessionId;
    let sessionTransactionClient;
    let refreshTransactionClient;

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async (data, transactionClient) => {
                    receivedSessionId = data.sessionId;
                    sessionTransactionClient = transactionClient;

                    return createActiveLogoutSession();
                },

                revokeSession: async (data, transactionClient) => {
                    assert.equal(data.sessionId, logoutData.sessionId);
                    assert.equal(transactionClient, client);

                    return {
                        id: data.sessionId,
                        revoked_at: new Date()
                    };
                }
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async (
                    data,
                    transactionClient
                ) => {
                    receivedRefreshSessionId = data.sessionId;
                    refreshTransactionClient = transactionClient;

                    return [{ id: "refresh-token-id" }];
                }
            }
        }, async () => {
            const result = await logoutMerchantSession(logoutData);

            assert.deepEqual(result, {
                sessionId: logoutData.sessionId
            });
        });
    });

    assert.equal(receivedSessionId, logoutData.sessionId);
    assert.equal(receivedRefreshSessionId, logoutData.sessionId);

    assert.equal(sessionTransactionClient, client);
    assert.equal(refreshTransactionClient, client);

    assert.deepEqual(queries, ["BEGIN", "COMMIT"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("rejects logout when session does not exist", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    let revokeSessionCalled = false;
    let revokeTokensCalled = false;

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async () => null,

                revokeSession: async () => {
                    revokeSessionCalled = true;
                }
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async () => {
                    revokeTokensCalled = true;
                    return [];
                }
            }
        }, async () => {
            await assert.rejects(
                logoutMerchantSession(logoutData),
                error => {
                    assert.ok(error instanceof AuthError);
                    assert.equal(error.code, "INVALID_SESSION");
                    return true;
                }
            );
        });
    });

    assert.equal(revokeSessionCalled, false);
    assert.equal(revokeTokensCalled, false);

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("rejects logout when session belongs to another merchant", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    let revokeSessionCalled = false;
    let revokeTokensCalled = false;

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async () => ({
                    ...createActiveLogoutSession(),
                    merchant_id: "another-merchant"
                }),

                revokeSession: async () => {
                    revokeSessionCalled = true;
                }
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async () => {
                    revokeTokensCalled = true;
                    return [];
                }
            }
        }, async () => {
            await assert.rejects(
                logoutMerchantSession(logoutData),
                error => {
                    assert.ok(error instanceof AuthError);
                    assert.equal(error.code, "INVALID_SESSION");
                    return true;
                }
            );
        });
    });

    assert.equal(revokeSessionCalled, false);
    assert.equal(revokeTokensCalled, false);

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("rejects logout when session is already revoked", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    let revokeTokensCalled = false;

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async () => ({
                    ...createActiveLogoutSession(),
                    revoked_at: new Date()
                }),

                revokeSession: async () => null
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async () => {
                    revokeTokensCalled = true;
                    return [];
                }
            }
        }, async () => {
            await assert.rejects(
                logoutMerchantSession(logoutData),
                error => {
                    assert.ok(error instanceof AuthError);
                    assert.equal(error.code, "SESSION_REVOKED");
                    return true;
                }
            );
        });
    });

    assert.equal(revokeTokensCalled, false);

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("rejects logout when session has expired", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    let revokeSessionCalled = false;

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async () => ({
                    ...createActiveLogoutSession(),
                    absolute_expires_at: new Date(Date.now() - 1000)
                }),

                revokeSession: async () => {
                    revokeSessionCalled = true;
                }
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async () => []
            }
        }, async () => {
            await assert.rejects(
                logoutMerchantSession(logoutData),
                error => {
                    assert.ok(error instanceof AuthError);
                    assert.equal(error.code, "SESSION_EXPIRED");
                    return true;
                }
            );
        });
    });

    assert.equal(revokeSessionCalled, false);

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("rolls back logout when refresh token revocation fails", async () => {
    const { client, queries, releaseCalls } = createFakeClient();

    const databaseError = new Error("Refresh token revocation failed");

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async () => createActiveLogoutSession(),

                revokeSession: async () => ({
                    id: logoutData.sessionId,
                    revoked_at: new Date()
                })
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async () => {
                    throw databaseError;
                }
            }
        }, async () => {
            await assert.rejects(
                logoutMerchantSession(logoutData),
                error => error === databaseError
            );
        });
    });

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [false]);
});

test("destroys database client when rollback fails during logout", async () => {
    const { client, queries, releaseCalls } = createFakeClient({
        failRollback: true
    });

    const databaseError = new Error("Refresh token revocation failed");

    await withPoolClient(client, async () => {
        await withLogoutRepositoryStubs({
            sessionRepository: {
                findSessionForUpdate: async () => createActiveLogoutSession(),

                revokeSession: async () => ({
                    id: logoutData.sessionId,
                    revoked_at: new Date()
                })
            },

            refreshTokenRepository: {
                revokeAllRefreshTokensForSession: async () => {
                    throw databaseError;
                }
            }
        }, async () => {
            await assert.rejects(
                logoutMerchantSession(logoutData),
                error => error === databaseError
            );
        });
    });

    assert.deepEqual(queries, ["BEGIN", "ROLLBACK"]);
    assert.deepEqual(releaseCalls, [true]);
});