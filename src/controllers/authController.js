"use strict";
const { col } = require("../config/db");
const { randomUUID } = require("node:crypto");
const L = require("../utils/logic");
const S = require("../utils/security");
const messaging = require("../services/messaging");

const pinHash = async () =>
  (await col("settings").findOne({ _id: "admin_pin_hash" }))?.value;
const isDemo = async () =>
  !!(await col("settings").findOne({ _id: "demo_mode" }))?.value;

// Global server-side switch: the same delivery method for every worker.
// Demo codes are only exposed when the existing database demo flag is on.
async function otpChannel() {
  const mode = (process.env.OTP_DELIVERY_MODE || "demo").trim().toLowerCase();
  if (mode === "whatsapp") return "whatsapp";
  if (mode !== "demo")
    throw S.bad("OTP delivery mode is not configured correctly.", 503);
  if (await isDemo()) return "simulated";
  throw S.bad("Demo OTP delivery is disabled. Please contact support.", 503);
}

async function verifyOtp(phone, purpose, code) {
  if (!phone)
    throw S.bad(
      "Enter a valid Canadian (+1) or Indian (+91) mobile number. Include +91 for India.",
    );
  const o = await col("otps").findOne({ _id: phone + ":" + purpose });
  if (
    !o ||
    o.deliveryPending === true ||
    o.expiresAt < new Date() ||
    o.attempts >= 5
  )
    throw S.bad("This code has expired. Go back and request a new one.");
  // Do not accept a code that was shown on screen once WhatsApp mode is enabled.
  // Legacy OTP documents without a channel are treated as demo-only.
  const expected = await otpChannel();
  if ((o.deliveryChannel || "simulated") !== expected) {
    throw S.bad("The verification method has changed. Request a new code.");
  }
  if (o.codeHash !== S.hashOTP(phone, String(code || "").trim())) {
    await col("otps").updateOne({ _id: o._id }, { $inc: { attempts: 1 } });
    throw S.bad("That code doesn't match.");
  }
}

async function consumeOtp(phone, purpose) {
  const r = await col("otps").deleteOne({ _id: phone + ":" + purpose });
  if (!r.deletedCount)
    throw S.bad("This code has expired. Go back and request a new one.");
}

/* POST /api/auth/admin — email + password login */
exports.adminLogin = async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) throw S.bad("Email and password are required.", 400);

  const admin = await col("settings").findOne({ _id: "admin_credentials" });
  if (!admin) throw S.bad("Admin account not configured.", 500);

  if (String(email).trim().toLowerCase() !== admin.value.email)
    throw S.bad("Invalid email or password.", 401);
  if (!(await S.checkPassword(String(password), admin.value.passwordHash)))
    throw S.bad("Invalid email or password.", 401);

  res.json({ token: S.signAdmin() });
};

/* POST /api/auth/admin/change-password */
exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;
  const admin = await col("settings").findOne({ _id: "admin_credentials" });
  if (!admin) throw S.bad("Admin account not configured.", 500);
  if (
    !(await S.checkPassword(
      String(currentPassword || ""),
      admin.value.passwordHash,
    ))
  )
    throw S.bad("Current password is incorrect.", 403);
  if (!newPassword || newPassword.length < 6)
    throw S.bad("New password must be at least 6 characters.");

  const passwordHash = await S.hashPassword(newPassword);
  await col("settings").updateOne(
    { _id: "admin_credentials" },
    { $set: { "value.passwordHash": passwordHash } },
  );
  res.json({ ok: true });
};

/* POST /api/auth/admin/change-email */
exports.changeEmail = async (req, res) => {
  const { password, newEmail } = req.body;
  const admin = await col("settings").findOne({ _id: "admin_credentials" });
  if (!admin) throw S.bad("Admin account not configured.", 500);
  if (
    !(await S.checkPassword(String(password || ""), admin.value.passwordHash))
  )
    throw S.bad("Password is incorrect.", 403);
  if (!newEmail || !newEmail.includes("@"))
    throw S.bad("Enter a valid email address.");

  await col("settings").updateOne(
    { _id: "admin_credentials" },
    { $set: { "value.email": newEmail.trim().toLowerCase() } },
  );
  res.json({ ok: true });
};

