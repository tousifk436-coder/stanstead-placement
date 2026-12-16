"use strict";
/* Domain operations — one function per action in the app.
   Messages to workers are queued on ctx.outbox and sent when the operation finishes. */
const L = require("../utils/logic");
const { pushFields } = require("../services/pushNotifications");
const { col, ord, isDuplicate } = require("../config/db");
const { bad, encrypt } = require("../utils/security");

const ELIG = [
  "Canadian citizen",
  "Permanent resident",
  "Open work permit",
  "Employer-specific work permit",
  "Study permit (up to 24 h/week off-campus)",
  "Other / to be verified",
];
const EXP = ["0", "1", "3", "6", "10"];
const str = (v, max = 200) =>
  String(v ?? "")
    .trim()
    .slice(0, max);
const pick = (arr, allowed) => [
  ...new Set(
    (Array.isArray(arr) ? arr : []).filter((x) => allowed.includes(x)),
  ),
];
const first = (name) => String(name).split(" ")[0];
const now = () => new Date();

async function notify(ctx, to, title, body, wa = true, opts = {}) {
  await col("notifications").insertOne({
    _id: L.uid("n"),
    to,
    title,
    body,
    wa,
    read: false,
    at: now(),
    ord: ord(),
    ...pushFields(),
  });
  if (wa && to !== "admin") {
    ctx.outbox.push({ workerId: to, body: opts.waBody || body });
    if (!opts.quiet) ctx.previews.push({ to, body });
  }
}
const getWorker = async (id) =>
  (await col("workers").findOne({ _id: String(id) })) ||
  (() => {
    throw bad("Worker not found.", 404);
  })();
const getJob = async (id) =>
  (await col("jobs").findOne({ _id: String(id) })) ||
  (() => {
    throw bad("Job not found.", 404);
  })();

async function workerOverlap(workerId, job, statuses, exceptOfferId = "") {
  const offers = await col("offers")
    .find({ workerId, status: { $in: statuses }, _id: { $ne: exceptOfferId } })
    .toArray();
  if (!offers.length) return false;
  const jobs = await col("jobs")
    .find({ _id: { $in: offers.map((o) => o.jobId) }, date: job.date })
    .toArray();
  return jobs.some((j) => L.shiftsOverlap(job.start, job.end, j.start, j.end));
}
async function makeTimesheet(offer, job) {
  const c = L.calcPay(job.payType, job.rate, job.start, job.end, 30);
  try {
    await col("timesheets").insertOne({
      _id: L.uid("t"),
      offerId: offer._id,
      jobId: job._id,
      workerId: offer.workerId,
      date: job.date,
      checkIn: job.start,
      checkOut: job.end,
      breakMin: 30,
      payType: job.payType,
      rate: job.rate,
      remarks: "",
      status: "draft",
      hours: c.hours,
      ot: c.ot,
      total: c.total,
      payoutId: null,
      audit: [
        {
          at: now(),
          by: "System",
          change: "Timesheet created from shift times (verify before approval)",
          reason: "",
        },
      ],
      createdAt: now(),
      ord: ord(),
    });
  } catch (e) {
    if (!isDuplicate(e)) throw e;
  }
}
const dropDraftTimesheet = (offerId) =>
  col("timesheets").deleteOne({ offerId, status: "draft" });

/* ---- workers ---- */
function workerFields(b) {
  const pay = b.pay || {};
  const digits = (v, n) =>
    String(v ?? "")
      .replace(/\D/g, "")
      .slice(0, n);
  const bank = {
    inst: digits(pay.inst, 3),
    transit: digits(pay.transit, 5),
    acct: digits(pay.acct, 12),
  };
  return {
    name: str(b.name, 120),
    phone: L.normPhone(b.phone),
    email: str(b.email, 160),
    address: str(b.address),
    city: str(b.city, 80),
    emergency: {
      name: str(b.emergency?.name, 120),
      phone: b.emergency?.phone
        ? L.fmtPhone(b.emergency.phone).slice(0, 30)
        : "",
    },
    dob: L.isDate(b.dob) ? b.dob : "",
    eligibility: ELIG.includes(b.eligibility) ? b.eligibility : "",
    skills: pick(b.skills, L.SKILLS),
    locations: pick(b.locations, L.LOCATIONS),
    expYears: EXP.includes(String(b.expYears)) ? String(b.expYears) : "0",
    pay: {
      mode: ["Interac e-Transfer", "Direct deposit"].includes(pay.mode)
        ? pay.mode
        : "Interac e-Transfer",
      etransfer: str(pay.etransfer, 160),
      bankEnc: bank.inst || bank.transit || bank.acct ? encrypt(bank) : "",
      acctLast3: bank.acct.slice(-3),
    },
  };
}
async function insertWorker(f, status, source, consent, docs = []) {
  const id = L.uid("w");
  try {
    await col("workers").insertOne({
      _id: id,
      ...f,
      docs,
      status,
      rating: 0,
      source,
      notes: "",
      consentAt: consent ? now() : null,
      createdAt: now(),
      ord: ord(),
    });
  } catch (e) {
    if (isDuplicate(e))
      throw bad("A worker with this mobile number already exists.", 409);
    throw e;
  }
  return id;
}

