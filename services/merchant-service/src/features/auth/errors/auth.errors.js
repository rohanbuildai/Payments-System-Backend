
class AuthError extends Error {
  constructor(message, code, statusCode = 401) {
    super(message);

    this.name = "AuthError";
    this.code = code;
    this.statusCode = statusCode;

    Error.captureStackTrace?.(this, AuthError);
  }
}

module.exports = {
  AuthError,
};
