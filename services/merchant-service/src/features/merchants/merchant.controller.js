
const merchantService = require("./merchant.service");
const authService = require("../auth/auth.service");

const { MerchantError } = require("./errors/merchant.errors");
const { AuthError } = require("../auth/errors/auth.errors");

const REFRESH_TOKEN_COOKIE = "merchant_refresh_token";

const REFRESH_TOKEN_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "strict",
  path: "/api/v1",
};

const registerMerchant = async (req, res, next) => {
  try {
    const merchantData = req.body;

    const createdMerchant = await merchantService.registerMerchant(merchantData);

    return res.status(201).json({
      success: true,
      message: "Merchant registered successfully",
      data: {
        merchant: createdMerchant,
      },
    });

  } catch (error) {
    if (error instanceof MerchantError) {
      return res.status(error.statusCode).json({
        success: false,
        error: {
          code: error.code,
          message: error.message,
        },
      });
    }

    return next(error);
  }
};

const loginMerchant = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const requestContext = {
      ipAddress: req.ip,
      userAgent: req.get("user-agent") || null,
    };

    const result = await merchantService.loginMerchant(
      { email, password },
      requestContext
    );

    const {
      accessLevel,
      merchant,
      authentication,
    } = result;

    const {
      accessToken,
      refreshToken,
      sessionId,
      refreshTokenExpiresAt,
    } = authentication;

    const maxAge = Math.max(
      0,
      new Date(refreshTokenExpiresAt).getTime() - Date.now()
    );

    res.cookie(
      REFRESH_TOKEN_COOKIE,
      refreshToken,
      {
        ...REFRESH_TOKEN_COOKIE_OPTIONS,
        maxAge,
      }
    );

    return res.status(200).json({
      success: true,
      message: "Login successful",
      data: {
        accessLevel,
        merchant,
        authentication: {
          accessToken,
          sessionId,
          refreshTokenExpiresAt,
        },
      },
    });

  } catch (error) {
    if (error instanceof MerchantError) {
      return res.status(error.statusCode).json({
        success: false,
        error: {
          code: error.code,
          message: error.message,
        },
      });
    }

    return next(error);
  }
};

const refreshMerchant = async (req, res, next) => {
  try {
    const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE];

    if (!refreshToken) {
      return res.status(401).json({
        success: false,
        error: {
          code: "REFRESH_TOKEN_MISSING",
          message: "Refresh token is required",
        },
      });
    }

    const result = await authService.refreshMerchantSession({
      refreshToken,
    });

    const {
      accessToken,
      refreshToken: newRefreshToken,
      sessionId,
      refreshTokenExpiresAt,
    } = result;

    const maxAge = Math.max(
      0,
      new Date(refreshTokenExpiresAt).getTime() - Date.now()
    );

    res.cookie(
      REFRESH_TOKEN_COOKIE,
      newRefreshToken,
      {
        ...REFRESH_TOKEN_COOKIE_OPTIONS,
        maxAge,
      }
    );

    return res.status(200).json({
      success: true,
      message: "Token refreshed successfully",
      data: {
        authentication: {
          accessToken,
          sessionId,
          refreshTokenExpiresAt,
        },
      },
    });

  } catch (error) {
    if (error instanceof AuthError || error instanceof MerchantError) {
        return res.status(error.statusCode).json({
            success: false,
            error: {
                code: error.code,
                message: error.message,
            },
        });
    }

    return next(error);
  }
};

const logoutMerchant = async (req, res, next) => {
    try {
        const { merchantId, sessionId } = req.auth;

        await merchantService.logoutMerchantSession({
            merchantId,
            sessionId
        });

        res.clearCookie(
            REFRESH_TOKEN_COOKIE,
            REFRESH_TOKEN_COOKIE_OPTIONS
        );

        return res.status(200).json({
            success: true,
            message: "Logout successful"
        });

    } catch (error) {
        if (error instanceof AuthError || error instanceof MerchantError) {
            return res.status(error.statusCode).json({
                success: false,
                error: {
                    code: error.code,
                    message: error.message
                }
            });
        }

        return next(error);
    }
};

module.exports = {
  registerMerchant,
  loginMerchant,
  refreshMerchant,
  logoutMerchant
};