async function registerWorker(ctx, body, files) {
  const f = workerFields(body);
  const miss = [];
  if (!f.name) miss.push("full name");
  if (!f.dob) miss.push("date of birth");
  if (!f.phone) miss.push("valid mobile number");
  if (!f.address) miss.push("address");
  if (!f.city) miss.push("city");
  if (!f.emergency.name || !f.emergency.phone) miss.push("emergency contact");
  if (!f.eligibility) miss.push("work eligibility");
  if (!f.skills.length) miss.push("at least one skill");
  if (!f.locations.length) miss.push("at least one location");
  if (miss.length) throw bad("Please provide: " + miss.join(", ") + ".");
  if (!body.consent) throw bad("Please check the consent box to continue.");
  const docs = files.map((file) => ({
    id: L.uid("d"),
    type: "Upload",
    name: str(file.originalname, 180),
    storedName: file.filename,
    mime: file.mimetype,
    size: file.size,
    createdAt: now(),
  }));
  const id = await insertWorker(f, "pending", "self", true, docs);
  await notify(
    ctx,
    "admin",
    "New registration",
    f.name + " submitted a worker registration (pending approval).",
    false,
  );
  await notify(
    ctx,
    id,
    "Registration received",
    "Thanks " +
      first(f.name) +
      " — your Stanstead Placement registration was received and is pending approval. We'll confirm within 1 business day.",
  );
  return id;
}

async function adminCreateWorker(ctx, body) {
  const f = workerFields(body);
  if (!f.name || !f.phone || !f.skills.length || !f.locations.length || !f.city)
    throw bad(
      "Name, valid mobile, city, at least one skill and one location are required.",
    );
  if (!f.eligibility) f.eligibility = ELIG[0];
  const id = await insertWorker(f, "approved", "admin", false);
  await notify(
    ctx,
    id,
    "Profile created",
    "Welcome to Stanstead Placement, " +
      first(f.name) +
      "! Your worker profile is approved. You'll receive a daily availability request each morning.",
  );
  return id;
}

async function updateWorkerNotes(ctx, id, body) {
  const w = await getWorker(id);
  const r = parseFloat(body.rating);
  const rating = isNaN(r)
    ? w.rating
    : Math.max(0, Math.min(5, Math.round(r * 10) / 10));
  await col("workers").updateOne(
    { _id: w._id },
    { $set: { notes: str(body.notes, 4000), rating } },
  );
}

async function setWorkerStatus(ctx, id, st) {
  if (!["approved", "pending", "suspended", "rejected"].includes(st))
    throw bad("Unknown status.");
  const w = await getWorker(id);
  await col("workers").updateOne({ _id: w._id }, { $set: { status: st } });
  const msgs = {
    approved:
      "Good news " +
      first(w.name) +
      " — your Stanstead Placement registration is APPROVED. You'll now receive daily availability requests and job offers.",
    rejected:
      "Your Stanstead Placement registration could not be approved at this time. Reply to this message or call the office for details.",
    suspended:
      "Your Stanstead Placement profile has been suspended. Please contact the office.",
    pending:
      "Your Stanstead Placement profile is under review (pending approval).",
  };
  await notify(ctx, w._id, "Registration " + st, msgs[st]);
}

