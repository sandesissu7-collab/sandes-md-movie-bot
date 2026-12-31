'use strict';
const os = require('os');

const num = (name, def) => { const n = parseFloat(process.env[name]); return Number.isFinite(n) ? n : def; };

const CONCURRENCY  = Math.max(1, num('DL_CONCURRENCY', 3));
const GLOBAL_MAX   = Math.max(0, num('DL_GLOBAL_MAX', 6));
const RETRIES      = Math.max(0, num('DL_JOB_RETRIES', 2));
const JOB_MAX_MS   = num('DL_JOB_MAX_MIN', 60) * 60000;
const CRITICAL     = Math.min(0.97, Math.max(0.6, num('DL_CRITICAL_RATIO', 0.88)));
const SOFT         = Math.min(0.9, Math.max(0.3, num('DL_SOFT_RATIO', 0.55)));
const RESERVE_MB   = num('DL_JOB_RESERVE_MB', 40);
const UPLOAD_PARALLEL = Math.max(1, num('UPLOAD_PARALLEL', 1));
const MEM_LIMIT_MB = num('MEM_LIMIT_MB', Math.round(os.totalmem() / 1048576));

const rssMB = () => process.memoryUsage().rss / 1048576;
const recentStarts = [];
function memRoomForJob() {
  const now = Date.now();
  while (recentStarts.length && now - recentStarts[0] > 5000) recentStarts.shift();
  return rssMB() + recentStarts.length * RESERVE_MB <= MEM_LIMIT_MB * SOFT;
}

function withTimeout(fn, ms, label) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    Promise.resolve().then(fn).then(resolve, reject).finally(() => clearTimeout(t));
  });
}

const waiting = [];
const running = new Set();
const busyKeys = new Set();
const activeBy = new Map();
let active = 0;
let uploadsNow = 0;
const uploadWaiters = [];

function enqueue({ owner = 'default', key = 'default', run }) {
  return new Promise((done) => {
    const job = { owner: String(owner), key: String(key), run, done: () => done(), retries: 0, addedAt: Date.now() };
    waiting.push(job);
    pump();
  });
}

function release(job) {
  if (job.released) return;
  job.released = true;
  active--;
  const left = (activeBy.get(job.owner) || 1) - 1;
  if (left > 0) activeBy.set(job.owner, left); else activeBy.delete(job.owner);
  busyKeys.delete(job.key);
  running.delete(job);
}

function pump() {
  while (waiting.length) {
    if (active > 0 && rssMB() > MEM_LIMIT_MB * CRITICAL) return;
    const crowded = (GLOBAL_MAX && active >= GLOBAL_MAX) || (active > 0 && !memRoomForJob());
    let pick = -1, pickLoad = Infinity;
    for (let i = 0; i < waiting.length; i++) {
      const w = waiting[i];
      const load = activeBy.get(w.owner) || 0;
      if (busyKeys.has(w.key) || load >= CONCURRENCY) continue;
      if (crowded && load > 0) continue;
      if (load < pickLoad) { pick = i; pickLoad = load; if (load === 0) break; }
    }
    if (pick < 0) return;
    const job = waiting.splice(pick, 1)[0];
    active++; recentStarts.push(Date.now());
    activeBy.set(job.owner, (activeBy.get(job.owner) || 0) + 1);
    busyKeys.add(job.key); running.add(job); job.released = false;
    const cancelled = new Promise((_, rej) => { job.cancel = () => rej(new Error('cancelled')); });
    Promise.race([withTimeout(job.run, JOB_MAX_MS, 'job'), cancelled])
      .catch((e) => {
        if (/job timed out/.test(e.message) && job.retries < RETRIES) { job.retries++; job.requeue = true; return; }
        if (e.message !== 'cancelled') console.error('[queue] job failed:', e.message);
      })
      .finally(() => {
        release(job);
        if (job.requeue) { job.requeue = false; waiting.unshift(job); } else job.done();
        pump();
      });
  }
}

function cancelJob(job) {
  const i = waiting.indexOf(job);
  if (i >= 0) { waiting.splice(i, 1); job.done(); pump(); return 'waiting'; }
  if (running.has(job)) { job.cancel(); return 'running'; }
  return null;
}

function clearOwner(owner) {
  owner = String(owner);
  for (let i = waiting.length - 1; i >= 0; i--) if (waiting[i].owner === owner) waiting.splice(i, 1)[0].done();
  for (const j of [...running]) if (j.owner === owner) { release(j); j.cancel(); j.done(); }
  pump();
}

async function withUploadSlot(fn) {
  while (uploadsNow >= UPLOAD_PARALLEL) await new Promise((r) => uploadWaiters.push(r));
  uploadsNow++;
  try { return await fn(); }
  finally { uploadsNow--; uploadWaiters.shift()?.(); pump(); }
}

module.exports = { enqueue, cancelJob, clearOwner, withUploadSlot, stats: () => ({ active, waiting: waiting.length, uploadsNow }) };
