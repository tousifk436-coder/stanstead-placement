"use strict";
const config = require("./config");
const { connect, col, isDuplicate } = require("./config/db");
const S = require("./utils/security");
const L = require("./utils/logic");
const ops = require("./models/operations");
const messaging = require("./services/messaging");
const push = require("./services/pushNotifications");
const { seedIfEmpty } = require("./services/seed");
const { createApp } = require("./app");

/**
 * Connects to MongoDB, creates indexes, sets up the first admin account,
 * and seeds demo data if demo mode is enabled.
 */
async function prepare() {
  await connect();

  // Set up admin credentials on first run (email + bcrypt password)
  const existing = await col("settings").findOne({ _id: "admin_credentials" });
  if (!existing) {
    const passwordHash = await S.hashPassword(config.ADMIN_PASSWORD);
    await col("settings").insertOne({
      _id: "admin_credentials",
      value: { email: config.ADMIN_EMAIL.toLowerCase(), passwordHash },
    });
    console.log(`  Admin account created: ${config.ADMIN_EMAIL}`);
  }

  // Seed demo data on startup if DEMO_MODE env var is set, or if toggled on in DB
  if (config.DEMO) {
    await col("settings").updateOne(
      { _id: "demo_mode" },
      { $set: { value: true } },
      { upsert: true },
    );
    await seedIfEmpty();
  } else {
    const dm = await col("settings").findOne({ _id: "demo_mode" });
    if (dm?.value) await seedIfEmpty();
  }
}

/** Daily availability request at AUTO_AVAILABILITY_TIME (agency time zone). */
function startScheduler() {
  const at = config.AUTO_AVAILABILITY_TIME;
  if (!L.isTime(at)) return;
  const tick = async () => {
    const now = L.timeToMin(L.clockNow()),
      due = L.timeToMin(at);
    if (now < due || now > due + 180) return;
    try {
      await col("availabilityRequests").insertOne({
        _id: L.todayStr(),
        sentAt: new Date(),
      });
      const ctx = { outbox: [], previews: [] };
      await ops.sendAvailabilityRequest(ctx);
      await messaging.flush(ctx.outbox);
    } catch (e) {
      if (!isDuplicate(e)) console.error("[scheduler]", e.message);
    }
  };
  setInterval(tick, 60 * 1000).unref();
  tick();
}

async function start() {
  await prepare();
  const app = createApp();
  startScheduler();
  push.start();

  const dm = await col("settings").findOne({ _id: "demo_mode" });
  const modeLabel = dm?.value
    ? "DEMO (toggle off in admin Settings)"
    : "production";

  return new Promise((resolve) => {
    const server = app.listen(config.PORT, () => {
      console.log(`✓ Backend running on http://localhost:${config.PORT}`);
      console.log(`  Mode: ${modeLabel}`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  start().catch((e) => {
    console.error(
      "Could not start: " +
        e.message +
        "\nCheck that MongoDB is running and MONGODB_URL is correct.",
    );
    process.exit(1);
  });
}

module.exports = { start, prepare };