/* ---- availability ---- */
async function sendAvailabilityRequest(ctx) {
  await col("availabilityRequests").updateOne(
    { _id: L.todayStr() },
    { $set: { sentAt: now() } },
    { upsert: true },
  );
  const workers = await col("workers").find({ status: "approved" }).toArray();
  const waBody =
    "Good morning! Are you available to work today? Reply in the Stanstead app: I am Available / Not Available Today.";
  for (const w of workers) {
    await notify(
      ctx,
      w._id,
      "Are you available to work today?",
      'Tap "I am Available" or "Not Available Today" in the app. Jobs are assigned on a first-confirmed basis.',
      true,
      { quiet: true, waBody },
    );
  }
  ctx.previews.push({
    name: workers.length + " approved workers",
    body: waBody,
  });
  return workers.length;
}

async function sendShiftReminders(ctx) {
  const jobs = await col("jobs").find({ date: L.todayStr() }).toArray();
  const byId = Object.fromEntries(jobs.map((j) => [j._id, j]));
  const offers = jobs.length
    ? await col("offers")
        .find({ status: "accepted", jobId: { $in: jobs.map((j) => j._id) } })
        .toArray()
    : [];
  for (const o of offers) {
    const j = byId[o.jobId];
    await notify(
      ctx,
      o.workerId,
      "Shift reminder",
      "Reminder: " +
        j.title +
        " at " +
        j.client +
        " today, " +
        L.t12(j.start) +
        ". Report to " +
        (j.supervisor.name || "site supervisor") +
        ".",
    );
  }
  return offers.length;
}

const availId = (workerId) => L.todayStr() + ":" + workerId;
async function respondAvailability(ctx, workerId, body) {
  const w = await getWorker(workerId);
  if (w.status !== "approved")
    throw bad(
      "Your profile must be approved before you can confirm availability.",
      403,
    );
  const st =
    body.status === "available"
      ? "available"
      : body.status === "unavailable"
        ? "unavailable"
        : null;
  if (!st) throw bad("Unknown availability answer.");
  const shift = st === "available" ? str(body.shift, 40) || "Any" : "";
  const location = st === "available" ? str(body.location, 60) : "";
  await col("availability").updateOne(
    { _id: availId(workerId) },
    {
      $set: {
        date: L.todayStr(),
        workerId,
        status: st,
        shift,
        location,
        at: now(),
      },
    },
    { upsert: true },
  );
  await notify(
    ctx,
    "admin",
    "Availability response",
    w.name +
      " is " +
      (st === "available"
        ? "AVAILABLE today (" + shift + ")"
        : "not available today") +
      ".",
    false,
  );
}
const clearAvailability = (ctx, workerId) =>
  col("availability").deleteOne({ _id: availId(workerId) });

/* ---- jobs & offers ---- */
async function createJob(ctx, b) {
  const rate = Number(b.rate),
    needed = Math.min(Math.floor(Number(b.needed)), 500);
  if (
    !str(b.client) ||
    !str(b.site) ||
    !str(b.title) ||
    !L.isDate(b.date) ||
    !L.isTime(b.start) ||
    !L.isTime(b.end) ||
    !(rate > 0) ||
    !(needed >= 1)
  )
    throw bad(
      "Client, site, title, date, shift times, # of workers and pay rate are required.",
    );
  if (!["hourly", "daily", "fixed"].includes(b.payType))
    throw bad("Unknown pay type.");
  const id = L.uid("j");
  await col("jobs").insertOne({
    _id: id,
    client: str(b.client),
    site: str(b.site),
    title: str(b.title),
    category: L.SKILLS.includes(b.category) ? b.category : "",
    desc: str(b.desc, 2000),
    needed,
    slotsLeft: needed,
    skills: pick(b.skills, L.SKILLS),
    date: b.date,
    start: b.start,
    end: b.end,
    payType: b.payType,
    rate: Math.round(rate * 100) / 100,
    supervisor: {
      name: str(b.supervisor?.name, 120),
      phone: b.supervisor?.phone
        ? L.fmtPhone(b.supervisor.phone).slice(0, 30)
        : "",
    },
    instructions: str(b.instructions, 1000),
    status: "open",
    createdAt: now(),
    ord: ord(),
  });
  return id;
}

