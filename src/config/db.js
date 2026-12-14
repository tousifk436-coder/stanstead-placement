"use strict";
const { MongoClient } = require("mongodb");
const config = require("./index");

let client = null,
  database = null;

async function connect() {
  if (database) return database;
  client = new MongoClient(config.MONGODB_URL, {
    serverSelectionTimeoutMS: 8000,
  });
  await client.connect();
  database = client.db();
  console.log(`✓ MongoDB connected — ${database.databaseName}`);
  await ensureIndexes();
  return database;
}

const col = (name) => database.collection(name);

async function ensureIndexes() {
  await col("workers").createIndex({ phone: 1 }, { unique: true });
  await col("offers").createIndex({ jobId: 1 });
  await col("offers").createIndex({ workerId: 1 });
  await col("timesheets").createIndex({ offerId: 1 }, { unique: true });
  await col("timesheets").createIndex({ workerId: 1 });
  await col("payouts").createIndex({ workerId: 1 });
  await col("availability").createIndex({ date: 1 });
  await col("notifications").createIndex({ to: 1, ord: -1 });
  await col("otps").createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
}

async function close() {
  if (client) await client.close();
  client = null;
  database = null;
}

let last = 0;
const ord = () => (last = Math.max(Date.now() * 1000, last + 1));
const isDuplicate = (e) => e && e.code === 11000;

module.exports = { connect, close, col, ord, isDuplicate };
