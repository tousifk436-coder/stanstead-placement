"use strict";
const { col } = require("../config/db");
const { fmtPhone, dShift } = require("../utils/logic");

const mapWorker = (w, forAdmin) => ({
  id: w._id,
  name: w.name,
  phone: fmtPhone(w.phone),
  email: w.email,
  address: w.address,
  city: w.city,
  emergency: w.emergency,
  dob: w.dob,
  eligibility: w.eligibility,
  skills: w.skills,
  locations: w.locations,
  expYears: w.expYears,
  pay: {
    mode: w.pay.mode,
    etransfer: w.pay.etransfer,
    inst: "",
    transit: "",
    acct: w.pay.acctLast3,
  },
  docs: (w.docs || []).map((d) => ({
    id: d.id,
    type: d.type,
    name: d.name,
    hasFile: !!d.storedName,
  })),
  status: w.status,
  rating: w.rating,
  source: w.source,
  createdAt: w.createdAt,
  notes: forAdmin ? w.notes : "",
});
const mapJob = (j) => ({
  id: j._id,
  client: j.client,
  site: j.site,
  title: j.title,
  category: j.category,
  desc: j.desc,
  needed: j.needed,
  skills: j.skills,
  date: j.date,
  start: j.start,
  end: j.end,
  payType: j.payType,
  rate: j.rate,
  supervisor: j.supervisor,
  instructions: j.instructions,
  status: j.status,
  createdAt: j.createdAt,
});
const mapOffer = (o) => ({
  id: o._id,
  jobId: o.jobId,
  workerId: o.workerId,
  status: o.status,
  sentAt: o.sentAt,
  respondedAt: o.respondedAt,
});
const mapTs = (t) => ({
  id: t._id,
  offerId: t.offerId,
  jobId: t.jobId,
  workerId: t.workerId,
  date: t.date,
  checkIn: t.checkIn,
  checkOut: t.checkOut,
  breakMin: t.breakMin,
  payType: t.payType,
  rate: t.rate,
  remarks: t.remarks,
  status: t.status,
  hours: t.hours,
  ot: t.ot,
  total: t.total,
  audit: t.audit || [],
});
const mapPayout = (p) => ({
  id: p._id,
  workerId: p.workerId,
  timesheetIds: p.timesheetIds,
  amount: p.amount,
  status: p.status,
  mode: p.mode,
  ref: p.ref,
  createdAt: p.createdAt,
  paidAt: p.paidAt,
});
const mapNotif = (n) => ({
  id: n._id,
  to: n.to,
  title: n.title,
  body: n.body,
  wa: n.wa,
  read: n.read,
  at: n.at,
});

async function buildState(user) {
  const admin = user.role === "admin";
  const me = user.workerId;
  const mine = admin ? {} : { workerId: me };
  const list = (name, filter) =>
    col(name).find(filter).sort({ ord: 1 }).toArray();
  const since = dShift(-7);

  const [workers, offers, timesheets, payouts, avail, reqs, notifs] =
    await Promise.all([
      list("workers", admin ? {} : { _id: me }),
      list("offers", mine),
      list("timesheets", mine),
      list("payouts", mine),
      col("availability")
        .find({ date: { $gte: since }, ...mine })
        .toArray(),
      col("availabilityRequests")
        .find({ _id: { $gte: since } })
        .toArray(),
      col("notifications")
        .find(admin ? { to: "admin" } : { to: me })
        .sort({ ord: -1 })
        .limit(admin ? 400 : 100)
        .toArray(),
    ]);
  if (!admin && !workers.length) return null;

  const jobs = admin
    ? await list("jobs", {})
    : await list("jobs", {
        _id: { $in: [...new Set(offers.map((o) => o.jobId))] },
      });

  const availability = {};
  for (const a of avail)
    (availability[a.date] = availability[a.date] || {})[a.workerId] = {
      status: a.status,
      at: a.at,
      shift: a.shift,
      location: a.location,
    };

  // Only expose the authenticated admin account email; never return credential hashes.
  const adminAccount = admin
    ? await col("settings").findOne(
        { _id: "admin_credentials" },
        { projection: { _id: 0, "value.email": 1 } },
      )
    : null;

  return {
    v: 1,
    workers: workers.map((w) => mapWorker(w, admin)),
    jobs: jobs.map(mapJob),
    offers: offers.map(mapOffer),
    timesheets: timesheets.map(mapTs),
    payouts: payouts.map(mapPayout),
    availability,
    availabilityRequests: Object.fromEntries(
      reqs.map((r) => [r._id, r.sentAt]),
    ),
    notifications: notifs.map(mapNotif),
    session: admin
      ? { role: "admin", email: adminAccount?.value?.email || "" }
      : { role: "worker", workerId: me },
  };
}

module.exports = { buildState };
