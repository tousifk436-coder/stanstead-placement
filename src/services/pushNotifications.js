"use strict";
const { randomUUID } = require("node:crypto");
const { col } = require("../config/db");
const { bad } = require("../utils/security");

const enabled = () =>
  String(process.env.PUSH_NOTIFICATIONS_ENABLED).toLowerCase() === "true";
const validToken = (value) =>
  typeof value === "string" &&
  /^(Expo(nent)?PushToken)\[[A-Za-z0-9_-]{10,200}\]$/.test(value);
const recipient = (user) =>
  user.role === "admin"
    ? "admin"
    : user.role === "worker" && user.workerId
      ? String(user.workerId)
      : null;
const lifetime = 30 * 86400000;
const pushFields = () =>
  enabled()
    ? { push: { status: "pending", next: new Date(), attempts: 0 } }
    : {};
const status = async (req, res) => res.json({ enabled: enabled() });

async function register(req, res) {
  const to = recipient(req.user);
  if (!to) throw bad("Not allowed.", 403);
  if (!enabled()) return res.json({ enabled: false });
  if (
    to !== "admin" &&
    !(await col("workers").findOne({ _id: to }, { projection: { _id: 1 } }))
  )
    throw bad("Worker not found.", 404);
  const { token, platform } = req.body || {};
  if (!validToken(token) || !["android", "ios"].includes(platform))
    throw bad("Invalid notification device.");
  const binding = randomUUID();
  await col("pushDevices").updateOne(
    { _id: token },
    {
      $set: {
        to,
        platform,
        binding,
        updatedAt: new Date(),
        expiresAt: new Date(Date.now() + lifetime),
      },
    },
    { upsert: true },
  );
  res.json({ enabled: true, binding });
}
async function unregister(req, res) {
  const to = recipient(req.user);
  const { token, binding } = req.body || {};
  if (
    !to ||
    !validToken(token) ||
    typeof binding !== "string" ||
    binding.length > 100
  )
    throw bad("Invalid notification device.");
  await col("pushDevices").deleteOne({ _id: token, to, binding });
  res.json({ ok: true });
}
const sendURL = "https://exp.host/--/api/v2/push/send";
const receiptURL = "https://exp.host/--/api/v2/push/getReceipts";
async function expoPost(url, body) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
  };
  if (process.env.EXPO_PUSH_ACCESS_TOKEN)
    headers.Authorization = "Bearer " + process.env.EXPO_PUSH_ACCESS_TOKEN;
  const r = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw Error("Expo HTTP " + r.status);
  const json = await r.json();
  if (json.errors?.length || !json.data) throw Error("Expo rejected request");
  return json.data;
}
function message(n, d) {
  // No personal, earnings or job-site details on a locked/shared device.
  const title =
    /^(New registration|Registration (received|approved|pending|rejected|suspended)|Profile created|Are you available to work today\?|Availability response|Shift reminder|New job offer|Offer withdrawn|Job cancelled|Offer accepted|You're confirmed|Offer closed|Offer declined|Timesheet approved|Payment processed)$/.test(
      n.title,
    )
      ? n.title
      : "New update";
  return {
    to: d._id,
    title: "Stanstead Placement",
    body: title + ". Open the app for details.",
    sound: "default",
    channelId: "stanstead-updates",
    priority: "high",
    ttl: 86400,
    data: { notificationId: n._id },
  };
}
const removeDevice = (d) =>
  col("pushDevices").deleteOne({ _id: d.token || d._id, binding: d.binding });
