const express = require("express");
const { listFaculties } = require("../utils/studentIdParser");

const router = express.Router();

/** GET /faculties – Fakultäten aus config/studyPrograms.json: [{ key, name }] */
router.get("/", (_req, res) => {
  res.json(listFaculties());
});

module.exports = router;
