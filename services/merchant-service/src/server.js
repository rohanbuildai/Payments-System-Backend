
const { createLogger } = require("@payment-gateway/logger");

const env = require("./config/env");
const { createMerchantApp } = require("./app");
const { closeDatabaseConnection } = require("./database/connection");

const {
    initializeDummyPasswordHash
} = require("./security/password/dummy-password.service");

const logger = createLogger({
    serviceName: "merchant-service",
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

        logger.info("Merchant Service shutdown completed");
    } catch (error) {
        logger.error(
            { err: error },
            "Merchant Service shutdown failed"
        );

        process.exitCode = 1;
    }
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));

async function startServer() {
    try {
        
        await initializeDummyPasswordHash();

        logger.info("Dummy password hash initialized");

        service = createMerchantApp({ logger });

        await service.start({ port: env.PORT });
    } catch (error) {
        logger.fatal(
            { err: error },
            "Merchant Service startup failed"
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