async function sendOffers(ctx, jobId, workerIds) {
  const j = await getJob(jobId);
  if (j.status !== "open")
    throw bad("Offers can only be sent for an open job.");
  const ids = [
    ...new Set((Array.isArray(workerIds) ? workerIds : []).map(String)),
  ];
  if (!ids.length) throw bad("Select at least one worker.");
  const label = L.payLabel(j);
  const waBody = `JOB OFFER: ${j.title} — ${j.client}, ${L.fmtDateShort(j.date)} ${L.t12(j.start)}. ${label}. Reply in the Stanstead app to accept.`;
  let sent = 0;
  for (const wid of ids) {
    if (!(await col("workers").findOne({ _id: wid, status: "approved" })))
      continue;
    if (
      await col("offers").findOne({
        jobId: j._id,
        workerId: wid,
        status: { $ne: "cancelled" },
      })
    )
      continue;
    if (await workerOverlap(wid, j, ["pending", "accepted"])) continue;
    await col("offers").insertOne({
      _id: L.uid("o"),
      jobId: j._id,
      workerId: wid,
      status: "pending",
      sentAt: now(),
      respondedAt: null,
      ord: ord(),
    });
    await notify(
      ctx,
      wid,
      "New job offer",
      `${j.title} — ${j.client}, ${L.fmtDateShort(j.date)} ${L.t12(j.start)}–${L.t12(j.end)}, ${label}. Open the app to Accept or Decline.`,
      true,
      { quiet: true, waBody },
    );
    sent++;
  }
  if (sent) ctx.previews.push({ name: sent + " worker(s)", body: waBody });
  return sent;
}

async function setOfferStatus(ctx, offerId, st) {
  const o = await col("offers").findOne({ _id: String(offerId) });
  if (!o) throw bad("Offer not found.", 404);
  const j = await getJob(o.jobId);
  const allowed =
    { accepted: ["absent", "completed"], pending: ["cancelled"] }[o.status] ||
    [];
  const r = allowed.includes(st)
    ? await col("offers").updateOne(
        { _id: o._id, status: o.status },
        { $set: { status: st, respondedAt: o.respondedAt || now() } },
      )
    : { modifiedCount: 0 };
  if (!r.modifiedCount)
    throw bad('This offer can no longer be changed to "' + st + '".', 409);
  if (st === "completed") await makeTimesheet(o, j);
  if (st === "absent") await dropDraftTimesheet(o._id);
  if (st === "cancelled")
    await notify(
      ctx,
      o.workerId,
      "Offer withdrawn",
      "The offer for " +
        j.title +
        " (" +
        L.fmtDateShort(j.date) +
        ") has been withdrawn.",
    );
}

async function closeJob(jobId, status) {
  const j = await col("jobs").findOneAndUpdate(
    { _id: String(jobId), status: { $in: ["open", "filled"] } },
    { $set: { status } },
    { returnDocument: "after" },
  );
  if (j) return j;
  const cur = await getJob(jobId);
  throw bad("This job is already " + cur.status + ".", 409);
}

async function completeJob(ctx, jobId) {
  const j = await closeJob(jobId, "completed");
  const offers = await col("offers")
    .find({ jobId: j._id, status: "accepted" })
    .toArray();
  await col("offers").updateMany(
    { jobId: j._id, status: "accepted" },
    { $set: { status: "completed" } },
  );
  for (const o of offers) await makeTimesheet(o, j);
}

async function cancelJob(ctx, jobId) {
  const j = await closeJob(jobId, "cancelled");
  const offers = await col("offers")
    .find({ jobId: j._id, status: { $in: ["pending", "accepted"] } })
    .toArray();
  await col("offers").updateMany(
    { jobId: j._id, status: { $in: ["pending", "accepted"] } },
    { $set: { status: "cancelled" } },
  );
  for (const o of offers) {
    await dropDraftTimesheet(o._id);
    await notify(
      ctx,
      o.workerId,
      "Job cancelled",
      j.title +
        " at " +
        j.client +
        " on " +
        L.fmtDateShort(j.date) +
        " has been cancelled. Sorry for the change — you remain on the availability list.",
    );
  }
}

