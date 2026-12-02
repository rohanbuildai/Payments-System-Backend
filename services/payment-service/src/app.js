
const { createHttpService } = require("@payment-gateway/service-runtime");
const { createLogger } = require("@payment-gateway/logger");

const env = require("./config/env");
const { checkDatabaseConnection } = require("./database/connection");

const SERVICE_NAME = "payment-service";

function createPaymentApp({
    logger: suppliedLogger,
    readinessCheck = checkDatabaseConnection
} = {}) {
    const logger = suppliedLogger || createLogger({
        serviceName: SERVICE_NAME,
        level: env.LOG_LEVEL
    });

    const service = createHttpService({
        serviceName: SERVICE_NAME,
        logger,
        readinessCheck: async () => Boolean(await readinessCheck())
    });

    // Centralized error handler
    service.app.use((err, req, res, next) => {
        if (res.headersSent) {
            return next(err);
        }

        const isClientError =
            Number.isInteger(err.statusCode) &&
            err.statusCode >= 400 &&
            err.statusCode < 500 &&
            typeof err.code === "string";

        if (isClientError) {
            logger.warn(
                {
                    err,
                    requestId: req.id
                },
                "Application request error"
            );

            return res.status(err.statusCode).json({
                success: false,
                error: {
                    code: err.code,
                    message: err.message
                }
            });
        }

        logger.error(
            {
                err,
                requestId: req.id
            },
            "Unhandled Payment Service error"
        );

        return res.status(500).json({
            success: false,
            error: {
                code: "INTERNAL_SERVER_ERROR",
                message: "Internal server error"
            }
        });
    });

    return service;
}

module.exports = {
    createPaymentApp
};
