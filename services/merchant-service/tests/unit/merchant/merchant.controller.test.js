
const { test, assert } = require("@payment-gateway/testing");

const merchantService = require("../../../src/features/merchants/merchant.service");

const {
  registerMerchant,
  loginMerchant
} = require("../../../src/features/merchants/merchant.controller");

const {
  MerchantError
} = require("../../../src/features/merchants/errors/merchant.errors");

function createResponse() {
  return {
    statusCode: null,
    body: null,
    cookies: {},

    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },

    cookie(name, value, options) {
      this.cookies[name] = { value, options };
      return this;
    }
  };
}

async function withServiceStub(methodName, implementation, callback) {
  const original = merchantService[methodName];

  merchantService[methodName] = implementation;

  try {
    return await callback();
  } finally {
    merchantService[methodName] = original;
  }
}

// ============================================================
// REGISTRATION CONTROLLER TESTS
// ============================================================

test("returns 201 for successful registration", async () => {
  const merchant = {
    id: "merchant-uuid",
    status: "PENDING"
  };

  const req = {
    body: {
      email: "rohan@example.com"
    }
  };

  const res = createResponse();

  await withServiceStub(
    "registerMerchant",
    async () => merchant,
    async () => {
      await registerMerchant(req, res, () => {});
    }
  );

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.success, true);
  assert.deepEqual(res.body.data.merchant, merchant);
});

test("returns known merchant errors during registration", async () => {
  const merchantError = new MerchantError(
    "A merchant with this email already exists",
    "MERCHANT_ALREADY_EXISTS",
    409
  );

  const res = createResponse();

  await withServiceStub(
    "registerMerchant",
    async () => {
      throw merchantError;
    },
    async () => {
      await registerMerchant({ body: {} }, res, () => {});
    }
  );

  assert.equal(res.statusCode, 409);
  assert.equal(res.body.success, false);
  assert.equal(
    res.body.error.code,
    "MERCHANT_ALREADY_EXISTS"
  );
});

test("forwards unexpected registration errors to Express", async () => {
  const unexpectedError = new Error("Unexpected failure");

  const res = createResponse();

  let forwardedError;

  await withServiceStub(
    "registerMerchant",
    async () => {
      throw unexpectedError;
    },
    async () => {
      await registerMerchant(
        { body: {} },
        res,
        error => {
          forwardedError = error;
        }
      );
    }
  );

  assert.equal(forwardedError, unexpectedError);
  assert.equal(res.statusCode, null);
});

// ============================================================
// LOGIN CONTROLLER TESTS
// ============================================================

const mockLoginResult = {
  accessLevel: "FULL",

  merchant: {
    id: "merchant-uuid",
    business_name: "Tech Solutions",
    email: "rohan@example.com",
    status: "ACTIVE"
  },

  authentication: {
    accessToken: "mock-access-token",
    sessionId: "22222222-2222-4222-8222-222222222222",
    refreshToken: "mock-refresh-token",
    refreshTokenExpiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  }
};

test("returns 200 and sets refresh token as HttpOnly cookie on successful login", async () => {
  const req = {
    body: {
      email: "rohan@example.com",
      password: "SecurePassword@123"
    },

    ip: "127.0.0.1",

    get(name) {
      return name === "user-agent" ? "Test Browser" : undefined;
    }
  };

  const res = createResponse();

  let receivedCredentials;
  let receivedContext;

  await withServiceStub(
    "loginMerchant",
    async (credentials, context) => {
      receivedCredentials = credentials;
      receivedContext = context;

      return mockLoginResult;
    },
    async () => {
      await loginMerchant(req, res, () => {});
    }
  );

  assert.equal(res.statusCode, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.message, "Login successful");

  assert.deepEqual(receivedCredentials, {
    email: "rohan@example.com",
    password: "SecurePassword@123"
  });

  assert.deepEqual(receivedContext, {
    ipAddress: "127.0.0.1",
    userAgent: "Test Browser"
  });

  assert.equal(
    res.body.data.authentication.accessToken,
    "mock-access-token"
  );

  assert.equal(
    res.body.data.authentication.sessionId,
    mockLoginResult.authentication.sessionId
  );

  assert.deepEqual(
    res.body.data.authentication.refreshTokenExpiresAt,
    mockLoginResult.authentication.refreshTokenExpiresAt
  );

  // Refresh token must never be exposed in JSON.
  assert.equal(
    res.body.data.authentication.refreshToken,
    undefined
  );

  assert.equal(
    JSON.stringify(res.body).includes("mock-refresh-token"),
    false
  );

  // Verify refresh token cookie.
  const refreshCookie = res.cookies.merchant_refresh_token;

  assert.ok(refreshCookie);
  assert.equal(refreshCookie.value, "mock-refresh-token");
  assert.equal(refreshCookie.options.httpOnly, true);
  assert.equal(refreshCookie.options.sameSite, "strict");
  assert.equal(refreshCookie.options.path, "/api/v1");
  assert.ok(refreshCookie.options.maxAge > 0);
});

test("returns known merchant errors during login", async () => {
  const merchantError = new MerchantError(
    "Invalid email or password",
    "INVALID_CREDENTIALS",
    401
  );

  const req = {
    body: {
      email: "rohan@example.com",
      password: "WrongPassword"
    },

    ip: "127.0.0.1",

    get() {
      return "Test Browser";
    }
  };

  const res = createResponse();

  await withServiceStub(
    "loginMerchant",
    async () => {
      throw merchantError;
    },
    async () => {
      await loginMerchant(req, res, () => {});
    }
  );

  assert.equal(res.statusCode, 401);
  assert.equal(res.body.success, false);

  assert.equal(
    res.body.error.code,
    "INVALID_CREDENTIALS"
  );

  assert.equal(
    res.body.error.message,
    "Invalid email or password"
  );

  assert.deepEqual(res.cookies, {});
});

test("forwards unexpected login errors to Express", async () => {
  const unexpectedError = new Error("Login service unavailable");

  const req = {
    body: {
      email: "rohan@example.com",
      password: "SecurePassword@123"
    },

    ip: "127.0.0.1",

    get() {
      return "Test Browser";
    }
  };

  const res = createResponse();

  let forwardedError;

  await withServiceStub(
    "loginMerchant",
    async () => {
      throw unexpectedError;
    },
    async () => {
      await loginMerchant(
        req,
        res,
        error => {
          forwardedError = error;
        }
      );
    }
  );

  assert.equal(forwardedError, unexpectedError);
  assert.equal(res.statusCode, null);
  assert.deepEqual(res.cookies, {});
});

test("handles missing user-agent during login", async () => {
  const req = {
    body: {
      email: "rohan@example.com",
      password: "SecurePassword@123"
    },

    ip: "127.0.0.1",

    get() {
      return undefined;
    }
  };

  const res = createResponse();

  let receivedContext;

  await withServiceStub(
    "loginMerchant",
    async (credentials, context) => {
      receivedContext = context;
      return mockLoginResult;
    },
    async () => {
      await loginMerchant(req, res, () => {});
    }
  );

  assert.equal(receivedContext.userAgent, null);
  assert.equal(res.statusCode, 200);
});