async function acceptOffer(ctx, workerId, offerId) {
  const o = await col("offers").findOne({ _id: String(offerId), workerId });
  if (!o) throw bad("Offer not found.", 404);
  const w = await getWorker(workerId);
  if (w.status !== "approved")
    throw bad(
      "Your profile must be approved before you can accept offers.",
      403,
    );
  if (o.status !== "pending") throw bad("This offer is no longer open.", 409);
  const j = await getJob(o.jobId);
  if (await workerOverlap(workerId, j, ["accepted"], o._id))
    throw bad(
      "You already have an accepted shift that overlaps this one.",
      409,
    );

  const claimed = await col("jobs").findOneAndUpdate(
    { _id: j._id, status: "open", slotsLeft: { $gt: 0 } },
    { $inc: { slotsLeft: -1 } },
    { returnDocument: "after" },
  );
  if (!claimed) {
    await col("offers").updateOne(
      { _id: o._id, status: "pending" },
      { $set: { status: "cancelled" } },
    );
    return { filled: true };
  }
  const r = await col("offers").updateOne(
    { _id: o._id, status: "pending" },
    { $set: { status: "accepted", respondedAt: now() } },
  );
  if (!r.modifiedCount) {
    await col("jobs").updateOne({ _id: j._id }, { $inc: { slotsLeft: 1 } });
    throw bad("This offer is no longer open.", 409);
  }
  await makeTimesheet(o, j);
  await notify(
    ctx,
    "admin",
    "Offer accepted",
    w.name +
      " accepted " +
      j.title +
      " (" +
      j.client +
      ", " +
      L.fmtDateShort(j.date) +
      ").",
    false,
  );
  await notify(
    ctx,
    workerId,
    "You're confirmed",
    (
      "Confirmed: " +
      j.title +
      " at " +
      j.client +
      ", " +
      L.fmtDateShort(j.date) +
      " " +
      L.t12(j.start) +
      ". Report to " +
      (j.supervisor.name || "site supervisor") +
      ". " +
      j.instructions
    ).trim(),
  );
  if (claimed.slotsLeft <= 0) {
    await col("jobs").updateOne(
      { _id: j._id, status: "open" },
      { $set: { status: "filled" } },
    );
    const rest = await col("offers")
      .find({ jobId: j._id, status: "pending" })
      .toArray();
    await col("offers").updateMany(
      { jobId: j._id, status: "pending" },
      { $set: { status: "cancelled" } },
    );
    for (const x of rest)
      await notify(
        ctx,
        x.workerId,
        "Offer closed",
        j.title +
          " (" +
          L.fmtDateShort(j.date) +
          ") has been filled. You'll get the next matching offer.",
        true,
        { quiet: true },
      );
  }
  return { filled: false };
}

async function declineOffer(ctx, workerId, offerId) {
  const o = await col("offers").findOneAndUpdate(
    { _id: String(offerId), workerId, status: "pending" },
    { $set: { status: "declined", respondedAt: now() } },
    { returnDocument: "after" },
  );
  if (!o) {
    if (!(await col("offers").findOne({ _id: String(offerId), workerId })))
      throw bad("Offer not found.", 404);
    throw bad("This offer is no longer open.", 409);
  }
  const [j, w] = [await getJob(o.jobId), await getWorker(workerId)];
  await notify(
    ctx,
    "admin",
    "Offer declined",
    w.name +
      " declined " +
      j.title +
      " (" +
      j.client +
      ", " +
      L.fmtDateShort(j.date) +
      ").",
    false,
  );
}

