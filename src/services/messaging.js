"use strict";
const config = require("../config");
const { col } = require("../config/db");
const { toInternationalPhone } = require("../utils/logic");

const T = config.TWILIO;
const live = !!(T.sid && T.token && (T.whatsappFrom || T.smsFrom));

function channelFor(kind) {
  if (kind === "otp") return "whatsapp"; // Real OTP delivery is WhatsApp only.
  if (!live) return "simulated";
  return T.whatsappFrom ? "whatsapp" : "sms";
}

async function send(phone, body, kind = "notice") {
  // OTPs must use the approved authentication template, never the legacy SMS sender.
  if (kind === "otp")
    throw new Error("Use sendOtp for WhatsApp authentication codes.");
  const recipient = toInternationalPhone(phone);
  if (!recipient) return "failed";
  const to = "+" + recipient;
  const channel = channelFor(kind);
  let status = "simulated",
    providerId = "",
    error = "";
  if (channel !== "simulated") {
    try {
      const form = new URLSearchParams({
        To: channel === "whatsapp" ? "whatsapp:" + to : to,
        From: channel === "whatsapp" ? T.whatsappFrom : T.smsFrom,
        Body: body,
      });
      const r = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${T.sid}/Messages.json`,
        {
          method: "POST",
          headers: {
            Authorization:
              "Basic " + Buffer.from(T.sid + ":" + T.token).toString("base64"),
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: form,
        },
      );
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        status = "sent";
        providerId = j.sid || "";
      } else {
        status = "failed";
        error = j.message || "HTTP " + r.status;
      }
    } catch (e) {
      status = "failed";
      error = e.message;
    }
  }
  await col("messageLog")
    .insertOne({
      to,
      channel,
      body: kind === "otp" ? "(one-time code)" : body,
      status,
      providerId,
      error,
      at: new Date(),
    })
    .catch(() => {});
  return status;
}

// My WA App — OTP only. Existing notice delivery remains unchanged.
const OTP_URL = "https://official.techrush.in/api/v1/messages/send-template/";
async function sendOtp(phone, code) {
  const recipient = toInternationalPhone(phone);
  if (!recipient || !/^\d{6}$/.test(String(code))) {
    return "failed";
  }
  const key = (process.env.WHATSAPP_API_KEY || "").trim();
  const template = (process.env.WHATSAPP_TEMPLATE_NAME || "").trim();
  const language = (process.env.WHATSAPP_TEMPLATE_LANGUAGE || "en_US").trim();
  let status = "failed",
    providerId = "",
    error = "";
  if (!key || !template || !language) {
    error = "WhatsApp OTP configuration missing";
  } else {
    try {
      const response = await fetch(OTP_URL, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + key,
          "Content-Type": "application/json",
        },
        // The panel documents a flat variables array. Authentication button mapping
        // must be supported by the panel itself; verify with a live test before launch.
        body: JSON.stringify({
          recipient_phone: recipient,
          template_name: template,
          language,
          variables: [String(code)],
        }),
        signal: AbortSignal.timeout(15000),
        redirect: "error",
      });
      const data = await response.json().catch(() => null);
      const accepted =
        response.ok &&
        data?.success === true &&
        ["sent", "delivered", "read"].includes(
          String(data.status || "").toLowerCase(),
        );
      if (accepted) {
        status = "sent";
        providerId = String(data.message_id ?? "").slice(0, 100);
      } else {
        // Do not store provider response bodies: they may contain OTPs or secrets.
        error = response.ok
          ? "Provider did not confirm send"
          : "Provider HTTP " + response.status;
      }
    } catch {
      error = "WhatsApp provider request failed or timed out";
    }
  }
  await col("messageLog")
    .insertOne({
      to: "+" + recipient,
      channel: "whatsapp",
      body: "(one-time code)",
      status,
      providerId,
      error,
      at: new Date(),
    })
    .catch(() => {});
  return status;
}

async function logDemoOtp(phone) {
  await col("messageLog")
    .insertOne({
      to: "+" + toInternationalPhone(phone),
      channel: "simulated",
      body: "(one-time code)",
      status: "simulated",
      providerId: "",
      error: "",
      at: new Date(),
    })
    .catch(() => {});
}

async function flush(outbox) {
  if (!outbox.length) return;
  const ids = [...new Set(outbox.map((m) => m.workerId))];
  const rows = await col("workers")
    .find({ _id: { $in: ids } })
    .toArray();
  const phone = Object.fromEntries(rows.map((r) => [r._id, r.phone]));
  for (const m of outbox)
    if (phone[m.workerId])
      await send(phone[m.workerId], m.body).catch(() => {});
}

module.exports = { live, send, sendOtp, logDemoOtp, flush, channelFor };
