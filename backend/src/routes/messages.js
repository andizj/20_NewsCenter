const express = require("express");
const messageService = require("../services/messageService");
const tagSuggestionService = require("../services/tagSuggestionService");
const auth = require("../middleware/auth");
const { handleError } = require("../utils/errorHandler");

/**
 * @param {Function} broadcaster  - SSE broadcast function injected from index.js
 */
module.exports = (broadcaster) => {
  const router = express.Router();

  /** POST /messages – Create a new message (auth required) */
  router.post("/", auth, async (req, res) => {
    try {
      const message = await messageService.createMessage(
        { authorId: req.user.id, ...req.body }
      );
      return res.status(201).json(message);
    } catch (err) {
      return handleError(res, err);
    }
  });

  /**
   * POST /messages/tag-suggestions – Publish agent: suggest tags for a
   * message draft. Existing tags (incl. subscriber counts) come first,
   * new tag candidates are only returned when no existing tag fits.
   * Declared before /:id routes so "tag-suggestions" is never treated as a UUID.
   */
  router.post("/tag-suggestions", auth, async (req, res) => {
    try {
      const suggestions = await tagSuggestionService.suggestTags({
        title: req.body?.title,
        body: req.body?.body,
      });
      return res.json({ suggestions });
    } catch (err) {
      return handleError(res, err);
    }
  });

  /**
   * POST /messages/:id/tags – Assign tags to a message (auth required).
   * Body: { tagIds: [...] } (max. 3) or legacy { tagId }. One SSE broadcast per call.
   */
  router.post("/:id/tags", auth, async (req, res) => {
    try {
      const result = req.body?.tagIds !== undefined
        ? await messageService.addTagsToMessage(req.params.id, req.body.tagIds)
        : await messageService.addTagToMessage(req.params.id, req.body?.tagId);
      
      if (typeof broadcaster === "function") {
        const fullMessage = await messageService.getMessageForBroadcast(req.params.id);
        if (fullMessage) broadcaster(fullMessage);
      }

      return res.status(201).json(result);
    } catch (err) {
      return handleError(res, err);
    }
  });

  /**
   * GET /messages/search?q=... – Thesaurus-powered search (auth required)
   * IMPORTANT: this route must be declared BEFORE /:id to avoid "search" being
   * treated as a UUID parameter.
   */
  router.get("/search", auth, async (req, res) => {
    try {
      const results = await messageService.searchMessages({
        query: (req.query.q || "").trim().toLowerCase(),
        userRole: req.user.role,
        userFaculty: req.user.faculty,
      });
      return res.json(results);
    } catch (err) {
      return handleError(res, err);
    }
  });

  /** GET /messages – Get feed (role + subscription filtered, auth required) */
  router.get("/", auth, async (req, res) => {
    try {
      const messages = await messageService.getMessages({
        userRole: req.user.role,
        userFaculty: req.user.faculty,
        userId: req.user.id,
        tag: req.query.tag,
        filter: req.query.filter,
      });
      return res.json(messages);
    } catch (err) {
      return handleError(res, err);
    }
  });

  /** POST /messages/:id/summarize – AI summary (auth required) */
  router.post("/:id/summarize", auth, async (req, res) => {
    try {
      const summary = await messageService.summarizeMessage({
        id: req.params.id,
        userRole: req.user.role,
        userFaculty: req.user.faculty,
        llmSelection: req.body?.provider === undefined && req.body?.model === undefined
          ? undefined : { provider: req.body?.provider, model: req.body?.model },
      });

      return res.json(summary);
    } catch (err) {
      return handleError(res, err);
    }
  });

  /** GET /messages/:id – Get a single message (auth required) */
  router.get("/:id", auth, async (req, res) => {
    try {
      const message = await messageService.getMessageById({
        id: req.params.id,
        userRole: req.user.role,
        userFaculty: req.user.faculty,
      });
      return res.json(message);
    } catch (err) {
      return handleError(res, err);
    }
  });

  return router;
};
