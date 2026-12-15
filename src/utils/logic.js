"use strict";
/* Pure business rules — pay calculations, shift overlap, phone formatting, date helpers. */
const crypto = require("crypto");

const TZ = process.env.AGENCY_TZ || "America/Toronto";
const OT_AFTER = 8;
const OT_MULT = 1.5;

const SKILLS = [
  "General labour",
  "Warehouse",
  "Construction helper",
  "Cleaning",
  "Moving",
  "Landscaping",
  "Event setup",
  "Snow removal",
  "Forklift (certified)",
];
const LOCATIONS = [
  "Montréal",
  "Laval",
  "Longueuil",
  "Brossard",
  "Dorval",
  "West Island",
];

const uid = (p) => p + "_" + crypto.randomBytes(9).toString("base64url");
const dayFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const todayStr = () => dayFmt.format(new Date());
const dShift = (days) => dayFmt.format(new Date(Date.now() + days * 86400000));
const clockNow = () =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());

function normalizeWorkerPhone(value) {
  const raw = String(value ?? "").trim();
  if (!/^\+?[0-9() .-]+$/.test(raw)) return "";
  const digits = raw.replace(/\D/g, "");
  // Keep legacy Canadian account keys unchanged; require 91 for Indian numbers.
  if (/^1\d{10}$/.test(digits)) return digits.slice(1);
  if (/^91\d{10}$/.test(digits)) return digits;
  if (!raw.startsWith("+") && /^\d{10}$/.test(digits)) return digits;
  return "";
}
const normPhone = normalizeWorkerPhone;
const toInternationalPhone = (p) => {
  const d = normPhone(p);
  return d ? (d.length === 10 ? "1" + d : d) : "";
};
const fmtPhone = (p) => {
  const d = normPhone(p);
  return d.length === 10
    ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`
    : d.length === 12
      ? "+" + d
      : String(p || "");
};
const timeToMin = (t) => {
  const [h, m] = String(t || "0:0")
    .split(":")
    .map(Number);
  return h * 60 + (m || 0);
};
const t12 = (t) => {
  if (!t) return "—";
  const [h, m] = t.split(":").map(Number);
  const ap = h >= 12 ? "p.m." : "a.m.";
  const hh = ((h + 11) % 12) + 1;
  return `${hh}:${String(m).padStart(2, "0")} ${ap}`;
};
const fmtMoney = (n) =>
  new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(
    Number(n) || 0,
  );
const fmtH = (n) => (Math.round(n * 100) / 100).toFixed(2);
const fmtDateShort = (d) => {
  try {
    return new Date(d + "T12:00:00").toLocaleDateString("en-CA", {
      month: "short",
      day: "numeric",
    });
  } catch (e) {
    return d;
  }
};
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ""));
const isTime = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ""));

function calcPay(payType, rate, checkIn, checkOut, breakMin) {
  if (!checkIn || !checkOut) return { hours: 0, reg: 0, ot: 0, total: 0 };
  let mins = timeToMin(checkOut) - timeToMin(checkIn);
  if (mins < 0) mins += 24 * 60;
  mins -= Number(breakMin) || 0;
  const hours = Math.max(0, mins / 60);
  const ot = payType === "hourly" ? Math.max(0, hours - OT_AFTER) : 0;
  const reg = hours - ot;
  let total;
  if (payType === "hourly") total = reg * rate + ot * rate * OT_MULT;
  else if (payType === "daily") total = hours > 0 ? Number(rate) : 0;
  else total = Number(rate);
  return { hours, reg, ot, total: Math.round(total * 100) / 100 };
}

function shiftsOverlap(aStart, aEnd, bStart, bEnd) {
  let a1 = timeToMin(aStart),
    a2 = timeToMin(aEnd);
  if (a2 <= a1) a2 += 1440;
  let b1 = timeToMin(bStart),
    b2 = timeToMin(bEnd);
  if (b2 <= b1) b2 += 1440;
  return a1 < b2 && b1 < a2;
}

const payLabel = (j) =>
  j.payType === "hourly"
    ? fmtMoney(j.rate) + "/h"
    : j.payType === "daily"
      ? fmtMoney(j.rate) + "/day"
      : fmtMoney(j.rate) + " (fixed)";

module.exports = {
  TZ,
  OT_AFTER,
  OT_MULT,
  SKILLS,
  LOCATIONS,
  uid,
  todayStr,
  dShift,
  clockNow,
  normPhone,
  toInternationalPhone,
  fmtPhone,
  timeToMin,
  t12,
  fmtMoney,
  fmtH,
  fmtDateShort,
  isDate,
  isTime,
  calcPay,
  shiftsOverlap,
  payLabel,
};
