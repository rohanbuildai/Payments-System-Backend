
const express = require("express");

const router = express.Router({ mergeParams: true });

const { validateRequest } = require("../../middleware/validate-request");
const { authenticateMerchant } = require("../../middleware/authenticate-merchant");

const {
  generateApiKey,
  getApiKeyById,
  getApiKeysByMerchant,
  revokeApiKey
} = require("./api-key.controller");

const {
  generateApiKeySchema,
  listApiKeysSchema,
  apiKeyParamsSchema,
  apiKeyResourceParamsSchema
} = require("./validators/api-key.validation");

router.post(
  "/",
  authenticateMerchant,
  validateRequest(apiKeyParamsSchema, "params"),
  validateRequest(generateApiKeySchema, "body"),
  generateApiKey
);

router.get(
  "/",
  authenticateMerchant,
  validateRequest(apiKeyParamsSchema, "params"),
  validateRequest(listApiKeysSchema, "query"),
  getApiKeysByMerchant
);

router.get(
  "/:keyId",
  authenticateMerchant,
  validateRequest(apiKeyResourceParamsSchema, "params"),
  getApiKeyById
);

router.delete(
  "/:keyId",
  authenticateMerchant,
  validateRequest(apiKeyResourceParamsSchema, "params"),
  revokeApiKey
);

module.exports = router;
