const express = require("express");
const rateLimit = require("express-rate-limit");
const { protectCustomer } = require("../middleware/customerAuth");
const validate = require("../middleware/validate");
const { customerLogin } = require("../validators/schemas");
const controller = require("../controllers/customerAuth.controller");
const profileController = require("../controllers/customerProfile.controller");

const router = express.Router();

// Brute-force protection, same pattern as the staff login limiter in app.js.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: "Too many attempts. Please try again later." },
});

router.post("/login", authLimiter, validate(customerLogin), controller.login);
router.post("/google", authLimiter, controller.googleLogin);
router.post("/logout", controller.logout);
router.get("/me", protectCustomer, controller.me);
// Profile updates use a dedicated PATCH handler so partial address/name saves
// do not fail with a generic 400 when the UI intentionally updates only one field.
router.patch("/profile", protectCustomer, profileController.updateProfile);

module.exports = router;