/* POST /api/auth/phone-check */
exports.phoneCheck = async (req, res) => {
  const phone = L.normPhone(req.body.phone);
  if (!phone)
    throw S.bad(
      "Enter a valid Canadian (+1) or Indian (+91) mobile number. Include +91 for India.",
    );
  res.json({ registered: !!(await col("workers").findOne({ phone })) });
};

/* POST /api/auth/otp/request */
exports.requestOtp = async (req, res) => {
  const phone = L.normPhone(req.body.phone);
  if (!phone)
    throw S.bad(
      "Enter a valid Canadian (+1) or Indian (+91) mobile number. Include +91 for India.",
    );
  const purpose = req.body.purpose === "register" ? "register" : "login";
  const rows = await col("workers").find({ phone }).toArray();
  if (purpose === "login" && !rows.length)
    throw S.bad(
      "No worker profile found for this number. Register as a worker first.",
      404,
    );
  if (purpose === "register" && rows.length)
    throw S.bad(
      "This mobile number is already registered. Use Worker sign in.",
      409,
    );
  const channel = await otpChannel();
  const code = S.makeOTP();
  const id = phone + ":" + purpose;
  const requestId = randomUUID();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await col("otps").updateOne(
    { _id: id },
    {
      $set: {
        codeHash: S.hashOTP(phone, code),
        expiresAt,
        attempts: 0,
        deliveryPending: channel === "whatsapp",
        deliveryChannel: channel,
        requestId,
      },
    },
    { upsert: true },
  );
  if (channel === "simulated") {
    await messaging.logDemoOtp(phone);
    const text =
      purpose === "login"
        ? `Your Stanstead Placement sign-in code is ${code}. It expires in 10 minutes.`
        : `Your Stanstead Placement verification code is ${code}.`;
    // Keep the existing clients' demoCode/text contract; never use the real provider here.
    res.json({
      ok: true,
      name: rows[0]?.name || "",
      text,
      demoCode: code,
      channel,
    });
    return;
  }
  let status;
  try {
    status = await messaging.sendOtp(phone, code);
  } catch {
    status = "failed";
  }
  if (status !== "sent") {
    // Invalidate this failed attempt only, never a newer concurrent request.
    await col("otps").deleteOne({ _id: id, requestId });
    throw S.bad(
      "WhatsApp verification service is temporarily unavailable. Please try again.",
      503,
    );
  }
  const result = await col("otps").updateOne(
    { _id: id, requestId },
    { $set: { deliveryPending: false } },
  );
  if (!result.matchedCount)
    throw S.bad("A newer code was requested. Please request a new code.", 409);
  // Never return OTP or message body, including when the database demo toggle is on.
  res.json({
    ok: true,
    name: rows[0]?.name || "",
    text: "",
    channel: "whatsapp",
  });
};

/* POST /api/auth/otp/verify */
exports.verifyOtp = async (req, res) => {
  const phone = L.normPhone(req.body.phone);
  if (!phone)
    throw S.bad(
      "Enter a valid Canadian (+1) or Indian (+91) mobile number. Include +91 for India.",
    );
  await verifyOtp(phone, "login", req.body.code);
  const w = await col("workers").findOne({ phone });
  if (!w) throw S.bad("No worker profile found for this number.", 404);
  await consumeOtp(phone, "login");
  res.json({ token: S.signWorker(w._id) });
};

/* Exported helpers for registration controller */
exports.verifyOtpHelper = verifyOtp;
exports.consumeOtpHelper = consumeOtp;
exports.isDemo = isDemo;