async function deliverOne() {
  const now = new Date(),
    lease = new Date(Date.now() + 120000);
  // Same database write as the original notification: no separate enqueue race.
  const n = await col("notifications").findOneAndUpdate(
    {
      at: { $gte: new Date(Date.now() - 86400000) },
      $or: [
        { "push.status": "pending", "push.next": { $lte: now } },
        { "push.status": "processing", "push.lease": { $lt: now } },
      ],
    },
    {
      $set: { "push.status": "processing", "push.lease": lease },
      $inc: { "push.attempts": 1 },
    },
    { sort: { ord: 1 }, returnDocument: "after" },
  );
  if (!n) return false;
  const update = (values) =>
    col("notifications").updateOne(
      { _id: n._id, "push.lease": lease },
      { $set: values },
    );
  try {
    if (n.push.attempts > 5) {
      await update({ "push.status": "failed" });
      return true;
    }
    const devices = (
      await col("pushDevices")
        .find({ to: n.to, expiresAt: { $gt: now } })
        .toArray()
    ).filter((d) => !(n.push.handled || []).includes(d.binding));
    for (let i = 0; i < devices.length; i += 100) {
      const batch = devices.slice(i, i + 100);
      const tickets = await expoPost(
        sendURL,
        batch.map((d) => message(n, d)),
      );
      if (!Array.isArray(tickets) || tickets.length !== batch.length)
        throw Error("Unexpected Expo ticket response");
      let transient = false;
      for (let j = 0; j < tickets.length; j++) {
        const ticket = tickets[j],
          d = batch[j];
        if (ticket.status === "ok" && ticket.id) {
          await col("pushReceipts").updateOne(
            { _id: ticket.id },
            {
              $set: {
                token: d._id,
                binding: d.binding,
                next: new Date(Date.now() + 15 * 60000),
                expiresAt: new Date(Date.now() + lifetime),
              },
            },
            { upsert: true },
          );
        } else if (ticket.details?.error === "DeviceNotRegistered")
          await removeDevice(d);
        else {
          console.warn("[push] ticket:", ticket.details?.error || "rejected");
          if (ticket.details?.error === "MessageRateExceeded") {
            transient = true;
            continue;
          }
        }
        await col("notifications").updateOne(
          { _id: n._id, "push.lease": lease },
          { $addToSet: { "push.handled": d.binding } },
        );
      }
      if (transient) throw Error("Expo rate limited");
    }
    await update({ "push.status": "done", "push.sentAt": new Date() });
  } catch (e) {
    console.warn("[push] delivery:", e.message);
    await update({
      "push.status": n.push.attempts >= 5 ? "failed" : "pending",
      "push.next": new Date(
        Date.now() + Math.min(300000, 15000 * 2 ** n.push.attempts),
      ),
    });
  }
  return true;
}
async function checkReceipts() {
  const rows = await col("pushReceipts")
    .find({ next: { $lte: new Date() } })
    .limit(100)
    .toArray();
  if (!rows.length) return;
  const receipts = await expoPost(receiptURL, { ids: rows.map((x) => x._id) });
  for (const row of rows) {
    const result = receipts[row._id];
    if (!result) {
      if (row.expiresAt.getTime() - Date.now() < lifetime - 86400000)
        await col("pushReceipts").deleteOne({ _id: row._id });
      else
        await col("pushReceipts").updateOne(
          { _id: row._id },
          { $set: { next: new Date(Date.now() + 15 * 60000) } },
        );
      continue;
    }
    if (result.details?.error === "DeviceNotRegistered")
      await removeDevice(row);
    else if (result.status === "error")
      console.warn("[push] receipt:", result.details?.error || "rejected");
    await col("pushReceipts").deleteOne({ _id: row._id });
  }
}
function start() {
  if (!enabled()) return;
  let busy = false,
    lastReceiptCheck = 0;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      for (let i = 0; i < 10 && (await deliverOne()); i++) {}
      if (Date.now() - lastReceiptCheck > 60000) {
        lastReceiptCheck = Date.now();
        await checkReceipts();
      }
    } catch (e) {
      console.warn("[push] scheduler:", e.message);
    } finally {
      busy = false;
    }
  };
  Promise.all([
    col("pushDevices").createIndex({ to: 1, expiresAt: 1 }),
    col("pushDevices").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    col("pushReceipts").createIndex({ next: 1 }),
    col("pushReceipts").createIndex(
      { expiresAt: 1 },
      { expireAfterSeconds: 0 },
    ),
    col("notifications").createIndex(
      { "push.status": 1, "push.next": 1 },
      { sparse: true },
    ),
  ]).catch((e) => console.warn("[push] indexes:", e.message));
  setInterval(tick, 5000).unref();
  void tick();
}
module.exports = {
  status,
  register,
  unregister,
  start,
  pushFields,
  validToken,
  recipient,
  message,
  deliverOne,
  checkReceipts,
};
