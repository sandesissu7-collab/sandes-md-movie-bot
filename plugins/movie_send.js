const { cmd } = require("../command");
const axios = require("axios");
const sharp = require("sharp");
const config = require("../config");
const { input, get } = require("../lib/database");
const { generateForwardMessageContent, generateWAMessageFromContent } = require("@whiskeysockets/baileys");


function installFastForward(conn) {
    if (!conn || conn.__fastForwardInstalled) return;
    conn.forwardMessage = async (jid, message, forceForward = false, options = {}) => {
        try {
            let vtype;
            if (options.readViewOnce) {
                message.message = message.message && message.message.ephemeralMessage && message.message.ephemeralMessage.message
                    ? message.message.ephemeralMessage.message : (message.message || undefined);
                vtype = Object.keys(message.message.viewOnceMessage.message)[0];
                delete (message.message && message.message.ignore ? message.message.ignore : (message.message || undefined));
                delete message.message.viewOnceMessage.message[vtype].viewOnce;
                message.message = { ...message.message.viewOnceMessage.message };
            }
            let mtype = Object.keys(message.message)[0];
            let content = await generateForwardMessageContent(message, forceForward);
            let ctype = Object.keys(content)[0];
            if (["documentMessage", "videoMessage", "audioMessage", "imageMessage"].includes(mtype)) {
                content[ctype].fileName = content[ctype].fileName || message.message[mtype].fileName;
                content[ctype].caption = content[ctype].caption || message.message[mtype].caption;
            }
            let context = {};
            if (mtype !== "conversation") context = message.message[mtype].contextInfo;
            content[ctype].contextInfo = {
                ...context,
                ...content[ctype].contextInfo,
                forwardingScore: 0,
                isForwarded: false,
            };
            const waMessage = await generateWAMessageFromContent(jid, content, options ? {
                ...content[ctype],
                ...options,
                ...(options.contextInfo ? {
                    contextInfo: { ...content[ctype].contextInfo, ...options.contextInfo, forwardingScore: 0, isForwarded: false },
                } : {}),
            } : {});
            await conn.relayMessage(jid, waMessage.message, { messageId: waMessage.key.id });
            return waMessage;
        } catch (e) {
            throw e;
        }
    };
    conn.__fastForwardInstalled = true;
}

const APPLY_KEY = "MV_APPLY_GROUPS";
const TARGET_KEY = "MV_TARGET_JIDS";
const MAX_GROUPS = 10;
const SESSION_MS = 5 * 60 * 1000;
const RESULT_LIMIT = 100;
const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024 * 1024;

const BULK_BATCH = 3;
const SCHEDULE_WINDOW_MIN = 3;
const toMinutes = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };

const UPLOAD_BUDGET_MS = 30 * 60 * 1000;     
const UPLOAD_TURN_MAX_MS = UPLOAD_BUDGET_MS + 5 * 60 * 1000;
const FANOUT = Math.max(1, Math.min(6, parseInt(process.env.MV_FANOUT || "3", 10) || 3));
const GROUP_TIMEOUT_MS = 90 * 1000;          

const QUOTA_KEY = "MV_USER_QUOTA";
const MOVIE_LIMIT = 5;
const BURST_WINDOW_MS = 60 * 1000;
const BURST_MAX = 5;
const WARN_LIMIT = 3;
const rateMap = new Map();

const MV_ENABLED_KEY = "MV_ENABLED";
const GROUP_SCHEDULE_KEY = "MV_GROUP_SCHEDULE";

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const jitter = (min, max) => min + Math.floor(Math.random() * (max - min + 1));

// promise එකට වෙලාව සීමාවක් දානවා
function withTimeout(promise, ms, what) {
    let timer;
    promise.catch(() => {});
    return Promise.race([
        promise,
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`${what} timed out after ${Math.round(ms / 1000)} s`)), ms); }),
    ]).finally(() => clearTimeout(timer));
}

// bot එකට එකවර එක upload එකයි (auto-movie එකේ amUploadTurn එකේ simple version එක)
let upActive = false;
const upWaiters = [];
function acquireUploadTurn() {
    return new Promise((resolve) => {
        if (!upActive) { upActive = true; resolve(); }
        else upWaiters.push(resolve);
    });
}
function releaseUploadTurn() {
    const next = upWaiters.shift();
    if (next) next();
    else upActive = false;
}
async function withUploadTurn(fn) {
    await acquireUploadTurn();
    let released = false;
    const release = () => { if (released) return; released = true; releaseUploadTurn(); };
    const safety = setTimeout(() => { console.warn("[MV] upload turn safety timer released"); release(); }, UPLOAD_TURN_MAX_MS);
    safety.unref?.();
    try {
        return await fn();
    } finally {
        clearTimeout(safety);
        release();
    }
}

// ---- send to all groups ----
// පළමු group එකට upload එක එක පාරයි. ඉතිරි groups forward කරනවා (re-upload නැහැ).
// forward fail වුණොත් විතරයි full send කරන්නේ.
async function sendToAll(conn, targets, payload, getBufPayload) {
    const results = [];
    if (!targets.length) return results;

    const firstJid = targets[0];
    let master = null;
    try {
        master = await withUploadTurn(() => withTimeout(conn.sendMessage(firstJid, payload), UPLOAD_BUDGET_MS, "upload"));
    } catch (e) {
        console.log(`MV first url send fail → ${firstJid}:`, e?.message || e);
        try {
            const buf = await getBufPayload();
            master = await withUploadTurn(() => withTimeout(conn.sendMessage(firstJid, buf), UPLOAD_BUDGET_MS, "upload"));
        } catch (e2) {
            console.log(`MV first buffer send fail → ${firstJid}:`, e2?.message || e2);
            master = null;
        }
    }
    if (master?.key) results.push({ jid: firstJid, ok: true });
    else results.push({ jid: firstJid, ok: false, error: new Error("first upload failed") });

    const fullSend = async (jid) => {
        try {
            await withUploadTurn(() => withTimeout(conn.sendMessage(jid, payload), UPLOAD_BUDGET_MS, "upload"));
        } catch (e) {
            console.log(`MV url send fail → ${jid}:`, e?.message || e);
            const buf = await getBufPayload();
            await withUploadTurn(() => withTimeout(conn.sendMessage(jid, buf), UPLOAD_BUDGET_MS, "upload"));
        }
    };

    const rest = targets.slice(1);
    let idx = 0;
    const worker = async () => {
        while (idx < rest.length) {
            const jid = rest[idx++];
            try {
                if (master?.key) {
                    await withTimeout(
                        conn.sendMessage(jid, { forward: master }, { mediaUploadTimeoutMs: 10 * 60 * 1000 }),
                        GROUP_TIMEOUT_MS, "forward"
                    );
                } else {
                    await fullSend(jid);
                }
                results.push({ jid, ok: true });
            } catch (e) {
                console.log(`MV forward fail → ${jid}, full send instead:`, e?.message || e);
                try {
                    await fullSend(jid);
                    results.push({ jid, ok: true });
                } catch (e2) {
                    results.push({ jid, ok: false, error: e2 });
                }
            }
            await delay(jitter(100, 300));
        }
    };
    await Promise.all(Array.from({ length: Math.min(FANOUT, rest.length) }, worker));
    return results;
}

async function isMvEnabled() {
    return (await get(MV_ENABLED_KEY)) !== "0";
}
async function setMvEnabled(on) {
    await input(MV_ENABLED_KEY, on ? "1" : "0");
}

function colomboNow() {
    const p = Object.fromEntries(
        new Intl.DateTimeFormat("en-GB", {
            timeZone: "Asia/Colombo", hourCycle: "h23",
            year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit",
        }).formatToParts(new Date()).map((x) => [x.type, x.value])
    );
    return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}

async function getGroupSchedule() {
    try { return JSON.parse((await get(GROUP_SCHEDULE_KEY)) || "{}"); } catch { return {}; }
}
const saveGroupSchedule = (s) => input(GROUP_SCHEDULE_KEY, JSON.stringify(s));
const isHHMM = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || "");

function installGroupScheduler(conn) {
    if (!conn || conn.__groupSchedulerInstalled) return;
    conn.__groupSchedulerInstalled = true;
    setInterval(async () => {
        try {
            const sched = await getGroupSchedule();
            const { day, hm } = colomboNow();
            const nowMin = toMinutes(hm);
            let dirty = false;

            for (const [jid, s] of Object.entries(sched)) {
                if (!s || !s.enabled) continue;
                s.runs = s.runs || {};

                const actions = [
                    { name: "open", time: s.open, setting: "not_announcement", text: "🟢 *GROUP OPEN*\n\nRequests දාන්න පුළුවන් 🎬" },
                    { name: "close", time: s.close, setting: "announcement", text: "🔴 *GROUP CLOSED*\n\nහෙට ආයෙත් open වෙනකම් රැඳී සිටින්න 🙏" },
                ];

                for (const a of actions) {
                    if (!isHHMM(a.time)) continue;
                    if (s.runs[a.name] === day) continue;

                    const diff = nowMin - toMinutes(a.time);
                    if (diff < 0 || diff > SCHEDULE_WINDOW_MIN) continue;

                    s.runs[a.name] = day;
                    dirty = true;
                    try {
                        await conn.groupSettingUpdate(jid, a.setting);
                        await conn.sendMessage(jid, { text: `${a.text}\n\n${getFooter()}` });
                    } catch (e) {
                        console.log(`MV schedule ${a.name} error:`, e?.message || e);
                    }
                }
            }

            if (dirty) await saveGroupSchedule(sched);
        } catch (e) {
            console.log("MV scheduler error:", e?.message || e);
        }
    }, 30 * 1000);
}

const activeUploads = new Map();
const UPLOAD_LOCK_TIMEOUT_MS = 6 * 60 * 60 * 1000;

function isUserBusy(sender) {
    const entry = activeUploads.get(sender);
    if (!entry) return null;
    if (Date.now() - entry.startedAt > UPLOAD_LOCK_TIMEOUT_MS) {
        activeUploads.delete(sender);
        return null;
    }
    return entry;
}
function lockUser(sender, info) { activeUploads.set(sender, { ...info, startedAt: Date.now() }); }
function unlockUser(sender) { activeUploads.delete(sender); }

async function withUserLock(conn, from, sender, label, taskFn) {
    const busy = isUserBusy(sender);
    if (busy) {
        const tag = sender.split("@")[0];
        return conn.sendMessage(from, {
            text: `⏳ *Please wait, bro!*\n\n@${tag} — your previous movie *${busy.label}* is still uploading 🚀\nPlease wait till it finishes, then request again 😊`,
            mentions: [sender],
        });
    }
    lockUser(sender, { label, from });
    try { return await taskFn(); } finally { unlockUser(sender); }
}

const sessions = new Map();
const thumbCache = new Map();
const fileUrlCache = new Map();

const KOYEB = "https://api-dark-shan-yt.koyeb.app";
const KOYEB_KEY = "77fe55fa5f0e8aa4";
const SADAS_API = "https://apis.sadas.dev/api/v1/movie/baiscopes";
const SADAS_KEY = "sandesmd2026210";
const MOCHI_API_KEY = "mo_chi_b32d72cac234c0b0fc36fd559e1d81a63d83a947";
const MOCHI_BASE = "https://mochi-apis.koyeb.app";
const MOCHI_API_URL = `${MOCHI_BASE}/api/movie/cinesubz/download`;
const MOCHI_TV_DL_URL = `${MOCHI_BASE}/api/movie/cinesubz/dl-v2`;

const CS_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/cinesubz";
const LK_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/lankasubz";
const LK_API_KEY = "fffffffffffffffffffffffff";
const LK_HEADERS = { "x-api-key": LK_API_KEY };

const SS_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/sinhalasub";
const FZ_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/fzmovie";
const SC_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/sinhalacartoons";
const CARTOONSLK_KEY = "key_afa1b77fda95c347cf3a3aed4cbad433";
const CARTOONSLK_API = "https://mr-thinuzz-api-build.vercel.app/api/cartoonslk";
const PUPIL_API = "https://api.chamindu.site/api/v1/cartoons/pupilvideo";
const PUPIL_KEY = "chama_api_452f87a9c9bfa49ece604bd255ae2ba0";
const MENU_IMAGE_URL = "https://upld.zone.id/uploads/d4i0x5iq/v3-logo.webp";

const enc = encodeURIComponent;
const getFooter = () => config.MOVIE_FOOTER || "*☬ ═Я═Ю ☬ SANDES MD BY MR.SANDES ☬ ➖ ☬*";
const isUrl = (u) => typeof u === "string" && /^https?:\/\/.+/i.test(u.trim());

const OWNER_LID = "123017090887835@lid";
const OWNER_NUMBER = "94787518010";

const STOP_WORDS = new Set(["the","a","an","of","and","or","in","on","at","to","for","with","by","from","is","are","was","were","be","been","ara","eka","eke","ekak","wage","wagē","kiyana","kiala","film","movie","cinema","picture","watch","download","full","hd","sd","new","latest","sinhala","subtitles","sub","nagala","yana","naganne","balanna","one","ona","danna","ewanna","denna","oni","kiyanne","kiyala","thiyena","thiyenne","mama","mata","oyata","ape","api","hari","hondha","hoda","dapan","dapanko","koheda","kochchara","kohomada","mokakda","me","meka","meke","oya","oyage","bala","balala","balan","hodin","lassana","pissu","maru","supiri","elakiri","uba","obe","inda","inna","yanne","yanawa","enawa","denna","denne","neda","nadda","kawda","mokada","kiyanawa"]);

const MOVIE_PATTERNS = [/(spider[\s-]?man)/i,/(iron[\s-]?man)/i,/(bat[\s-]?man)/i,/(super[\s-]?man)/i,/(aqua[\s-]?man)/i,/(avatar)/i,/(titanic)/i,/(avengers)/i,/(transformers)/i,/(jurassic)/i,/(harry\s*potter)/i,/(lord\s*of\s*the\s*rings)/i,/(fast\s*(and|&)\s*furious)/i,/(mission\s*impossible)/i,/(john\s*wick)/i,/(king\s*kong)/i,/(godzilla)/i,/(deadpool)/i,/(wolverine)/i,/(black\s*panther)/i,/(captain\s*america)/i,/(doctor\s*strange)/i,/(guardians\s*of\s*the\s*galaxy)/i,/(star\s*wars)/i,/(star\s*trek)/i,/(the\s*matrix)/i,/(terminator)/i,/(the\s*conjuring)/i,/(annabelle)/i,/(insidious)/i,/(the\s*nun)/i];

