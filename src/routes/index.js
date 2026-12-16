"use strict";
const { Router } = require("express");
const auth = require("../middleware/auth");
const commonCtrl = require("../controllers/commonController");
const push = require("../services/pushNotifications");
const authRoutes = require("./auth");
const adminRoutes = require("./admin");
const workerRoutes = require("./worker");

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

function createApiRouter() {
  const api = Router();

  // No-cache header for all API responses
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  // Public
  api.get("/health", h(commonCtrl.health));
  api.get("/config", h(commonCtrl.getConfig));

  // Auth routes
  api.use("/auth", authRoutes);

  // Registration (under /worker)
  api.use("/worker", workerRoutes);

  // Protected common routes
  api.get("/state", auth(), h(commonCtrl.getState));
  api.post("/notifications/read-all", auth(), h(commonCtrl.markAllRead));

  api.get("/notifications/push-status", auth(), h(push.status));
  api.put("/notifications/device", auth(), h(push.register));
  api.delete("/notifications/device", auth(), h(push.unregister));

  // Admin routes
  api.use("/admin", adminRoutes);

  // 404 for unmatched API routes
  api.use((req, res) => res.status(404).json({ error: "Not found." }));

  return api;
}

module.exports = createApiRouter;
