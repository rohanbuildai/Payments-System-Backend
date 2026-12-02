
const { createLogger } = require("@payment-gateway/logger");

const env = require("./config/env");
const { createPaymentApp } = require("./app");
const { closeDatabaseConnection } = require("./database/connection");

const logger = createLogger({
    serviceName: "payment-service",
    level: env.LOG_LEVEL
});

let service = null;
let isShuttingDown = false;

async function shutdown(signal) {
    if (isShuttingDown) {
        return;
    }

    isShuttingDown = true;

    try {
        if (service) {
            await service.shutdown(signal);
        }

        await closeDatabaseConnection();

        logger.info("Payment Service shutdown completed");
    } catch (error) {
        logger.error(
            { err: error },
            "Payment Service shutdown failed"
        );

        process.exitCode = 1;
    }
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

async function startServer() {
    try {
        service = createPaymentApp({ logger });

        await service.start({
            port: env.PORT
        });

        logger.info(
            { port: env.PORT },
            "Payment Service started successfully"
        );
    } catch (error) {
        logger.fatal(
            { err: error },
            "Payment Service startup failed"
        );

        process.exitCode = 1;

        try {
            await closeDatabaseConnection();
        } catch (shutdownError) {
            logger.error(
                { err: shutdownError },
                "Database cleanup after startup failure failed"
            );
        }
    }
}

startServer();