function extractMovieCandidates(raw) {
    if (!raw) return [];
    let text = String(raw).toLowerCase().trim().replace(/@\S+/g, " ").replace(/[^\w\s\-&]/g, " ").replace(/\s+/g, " ");
    const candidates = [];
    for (const pat of MOVIE_PATTERNS) {
        const m = text.match(pat);
        if (m) {
            const norm = m[1].replace(/[\s-]+/g, " ").trim();
            if (norm.length >= 3) candidates.push(norm);
        }
    }
    const words = text.split(" ").filter(Boolean);
    const meaningful = words.filter(w => !STOP_WORDS.has(w) && w.length >= 3);
    if (meaningful.length) {
        candidates.push(meaningful.join(" "));
        for (const w of meaningful) if (w.length >= 4) candidates.push(w);
        if (meaningful.length >= 2) candidates.push(meaningful.slice(0, 2).join(" "));
    }
    if (text.length >= 3) candidates.push(text);
    const seen = new Set(); const out = [];
    for (const c of candidates) { const k = c.toLowerCase().trim(); if (!k || seen.has(k)) continue; seen.add(k); out.push(c); }
    return out.slice(0, 5);
}

function fuzzyMatch(query, title) {
    if (!query || !title) return 0;
    const qWords = query.toLowerCase().split(/\s+/).filter(Boolean);
    const tLower = title.toLowerCase();
    if (!qWords.length) return 0;
    let matches = 0;
    for (const w of qWords) { if (w.length < 2) continue; if (tLower.includes(w)) matches += 1; else { const prefix = w.slice(0, 3); if (prefix.length >= 3 && tLower.includes(prefix)) matches += 0.5; } }
    return matches / qWords.length;
}

function rankResults(results, query) {
    if (!results.length) return results;
    const scored = results.map(r => ({ ...r, _score: fuzzyMatch(query, r.title || "") }));
    const maxScore = Math.max(...scored.map(s => s._score));
    const threshold = maxScore > 0 ? Math.max(0.3, maxScore * 0.4) : 0;
    const filtered = scored.filter(s => s._score >= threshold);
    filtered.sort((a, b) => b._score - a._score);
    return filtered.map(({ _score, ...r }) => r);
}

async function smartSearch(src, rawQuery, minResults = 3) {
    const candidates = extractMovieCandidates(rawQuery);
    if (!candidates.length) candidates.push(rawQuery);
    const allResults = [];
    const seenKeys = new Set();
    const keyOf = (r) => String(r.link || r.url || r.id || r.title || "").toLowerCase();
    for (const q of candidates) {
        try {
            const res = (await src.search(q)) || [];
            for (const r of res) {
                const k = keyOf(r);
                if (!k || seenKeys.has(k)) continue;
                seenKeys.add(k); allResults.push(r);
            }
            if (allResults.length >= minResults * 3) break;
        } catch (e) {}
    }
    const rankQuery = candidates[0] || rawQuery;
    return rankResults(allResults.slice(0, RESULT_LIMIT), rankQuery);
}

function isOwnerJid(sender) {
    if (!sender) return false;
    const s = String(sender);
    if (s === OWNER_LID) return true;
    if (s.includes(OWNER_NUMBER)) return true;
    try {
        const botId = global.conn?.user?.id;
        const botLid = global.conn?.user?.lid;
        if (botId) {
            const botNum = String(botId).split(":")[0];
            if (botNum && s.includes(botNum)) return true;
            if (s === botId) return true;
        }
        if (botLid && s === botLid) return true;
    } catch (_) {}
    return false;
}
const isOwnerUser = (sender, m) => isOwnerJid(sender) || (m && m.fromMe);

function isBotPrivate() { return config.PRIVATE === true || String(config.MODE || "").toLowerCase() === "private"; }
function privateGuard(sender, m) { if (isBotPrivate() && !isOwnerUser(sender, m)) return true; return false; }

const toText = (v, sep = ", ") => { if (v === null || v === undefined || v === "") return "N/A"; if (Array.isArray(v)) return v.length ? v.join(sep) : "N/A"; return String(v); };
async function getList(key) { try { return JSON.parse((await get(key)) || "[]"); } catch { return []; } }
const saveList = (key, list) => input(key, JSON.stringify(list));

function parseSize(sizeStr) {
    if (!sizeStr || typeof sizeStr !== "string") return 0;
    const s = sizeStr.toUpperCase().trim();
    const num = parseFloat(s);
    if (isNaN(num)) return 0;
    if (s.includes("GB")) return num * 1024 * 1024 * 1024;
    if (s.includes("MB")) return num * 1024 * 1024;
    if (s.includes("KB")) return num * 1024;
    return num;
}
function pickSafeLink(links) {
    if (!Array.isArray(links) || !links.length) return null;
    for (const l of links) { const sz = parseSize(l.size); if (sz > 0 && sz <= MAX_FILE_SIZE_BYTES) return l; }
    for (const l of links) { const q = (l.quality || "").toUpperCase(); if (q.includes("480")||q.includes("420")||q.includes("360")||q.includes("SD")) return l; }
    for (const l of links) { const q = (l.quality || "").toUpperCase(); if (q.includes("720")||q.includes("HD")) return l; }
    return links[1] || links[0];
}
function todayKey() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
async function getQuota() { try { return JSON.parse((await get(QUOTA_KEY)) || "{}"); } catch { return {}; } }
async function quotaLeft(sender) {
    if (isOwnerJid(sender)) return Infinity;
    const q = await getQuota();
    const today = todayKey();
    const dayMap = q[today] || {};
    return MOVIE_LIMIT - (dayMap[sender] || 0);
}
async function addUsage(sender, n = 1) {
    if (!sender) return;
    const q = await getQuota();
    const today = todayKey();
    if (!q[today]) q[today] = {};
    q[today][sender] = (q[today][sender] || 0) + n;
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - 7);
    const cutoffKey = `${cutoff.getFullYear()}-${String(cutoff.getMonth()+1).padStart(2,"0")}-${String(cutoff.getDate()).padStart(2,"0")}`;
    for (const k of Object.keys(q)) if (k < cutoffKey) delete q[k];
    await input(QUOTA_KEY, JSON.stringify(q));
}

async function checkBurst(conn, from, sender, mek) {
    if (isOwnerJid(sender)) return true;

    const key = `${from}|${sender}`;
    const tag = sender.split("@")[0];
    const now = Date.now();
    const st = rateMap.get(key) || { times: [], warnings: 0 };
    st.times = st.times.filter((t) => now - t < BURST_WINDOW_MS);
    st.times.push(now);
    rateMap.set(key, st);

    if (st.times.length <= BURST_MAX) return true;
    st.warnings++;
    if (st.warnings >= WARN_LIMIT) {
        rateMap.delete(key); sessions.delete(key);
        try { await conn.sendMessage(from, { delete: mek.key }); } catch (_) {}
        await conn.sendMessage(from, { text: `🚫 @${tag} has been removed for repeated spamming (3/3 warnings).`, mentions: [sender] });
        try { await conn.groupParticipantsUpdate(from, [sender], "remove"); } catch {}
        return false;
    }
    await conn.sendMessage(from, { text: `⚠️ *Slow down!*\n@${tag}, sending too fast.\nWarning: ${st.warnings}/${WARN_LIMIT}`, mentions: [sender] }, { quoted: mek });
    return false;
}

async function bulkGuard(conn, from, sender, count) {
    const left = await quotaLeft(sender);
    if (left >= count) return true;
    await conn.sendMessage(from, { text: `❌ *Not enough quota!*\nLeft: *${Math.max(left,0)}*, needed: *${count}*.` });
    return false;
}
async function getNormalizedJidList() {
    const raw = await getList(TARGET_KEY);
    return raw.map((x) => {
        if (typeof x === "string") return { jid: x, type: "send" };
        if (x && x.jid) return { jid: x.jid, type: x.type || "send" };
        return null;
    }).filter(Boolean);
}
async function saveNormalizedJidList(list) {
    const seen = new Set(); const clean = [];
    for (const item of list) { const k = `${item.jid}|${item.type}`; if (seen.has(k)) continue; seen.add(k); clean.push({ jid: item.jid, type: item.type }); }
    await saveList(TARGET_KEY, clean); return clean;
}
async function getThumb(url) {
    if (!url) return null;
    if (thumbCache.has(url)) return thumbCache.get(url);
    try {
        const r = await axios.get(url, { responseType: "arraybuffer", timeout: 8000 });
        const buf = await sharp(Buffer.from(r.data)).resize(200,200,{fit:"cover"}).jpeg({quality:80}).toBuffer();
        thumbCache.set(url, buf);
        if (thumbCache.size > 50) { const fk = thumbCache.keys().next().value; thumbCache.delete(fk); }
        return buf;
    } catch { return null; }
}
async function getFileUrl(src, link) {
    const cacheKey = `${src.label}|${link.url || link.pageUrl || ""}`;
    if (fileUrlCache.has(cacheKey)) return fileUrlCache.get(cacheKey);
    const fileUrl = await src.fileUrl(link);
    fileUrlCache.set(cacheKey, fileUrl);
    if (fileUrlCache.size > 100) { const fk = fileUrlCache.keys().next().value; fileUrlCache.delete(fk); }
    return fileUrl;
}
function fileMeta(url) {
    const ext = (/\.(zip|rar|mkv)(\?|$)/i.exec(url)?.[1] || "mp4").toLowerCase();
    const mimetype = { mp4: "video/mp4", mkv: "video/x-matroska", zip: "application/zip", rar: "application/x-rar-compressed" }[ext];
    return { ext, mimetype };
}
async function fetchCinesubzDownloadNew(rawUrl, retries = 2) {
    if (!rawUrl) return null;
    const target = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://cinesubz.net${rawUrl.startsWith("/")?"":"/"}${rawUrl}`;
    const apiUrl = `${MOCHI_API_URL}?url=${enc(target)}&api_key=${MOCHI_API_KEY}`;
    for (let i = 0; i <= retries; i++) {
        try {
            const r = await axios.get(apiUrl, { timeout: 60000 });
            const d = r?.data?.data || r?.data?.result || r?.data || {};
            const dl = d?.dl_links || d?.download || d?.links || [];
            if (Array.isArray(dl) && dl.length) {
                return dl.map(x => ({ name: (x.type || "unknown").toLowerCase(), url: x.url || x.link || "", quality: d.name?.match(/(\d{3,4}p)/i)?.[1] || null, size: d.size || null, type: x.type })).filter(x => x.url);
            }
        } catch {}
        if (i < retries) await delay(300);
    }
    return null;
}
function pickCinesubzLink(dl) {
    if (!Array.isArray(dl) || !dl.length) return null;
    return dl.find(d => d.name?.toLowerCase() === "cloud") || dl.find(d => d.name?.toLowerCase() === "direct") || dl.find(d => d.name?.toLowerCase() === "pixeldrain") || dl.find(d => d.name?.toLowerCase() === "unknown") || dl[0];
}
const fixPixeldrain = (url) => url.replace("pixeldrain.com/u/", "pixeldrain.com/api/file/");

async function resolveGdriveOmni(url) {
    try {
        const r = await axios.get(`https://ominisave.store/api/gdrive?url=${enc(url)}`, { timeout: 60000 });
        const d = r?.data?.result;
        if (!d) return null;
        const direct = d.downloadUrl || d.download;
        if (!direct || !isUrl(direct)) return null;
        return { url: direct, fileName: d.fileName || null, fileSize: d.fileSize || null };
    } catch (e) { return null; }
}
async function resolveMediafireOmni(url) {
    try {
        const r = await axios.get(`https://ominisave.store/api/mfire?url=${enc(url)}`, { timeout: 60000 });
        const d = r?.data?.result;
        if (!d) return null;
        const direct = d.download || d.downloadUrl;
        if (!direct || !isUrl(direct)) return null;
        return { url: direct, fileName: d.fileName || null, fileSize: d.size || null };
    } catch (e) { return null; }
}
async function resolveSinhalaSubFileUrl(url, link) {
    if (!url) throw new Error("No URL");

    if (url.includes("drive.google.com") || url.includes("drive.usercontent.google.com")) {
        const r = await resolveGdriveOmni(url);
        if (r) return r.url;
        try { return await resolvePupilUrl(url); } catch (e) {}
    }
    else if (url.includes("mediafire.com")) {
        const r = await resolveMediafireOmni(url);
        if (r) return r.url;
    }
    else if (url.includes("t.me")) {
        try { return await resolvePupilUrl(url); } catch (e) {}
    }

    if (isUrl(url)) return url;

    try {
        const dl = await fetchCinesubzDownloadNew(url);
        const picked = pickCinesubzLink(dl);
        if (picked?.url) return picked.url;
    } catch (e) {}

    throw new Error("SinhalaSub: Cannot resolve download link");
}

function extractMovieSubLkDownloads(data) {
    const out = [];
    const push = (quality, host, url, size) => {
        if (!url || !isUrl(url)) return;
        out.push({ quality: quality || "HD", host: host || "Direct", url, size: size || "N/A" });
    };
    if (Array.isArray(data.downloads)) {
        for (const d of data.downloads) {
            const q = d.quality || d.label || "HD";
            const sz = d.size || null;
            if (Array.isArray(d.links)) {
                for (const l of d.links) push(q, l.host || l.server || l.name, l.url || l.link, sz);
            } else if (d.url || d.link) push(q, d.host || d.server, d.url || d.link, sz);
        }
    }
    if (Array.isArray(data.links)) for (const l of data.links) push(l.quality || l.label, l.host || l.server || l.name, l.url || l.link, l.size);
    if (Array.isArray(data.dl_links)) for (const l of data.dl_links) push(l.quality || l.label, l.host || l.server || l.name, l.url || l.link, l.size);
    if (Array.isArray(data.download)) for (const l of data.download) push(l.quality || l.label, l.host || l.server || l.name, l.url || l.link, l.size);
    if (Array.isArray(data.episodes)) {
        for (const ep of data.episodes) {
            const epLabel = ep.title || ep.name || `Episode ${ep.number || ""}`;
            const epLinks = ep.links || ep.downloads || [];
            for (const l of epLinks) {
                const q = `${epLabel}${l.quality ? " - " + l.quality : ""}`;
                push(q, l.host || l.server || l.name, l.url || l.link, l.size);
            }
        }
    }
    if (!out.length) push(data.quality, data.host, data.url || data.download_url || data.direct_url, data.size);
    return out;
}

function isBotMentioned(conn, mek, text) {
    const clean = (j) => String(j || "").split("@")[0].split(":")[0];
    const botIds = [conn.user?.id, conn.user?.lid].map(clean).filter(Boolean);
    const ctx = mek.message?.extendedTextMessage?.contextInfo || mek.message?.contextInfo || {};
    const mentioned = (ctx.mentionedJid || []).map(clean);
    if (mentioned.some((j) => botIds.includes(j))) return true;
    return botIds.some((id) => text.includes(`@${id}`));
}
async function resolvePupilUrl(link) {
    let url = link;
    if (link.includes("drive.google.com") || link.includes("drive.usercontent.google.com")) {
        const r = await axios.get(`https://api.chamindu.site/api/v1/download/gdrive?url=${enc(link)}&api_key=${PUPIL_KEY}`);
        url = r.data?.direct_download || r.data?.proxy_download || link;
    } else if (link.includes("t.me")) {
        if (!/\/t\.me\/[^\/]+\/\d+/.test(link)) throw new Error("Telegram channel link, file link නොවේ");
        const r = await axios.get(`https://api.chamindu.site/api/v1/telegram/dl?url=${enc(link)}&api_key=${PUPIL_KEY}`);
        if (!r.data?.status || !isUrl(r.data?.download_url)) throw new Error("Telegram URL resolve කරන්න දෑරි වුණා");
        url = r.data.download_url;
    }
    if (!isUrl(url)) throw new Error("Invalid download link");
    return url;
}

