const express = require("express");
const auth = require("../middleware/auth");
const llmService = require("../services/llmService");
const { handleError } = require("../utils/errorHandler");

const router = express.Router();
router.use(auth);

router.get("/providers", (_req, res) => {
  try {
    return res.json(llmService.getProviders());
  } catch (err) {
    return handleError(res, err);
  }
});

router.get("/models", async (req, res) => {
  try {
    return res.json(await llmService.listModels(req.query.provider));
  } catch (err) {
    return handleError(res, err);
  }
});

module.exports = router;
