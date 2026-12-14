'use strict';
const L = require('../utils/logic');
const { col, ord } = require('../config/db');
const DATA = ['workers', 'jobs', 'offers', 'timesheets', 'payouts', 'availability', 'availabilityRequests', 'notifications', 'otps', 'messageLog'];

async function seed() {
  const T = L.todayStr(), Y = L.dShift(-1), TM = L.dShift(1), now = new Date();
  const W = async (name, phone, city, skills, locations, status, rating, expYears, eligibility) => {
    const id = L.uid('w'), fn = name.split(' ')[0];
    await col('workers').insertOne({ _id: id, name, phone: L.normPhone(phone), email: name.toLowerCase().replace(/[^a-z]+/g, '.') + '@example.com', address: '123 Rue Exemple', city,
      emergency: { name: 'Contact ' + fn, phone: '(514) 555-0199' }, dob: '1990-05-14', eligibility, skills, locations, expYears,
      pay: { mode: 'Interac e-Transfer', etransfer: fn.toLowerCase() + '@example.com', bankEnc: '', acctLast3: '' },
      docs: [{ id: L.uid('d'), type: 'ID', name: 'photo-id.pdf', storedName: '' }, { id: L.uid('d'), type: 'Permit', name: 'work-permit.pdf', storedName: '' }],
      status, rating, source: 'sample', notes: '', consentAt: null, createdAt: now, ord: ord() });
    return id;
  };
  const w1 = await W('Jean Tremblay', '(514) 555-0101', 'Montréal', ['General labour', 'Moving'], ['Montréal', 'Laval'], 'approved', 4.6, '3', 'Canadian citizen');
  const w2 = await W('Maria Lopez', '(514) 555-0102', 'Montréal', ['Warehouse', 'Forklift (certified)'], ['Montréal', 'Dorval'], 'approved', 4.9, '6', 'Permanent resident');
  const w3 = await W('Ahmed Siddiqui', '(438) 555-0103', 'Laval', ['Construction helper', 'General labour'], ['Laval', 'Montréal'], 'approved', 4.2, '3', 'Open work permit');
  const w4 = await W('Priya Patel', '(514) 555-0104', 'Longueuil', ['Cleaning', 'Event setup'], ['Longueuil', 'Brossard'], 'approved', 4.8, '1', 'Permanent resident');
  const w5 = await W('Dmytro Kovalenko', '(438) 555-0105', 'Montréal', ['Warehouse', 'Moving'], ['Montréal'], 'approved', 4.4, '3', 'Open work permit');
  await W('Fatima Zahra', '(514) 555-0106', 'Brossard', ['Cleaning'], ['Brossard', 'Longueuil'], 'pending', 0, '0', 'Study permit (up to 24 h/week off-campus)');
  await W('Carlos Mendes', '(438) 555-0107', 'Montréal', ['Construction helper', 'Snow removal'], ['Montréal', 'West Island'], 'pending', 0, '6', 'Permanent resident');
  await W('Wei Chen', '(514) 555-0108', 'Dorval', ['Warehouse'], ['Dorval', 'West Island'], 'suspended', 3.1, '1', 'Canadian citizen');

  const J = async j => { const _id = L.uid('j'); await col('jobs').insertOne({ _id, status: 'open', createdAt: now, ord: ord(), ...j }); return _id; };
  const j1 = await J({ client: 'Nordik Logistics Inc.', site: '1450 Rue Dickson, Montréal', title: 'Warehouse loader', category: 'Warehouse',
    desc: 'Loading and palletizing outbound freight. Steel-toe boots required (provided on site if needed).', needed: 3, slotsLeft: 2, skills: ['Warehouse'],
    date: T, start: '07:00', end: '15:30', payType: 'hourly', rate: 22.5, supervisor: { name: 'Marc Gagnon', phone: '(514) 555-0310' }, instructions: 'Report to Dock 4. Ask for Marc.' });
  await J({ client: 'Horizon Events', site: 'Palais des congrès, Montréal', title: 'Event setup crew', category: 'Event setup',
    desc: 'Staging, chairs and booth assembly for trade show.', needed: 2, slotsLeft: 2, skills: ['Event setup', 'General labour'],
    date: TM, start: '14:00', end: '22:00', payType: 'hourly', rate: 21, supervisor: { name: 'Sophie Bélanger', phone: '(514) 555-0320' }, instructions: 'Entrance C, loading bay level.' });
  const j3 = await J({ client: 'Maison Claire Nettoyage', site: '220 Ch. du Bord-du-Lac, Dorval', title: 'Deep-clean crew (fixed)', category: 'Cleaning',
    desc: 'Post-renovation deep clean, supplies provided.', needed: 1, slotsLeft: 0, skills: ['Cleaning'],
    date: Y, start: '09:00', end: '17:00', payType: 'fixed', rate: 190, supervisor: { name: 'Claire Fortin', phone: '(514) 555-0330' }, instructions: '', status: 'completed' });

  const O = async (jobId, workerId, status) => { const _id = L.uid('o'); await col('offers').insertOne({ _id, jobId, workerId, status, sentAt: now, respondedAt: status === 'pending' ? null : now, ord: ord() }); return _id; };
  const o1 = await O(j1, w2, 'accepted'); await O(j1, w5, 'pending'); const o3 = await O(j3, w4, 'completed');

  const t1 = L.uid('t'), p1 = L.uid('p');
  const c = L.calcPay('fixed', 190, '09:00', '17:05', 30);
  await col('timesheets').insertOne({ _id: t1, offerId: o3, jobId: j3, workerId: w4, date: Y, checkIn: '09:00', checkOut: '17:05', breakMin: 30, payType: 'fixed', rate: 190,
    remarks: 'Completed, client satisfied.', status: 'approved', hours: c.hours, ot: c.ot, total: c.total, payoutId: p1,
    audit: [{ at: now, by: 'Admin', change: 'Timesheet approved', reason: '' }], createdAt: now, ord: ord() });
  await col('timesheets').insertOne({ _id: L.uid('t'), offerId: o1, jobId: j1, workerId: w2, date: T, checkIn: '', checkOut: '', breakMin: 30, payType: 'hourly', rate: 22.5,
    remarks: '', status: 'draft', hours: 0, ot: 0, total: 0, payoutId: null, audit: [], createdAt: now, ord: ord() });
  await col('payouts').insertOne({ _id: p1, workerId: w4, timesheetIds: [t1], amount: c.total, status: 'pending', mode: '', ref: '', createdAt: now, paidAt: null, ord: ord() });

  const av = (workerId, status, shift = '', location = '') => col('availability').insertOne({ _id: T + ':' + workerId, date: T, workerId, status, shift, location, at: now });
  await av(w1, 'available', 'Any', 'Montréal'); await av(w2, 'available', 'Day (6–15h)', 'Montréal');
  await av(w3, 'unavailable'); await av(w5, 'available', 'Any', 'Montréal');
  await col('availabilityRequests').insertOne({ _id: T, sentAt: now });

  const n = (to, title, body, wa) => col('notifications').insertOne({ _id: L.uid('n'), to, title, body, wa, read: false, at: now, ord: ord() });
  await n(w5, 'New job offer', 'Warehouse loader at Nordik Logistics today, 7:00 a.m.–3:30 p.m., $22.50/h. Open the app to accept.', true);
  await n(w2, 'Job offer accepted', 'You are confirmed for Warehouse loader — Nordik Logistics, today 7:00 a.m.', true);
  await n('admin', 'New registration', 'Carlos Mendes submitted a worker registration (pending approval).', false);
  await n('admin', 'New registration', 'Fatima Zahra submitted a worker registration (pending approval).', false);
}

async function seedIfEmpty() { if (await col('workers').countDocuments({}) === 0) await seed(); }
async function resetDemo() { for (const name of DATA) await col(name).deleteMany({}); await seed(); }
module.exports = { seedIfEmpty, resetDemo };
