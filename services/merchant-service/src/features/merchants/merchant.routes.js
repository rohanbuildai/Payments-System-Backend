
const express = require("express");

const router = express.Router();

const { validateRequest } = require("../../middleware/validate-request");
const { authenticateMerchant } = require("../../middleware/authenticate-merchant");

const {
  merchantRegistrationSchema,
  merchantLoginSchema
} = require("./validators/merchant.validator");

const {
  registerMerchant,
  loginMerchant,
  refreshMerchant ,
  logoutMerchant
} = require("./merchant.controller");

const apiKeyRoutes = require("../api-keys/api-key.routes");

router.post(
  "/login",
  validateRequest(merchantLoginSchema),
  loginMerchant
);

router.post(
  "/register",
  validateRequest(merchantRegistrationSchema),
  registerMerchant
);

router.post(
  "/refresh",
  refreshMerchant
);

router.post(
    "/logout",
    authenticateMerchant,
    logoutMerchant
);

router.use("/:merchantId/api-keys", apiKeyRoutes);

module.exports = router;