const SOURCES = {
    cinesubz: {
        label: "CineSub",
        series: true,
        async search(q) {
            const r = await axios.get(`${CS_API_BASE}/search?q=${enc(q)}`, { headers: LK_HEADERS, timeout: 30000 });
            const results = r.data?.result?.data || r.data?.data || r.data?.result || [];
            return (Array.isArray(results) ? results : []).map((x) => ({
                title: x.clean_title || x.title,
                link: x.link || x.url,
                type: x.type,
                year: x.year,
                image: x.image,
                rating: x.rating,
                source: x.source,
                imdb_id: x.imdb_id,
            }));
        },
        async resolve(item) {
            const pageUrl = item.link || item.url;
            if (!pageUrl) throw new Error("No movie page URL");
            const r = await axios.get(`${CS_API_BASE}/movie?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const mv = r.data?.result?.data || r.data?.data || r.data?.result;
            if (!mv || typeof mv !== "object") throw new Error("CineSubz movie info not found");

            const streamLinks = Array.isArray(mv.streams)
                ? mv.streams.filter((s) => s?.url && isUrl(s.url)).map((s) => ({
                    quality: s.quality || "HD",
                    size: s.size || "N/A",
                    url: s.url,
                    pageUrl: s.url,
                    direct: true,
                }))
                : [];

            const dlLinks = Array.isArray(mv.downloads)
                ? mv.downloads.filter((d) => d?.direct_url || d?.open_url || d?.link).map((d) => ({
                    quality: d.quality_label || d.quality || "HD",
                    size: d.size || "N/A",
                    url: d.direct_url || d.open_url || d.link,
                    pageUrl: d.open_url || d.link || d.direct_url,
                    direct: Boolean(d.direct && d.direct_url),
                }))
                : [];

            const links = streamLinks.length ? streamLinks : dlLinks;
            if (!links.length) throw new Error("No download links");

            return {
                info: {
                    title: mv.clean_title || mv.title || item.title,
                    poster: mv.poster || mv.image || item.image,
                    description: mv.description || mv.synopsis || mv.story,
                    rows: [
                        ["⭐ `IMDb`", mv.imdb?.rating || mv.rating || item.rating],
                        ["📅 `Release`", mv.year || item.year],
                        ["🌍 `Country`", mv.country || toText(mv.productionCountries)],
                        ["⏱ `Runtime`", mv.runtime || mv.duration],
                        ["🎭 `Genres`", toText(mv.genres)],
                        ["📡 `Source`", mv.source || item.source],
                    ],
                },
                links,
            };
        },
        async seasons(item) {
            const pageUrl = item.link || item.url;
            if (!pageUrl) throw new Error("No series page URL");
            const r = await axios.get(`${CS_API_BASE}/info?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const d = r.data?.result?.data || r.data?.data || r.data?.result;
            if (!d?.seasons?.length) throw new Error("No seasons found");
            return {
                info: {
                    title: d.title || d.clean_title || item.title,
                    poster: d.image || d.poster || item.image,
                    description: d.description || d.story || d.synopsis,
                    rows: [
                        ["⭐ `Rating`", d.rating || item.rating],
                        ["📅 `Year`", d.year || item.year],
                        ["📡 `Source`", d.source || item.source],
                        ["📺 `Seasons`", d.seasons.length],
                    ],
                },
                seasons: d.seasons.map((s, si) => ({
                    name: s.name || s.title || `Season ${si + 1}`,
                    episodes: (s.episodes || []).map((e, ei) => ({
                        no: e.episode || ei + 1,
                        title: e.title || `Episode ${e.episode || ei + 1}`,
                        ref: e.link || e.url,
                    })),
                })),
            };
        },
        async resolveEpisode(ep) {
            const r = await axios.get(`${CS_API_BASE}/episode?url=${enc(ep.ref)}`, { headers: LK_HEADERS, timeout: 60000 });
            const d = r.data?.result?.data || r.data?.data || r.data?.result;
            const dl = d?.download || d?.dl_links || d?.downloads || [];
            if (!Array.isArray(dl) || !dl.length) throw new Error("No episode download links");
            return dl.map((x) => ({ quality: x.quality || "HD", size: x.size || "N/A", url: x.url || x.link }));
        },
        async fileUrl(link) {
            if (link.direct && link.url && isUrl(link.url)) return link.url;
            if (link.url && link.url.includes("zedacloud.xyz") && isUrl(link.url)) return link.url;
            const candidates = [link.pageUrl, link.url].filter(Boolean);
            for (const candidate of candidates) {
                const dl = await fetchCinesubzDownloadNew(candidate);
                const picked = pickCinesubzLink(dl);
                if (picked?.url) return picked.url;
            }
            if (link.url && isUrl(link.url)) return link.url;
            throw new Error("CineSubz download link fetch failed");
        },
    },
    sinhalasub: {
        label: "Sinhala Sub",
        series: true,
        async search(q) {
            const r = await axios.get(`${SS_API_BASE}/search?q=${enc(q)}`, { headers: LK_HEADERS, timeout: 30000 });
            const results = r.data?.result?.data || r.data?.data || r.data?.result || [];
            return (Array.isArray(results) ? results : []).map((x) => ({
                title: x.clean_title || x.title,
                link: x.link,
                type: x.type,
                year: x.year,
                image: x.image,
                rating: x.rating,
                source: x.source,
            }));
        },
        async resolve(item) {
            const pageUrl = item.link || item.url;
            if (!pageUrl) throw new Error("No movie page URL");
            const r = await axios.get(`${SS_API_BASE}/movie?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const mv = r.data?.result?.data || r.data?.data;
            if (!mv) throw new Error("No movie data received");
            const arr = Array.isArray(mv.downloads) ? mv.downloads : [];
            const links = arr.filter(d => (d.direct_url || d.link || d.open_url)).map(d => ({
                quality: d.quality || d.quality_label || "HD",
                size: d.size || "N/A",
                url: d.direct_url || d.link || d.open_url,
                server: d.server || "Direct",
                host: d.host || "",
                direct: !!d.direct,
            }));
            if (!links.length) throw new Error("No download links");
            return {
                info: {
                    title: mv.title || mv.clean_title || item.title,
                    poster: mv.poster || mv.image || item.image,
                    description: mv.description || mv.synopsis,
                    rows: [
                        ["⭐ `Rating`", mv.rating || mv.imdb?.rating || item.rating],
                        ["📅 `Year`", mv.year || item.year],
                        ["⏱ `Runtime`", mv.runtime],
                        ["🎭 `Genres`", toText(mv.genres)],
                        ["🌍 `Country`", mv.country],
                        ["🗣 `Language`", mv.language],
                    ],
                },
                links,
            };
        },
        async seasons(item) {
            const pageUrl = item.link || item.url;
            if (!pageUrl) throw new Error("No series page URL");
            const r = await axios.get(`${SS_API_BASE}/tvshow?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const d = r.data?.result?.data || r.data?.data;
            if (!d?.seasons?.length) throw new Error("No seasons found");
            return {
                info: {
                    title: d.title || item.title,
                    poster: d.poster || d.image || item.image,
                    description: d.description || d.synopsis,
                    rows: [
                        ["⭐ `Rating`", d.rating || d.imdb?.rating || item.rating],
                        ["📅 `Year`", d.year || item.year],
                        ["🎭 `Genres`", toText(d.genres)],
                        ["📺 `Seasons`", d.total_seasons || d.seasons.length],
                        ["🎞 `Episodes`", d.total_episodes || d.seasons.reduce((a, s) => a + (s.episodes?.length || 0), 0)],
                    ],
                },
                seasons: d.seasons.map((s, si) => ({
                    name: s.title || `Season ${s.number || si + 1}`,
                    episodes: (s.episodes || []).map((e, ei) => ({
                        no: e.episode || ei + 1,
                        title: e.title || `Episode ${e.episode || ei + 1}`,
                        ref: e.link,
                    })),
                })),
            };
        },
        async resolveEpisode(ep) {
            const r = await axios.get(`${SS_API_BASE}/episode?url=${enc(ep.ref)}`, { headers: LK_HEADERS, timeout: 60000 });
            const d = r.data?.result?.data || r.data?.data;
            if (!d) throw new Error("No episode data");
            const arr = Array.isArray(d.downloads) ? d.downloads : [];
            const links = arr.filter(x => (x.direct_url || x.link || x.open_url)).map(x => ({
                quality: x.quality || x.quality_label || "HD",
                size: x.size || "N/A",
                url: x.direct_url || x.link || x.open_url,
                server: x.server || "Direct",
                host: x.host || "",
            }));
            if (!links.length) throw new Error("No episode download links");
            return links;
        },
        async fileUrl(link) {
            return await resolveSinhalaSubFileUrl(link.url, link);
        },
    },

    films360: {
        label: "Film 360",
        async search(q) {
            const r = await axios.get(`${KOYEB}/movie/films360-search?q=${enc(q)}&apikey=${KOYEB_KEY}`);
            return (r.data?.data || []).filter((x) => x.type !== "tv").map((x) => ({ title: x.title, id: x.id, type: x.type }));
        },
        async resolve(item) {
            const r = await axios.get(`${KOYEB}/movie/films360-info?id=${item.id}&type=${item.type || "movie"}&apikey=${KOYEB_KEY}`);
            const mv = r.data?.data;
            if (!mv?.download) throw new Error("No download link");
            return {
                info: {
                    title: mv.titleLong || mv.title, poster: mv.image, description: mv.synopsis,
                    rows: [["⭐ `Rating`", mv.rating], ["📅 `Release`", mv.releaseDate], ["⏱ `Runtime`", mv.runtime ? `${mv.runtime} min` : "N/A"], ["🎭 `Genres`", toText(mv.genres)], ["🌍 `Country`", toText(mv.productionCountries)], ["🗣 `Languages`", toText(mv.spokenLanguages)]],
                },
                links: [{ quality: "720p", size: "", url: mv.download }],
            };
        },
        async fileUrl(link) { return link.url; },
    },

    moviebox: {
        label: "MovieBox",
        async search(q) {
            const r = await axios.get(`${KOYEB}/movie/moviebox-search?q=${enc(q)}&apikey=${KOYEB_KEY}`);
            return (r.data?.data || []).map((x) => ({ title: x.title, id: x.id }));
        },
        async resolve(item) {
            const r = await axios.get(`${KOYEB}/movie/moviebox-info?id=${item.id}&apikey=${KOYEB_KEY}`);
            const mv = r.data?.data;
            const dls = Array.isArray(mv?.download) ? mv.download : [];
            if (!dls.length) throw new Error("No download links");
            return {
                info: {
                    title: mv.title, poster: mv.image, description: mv.description,
                    rows: [["⭐ `Rating`", mv.rating], ["📅 `Release`", mv.date || mv.year], ["⏱ `Duration`", mv.duration], ["🎭 `Genres`", toText(mv.genre)], ["🌍 `Country`", mv.country], ["🗣 `Languages`", toText(mv.language)]],
                },
                links: dls.map((d) => ({ quality: d.quality, size: d.size, url: d.link })),
            };
        },
        async fileUrl(link) { return link.url; },
    },

    baiscope: {
        label: "BaiScope",
        async search(q) {
            const r = await axios.get(`${SADAS_API}/search?q=${enc(q)}&apiKey=${SADAS_KEY}`);
            return (r.data?.data || []).map((x) => ({ title: x.title, link: x.link }));
        },
        async resolve(item) {
            const r = await axios.get(`${SADAS_API}/infodl?q=${enc(item.link)}&apiKey=${SADAS_KEY}`);
            const mv = r.data?.data?.movieInfo;
            const links = (r.data?.data?.downloadLinks || []).filter((d) => d.directLinkUrl || d.linkUrl);
            if (!mv || !links.length) throw new Error("No download links");
            return {
                info: {
                    title: mv.title, poster: mv.posterUrl, description: mv.description || mv.story,
                    rows: [["🎭 `Genres`", toText(mv.genres)], ["⭐ `IMDb`", mv.ratingValue], ["📅 `Release`", mv.releaseDate], ["🌍 `Country`", mv.country], ["⏱ `Runtime`", mv.runtime]],
                },
                links: links.map((d) => ({ quality: d.quality, size: d.size, url: d.directLinkUrl || d.linkUrl })),
            };
        },
        async fileUrl(link) {
            return link.url.includes("pixeldrain.com/u/") ? fixPixeldrain(link.url) : link.url;
        },
    },

    tv360: {
        label: "TV Shows (360)",
        series: true,
        async search(q) {
            const r = await axios.get(`${KOYEB}/movie/films360-search?q=${enc(q)}&apikey=${KOYEB_KEY}`);
            return (r.data?.data || []).filter((x) => x.type === "tv").map((x) => ({ title: x.title, id: x.id }));
        },
        async seasons(item) {
            const r = await axios.get(`${KOYEB}/movie/films360-info?id=${item.id}&type=tv&apikey=${KOYEB_KEY}`);
            const d = r.data?.data;
            if (!d?.seasons?.length) throw new Error("No seasons found");
            return {
                info: {
                    title: d.titleLong || d.title, poster: d.image, description: d.synopsis || d.description,
                    rows: [["⭐ `Rating`", d.rating], ["📅 `Year`", d.year], ["🎭 `Genres`", toText(d.genres)]],
                },
                seasons: d.seasons.map((s) => ({
                    name: s.name,
                    episodes: (s.episodes || []).map((e) => ({ no: e.no, title: `Episode ${e.no}`, ref: e.download })),
                })),
            };
        },
        async resolveEpisode(ep) {
            return [{ quality: "720p", size: "", url: ep.ref }];
        },
        async fileUrl(link) { return link.url; },
    },

    cinetv: {
        label: "CineTV",
        series: true,
        async search(q) {
            const r = await axios.get(`${CS_API_BASE}/search?q=${enc(q)}`, { headers: LK_HEADERS, timeout: 30000 });
            const results = r.data?.result?.data || r.data?.data || r.data?.result || [];
            return (Array.isArray(results) ? results : [])
                .filter((x) => x.type === "tvshow" || /tvshows/i.test(x.link || ""))
                .map((x) => ({ title: x.clean_title || x.title, link: x.link || x.url, type: x.type }));
        },
        async seasons(item) {
            const pageUrl = item.link || item.url;
            const r = await axios.get(`${CS_API_BASE}/info?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const d = r.data?.result?.data || r.data?.data || r.data?.result;
            if (!d?.seasons?.length) throw new Error("No seasons found");
            return {
                info: {
                    title: d.title || d.clean_title || item.title,
                    poster: d.image || d.poster,
                    description: d.description || d.story || d.synopsis,
                    rows: [["⭐ `Rating`", d.rating || item.rating], ["📅 `Year`", d.year || item.year]],
                },
                seasons: d.seasons.map((s, si) => ({
                    name: s.name || s.title || `Season ${si + 1}`,
                    episodes: (s.episodes || []).map((e, ei) => ({ no: e.episode || ei + 1, title: e.title || `Episode ${e.episode || ei + 1}`, ref: e.link || e.url })),
                })),
            };
        },
        async resolveEpisode(ep) {
            const r = await axios.get(`${CS_API_BASE}/episode?url=${enc(ep.ref)}`, { headers: LK_HEADERS, timeout: 60000 });
            const d = r.data?.result?.data || r.data?.data || r.data?.result;
            const dl = d?.download || d?.dl_links || d?.downloads || [];
            return dl.map((x) => ({ quality: x.quality || "HD", size: x.size || "N/A", url: x.url || x.link }));
        },
        async fileUrl(link) {
            const r = await axios.get(`${MOCHI_TV_DL_URL}?url=${enc(link.url)}&api_key=${MOCHI_API_KEY}`);
            const dl = r.data?.data?.download || r.data?.result?.download || r.data?.download || [];
            const picked = dl.find((d) => d.name?.toLowerCase() === "unknown") || dl[0];
            if (!picked?.url) throw new Error("TV download link not found");
            return picked.url;
        },
    },

    animeheaven: {
        label: "Anime Heaven",
        series: true,
        async search(q) {
            const r = await axios.get(`${KOYEB}/anime/animeheaven-search?q=${enc(q)}&apikey=${KOYEB_KEY}`, { timeout: 30000 });
            return (r.data?.data || []).map((x) => ({ title: x.title, url: x.url || x.link, image: x.image }));
        },
        async seasons(item) {
            const r = await axios.get(`${KOYEB}/anime/animeheaven-info?url=${enc(item.url)}&apikey=${KOYEB_KEY}`, { timeout: 60000 });
            const d = r.data?.data;
            if (!d?.episodeList?.length) throw new Error("No episodes found");
            return {
                info: {
                    title: d.title, poster: d.image, description: d.story || d.description,
                    rows: [["🇯🇵 `Japanese`", d.titleJp || "N/A"], ["📅 `Year`", d.year], ["📺 `Episodes`", d.episodes || d.episodeList.length], ["🎭 `Genres`", toText(d.tags)]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: d.episodeList.map((e) => ({ no: e.episode, title: `Episode ${e.episode}`, ref: e.key })),
                }],
            };
        },
        async resolveEpisode(ep) {
            const r = await axios.get(`${KOYEB}/anime/animeheaven-download?key=${enc(ep.ref)}&apikey=${KOYEB_KEY}`, { timeout: 60000 });
            const d = r.data?.data;
            if (!d?.download) throw new Error("No download link");
            return [{ quality: "1080p", size: "", url: d.download }];
        },
        async fileUrl(link) { return link.url; },
    },

    viki: {
        label: "Viki Drama",
        series: true,
        async search(q) {
            const r = await axios.get(`${KOYEB}/movie/viki-search?q=${enc(q)}&apikey=${KOYEB_KEY}`);
            return (r.data?.data || []).map((x) => ({ title: x.title, url: x.url }));
        },
        async seasons(item) {
            const r = await axios.get(`${KOYEB}/movie/viki-info?url=${enc(item.url)}&apikey=${KOYEB_KEY}`);
            const d = r.data?.data;
            if (!d?.episodeList?.length) throw new Error("No episodes found");
            return {
                info: {
                    title: d.title, poster: d.poster, description: d.description,
                    rows: [["🌍 `Country`", d.origin?.country?.toUpperCase()], ["📺 `Episodes`", d.episode_count], ["⭐ `Rating`", d.review_stats?.average_rating], ["🗳 `Votes`", d.review_stats?.count], ["🔞 `Rated`", d.rating], ["🎭 `Type`", d.type]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: d.episodeList.map((e, i) => ({ no: i + 1, title: `Episode ${e.episode}`, ref: e.url })),
                }],
            };
        },
        async resolveEpisode(ep) {
            const EMAIL = "sandesisuranda2009@gmail.com";
            const PASSWORD = "Bk#MJ8vA.S8fVzN";
            const r = await axios.get(`${KOYEB}/movie/viki-download?url=${enc(ep.ref)}&email=${enc(EMAIL)}&password=${enc(PASSWORD)}&apikey=${KOYEB_KEY}`);
            const dl = r.data?.data;
            const video = dl.download.video.find(v => v.drm === false) || dl.download.video[0];
            if (!video) throw new Error("No video link");
            return [{ quality: video.quality || "HD", size: "", url: video.url }];
        },
        async fileUrl(link) { return link.url; },
    },

    pupilvideo: {
        label: "PupilVideo Cartoons",
        async search(q) {
            const r = await axios.get(`${PUPIL_API}/search?q=${enc(q)}&api_key=${PUPIL_KEY}`);
            return (r.data?.data || []).map((x) => ({ title: x.title, link: x.link }));
        },
        async resolve(item) {
            const r = await axios.get(`${PUPIL_API}/infodl?q=${enc(item.link)}&api_key=${PUPIL_KEY}`);
            const mv = r.data?.data;
            if (!mv?.downloads?.length) throw new Error("No download links");
            return {
                info: {
                    title: mv.title, poster: mv.image || (mv.gallery && mv.gallery[0]), description: mv.story,
                    rows: [["⭐ `IMDb`", mv.imdb], ["🎬 `Director`", mv.director], ["🗣️ `Language`", mv.language], ["🎭 `Genres`", toText(mv.genres)], ["🌍 `Country`", mv.country]],
                },
                links: mv.downloads.map((d) => ({ quality: d.name || "HD", size: "N/A", url: d.link })),
            };
        },
        async fileUrl(link) { return await resolvePupilUrl(link.url); },
    },

    cartoonslk: {
        label: "Cartoons.lk",
        series: true,
        async search(q) {
            const r = await axios.get(`${CARTOONSLK_API}/search?query=${enc(q)}&apiKey=${CARTOONSLK_KEY}`);
            const d = r.data?.data || {};
            const all = [...(d.all || []), ...(d.cartoons || []), ...(d.movies || []), ...(d.tvshows || [])];
            const seen = new Set();
            return all.filter(x => x?.link && !seen.has(x.link) && seen.add(x.link)).map(x => ({ title: (x.title || "").split("|")[0].trim(), link: x.link, type: x.type }));
        },
        async seasons(item) {
            const r = await axios.get(`${CARTOONSLK_API}/info?url=${enc(item.link)}&apiKey=${CARTOONSLK_KEY}`, { timeout: 60000 });
            const d = r.data?.data;
            const episodes = (d?.episodes || []).filter(ep => ep?.download_links?.length > 0);
            if (!d || !episodes.length) throw new Error("No download links available");
            return {
                info: {
                    title: (d.title || item.title || "Unknown").split("|")[0].trim(), poster: d.thumbnail || d.images?.[0], description: d.description,
                    rows: [["📺 `Type`", d.type], ["📅 `Date`", item.date || d.date], ["🎞 `Episodes`", episodes.length]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: episodes.map((ep, i) => ({
                        no: i + 1, title: ep.label || `Episode ${ep.number}`, ref: ep.download_links[0].download_url,
                        quality: ep.download_links[0].label || ep.resolution || "720p", size: ep.download_links[0].file_size || ep.file_size || "N/A",
                    })),
                }],
            };
        },
        async resolveEpisode(ep) {
            return [{ quality: ep.quality || "720p", size: ep.size || "N/A", url: ep.ref }];
        },
        async fileUrl(link) { return link.url; },
    },

    lankasubz: {
        label: "LankaSubz",
        async search(q) {
            const r = await axios.get(`${LK_API_BASE}/search?q=${enc(q)}`, { headers: LK_HEADERS });
            const results = r.data?.result?.data?.results || r.data?.data?.results || r.data?.result?.data || r.data?.data || [];
            return (Array.isArray(results) ? results : []).map((x) => ({ title: x.title, link: x.link || x.url }));
        },
        async resolve(item) {
            const pageUrl = item.url || item.link;
            if (!pageUrl) throw new Error("No movie page URL");
            const r = await axios.get(`${LK_API_BASE}/movie?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const mv = r.data?.result?.data || r.data?.data;
            if (!mv) throw new Error("No movie data received");
            const allLinks = mv.download || mv.links || [];
            const directLinks = allLinks.filter(l => l.type === "direct" && l.direct_url);
            const linksToShow = directLinks.length > 0 ? directLinks : allLinks.filter(l => l.direct_url);
            if (!linksToShow.length) throw new Error("No usable download links");
            return {
                info: {
                    title: mv.title || "Unknown", poster: mv.poster, description: mv.description,
                    rows: [["⭐ `IMDb`", mv.rating?.value || mv.imdb?.score], ["📅 `Release`", mv.release_date || mv.year], ["🌍 `Country`", mv.country], ["⏱ `Runtime`", mv.runtime], ["🎭 `Genres`", toText(mv.genres)]],
                },
                links: linksToShow.map((d) => ({ quality: d.quality || "HD", size: d.size || "N/A", url: d.direct_url })),
            };
        },
        async fileUrl(link) { return link.url; },
    },

    sinhalacartoons: {
        label: "SinhalaCartoons",
        series: true,
        async search(q) {
            const r = await axios.get(`${SC_API_BASE}/search?q=${enc(q)}`, { headers: LK_HEADERS });
            const results = r.data?.result?.data || r.data?.data || [];
            return (Array.isArray(results) ? results : []).map((x) => ({ title: x.title, link: x.link, type: x.type }));
        },
        async seasons(item) {
            const pageUrl = item.link || item.url;
            if (!pageUrl) throw new Error("No cartoon page URL");
            const isTvShow = item.type === "tvshow";
            const endpoint = isTvShow ? "episode" : "details";
            const r = await axios.get(`${SC_API_BASE}/${endpoint}?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const data = r.data?.result?.data || r.data?.data;
            if (!data) throw new Error("No cartoon data received");
            const episodes = data.episodes || [];
            if (episodes.length === 0) {
                return {
                    info: {
                        title: data.title || "Unknown", poster: data.poster, description: data.description,
                        rows: [["⭐ `Rating`", data.rating], ["📅 `Year`", data.year], ["🎥 `Director`", data.director], ["🎞 `Quality`", data.quality]],
                    },
                    seasons: [{
                        name: "Movie",
                        episodes: [{ no: 1, title: data.title, ref: data.direct_url, quality: data.quality || "HD" }],
                    }],
                };
            }
            return {
                info: {
                    title: data.title || "Unknown Series", poster: data.poster, description: data.description,
                    rows: [["⭐ `Rating`", data.rating], ["📅 `Year`", data.year], ["🎞 `Episodes`", data.total_episodes || episodes.length]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: episodes.map((ep, i) => ({ no: i + 1, title: ep.title || `Episode ${ep.episode || i + 1}`, ref: ep.direct_url })),
                }],
            };
        },
        async resolveEpisode(ep) {
            return [{ quality: ep.quality || "HD", size: "N/A", url: ep.ref }];
        },
        async fileUrl(link) { return link.url; },
    },

    fzmovie: {
        label: "FzMovies",
        async search(q) {
            const r = await axios.get(`${FZ_API_BASE}/search?q=${enc(q)}&page=1`, { headers: LK_HEADERS });
            const results = r.data?.result?.data?.results || r.data?.result?.data || [];
            return (Array.isArray(results) ? results : []).map((x) => ({ title: x.title, url: x.url || x.link, type: x.type }));
        },
        async resolve(item) {
            const pageUrl = item.url || item.link;
            if (!pageUrl) throw new Error("No page URL");
            const isTvShow = item.type === "tvshow";
            const endpoint = isTvShow ? "tvshow" : "movie";
            const r = await axios.get(`${FZ_API_BASE}/${endpoint}?url=${enc(pageUrl)}`, { headers: LK_HEADERS, timeout: 60000 });
            const data = r.data?.result?.data || r.data?.data;
            if (!data) throw new Error("No movie/tvshow data received");
            if (isTvShow || (data.episodes && data.episodes.length > 0)) {
                const episodes = data.episodes || [];
                if (!episodes.length) throw new Error("No episodes available");
                return {
                    info: {
                        title: data.title || "Unknown", poster: data.poster, description: data.synopsis,
                        rows: [["📅 `Year`", data.year], ["🎭 `Genres`", toText(data.genres)], ["📺 `Type`", "TV Series"], ["📼 `Episodes`", data.total_episodes || episodes.length]],
                    },
                    links: episodes.map((ep, i) => ({ quality: "720p", size: "N/A", url: ep.target || ep.link, episode: ep.label || `Episode ${ep.episode || i + 1}` })),
                };
            }
            const downloads = data.download || [];
            if (!downloads.length) throw new Error("No download links available");
            return {
                info: {
                    title: data.title || "Unknown", poster: data.poster, description: data.synopsis,
                    rows: [["📅 `Year`", data.year], ["🎭 `Genres`", toText(data.genres)], ["⏱ `Runtime`", data.runtime], ["🗣️ `Language`", data.language]],
                },
                links: downloads.map((d) => ({ quality: d.host || "HD", size: "N/A", url: d.direct_url || d.target || d.link })),
            };
        },
        async fileUrl(link) { return link.url; },
    },

    bilibili: {
        label: "Bilibili TV",
        series: true,
        async search(q) {
            const r = await axios.get(`${MOCHI_BASE}/api/movie/bilibili-tv/search?q=${enc(q)}&page=1&api_key=${MOCHI_API_KEY}`, { timeout: 30000 });
            const results = r.data?.data?.results || r.data?.results || [];
            return (Array.isArray(results) ? results : []).map((x) => ({
                title: x.title, url: x.url, type: x.type, views: x.views, duration: x.duration, author: x.author, thumbnail: x.thumbnail, episodesInfo: x.episodesInfo,
            }));
        },
        async seasons(item) {
            const epApi = `${MOCHI_BASE}/api/movie/bilibili-tv/episodes?url=${enc(item.url)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(epApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            const episodes = d?.episodes || d?.results || [];
            if (!episodes.length) throw new Error("No episodes available");
            return {
                info: {
                    title: item.title || "Unknown Series", poster: item.thumbnail,
                    description: item.episodesInfo || `${episodes.length} episodes`,
                    rows: [["👁 `Views`", item.views || "N/A"], ["🎞 `Episodes`", item.episodesInfo || `${episodes.length}`], ["📦 `Total`", episodes.length]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: episodes.map((ep, i) => ({
                        no: i + 1, title: ep.title || ep.name || `Episode ${ep.episode || ep.number || i + 1}`,
                        ref: ep.download_url || ep.direct_url || ep.url || ep.download, duration: ep.duration,
                    })),
                }],
            };
        },
        async resolveEpisode(ep) {
            const url = ep.ref;
            if (!url || !isUrl(url)) throw new Error("No direct download link");
            return [{ quality: "HD", size: "N/A", url }];
        },
        async fileUrl(link) { return link.url; },
    },

    animegg: {
        label: "AnimeGG",
        series: true,
        async search(q) {
            const r = await axios.get(`${MOCHI_BASE}/api/movie/animegg/search?q=${enc(q)}&page=1&api_key=${MOCHI_API_KEY}`, { timeout: 30000 });
            const d = r.data?.data || {};
            const episodes = d?.episodes || [];
            if (!episodes.length) return [];
            return [{ title: d.title || "Unknown", url: d.url, image: d.image, description: d.description, totalEpisodes: d.totalEpisodes || episodes.length, type: "series" }];
        },
        async seasons(item) {
            const infoApi = `${MOCHI_BASE}/api/movie/animegg/info?url=${enc(item.url)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(infoApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            const episodes = d?.episodes || [];
            if (!episodes.length) throw new Error("No episodes available");
            return {
                info: {
                    title: d.title || item.title || "Unknown", poster: d.image || item.image, description: d.description || item.description,
                    rows: [["🎞 `Episodes`", d.totalEpisodes || episodes.length], ["📦 `Available`", episodes.length]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: episodes.map((ep, i) => ({ no: i + 1, title: ep.title || `Episode ${ep.episodeNumber || i + 1}`, ref: ep.url })),
                }],
            };
        },
        async resolveEpisode(ep) {
            const api = `${MOCHI_BASE}/api/movie/animegg/dl?url=${enc(ep.ref)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(api, { timeout: 60000 });
            const d = r.data?.data;
            if (!d) throw new Error("No download data");
            let direct = null;
            if (d.downloadUrl && isUrl(d.downloadUrl)) direct = d.downloadUrl;
            else for (const x of (d.mp4Links || [])) { if (x?.url && isUrl(x.url)) { direct = x.url; break; } }
            if (!direct) throw new Error("No direct download link");
            return [{ quality: "HD", size: "N/A", url: direct }];
        },
        async fileUrl(link) { return link.url; },
    },

    anikoto: {
        label: "AniKoto",
        series: true,
        async search(q) {
            const r = await axios.get(`${MOCHI_BASE}/api/movie/anikoto/search?q=${enc(q)}&page=1&api_key=${MOCHI_API_KEY}`, { timeout: 30000 });
            const results = r.data?.data || [];
            return (Array.isArray(results) ? results : []).map((x) => ({ title: x.title, url: x.url, thumbnail: x.thumbnail, sub: x.sub, dub: x.dub, type: "series" }));
        },
        async seasons(item) {
            const infoApi = `${MOCHI_BASE}/api/movie/anikoto/info?url=${enc(item.url)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(infoApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            const episodes = d?.episodes || [];
            if (!episodes.length) throw new Error("No episodes available");
            return {
                info: {
                    title: d.title || item.title || "Unknown", poster: d.poster || item.thumbnail, description: d.synopsis || "",
                    rows: [["🎞 `Episodes`", episodes.length], ["📦 `Available`", episodes.length]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: episodes.map((ep, i) => ({ no: ep.number || i + 1, title: ep.title || `Episode ${ep.number || i + 1}`, ref: ep.ids, episodeUrl: item.url })),
                }],
            };
        },
        async resolveEpisode(ep) {
            try {
                const r1 = await axios.get(`${MOCHI_BASE}/api/movie/anikoto/info?ids=${enc(ep.ref)}&api_key=${MOCHI_API_KEY}`, { timeout: 60000 });
                const d1 = r1.data?.data || r1.data;
                const direct = d1?.downloadUrl || d1?.download_url || d1?.url || d1?.direct_url || d1?.sources?.[0]?.url || d1?.links?.[0]?.url;
                if (direct && isUrl(direct)) return [{ quality: "HD", size: "N/A", url: direct }];
            } catch (e) {}
            try {
                const r2 = await axios.get(`${MOCHI_BASE}/api/movie/anikoto/info?url=${enc(ep.episodeUrl)}&ids=${enc(ep.ref)}&api_key=${MOCHI_API_KEY}`, { timeout: 60000 });
                const d2 = r2.data?.data || r2.data;
                const direct = d2?.downloadUrl || d2?.download_url || d2?.url || d2?.direct_url || d2?.sources?.[0]?.url || d2?.links?.[0]?.url;
                if (direct && isUrl(direct)) return [{ quality: "HD", size: "N/A", url: direct }];
            } catch (e) {}
            throw new Error("⏳ Download not released yet");
        },
        async fileUrl(link) { return link.url; },
    },

    ninejarocks: {
        label: "9jaRocks",
        async search(q) {
            const r = await axios.get(`${MOCHI_BASE}/api/movie/9jarocks/search?q=${enc(q)}&page=1&api_key=${MOCHI_API_KEY}`, { timeout: 30000 });
            const results = r.data?.results || r.data?.data || [];
            return (Array.isArray(results) ? results : []).map((x) => ({ title: x.title, url: x.url, thumb: x.thumb, date: x.date }));
        },
        async resolve(item) {
            const pageUrl = item.url;
            if (!pageUrl) throw new Error("No page URL");
            const infoApi = `${MOCHI_BASE}/api/movie/9jarocks/info?url=${enc(pageUrl)}&direct=false&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(infoApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            if (!d) throw new Error("No movie data");
            const downloads = d.downloads || [];
            if (!downloads.length) throw new Error("No download links");
            return {
                info: {
                    title: d.title || item.title, poster: d.poster || item.thumb, description: d.synopsis || "",
                    rows: [["📅 `Date`", item.date || "N/A"], ["🗂 `Categories`", toText(d.categories)], ["📁 `Downloads`", downloads.length]],
                },
                links: downloads.map((dl, i) => ({ quality: dl.label || `Download ${i + 1}`, size: "N/A", url: dl.fileUrl })),
            };
        },
        async fileUrl(link) {
            const dlApi = `${MOCHI_BASE}/api/movie/9jarocks/dl?url=${enc(link.url)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(dlApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            const direct = d?.directUrl || d?.direct_url || d?.url;
            if (!direct || !isUrl(direct)) throw new Error("Failed to resolve direct link");
            return direct;
        },
    },

    moviesublk: {
        label: "MovieSubLK",
        series: true,
        async search(q) {
            const r = await axios.get(`${MOCHI_BASE}/api/movie/moviesublk/search?q=${enc(q)}&type=all&api_key=${MOCHI_API_KEY}`, { timeout: 30000 });
            const results = r.data?.results || r.data?.data?.results || [];
            return (Array.isArray(results) ? results : []).map((x) => ({ title: x.title, url: x.url, type: x.type, year: x.year, categories: x.categories, thumbnail: x.thumbnail }));
        },
        async resolve(item) {
            const pageUrl = item.url;
            if (!pageUrl) throw new Error("No page URL");
            const isTv = /series|tv/i.test(item.type || "") || /s\d{2}/i.test(item.title || "");
            const endpoint = isTv ? "tv" : "movie";
            const infoApi = `${MOCHI_BASE}/api/movie/moviesublk/${endpoint}?url=${enc(pageUrl)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(infoApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            if (!d) throw new Error("No data received");
            const allDownloads = extractMovieSubLkDownloads(d);
            if (!allDownloads.length) throw new Error("No download links available");
            return {
                info: {
                    title: d.title || item.title, poster: d.poster || d.thumbnail || item.thumbnail, description: d.description || d.synopsis || "",
                    rows: [["📅 `Year`", d.year || item.year], ["🎭 `Type`", d.type || item.type], ["🗂 `Categories`", toText(d.categories || item.categories)], ["📁 `Downloads`", allDownloads.length]],
                },
                links: allDownloads,
            };
        },
        async seasons(item) {
            const pageUrl = item.url;
            if (!pageUrl) throw new Error("No page URL");
            const infoApi = `${MOCHI_BASE}/api/movie/moviesublk/tv?url=${enc(pageUrl)}&api_key=${MOCHI_API_KEY}`;
            const r = await axios.get(infoApi, { timeout: 60000 });
            const d = r.data?.data || r.data;
            if (!d) throw new Error("No TV data received");
            const episodes = d.episodes || [];
            if (!episodes.length) throw new Error("No episodes available");
            return {
                info: {
                    title: d.title || item.title, poster: d.poster || d.thumbnail || item.thumbnail, description: d.description || d.synopsis || "",
                    rows: [["📅 `Year`", d.year || item.year], ["🎭 `Type`", "TV Series"], ["📺 `Episodes`", episodes.length]],
                },
                seasons: [{
                    name: "All Episodes",
                    episodes: episodes.map((ep, i) => {
                        const epLinks = ep.links || ep.downloads || [];
                        return { no: ep.episode || ep.number || i + 1, title: ep.title || ep.name || `Episode ${i + 1}`, ref: epLinks.length ? epLinks : (ep.url ? [{ url: ep.url }] : []) };
                    }),
                }],
            };
        },
        async resolveEpisode(ep) {
            const links = Array.isArray(ep.ref) ? ep.ref : [];
            if (!links.length) throw new Error("No episode links");
            return links.map((l) => ({ quality: l.quality || "HD", size: l.size || "N/A", url: l.url || l.link, host: l.host || l.server || "Direct" }));
        },
        async fileUrl(link) {
            let url = link.url || link.link;
            if (!url || !isUrl(url)) throw new Error("Invalid URL");
            if (url.includes("drive.google.com") || url.includes("drive.usercontent.google.com")) {
                const r = await resolveGdriveOmni(url);
                if (r) return r.url;
            } else if (url.includes("mediafire.com")) {
                const r = await resolveMediafireOmni(url);
                if (r) return r.url;
            }
            return url;
        },
    },
};

const sourceKeys = Object.keys(SOURCES);
function findSource(name) {
    const n = name.toLowerCase().replace(/\s+/g, "");
    return sourceKeys.find((k) => n.includes(k) || SOURCES[k].label.toLowerCase().replace(/\s+/g, "") === n);
}

async function promptSourceMenu(conn, from, sender, query, candidates, quoted, srcHint = null) {
    const key = `${from}|${sender}`;
    if (srcHint) return runSearch(conn, from, key, query, srcHint, quoted, sender, candidates);

    const menuBuffer = await (async () => {
        try {
            const res = await axios.get(MENU_IMAGE_URL, { responseType: "arraybuffer" });
            return await sharp(Buffer.from(res.data)).resize(2560, 1440, { fit: "cover", position: "centre" }).toBuffer();
        } catch (e) { console.log("Menu image resize error:", e); return null; }
    })();

    const menu = sourceKeys.map((k, i) => {
        const label = SOURCES[k].label;
        const icon = SOURCES[k].series ? "📺" : "🎬";
        const tag = SOURCES[k].series ? "SERIES" : "MOVIE";
        return `*┃ ${i + 1} ❯❯ ${icon} ${label}*  \`(${tag})\``;
    }).join("\n");

    const text =
`🔍 \`QUERY\` : *${query}*

🦋 \`REPLY THE NUMBER BELLOW\` 🔢

*╭─────────────────────────*
${menu}
*╰─────────────────*

${getFooter()}`;

    let sentMenu = null;
    try {
        sentMenu = await conn.sendMessage(from, { image: menuBuffer ? menuBuffer : { url: MENU_IMAGE_URL }, caption: text, headerType: 4 }, quoted ? { quoted } : undefined);
    } catch (e) {
        console.log("MV menu image send error:", e?.message || e);
        sentMenu = await conn.sendMessage(from, { text }, quoted ? { quoted } : undefined);
    }

    const menuMsgId = sentMenu?.key?.id;
    sessions.set(key, { stage: "source", query, candidates, sender, menuMsgId, expires: Date.now() + SESSION_MS });
}


cmd({
    pattern: "apply",
    desc: "Join up to 10 groups from invite links and save them",
    react: "🫡",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { from, q, sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You Are not the owner !*");
    const codes = [...new Set([...(q || "").matchAll(/chat\.whatsapp\.com\/([A-Za-z0-9]+)/g)].map((x) => x[1]))];
    if (!codes.length) return reply("*Use: .apply https://chat.whatsapp.com/xxxx (max 10)*");
    const list = await getList(APPLY_KEY);
    const report = [];
    for (const code of codes) {
        if (list.length >= MAX_GROUPS) { report.push(`⚠️ Limit ${MAX_GROUPS} groups. ${code} skip.`); break; }
        if (list.some((g) => g.code === code)) { report.push(`♻️ ${code} already saved`); continue; }
        try {
            const res = await conn.groupAcceptInvite(code);
            const jid = typeof res === "string" ? res : res?.gid || res?.id;
            const meta = await conn.groupMetadata(jid);
            list.push({ code, jid, name: meta.subject });
            report.push(`✅ ${meta.subject}\n   ${jid}`);
        } catch (e) { report.push(`❌ ${code} — ${e.message}`); }
    }
    await saveList(APPLY_KEY, list);
    return reply(`*📋 APPLY GROUPS (${list.length}/${MAX_GROUPS})*\n\n${report.join("\n")}`);
});

cmd({
    pattern: "setmvjids",
    desc: "Set JIDs directly without menus",
    react: "🎥",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { q, sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You Are not the owner !*");
    if (!q) return reply(`❌ Use:\n.setmvjids 12345@s.whatsapp.net\n.setmvjids series 1203630@g.us\n.setmvjids request 1203630@g.us`);
    let type = "send";
    let inputStr = q.trim();
    if (inputStr.toLowerCase().startsWith("send ")) { type = "send"; inputStr = inputStr.substring(5).trim(); }
    else if (inputStr.toLowerCase().startsWith("series ")) { type = "series"; inputStr = inputStr.substring(7).trim(); }
    else if (inputStr.toLowerCase().startsWith("request ")) { type = "request"; inputStr = inputStr.substring(8).trim(); }
    const jids = inputStr.split(",").map((s) => s.trim()).filter(Boolean);
    if (!jids.length || !jids.every((j) => /@(s\.whatsapp\.net|g\.us)$/.test(j))) {
        return reply(`❌ Invalid JID format. Use: 12345xxxxx@s.whatsapp.net or 1203630xxxx@g.us`);
    }
    const current = await getNormalizedJidList();
    let addedCount = 0;
    for (const jid of jids) {
        const filtered = current.filter((x) => x.jid !== jid);
        filtered.push({ jid, type });
        current.length = 0; current.push(...filtered);
        addedCount++;
    }
    await saveNormalizedJidList(current);
    return reply(`✅ *Successfully Set!*\n\nType: *${type.toUpperCase()}*\nJIDs added: ${addedCount}\n\n${jids.join("\n")}`);
});

cmd({ pattern: "mvon", desc: "Turn movie system ON", react: "🟢", category: "main", filename: __filename },
async (conn, mek, m, { sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You are not the owner!*");
    await setMvEnabled(true);
    return reply("🟢 *Movie system is ON*");
});

cmd({ pattern: "mvoff", desc: "Turn movie system OFF", react: "🔴", category: "main", filename: __filename },
async (conn, mek, m, { sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You are not the owner!*");
    await setMvEnabled(false);
    return reply("🔴 *Movie system is OFF*");
});

const WELCOME_TEXT = (tag) =>
`🎬 *MOVIE REQUEST GROUP* 🍿

ආයුබෝවන් ${tag} 👋

ඔයාට ඕන Movie, Series හෝ Cartoon එක මේ group එකේ *නම* type කරලා ඉල්ලන්න පුළුවන් 🥰

📌 *Request කරන විදිය:*
➡️ නම type කරන්න
➡️ List එකෙන් *නම්බරය* reply කරන්න
➡️ Quality එකත් ඕන නම් නම්බරය තව වරක් reply කරන්න (උදා: 1 480p)

⚠️ *Rules:*
🚫 Links / අනවශ්‍ය chat එපා ‼️
📩 Bot inbox එකට msg එපා 😒
⛔ නීති කඩුවොත් auto remove 🙏

${getFooter()}`;

cmd({ pattern: "mvwelcome", desc: "Send group welcome/rules message", react: "👋", category: "main", filename: __filename },
async (conn, mek, m, { from, sender, isGroup, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You are not the owner!*");
    if (!isGroup) return reply("❌ Group එකක ඇතුළේ විතරක් use කරන්න.");
    return conn.sendMessage(from, { text: WELCOME_TEXT("") }, { quoted: mek });
});

function installWelcomeOnJoin(conn) {
    if (!conn || conn.__welcomeInstalled) return;
    conn.__welcomeInstalled = true;
    conn.ev.on("group-participants.update", async ({ id, participants, action }) => {
        try {
            if (action !== "add") return;
            const groups = await getList(APPLY_KEY);
            if (!groups.some((g) => g.jid === id)) return;
            const jids = participants.map((p) => (typeof p === "string" ? p : p.id));
            const tags = jids.map((j) => `@${j.split("@")[0]}`).join(" ");
            await conn.sendMessage(id, { text: WELCOME_TEXT(tags), mentions: jids });
        } catch (e) {
            console.log("MV welcome error:", e?.message || e);
        }
    });
}

cmd({ pattern: "mvtime", desc: "Set auto open/close time for request groups", react: "⏰", category: "main", filename: __filename },
async (conn, mek, m, { from, q, sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You are not the owner!*");
    installGroupScheduler(conn);

    const args = (q || "").trim().split(/\s+/).filter(Boolean);
    const sched = await getGroupSchedule();
    const { hm } = colomboNow();
    const usage =
`⏰ *AUTO OPEN / CLOSE*

\`.mvtime here open 05:00 close 22:00\`
\`.mvtime all open 05:00 close 22:00\`
\`.mvtime 1203630xxxx@g.us open 05:00 close 22:00\`
\`.mvtime off here\` / \`.mvtime off all\`
\`.mvtime list\``;

    if (!args.length) return reply(usage);

    if (args[0].toLowerCase() === "list") {
        const entries = Object.entries(sched);
        if (!entries.length) return reply(`📭 Auto schedule නැහැ.\n\n🕒 Now (Colombo): *${hm}*`);
        const lines = entries.map(([jid, s], i) =>
            `*${i + 1} ➖* \`${jid}\`\n   ${s.enabled ? "🟢" : "⚪"} Open *${s.open}* | Close *${s.close}*`
        ).join("\n\n");
        return reply(`⏰ *AUTO SCHEDULE*\n\n${lines}\n\n🕒 Now (Colombo): *${hm}*\n\n${getFooter()}`);
    }

    if (args[0].toLowerCase() === "off") {
        const target = (args[1] || "").toLowerCase();
        const jids = target === "all" ? Object.keys(sched) : [target === "here" ? from : args[1]];
        let n = 0;
        for (const jid of jids) if (sched[jid]) { sched[jid].enabled = false; n++; }
        await saveGroupSchedule(sched);
        return reply(n ? `⚪ *Auto schedule OFF* (${n} group)` : "❌ ඒ group එකට schedule එකක් නැහැ.");
    }

    const target = args[0].toLowerCase();
    const oi = args.findIndex((a) => a.toLowerCase() === "open");
    const ci = args.findIndex((a) => a.toLowerCase() === "close");
    const openT = oi >= 0 ? args[oi + 1] : null;
    const closeT = ci >= 0 ? args[ci + 1] : null;
    if (!isHHMM(openT) || !isHHMM(closeT)) return reply(usage);

    let jids;
    if (target === "all") {
        jids = (await getList(APPLY_KEY)).map((g) => g.jid);
        if (!jids.length) return reply("❌ Applied groups නැහැ. පළමුව `.apply` කරන්න.");
    } else if (target === "here") {
        jids = [from];
    } else if (/@g\.us$/.test(args[0])) {
        jids = [args[0]];
    } else {
        return reply(usage);
    }

    for (const jid of jids) {
        const prev = sched[jid] || {};
        sched[jid] = { ...prev, open: openT, close: closeT, enabled: true, runs: prev.runs || {} };
    }
    await saveGroupSchedule(sched);
    return reply(`✅ *Auto schedule set*\n\n🟢 Open: *${openT}*\n🔴 Close: *${closeT}*\n📌 Groups: *${jids.length}*\n🕒 Now (Colombo): *${hm}*\n\n${getFooter()}`);
});

cmd({
    pattern: "removejid",
    desc: "Remove JIDs directly without menus",
    react: "🗑",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { q, sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You Are not the owner !*");
    const current = await getNormalizedJidList();
    if (!current.length) return reply("❌ No JIDs saved yet.");
    if (!q || q.trim().toLowerCase() === "all") {
        await saveList(TARGET_KEY, []);
        return reply("✅ *All saved JIDs have been removed!*");
    }
    const jidsToRemove = q.split(",").map((s) => s.trim()).filter(Boolean);
    let removedCount = 0;
    const filtered = current.filter((item) => {
        if (jidsToRemove.includes(item.jid)) { removedCount++; return false; }
        return true;
    });
    if (removedCount === 0) return reply("❌ The JIDs you provided are not in the saved list.");
    await saveNormalizedJidList(filtered);
    return reply(`✅ *Removed ${removedCount} JID(s) successfully!*`);
});

cmd({
    pattern: "mvsettings",
    desc: "Open movie bot settings panel",
    react: "⚙️",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { from, sender, reply }) => {
    if (!isOwnerUser(sender, m)) return reply("*You are not the owner!*");
    return buildSettingsMenu(conn, from, sender, mek);
});

async function buildSettingsMenu(conn, from, sender, quoted) {
    const appliedGroups = await getList(APPLY_KEY);
    const targetJids = await getNormalizedJidList();
    const quota = await getQuota();
    const today = todayKey();
    const todayQuota = quota[today] || {};
    const totalToday = Object.values(todayQuota).reduce((a, b) => a + b, 0);
    const usersToday = Object.keys(todayQuota).length;
    const sendTargets = targetJids.filter(t => t.type === "send");
    const requestTargets = targetJids.filter(t => t.type === "request");
    const seriesTargets = targetJids.filter(t => t.type === "series");
    const enabled = await isMvEnabled();

    const menuText =
`⚙️ *MOVIE BOT SETTINGS PANEL*

*╭─「 📊 CURRENT CONFIG 」*
*┃* ⚡ System: *${enabled ? "🟢 ON" : "🔴 OFF"}*
*┃* 📁 Applied Groups: *${appliedGroups.length}/${MAX_GROUPS}*
*┃* 📤 Send Targets: *${sendTargets.length}*
*┃* 📺 Series Targets: *${seriesTargets.length}*
*┃* 📥 Request Targets: *${requestTargets.length}*
*┃* 👥 Active Users Today: *${usersToday}*
*┃* 🎬 Movies Sent Today: *${totalToday}*
*╰──────────────────────*

🦋 \`Number එක type කරලා send කරන්න (1-11)\` 🔢

*╭─「 🛠 OPTIONS 」*
*┃* *1* ➖ 📋 View Applied Groups
*┃* *2* ➖ 🎯 View Send/Series/Request JIDs
*┃* *3* ➖ ➕ Add Group (.apply)
*┃* *4* ➖ ➕ Add JID (\`.setmvjids [type] [jid]\`)
*┃* *5* ➖ ➖ Remove JID (.removejid)
*┃* *6* ➖ 🧹 Clear All JIDs
*┃* *7* ➖ 🗑 Clear All Groups
*┃* *8* ➖ 📊 View Full Stats
*┃* *9* ➖ 🔄 Refresh Panel
*┃* *10* ➖ 🔁 Toggle ON / OFF
*┃* *11* ➖ ⏰ Auto Open / Close Time
*╰──────────────────────*

${getFooter()}`;

    const sentMenu = await conn.sendMessage(from, { text: menuText }, quoted ? { quoted } : undefined);
    sessions.set(`settings|${from}|${sender}`, {
        stage: "settings", sender,
        menuMsgId: sentMenu?.key?.id,
        expires: Date.now() + SESSION_MS,
    });
    return sentMenu;
}

async function handleSettingsReply(conn, from, sender, num, mek) {
    const key = `settings|${from}|${sender}`;
    const session = sessions.get(key);
    if (!session || Date.now() > session.expires) {
        sessions.delete(key);
        return conn.sendMessage(from, { text: "⏰ Settings menu expired. Type *.mvsettings* again." });
    }
    sessions.set(key, { ...session, expires: Date.now() + SESSION_MS });

    switch (num) {
        case 1: {
            const groups = await getList(APPLY_KEY);
            if (!groups.length) return conn.sendMessage(from, { text: "📭 No applied groups." });
            const list = groups.map((g, i) => `*${i + 1} ➖* ${g.name}\n   \`${g.jid}\`\n   🔗 \`${g.code}\``).join("\n\n");
            return conn.sendMessage(from, { text: `📋 *APPLIED GROUPS (${groups.length}/${MAX_GROUPS})*\n\n${list}\n\n${getFooter()}` });
        }
        case 2: {
            const jids = await getNormalizedJidList();
            if (!jids.length) return conn.sendMessage(from, { text: "📭 No JIDs saved." });
            const send = jids.filter(j => j.type === "send");
            const series = jids.filter(j => j.type === "series");
            const req = jids.filter(j => j.type === "request");
            const txt = `🎯 *SAVED JIDs*\n\n📤 *SEND (${send.length})*\n${send.map((j, i) => `*${i + 1} ➖* \`${j.jid}\``).join("\n") || "None"}\n\n📺 *SERIES (${series.length})*\n${series.map((j, i) => `*${i + 1} ➖* \`${j.jid}\``).join("\n") || "None"}\n\n📥 *REQUEST (${req.length})*\n${req.map((j, i) => `*${i + 1} ➖* \`${j.jid}\``).join("\n") || "None"}\n\n${getFooter()}`;
            return conn.sendMessage(from, { text: txt });
        }
        case 3: sessions.delete(key); return conn.sendMessage(from, { text: `➕ *ADD GROUP*\n\n\`.apply https://chat.whatsapp.com/xxxx\`\n\n${getFooter()}` });
        case 4: sessions.delete(key); return conn.sendMessage(from, { text: `➕ *ADD JID*\n\n\`.setmvjids 12345@s.whatsapp.net\` (for movies)\n\`.setmvjids series 1203630@g.us\` (for tv series)\n\n${getFooter()}` });
        case 5: sessions.delete(key); return conn.sendMessage(from, { text: `➖ *REMOVE JID*\n\n\`.removejid 12345@s.whatsapp.net\`\n\`.removejid all\`\n\n${getFooter()}` });
        case 6: await saveList(TARGET_KEY, []); sessions.delete(key); return conn.sendMessage(from, { text: `✅ *All JIDs cleared!*\n\n${getFooter()}` });
        case 7: await saveList(APPLY_KEY, []); sessions.delete(key); return conn.sendMessage(from, { text: `✅ *All applied groups cleared!*\n\n${getFooter()}` });
        case 8: {
            const quota = await getQuota();
            const today = todayKey();
            const todayQuota = quota[today] || {};
            const totalToday = Object.values(todayQuota).reduce((a, b) => a + b, 0);
            const usersToday = Object.keys(todayQuota).length;
            const topUsers = Object.entries(todayQuota).sort((a, b) => b[1] - a[1]).slice(0, 5);
            let txt = `📊 *FULL STATS*\n\n📅 *Today (${today})*\n├ Total Requests: *${totalToday}*\n├ Active Users: *${usersToday}*\n└ Daily Limit: *${MOVIE_LIMIT}*\n\n`;
            if (topUsers.length) {
                txt += `🏆 *Top Users Today*\n`;
                topUsers.forEach(([jid, count], i) => { txt += `*${i+1}.* \`${jid.split("@")[0]}\` — ${count} 🎬\n`; });
                txt += `\n`;
            }
            txt += `${getFooter()}`;
            return conn.sendMessage(from, { text: txt });
        }
        case 9: return buildSettingsMenu(conn, from, sender, mek);
        case 10: {
            const nowOn = !(await isMvEnabled());
            await setMvEnabled(nowOn);
            await conn.sendMessage(from, { text: `${nowOn ? "🟢 *Movie system ON*" : "🔴 *Movie system OFF*"}\n\n${getFooter()}` });
            return buildSettingsMenu(conn, from, sender, mek);
        }
        case 11: {
            const sched = await getGroupSchedule();
            const { hm } = colomboNow();
            const entries = Object.entries(sched);
            const lines = entries.length
                ? entries.map(([jid, s], i) => `*${i + 1} ➖* \`${jid}\`\n   ${s.enabled ? "🟢" : "⚪"} Open *${s.open}* | Close *${s.close}*`).join("\n\n")
                : "📭 Schedule නැහැ";
            sessions.delete(key);
            return conn.sendMessage(from, {
                text: `⏰ *AUTO OPEN / CLOSE*\n\n${lines}\n\n🕒 Now (Colombo): *${hm}*\n\nවෙනස් කරන්න type කරන්න:\n\`.mvtime here open HH:MM close HH:MM\`\n\`.mvtime all open HH:MM close HH:MM\`\n\`.mvtime off here\`\n\n${getFooter()}`,
            });
        }
        default: return conn.sendMessage(from, { text: "❌ Invalid. Number එක (1-11) type කරන්න, නැත්නම් *.mvsettings* ආපහු ගහන්න." });
    }
}

cmd({ on: "body" }, async (conn, mek, m, { from, body, sender, isGroup }) => {
    try { installFastForward(conn); } catch (_) {}
    try { installGroupScheduler(conn); } catch (_) {}
    try { installWelcomeOnJoin(conn); } catch (_) {}

    const text = (body || mek.message?.conversation || mek.message?.extendedTextMessage?.text || "").trim();
    if (!text) return;

    if (/^\d+$/.test(text)) {
        const mKey = `${from}|${sender}`;
        const ms = sessions.get(mKey);
        if (ms && Date.now() < ms.expires) {
            return handleSessionReply(conn, from, mKey, Number(text), sender);
        }
        const sKey = `settings|${from}|${sender}`;
        const s = sessions.get(sKey);
        if (s && Date.now() < s.expires) {
            return handleSettingsReply(conn, from, sender, Number(text), mek);
        }
        if (!isGroup) return;
    }

    if (!isGroup) return;
    if (m.fromMe) return;
    try {
        const botId = conn?.user?.id;
        const botLid = conn?.user?.lid;
        if (botId && sender && String(sender).includes(String(botId).split(":")[0])) return;
        if (botLid && sender && sender === botLid) return;
    } catch (_) {}

    if (/^[.!\/#]/.test(text)) return;

    const isNumberReply = /^\d+$/.test(text);

    if (privateGuard(sender, m)) {
        if (!isBotMentioned(conn, mek, text)) return;
        const groups0 = await getList(APPLY_KEY);
        if (!groups0.some((g) => g.jid === from)) return;
        return conn.sendMessage(from, { text: "🔒 *This is a private bot.*" }, { quoted: mek });
    }

    if (!(await isMvEnabled())) return;
    if (isNumberReply) return;

    const groups = await getList(APPLY_KEY);
    if (!groups.some((g) => g.jid === from)) return;


    let query = text.replace(/@\S+/g, "").trim();
    if (!query) return;

    const lowerQuery = query.toLowerCase();

    const botWords = ["query", "assistant", "reply", "below", "number", "sandes movies", "menu", "choose", "source"];
    if (botWords.some(word => lowerQuery.includes(word))) return;

    const casualWords = ["dnne", "danne", "na", "ne", "naha", "nhe", "ow", "hari", "honda", "mokada", "koheda", "kohomada", "ai", "ane", "ammo", "pissu", "maru", "ahema", "ehema", "machan", "macho", "bro", "ado", "hik", "lol", "haha", "hina", "aththda", "ehemada", "ela", "elakiri", "supiri", "patta", "nyda", "neda", "da", "de", "den", "dunna", "dunnada", "gaththe", "ganna", "gannada", "kanna", "kannada", "bonna", "bonnada"];
    if (casualWords.includes(lowerQuery) || query.split(" ").length > 8) return;

    const casual = ["hi","hello","hey","ok","okay","thanks","thank","thx","gm","gn","good morning","good night","lol","haha","yes","no","noi","hari","ow","na","hm","hmm","mokada","koheda","kohomada","suba","ayubowan","bye","goodbye","night","morning","evening"];
    if (casual.some(c => lowerQuery === c || lowerQuery.startsWith(c + " "))) return;

    const hasEnglishLetters = /[a-zA-Z]/.test(query);
    const sinhalaChatWords = /^(මම|මට|ඔයා|ඔයාට|අපි|අපේ|මේක|මෙක|ඒක|එක|කොහොමද|මොකද|කෝ|නෑ|නැහැ|ඔව්|හරි|හොඳ|හොඳයි|ලස්සන|මාර|සුපිරි|එල|එලකිරි|පට්ට|අනේ|අම්මෝ|මචං|මචෝ|බ්‍රෝ|ආදෝ|හික්|ලෝල්|හහා|හීහී|දැන්|දෙන්|දුන්න|ගත්තේ|ගන්න|කන්න|බොන්න|යනවා|එනවා|ඉන්න|ඉන්නවා|බලන්න|බලලා|බලන|කියන්න|කියලා|තියෙන|තියෙන්නේ|වගේ|වගේම|නම්|නම්ම|ද|දෙ|දා|දාන්|දාන්න|ඕන|ඕනේ|එපා|වෙනවා|වෙන්න|කරන්න|කරලා|කරන|දෙන|දෙන්න|දෙනවා)$/;
    if (sinhalaChatWords.test(query.trim())) return;

    const movieKeywords = /(movie|film|cinema|watch|download|full|hd|sd|new|latest|sinhala|subtitles|sub|series|tv|episode|season|trailer|review|part|hdrip|webrip|webdl|bluray|cam|dvd|hdts|hdcam|480p|720p|1080p|2160p|4k|imdb|rating|year|cast|director|genre|action|comedy|horror|thriller|drama|romance|sci-fi|fantasy|animation|anime|cartoon|documentary|crime|mystery|adventure|war|western|musical|biography|history|sport|family|music|noir|short|news|talk|reality|game|show)/i;
    const hasMovieKeyword = movieKeywords.test(query);

    const letters = query.replace(/[^a-zA-Z0-9\u0D80-\u0DFF]/g, "");
    if (letters.length < 3) return;

    if (/^\d+$/.test(query.trim())) return;

    const sinhalaMovieWords = /(ෆිල්ම්|සිනමා|චිත්‍රපට|සිංහල|උපසිරැසි|උපසිරසි|රූපවාහිනී|කතා|කතාව|කථා|කථාව|බලන්න|බලන|ඩවුන්ලෝඩ්|ඩවුන්ලෝඩ|සීරීස්|ටීවී|එපිසෝඩ්|සීසන්|නළු|නිළි|අධ්‍යක්ෂ|රේටින්|ට්‍රේලර්|ට්‍රේලර|පාර්ට්|භාග|නව|අලුත්|අලුත්ම|ලෝක|සිනමාව|වීඩියෝ|වීඩියෝ|වීඩියෝව|වීඩියෝවක්|බලනවා|බලන්නට|බලලා|බලමු|බලපන්|බලපන්කෝ|බලා|බලන්|බලන්නම්|බලන්නද|බලන්නේ|බලනවාද|බලනවානම්|බලනවානේ|බලනවානෙ|බලනවානො|බලනවානොද)/;
    const hasSinhalaMovieWord = sinhalaMovieWords.test(query);

    if (!hasEnglishLetters && !hasMovieKeyword && !hasSinhalaMovieWord) return;

    const sinhalaCharCount = (query.match(/[\u0D80-\u0DFF]/g) || []).length;
    const englishCharCount = (query.match(/[a-zA-Z]/g) || []).length;
    if (sinhalaCharCount > 0 && englishCharCount === 0 && sinhalaCharCount > 25) return;

    if (query.length > 80) return;

    if (query.split(" ").length > 8) return;

    const candidates = extractMovieCandidates(query);
    if (!candidates.length) return;

    const srcMatch = query.match(/,\s*([a-zA-Z0-9 ]+)$/);
    const srcName = srcMatch ? srcMatch[1].trim() : null;

    if (!isOwnerJid(sender)) {
        if ((await quotaLeft(sender)) <= 0) {
            return conn.sendMessage(from, { text: `🚫 *Daily limit reached.*\nYou can download *${MOVIE_LIMIT}* per day.` }, { quoted: mek });
        }
        if (!(await checkBurst(conn, from, sender, mek))) return;
    }

    const busy = isUserBusy(sender);
    if (busy) {
        const tag = sender.split("@")[0];
        return conn.sendMessage(from, {
            text: `⏳ *Please wait, bro!*\n\n@${tag} — your previous movie *${busy.label}* is still uploading 🚀\nPlease wait till it finishes, then request again 😊`,
            mentions: [sender],
        }, { quoted: mek });
    }

    const name = candidates[0];
    if (!name) return;
    const srcHint = srcName ? findSource(srcName) : null;
    try {
        return await promptSourceMenu(conn, from, sender, name, candidates, mek, srcHint);
    } catch (e) {
        console.log("MV source menu error:", e?.message || e);
        return conn.sendMessage(from, { text: `❌ Menu error: ${e?.message || e}` }, { quoted: mek }).catch(() => {});
    }
});

async function handleSessionReply(conn, from, key, num, senderJid) {
    const session = sessions.get(key);
    if (!session || Date.now() > session.expires) {
        sessions.delete(key);
        return conn.sendMessage(from, { text: "⏰ Session expired or invalid. Please search again." });
    }
    const sender = senderJid || session.sender;

    const busy = isUserBusy(sender);
    if (busy) {
        const tag = sender.split("@")[0];
        return conn.sendMessage(from, {
            text: `⏳ *Please wait, bro!*\n\n@${tag} — your previous movie *${busy.label}* is still uploading 🚀\nPlease wait till it finishes, then request again 😊`,
            mentions: [sender],
        });
    }

    const expires = Date.now() + SESSION_MS;

    if (session.stage === "source") {
        const keyList = Object.keys(SOURCES);
        const srcKey = keyList[num - 1];
        const src = SOURCES[srcKey];
        if (!src) return conn.sendMessage(from, { text: "❌ Invalid number. Please select a valid source number." });
        return runSearch(conn, from, key, session.query, src, null, session.sender, session.candidates);
    }

    if (session.stage === "pick") {
        const item = session.results[num - 1];
        if (!item) return conn.sendMessage(from, { text: "❌ Invalid number." });
        const src = item._src || session.src;
        if (!src) {
            sessions.delete(key);
            return conn.sendMessage(from, { text: "❌ Source missing. Please search again." });
        }

        const isTvItem = (
            item.type === "tv" ||
            item.type === "tvshow" ||
            item.type === "series" ||
            item.type === "anime" ||
            /tvshows/i.test(item.link || item.url || "")
        );

        const shouldLoadSeasons = Boolean(src.seasons) && (Boolean(src.series && isTvItem) || typeof src.resolve !== "function");

        if (shouldLoadSeasons) {
            try {
                await conn.sendMessage(from, { text: "*LOADING SEASONS, PLEASE WAIT ⏳...*" });
                const { info, seasons } = await src.seasons(item);
                sessions.set(key, { stage: "season", src, info, seasons, sender: session.sender, expires });
                const list = seasons.map((s, i) => `*${i + 1} ➖ ${s.name}* (${s.episodes.length} eps)`).join("\n");
                const allSeasonsNum = seasons.length + 1;
                return conn.sendMessage(from, {
                    text: `📺 *${info.title}*\n\n*${allSeasonsNum} ➖ 🚀 DOWNLOAD ALL SEASONS*\n\n🦋 *REPLY THE NUMBER BELOW* 🔢\n${list}\n\n${getFooter()}`
                });
            } catch (e) { sessions.delete(key); return conn.sendMessage(from, { text: `❌ Failed to load seasons: ${e.message}` }); }
        }

        if (typeof src.resolve !== "function") {
            sessions.delete(key);
            return conn.sendMessage(from, { text: `❌ ${src.label || "Source"} does not support direct movie resolve.` });
        }

        sessions.delete(key);
        return withUserLock(conn, from, session.sender, item.title, () => dispatch(conn, from, src, item.title, () => src.resolve(item), session.sender, false));
    }

    if (session.stage === "season") {
        const totalSeasons = session.seasons.length;
        if (num === 0 || num === totalSeasons + 1) {
            const label = `${session.info.title} (all seasons)`;
            return withUserLock(conn, from, session.sender, label, () => dispatchAllSeasons(conn, from, key, session));
        }
        const season = session.seasons[num - 1];
        if (!season) return conn.sendMessage(from, { text: "❌ Invalid season number." });
        sessions.set(key, { ...session, stage: "episode", season, expires });
        const list = season.episodes.map((e) => `*${e.no} ➖ ${e.title}*`).join("\n");
        const allEpisodesNum = season.episodes.length + 1;
        return conn.sendMessage(from, {
            text: `📺 *${session.info.title}*\n🎞 *${season.name}*\n\n*${allEpisodesNum} ➖ 🚀 DOWNLOAD ALL EPISODES*\n\n🦋 *Reply the episode number* 🔢\n${list}\n\n${getFooter()}`
        });
    }

    if (session.stage === "episode") {
        const totalEps = session.season.episodes.length;
        if (num === 0 || num === totalEps + 1) {
            const label = `${session.info.title} - ${session.season.name} (all)`;
            return withUserLock(conn, from, session.sender, label, () => dispatchAllEpisodes(conn, from, key, session));
        }
        const ep = session.season.episodes.find((e) => e.no === num);
        if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number." });
        sessions.delete(key);
        const label = `${session.info.title} - ${session.season.name} E${ep.no}`;
        return withUserLock(conn, from, session.sender, label, () => dispatch(conn, from, session.src, label, async () => ({
            info: { ...session.info, title: label },
            links: await session.src.resolveEpisode(ep),
        }), session.sender, true));
    }
}

// ---- movie එක එක group එකකට / groups ටිකට යවනවා ----
async function sendFileOnly(conn, targets, src, info, link, label, sender, reqJid) {
    try {
        installFastForward(conn);
        const fileUrl = await getFileUrl(src, link);
        if (!isUrl(fileUrl)) throw new Error("Failed to fetch direct link");
        const { ext, mimetype } = fileMeta(fileUrl);
        const thumb = await getThumb(info.poster);
        const reqTag = reqJid ? `@${reqJid.split("@")[0]}` : "N/A";
        const fileCaption = `*╭──────────────────────*\n*┃* 🦋 \`TITLE\` : *${label}*\n*┃* 🎥 \`QUALITY\` : ${link.quality}\n*┃* 🙋 \`REQUESTED BY\` : ${reqTag}\n*╰──────────────────────*\n\n${getFooter()}`;
        if (!targets.length) return false;

        const payload = {
            document: { url: fileUrl },
            mimetype,
            fileName: `🔥 ${label} - ${link.quality}.${ext}`,
            jpegThumbnail: thumb,
            caption: fileCaption,
            mentions: reqJid ? [reqJid] : [],
        };

        let bufCache = null;
        const getBufPayload = async () => {
            if (bufCache) return bufCache;
            const dl = await axios.get(fileUrl, { responseType: "arraybuffer", timeout: 120000 });
            bufCache = { ...payload, document: Buffer.from(dl.data) };
            return bufCache;
        };

        const results = await sendToAll(conn, targets, payload, getBufPayload);
        const okCount = results.filter((r) => r.ok).length;
        if (!okCount) return false;

        if (sender && !isOwnerJid(sender)) await addUsage(sender, 1);
        return true;
    } catch (e) {
        return false;
    }
}

async function dispatchAllSeasons(conn, from, key, session) {
    const { src, info, seasons, sender } = session;
    sessions.delete(key);
    const totalEps = seasons.reduce((a, s) => a + s.episodes.length, 0);
    if (!(await bulkGuard(conn, from, sender, totalEps))) return;
    await conn.sendMessage(from, { text: `🚀 *DOWNLOAD ALL SEASONS*\n📺 ${info.title}\n🎞 ${seasons.length} seasons\n📼 ${totalEps} episodes\n\n⏳ Starting...` });

    const allTargets = await getNormalizedJidList();
    const seriesTargets = allTargets.filter((t) => t.type === "series").map((t) => t.jid);
    const targets = seriesTargets.length ? seriesTargets : allTargets.filter((t) => t.type === "send").map((t) => t.jid);
    if (!targets.length) return conn.sendMessage(from, { text: "❌ Target JIDs not set." });

    const reqJid = sender ? (sender.includes("@") ? sender : `${sender.replace(/\D/g, "")}@s.whatsapp.net`) : null;
    const reqTag = reqJid ? `@${reqJid.split("@")[0]}` : "N/A";
    const detailsInfo = {
        title: info.title,
        poster: info.poster,
        rows: [
            ["📺 `Series`", info.title],
            ["🎞 `Seasons`", String(seasons.length)],
            ["📼 `Episodes`", String(totalEps)],
            ["🙋 `Requested By`", reqTag],
        ],
    };
    await Promise.allSettled(targets.map((jid) => sendDetails(conn, jid, detailsInfo).catch(() => {})));

    const jobs = [];
    seasons.forEach((season, si) => {
        for (const ep of season.episodes) jobs.push({ si, season, ep });
    });

    const stats = seasons.map(() => ({ sent: 0, failed: 0 }));
    let totalSent = 0, totalFailed = 0;

    await runBatched(jobs, BULK_BATCH, async ({ si, season, ep }) => {
        try {
            const links = await src.resolveEpisode(ep);
            const link = pickSafeLink(links);
            if (!link) throw new Error("No safe link");
            const ok = await sendFileOnly(conn, targets, src, info, link, `${info.title} - ${season.name} E${ep.no}`, sender, reqJid);
            if (ok) { stats[si].sent++; totalSent++; }
            else { stats[si].failed++; totalFailed++; }
        } catch {
            stats[si].failed++;
            totalFailed++;
        }
    });

    const reports = seasons.map((s, i) => `🎞 *${s.name}* — ✅ ${stats[i].sent} / ❌ ${stats[i].failed}`);
    return conn.sendMessage(from, { text: `📨 *ALL SEASONS COMPLETE*\n\n📺 ${info.title}\n🎞 ${seasons.length} seasons\n📼 ${totalEps} eps\n\n${reports.join("\n")}\n\n✅ Sent: ${totalSent}\n❌ Failed: ${totalFailed}\n\n${getFooter()}` });
}

async function dispatchAllEpisodes(conn, from, key, session) {
    const { src, info, season, sender } = session;
    sessions.delete(key);
    if (!(await bulkGuard(conn, from, sender, season.episodes.length))) return;
    await conn.sendMessage(from, { text: `🚀 *DOWNLOAD ALL EPISODES*\n📺 ${info.title}\n🎞 ${season.name}\n📼 ${season.episodes.length} eps\n\n⏳ Starting...` });

    const allTargets = await getNormalizedJidList();
    const seriesTargets = allTargets.filter((t) => t.type === "series").map((t) => t.jid);
    const targets = seriesTargets.length ? seriesTargets : allTargets.filter((t) => t.type === "send").map((t) => t.jid);
    if (!targets.length) return conn.sendMessage(from, { text: "❌ Target JIDs not set." });

    const reqJid = sender ? (sender.includes("@") ? sender : `${sender.replace(/\D/g, "")}@s.whatsapp.net`) : null;
    const reqTag = reqJid ? `@${reqJid.split("@")[0]}` : "N/A";

    await Promise.allSettled(targets.map((jid) => sendDetails(conn, jid, {
        title: info.title, poster: info.poster,
        rows: [
            ["📺 `Series`", info.title],
            ["🎞 `Season`", season.name],
            ["📼 `Episodes`", String(season.episodes.length)],
            ["🙋 `Requested By`", reqTag],
        ],
    }).catch(() => {})));

    let sent = 0, failed = 0;
    await runBatched(season.episodes, BULK_BATCH, async (ep) => {
        try {
            const links = await src.resolveEpisode(ep);
            const link = pickSafeLink(links);
            if (!link) throw new Error("No safe link");
            const ok = await sendFileOnly(conn, targets, src, info, link, `${info.title} - ${season.name} E${ep.no}`, sender, reqJid);
            if (ok) sent++; else failed++;
        } catch {
            failed++;
        }
    });

    return conn.sendMessage(from, { text: `📨 *SEASON COMPLETE*\n\n📺 ${info.title}\n🎞 ${season.name}\n📼 ${season.episodes.length}\n\n✅ Sent: ${sent}\n❌ Failed: ${failed}\n\n${getFooter()}` });
}

async function runSearch(conn, from, key, query, src, quoted, sender, candidates) {
    sessions.delete(key);
    await conn.sendPresenceUpdate("composing", from);
    let results = [];
    try {
        results = await smartSearch(src, query, 3);
        if (candidates && candidates.length > 1 && results.length < 3) {
            const seen = new Set(results.map(r => (r.link || r.url || r.id || r.title).toLowerCase()));
            for (let i = 1; i < candidates.length && results.length < 6; i++) {
                try {
                    const extra = (await src.search(candidates[i])) || [];
                    for (const r of extra) {
                        const k = (r.link || r.url || r.id || r.title).toLowerCase();
                        if (!seen.has(k)) { seen.add(k); results.push(r); }
                    }
                } catch {}
            }
        }
    } catch (e) { return conn.sendMessage(from, { text: `❌ ${src.label} search error: ${e.message}` }); }
    results = results.slice(0, RESULT_LIMIT);
    if (!results.length) {
        const words = [query, ...(candidates || [])].map(s => String(s).trim()).filter(s => s.length >= 3);
        const terms = [...new Set(words)].slice(0, 2);
        const others = sourceKeys.map(k => SOURCES[k]).filter(s => s !== src);
        const tasks = [];
        for (const s of others) for (const t of terms) tasks.push({ s, t });

        const settled = await Promise.allSettled(tasks.map(({ s, t }) =>
            Promise.race([
                s.search(t),
                new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 15000)),
            ]).then(r => (r || []).map(x => ({ ...x, _src: s })))
        ));

        const seen = new Set();
        const alt = [];
        for (const st of settled) {
            if (st.status !== "fulfilled") continue;
            for (const r of st.value) {
                const k = String(r.title || "").toLowerCase();
                if (!k || seen.has(k)) continue;
                seen.add(k);
                alt.push(r);
            }
        }
        const ranked = rankResults(alt, query);
        const altList = (ranked.length ? ranked : alt).slice(0, 10);
        if (!altList.length) {
            return conn.sendMessage(from, { text: `❌ "${query}" — කිසිම result එකක් නෑ 😔\nMovie name එක වෙනස් විදිහට type කරලා බලන්න.` }, quoted ? { quoted } : undefined);
        }
        const altText = altList.map((r, i) => `*${i + 1} ➖ ${r.title}*  \`(${r._src.label})\``).join("\n");
        const sentAlt = await conn.sendMessage(from, {
            text: `🤔 *"${query}"* ${src.label} එකේ නැහැ — ඒ වගේ movies:\n\n🦋 *Reply the number* 🔢\n${altText}\n\n${getFooter()}`,
        }, quoted ? { quoted } : undefined);
        sessions.set(key, { stage: "pick", src, results: altList, sender, menuMsgId: sentAlt?.key?.id, expires: Date.now() + SESSION_MS });
        return sentAlt;
    }
    const list = results.map((r, i) => `*${i + 1} ➖ ${r.title}*`).join("\n");

    const sentRes = await conn.sendMessage(from, { text: `🎬 *${src.label.toUpperCase()} RESULTS*\n🔍 *Query:* ${query}\n\n🦋 *Reply the number* 🔢\n${list}\n\n${getFooter()}` }, quoted ? { quoted } : undefined);
    const menuMsgId = sentRes?.key?.id;
    sessions.set(key, { stage: "pick", src, results, sender, menuMsgId, expires: Date.now() + SESSION_MS });
    return sentRes;
}

async function sendDetails(conn, to, info) {
    const rowText = info.rows.map(([k, v]) => `*┃* ${k} : ${toText(v)}`).join("\n");
    const caption = `*╭─────────「 FULL DETAILS 」─────────────*\n*┃* 🎬 \`Title\` : *${info.title}*\n${rowText}\n*╰───────────────────*\n\n${getFooter()}`;
    if (isUrl(info.poster)) {
        try {
            await conn.sendMessage(to, { image: { url: info.poster }, caption });
        } catch (e) {
            if (/missing <group> node/i.test(e?.message || "")) {
                await conn.relayMessage(to, { extendedTextMessage: { text: caption } }, {});
            } else {
                throw e;
            }
        }
    } else {
        await conn.sendMessage(to, { text: caption });
    }
}

async function dispatch(conn, from, src, label, getData, requester, isSeries = false) {
    installFastForward(conn);
    const t0 = Date.now();
    const tlog = (s) => console.log(`MV [${label}] ${s}: ${((Date.now() - t0) / 1000).toFixed(1)}s`);

    const allTargets = await getNormalizedJidList();
    const seriesTargets = allTargets.filter((t) => t.type === "series").map((t) => t.jid);
    const sendTargets = allTargets.filter((t) => t.type === "send").map((t) => t.jid);
    const targets = [...new Set((isSeries && seriesTargets.length) ? seriesTargets : sendTargets)];
    const requestJids = allTargets.filter((t) => t.type === "request").map((t) => t.jid);
    if (!targets.length) return conn.sendMessage(from, { text: "❌ Target JIDs not set." });

    await conn.sendMessage(from, { text: `*${label} — SENDING, PLEASE WAIT ⌛...*` });

    try {
        const { info, links } = await getData();
        tlog("links resolved");

        const link = pickSafeLink(links);
        if (!link) throw new Error("No safe download link under 2GB");

        const [fileUrl, thumb] = await Promise.all([
            getFileUrl(src, link),
            getThumb(info.poster).catch(() => null),
        ]);
        if (!isUrl(fileUrl)) throw new Error("Failed to fetch direct link");
        tlog("file url resolved");

        const { ext, mimetype } = fileMeta(fileUrl);
        const reqJid = requester ? (requester.includes("@") ? requester : `${requester.replace(/\D/g, "")}@s.whatsapp.net`) : null;
        const reqTag = reqJid ? `@${reqJid.split("@")[0]}` : "N/A";
        const fileCaption = `*╭──────────────────────*\n*┃* 🦋 \`TITLE\` : *${label}*\n*┃* 🎥 \`QUALITY\` : ${link.quality}\n*┃* 🙋 \`REQUESTED BY\` : ${reqTag}\n*╰──────────────────────*\n\n${getFooter()}`;

        const payload = {
            document: { url: fileUrl }, mimetype,
            fileName: `🔥 ${label} - ${link.quality}.${ext}`,
            jpegThumbnail: thumb, caption: fileCaption,
            mentions: reqJid ? [reqJid] : [],
        };

        const detailsRes = await Promise.allSettled(
            targets.map((jid) => sendDetails(conn, jid, info))
        );
        detailsRes.forEach((r, i) => {
            if (r.status === "rejected") console.log(`MV details fail → ${targets[i]}:`, r.reason?.message || r.reason);
        });
        tlog("details sent to all");

        let cachedBufPayload = null;
        const getBufPayload = async () => {
            if (cachedBufPayload) return cachedBufPayload;
            const dlRes = await axios.get(fileUrl, { responseType: "arraybuffer", timeout: 120000 });
            cachedBufPayload = {
                document: Buffer.from(dlRes.data),
                mimetype,
                fileName: `🔥 ${label} - ${link.quality}.${ext}`,
                jpegThumbnail: thumb,
                caption: fileCaption,
                mentions: reqJid ? [reqJid] : [],
            };
            return cachedBufPayload;
        };

        const results = await sendToAll(conn, targets, payload, getBufPayload);
        tlog("file delivery done");

        const okJids = results.filter((r) => r.ok).map((r) => r.jid);
        const failedJids = results.filter((r) => !r.ok).map((r) => r.jid);
        if (!okJids.length) return conn.sendMessage(from, { text: `❌ Upload failed for all groups.` });

        Promise.allSettled(requestJids.map((rjid) => conn.sendMessage(rjid, {
            text: `📨 *NEW REQUEST*\n\n🎬 ${label}\n🎥 ${link.quality}\n🙋 ${reqTag}\n\n${getFooter()}`,
            mentions: reqJid ? [reqJid] : [],
        }).catch(() => {})));

        if (requester && !isOwnerJid(requester)) await addUsage(requester, 1);

        const failLine = failedJids.length
            ? `\n❌ Failed groups: ${failedJids.map((j) => `\`${j}\``).join(", ")}`
            : "";
        return conn.sendMessage(from, { text: `📨 *SEND REPORT*\n\n🎬 ${label} (${link.quality})\n🙋 ${reqTag}\n✅ Sent: ${okJids.length}/${targets.length}${failLine}\n\n${getFooter()}` });
    } catch (e) {
        return conn.sendMessage(from, { text: `❌ Error: ${e.message}` });
    }
}

// ---- send to all: එක upload + bot එකේ turn lock + forward fan-out ----
// පළමු group එකට upload එක එක පාරයි (withUploadTurn).
// ඉතිරි groups forward කරනවා, FANOUT (3) ක් parallel, per-group timeout.
// forward fail වුණොත් විතරයි full send.
async function sendToAll(conn, targets, payload, getBufPayload) {
    const results = [];
    if (!targets.length) return results;

    const firstJid = targets[0];
    let master = null;
    try {
        master = await withUploadTurn(() => withTimeout(conn.sendMessage(firstJid, payload), UPLOAD_BUDGET_MS, "upload"));
    } catch (e) {
        console.log(`MV first url send fail → ${firstJid}:`, e?.message || e);
        try {
            const buf = await getBufPayload();
            master = await withUploadTurn(() => withTimeout(conn.sendMessage(firstJid, buf), UPLOAD_BUDGET_MS, "upload"));
        } catch (e2) {
            console.log(`MV first buffer send fail → ${firstJid}:`, e2?.message || e2);
            master = null;
        }
    }
    if (master?.key) results.push({ jid: firstJid, ok: true });
    else results.push({ jid: firstJid, ok: false, error: new Error("first upload failed") });

    const fullSend = async (jid) => {
        try {
            await withUploadTurn(() => withTimeout(conn.sendMessage(jid, payload), UPLOAD_BUDGET_MS, "upload"));
        } catch (e) {
            console.log(`MV url send fail → ${jid}:`, e?.message || e);
            const buf = await getBufPayload();
            await withUploadTurn(() => withTimeout(conn.sendMessage(jid, buf), UPLOAD_BUDGET_MS, "upload"));
        }
    };

    const rest = targets.slice(1);
    let idx = 0;
    const worker = async () => {
        while (idx < rest.length) {
            const jid = rest[idx++];
            try {
                if (master?.key) {
                    await withTimeout(
                        conn.sendMessage(jid, { forward: master }, { mediaUploadTimeoutMs: 10 * 60 * 1000 }),
                        GROUP_TIMEOUT_MS, "forward"
                    );
                } else {
                    await fullSend(jid);
                }
                results.push({ jid, ok: true });
            } catch (e) {
                console.log(`MV forward fail → ${jid}, full send instead:`, e?.message || e);
                try {
                    await fullSend(jid);
                    results.push({ jid, ok: true });
                } catch (e2) {
                    results.push({ jid, ok: false, error: e2 });
                }
            }
            await delay(jitter(100, 300));
        }
    };
    await Promise.all(Array.from({ length: Math.min(FANOUT, rest.length) }, worker));
    return results;
}