/* ---- timesheets & payouts ---- */
async function saveTimesheet(ctx, id, b) {
  const t = await col("timesheets").findOne({ _id: String(id) });
  if (!t) throw bad("Timesheet not found.", 404);
  if (t.status !== "draft")
    throw bad("This timesheet is already approved.", 409);
  const nin = str(b.checkIn, 5),
    nout = str(b.checkOut, 5),
    nbr = Math.max(0, Math.floor(Number(b.breakMin) || 0)),
    reason = str(b.reason, 500);
  if ((nin && !L.isTime(nin)) || (nout && !L.isTime(nout)))
    throw bad("Times must be in HH:MM format.");
  const changed =
    (t.checkIn && t.checkIn !== nin) ||
    (t.checkOut && t.checkOut !== nout) ||
    (t.breakMin !== nbr && t.hours > 0);
  if (changed && !reason)
    throw bad(
      "Hours were adjusted — a reason is required for the audit trail.",
    );
  if (b.approve && (!nin || !nout))
    throw bad("Check-in and check-out are required before approval.");
  const c = L.calcPay(t.payType, t.rate, nin, nout, nbr);
  const audit = [];
  if (changed)
    audit.push({
      at: now(),
      by: "Admin",
      change: `Hours adjusted to ${nin || "—"}–${nout || "—"} (break ${nbr} min, ${L.fmtH(c.hours)} h)`,
      reason,
    });
  if (b.approve)
    audit.push({
      at: now(),
      by: "Admin",
      change:
        "Timesheet approved — " +
        L.fmtH(c.hours) +
        " h, " +
        L.fmtMoney(c.total),
      reason: "",
    });
  const r = await col("timesheets").updateOne(
    { _id: t._id, status: "draft" },
    {
      $set: {
        checkIn: nin,
        checkOut: nout,
        breakMin: nbr,
        remarks: str(b.remarks, 2000),
        hours: c.hours,
        ot: c.ot,
        total: c.total,
        status: b.approve ? "approved" : "draft",
      },
      $push: { audit: { $each: audit } },
    },
  );
  if (!r.matchedCount) throw bad("This timesheet is already approved.", 409);
  if (b.approve) {
    const j = await col("jobs").findOne({ _id: t.jobId });
    await notify(
      ctx,
      t.workerId,
      "Timesheet approved",
      `Your timesheet for ${j?.title || "the job"} (${L.fmtDateShort(t.date)}) is approved: ${L.fmtH(c.hours)} h, ${L.fmtMoney(c.total)}. It will be included in your next payout.`,
    );
  }
}

async function generatePayouts(ctx) {
  const open = await col("timesheets")
    .find({ status: "approved", payoutId: null })
    .toArray();
  let made = 0;
  for (const wid of [...new Set(open.map((t) => t.workerId))]) {
    const pid = L.uid("p");
    await col("timesheets").updateMany(
      { workerId: wid, status: "approved", payoutId: null },
      { $set: { payoutId: pid } },
    );
    const mine = await col("timesheets")
      .find({ payoutId: pid })
      .sort({ ord: 1 })
      .toArray();
    if (!mine.length) continue;
    await col("payouts").insertOne({
      _id: pid,
      workerId: wid,
      timesheetIds: mine.map((t) => t._id),
      amount: Math.round(mine.reduce((a, t) => a + t.total, 0) * 100) / 100,
      status: "pending",
      mode: "",
      ref: "",
      createdAt: now(),
      paidAt: null,
      ord: ord(),
    });
    made++;
  }
  return made;
}

async function approvePayout(ctx, id) {
  const r = await col("payouts").updateOne(
    { _id: String(id), status: "pending" },
    { $set: { status: "approved" } },
  );
  if (!r.modifiedCount) throw bad("This payout is not pending.", 409);
}

async function markPaid(ctx, id, b) {
  const mode = [
    "Interac e-Transfer",
    "Direct deposit",
    "Cheque",
    "Cash",
  ].includes(b.mode)
    ? b.mode
    : null;
  if (!mode) throw bad("Choose a payment mode.");
  const p = await col("payouts").findOneAndUpdate(
    { _id: String(id), status: "approved" },
    { $set: { status: "paid", mode, ref: str(b.ref, 80), paidAt: now() } },
    { returnDocument: "after" },
  );
  if (!p) throw bad("Approve this payout before recording a payment.", 409);
  const w = await getWorker(p.workerId);
  await notify(
    ctx,
    p.workerId,
    "Payment processed",
    `Hi ${first(w.name)}, your payment of ${L.fmtMoney(p.amount)} was sent by ${p.mode}${p.ref ? " (ref " + p.ref + ")" : ""}. Thank you for working with Stanstead Placement!`,
  );
}

const markAllRead = (ctx, recipient) =>
  col("notifications").updateMany(
    { to: recipient, read: false },
    { $set: { read: true } },
  );

module.exports = {
  registerWorker,
  adminCreateWorker,
  updateWorkerNotes,
  setWorkerStatus,
  sendAvailabilityRequest,
  sendShiftReminders,
  respondAvailability,
  clearAvailability,
  createJob,
  sendOffers,
  setOfferStatus,
  completeJob,
  cancelJob,
  acceptOffer,
  declineOffer,
  saveTimesheet,
  generatePayouts,
  approvePayout,
  markPaid,
  markAllRead,
};
