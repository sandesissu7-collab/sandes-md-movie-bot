const { cmd } = require("../command");
const axios = require("axios");
const sharp = require("sharp");
const config = require('../config');
const NodeCache = require("node-cache");
const { fetchJson } = require('../lib/functions');
const { get } = require('../lib/database');
const movieCache = new NodeCache({ stdTTL: 100, checkperiod: 120 });
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const getFooter = () => config.MOVIE_FOOTER || "*⏤ ͟͞ ❮❮ SANDES MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*";

async function getResizedThumb(url) {
    if (!isValidUrl(url)) return null;
    try {
        const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 30000 });
        const buffer = Buffer.from(response.data, 'binary');
        return await sharp(buffer).resize(200, 200, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer();
    } catch (e) { console.error("Sharp Error:", e.message); return null; }
}

function isValidUrl(url) {
    return typeof url === "string" && /^https?:\/\/.+/i.test(url.trim());
}

const CAPTION_LIMIT = 100;
const MAX_JIDS = 5;
const ANIKOTO_PAGE_SIZE = 30;

const toText = (v, sep = ", ") => {
    if (v === null || v === undefined || v === "") return "N/A";
    if (Array.isArray(v)) return v.length ? v.join(sep) : "N/A";
    return String(v);
};

function parseSendCommand(text) {
    const m = String(text || "").trim().match(/^(\d+)\s+send\s+(.+)$/i);
    if (!m) return null;
    const jids = m[2].split(",").map(j => j.trim()).filter(Boolean);
    const valid = jids.length > 0 && jids.length <= MAX_JIDS &&
        jids.every(j => /@(s\.whatsapp\.net|g\.us)$/.test(j));
    if (!valid) {
        return {
            num: Number(m[1]),
            error: "❌ *Invalid JID!*\n\n*Example:*\n2 send 94712345678@s.whatsapp.net\n2 send 94712345678@s.whatsapp.net, 94770000000@s.whatsapp.net"
        };
    }
    return { num: Number(m[1]), jids };
}

const sendOpts = (from, to, quotedMsg) => quotedMsg && to === from ? { quoted: quotedMsg } : undefined;

async function sendToJids(conn, jids, task) {
    const report = [];
    for (const jid of jids) {
        try { await task(jid); report.push(`✅ ${jid}`); }
        catch (e) { console.error("sendToJids error:", jid, e.message); report.push(`❌ ${jid}`); }
    }
    return report;
}

async function sendReport(conn, from, quotedMsg, title, report) {
    return conn.sendMessage(from, {
        text: `📤 *SEND REPORT*\n\n🎬 \`Title\` : *${title}*\n${report.join("\n")}\n\n${getFooter()}`
    }, { quoted: quotedMsg });
}

async function sendMovieFile(conn, to, opts, { url, fileName, caption, thumb, mimetype = "video/mp4" }) {
    return conn.sendMessage(to, { document: { url }, mimetype, fileName, jpegThumbnail: thumb, caption }, opts);
}

async function sendFullDetailsCard(conn, from, quotedMsg, { image, title, rows = [], description, target }) {
    const to = target || from;
    const opts = sendOpts(from, to, quotedMsg);
    const rowText = rows.map(([k, v]) => `*│* ${k} : ${toText(v)}`).join("\n");
    const desc = String(description || "N/A");
    const header = `*╭───「 DETAILS 」*\n*│* 🎬 \`Title\` : *${title}*\n${rowText}\n*╰─────────────●➤*\n\n📝 *DESCRIPTION*\n`;
    const footer = `\n\n${getFooter()}`;
    const room = CAPTION_LIMIT - header.length - footer.length - 5;
    let shortDesc = desc, rest = "";
    if (desc.length > room) {
        let cut = desc.lastIndexOf(" ", room);
        if (cut < room * 0.5) cut = room;
        shortDesc = desc.slice(0, cut) + "...";
        rest = desc.slice(cut).trim();
    }
    const caption = header + shortDesc + footer;
    if (isValidUrl(image)) await conn.sendMessage(to, { image: { url: image }, caption }, opts);
    else await conn.sendMessage(to, { text: caption }, opts);
    if (rest) await conn.sendMessage(to, { text: `📝 *DESCRIPTION (continued)*\n\n${rest}\n\n${getFooter()}` }, opts);
}

async function runSendCommand(conn, from, msg, sendCmd, { title, detailsNum, card, getFile }) {
    if (sendCmd.num === detailsNum) {
        const report = await sendToJids(conn, sendCmd.jids, (jid) => sendFullDetailsCard(conn, from, msg, { ...card, target: jid }));
        return sendReport(conn, from, msg, title, report);
    }
    let file = null;
    try { file = await getFile(sendCmd.num); } catch (e) { console.error("getFile error:", e.message); }
    if (!file) return conn.sendMessage(from, { text: "❌ Invalid download number හෝ link එක නැත." }, { quoted: msg });
    const report = await sendToJids(conn, sendCmd.jids, async (jid) => {
        await sendFullDetailsCard(conn, from, msg, { ...card, target: jid });
        await sendMovieFile(conn, jid, undefined, file);
    });
    return sendReport(conn, from, msg, title, report);
}

async function handleReply(conn, from, msg, replyText, { title, detailsNum, card, getFile }) {
    const sendCmd = parseSendCommand(replyText);
    if (sendCmd) {
        if (sendCmd.error) { await conn.sendMessage(from, { text: sendCmd.error }, { quoted: msg }); return false; }
        await runSendCommand(conn, from, msg, sendCmd, { title, detailsNum, card, getFile });
        return true;
    }
    const num = parseInt(replyText);
    if (isNaN(num)) return false;
    if (num === detailsNum) { await sendFullDetailsCard(conn, from, msg, card); return true; }
    let file = null;
    try { file = await getFile(num); } catch (e) { console.error("getFile error:", e.message); }
    if (!file) { await conn.sendMessage(from, { text: "❌ Invalid download number." }, { quoted: msg }); return false; }
    try {
        await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
        await sendMovieFile(conn, from, { quoted: msg }, file);
        await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
        return true;
    } catch (e) { console.error(e); await conn.sendMessage(from, { text: "*Failed to download!*" }, { quoted: msg }); return false; }
}

async function resolvePupilUrl(link) {
    const KEY = "chama_api_452f87a9c9bfa49ece604bd255ae2ba0";
    let url = link;
    if (link.includes("drive.google.com") || link.includes("drive.usercontent.google.com")) {
        const r = await axios.get(`https://api.chamindu.site/api/v1/download/gdrive?url=${encodeURIComponent(link)}&api_key=${KEY}`);
        url = r.data?.direct_download || r.data?.proxy_download || link;
    } else if (link.includes("t.me")) {
        if (!/\/t\.me\/[^\/]+\/\d+/.test(link)) throw new Error("Telegram channel link, file link නොවේ");
        const r = await axios.get(`https://api.chamindu.site/api/v1/telegram/dl?url=${encodeURIComponent(link)}&api_key=${KEY}`);
        if (!r.data?.status || !isValidUrl(r.data?.download_url)) throw new Error("Telegram URL resolve කරන්න දෑරි වුණා");
        url = r.data.download_url;
    }
    if (!isValidUrl(url)) throw new Error("Invalid download link");
    return url;
}

async function resolveGdriveOmni(url) {
    try {
        const r = await axios.get(`https://ominisave.store/api/gdrive?url=${encodeURIComponent(url)}`, { timeout: 60000 });
        const d = r?.data?.result;
        if (!d) return null;
        const direct = d.downloadUrl || d.download;
        if (!direct || !isValidUrl(direct)) return null;
        return { url: direct, fileName: d.fileName || null, fileSize: d.fileSize || null };
    } catch (e) { console.error("resolveGdriveOmni error:", e.message); return null; }
}

async function resolveMediafireOmni(url) {
    try {
        const r = await axios.get(`https://ominisave.store/api/mfire?url=${encodeURIComponent(url)}`, { timeout: 60000 });
        const d = r?.data?.result;
        if (!d) return null;
        const direct = d.download || d.downloadUrl;
        if (!direct || !isValidUrl(direct)) return null;
        return { url: direct, fileName: d.fileName || null, fileSize: d.size || null, fileType: d.fileType || null, expiresIn: d.expiresIn || null };
    } catch (e) { console.error("resolveMediafireOmni error:", e.message); return null; }
}

function fileTypeFromUrl(url) {
    const ext = (/\.(zip|rar|mkv|mp4|ass|srt|avi|mov|webm)$/i.exec(url)?.[1] || "mp4").toLowerCase();
    const mimetype = {
        mp4: "video/mp4", mkv: "video/x-matroska", zip: "application/zip",
        rar: "application/x-rar-compressed", ass: "application/octet-stream",
        srt: "application/octet-stream", avi: "video/x-msvideo",
        mov: "video/quicktime", webm: "video/webm",
    }[ext] || "application/octet-stream";
    return { ext, mimetype };
}


const MOCHI_APIS = "https://mochi-apis.koyeb.app";
const DARK_SHAN_BASE = "https://api-dark-shan-yt.koyeb.app";
const DARK_SHAN_KEY  = "77fe55fa5f0e8aa4";
const MOCHI_API_KEY  = "mo_chi_b32d72cac234c0b0fc36fd559e1d81a63d83a947";

const SS_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/sinhalasub";
const LK_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/lankasubz";
const LK_API_KEY  = "fffffffffffffffffffffffff";
const LK_HEADERS  = { "x-api-key": LK_API_KEY };

const CS_API_BASE = "https://apisites-72142d808811.herokuapp.com/movie/cinesubz";
const CARTOONSLK_KEY = "key_afa1b77fda95c347cf3a3aed4cbad433";

const MOCHI = {
    cinesubzDownload: `${MOCHI_APIS}/api/movie/cinesubz/download`,
    cinesubzTvDl:     `${MOCHI_APIS}/api/movie/cinesubz/dl-v2`,
    bilibiliSearch:   `${MOCHI_APIS}/api/movie/bilibili-tv/search`,
    bilibiliEpisodes: `${MOCHI_APIS}/api/movie/bilibili-tv/episodes`,
    animeggSearch:    `${MOCHI_APIS}/api/movie/animegg/search`,
    animeggInfo:      `${MOCHI_APIS}/api/movie/animegg/info`,
    animeggDl:        `${MOCHI_APIS}/api/movie/animegg/dl`,
    anikotoSearch:    `${MOCHI_APIS}/api/movie/anikoto/search`,
    anikotoInfo:      `${MOCHI_APIS}/api/movie/anikoto/info`,
    ninejaSearch:     `${MOCHI_APIS}/api/movie/9jarocks/search`,
    ninejaInfo:       `${MOCHI_APIS}/api/movie/9jarocks/info`,
    ninejaDl:         `${MOCHI_APIS}/api/movie/9jarocks/dl`,
    msubSearch:       `${MOCHI_APIS}/api/movie/moviesublk/search`,
    msubMovie:        `${MOCHI_APIS}/api/movie/moviesublk/movie`,
    msubTv:           `${MOCHI_APIS}/api/movie/moviesublk/tv`,
};

const MOVIE_SOURCES = [
    { id: 1,  name: "CineSub",           emoji: "🎬", command: "cine",           api: "cinesubz" },
    { id: 2,  name: "Sinhala Sub",       emoji: "🇱🇰", command: "sinhalasub",     api: "sinhalasub" },
    { id: 3,  name: "Film 360",          emoji: "🍿", command: "film",           api: "films360" },
    { id: 4,  name: "MovieBox",          emoji: "🍟", command: "moviepro",       api: "moviebox" },
    { id: 5,  name: "BaiScope",          emoji: "🇱🇰", command: "baiscope",       api: "baiscope" },
    { id: 6,  name: "TV Shows (360)",    emoji: "📺", command: "tv",             api: "films360_tv" },
    { id: 7,  name: "CineTV",            emoji: "📺", command: "cinetv",         api: "cinetv" },
    { id: 8,  name: "Anime (Heaven)",    emoji: "🍥", command: "anime",          api: "animeheaven" },
    { id: 9,  name: "Viki Drama",        emoji: "🎭", command: "vikimv",         api: "viki" },
    { id: 10, name: "PupilVideo Cartoons", emoji: "🧸", command: "pupil",        api: "pupilvideo" },
    { id: 11, name: "Cartoons.lk",       emoji: "🎀", command: "cartoonslk",     api: "cartoonslk" },
    { id: 12, name: "LankaSubz",         emoji: "🇱🇰", command: "lankasub",       api: "lankasubz" },
    { id: 13, name: "SinhalaCartoons",   emoji: "🖍️", command: "sinhalacartoons", api: "sinhalacartoons" },
    { id: 14, name: "FzMovies",          emoji: "🎥", command: "fzmovie",        api: "fzmovie" },
    { id: 15, name: "Bilibili TV",       emoji: "📺", command: "bilibili",       api: "bilibili" },
    { id: 16, name: "AnimeGG",           emoji: "🌸", command: "animegg",        api: "animegg" },
    { id: 17, name: "AniKoto",           emoji: "⛩️", command: "anikoto",        api: "anikoto" },
    { id: 18, name: "9jaRocks",          emoji: "🎥", command: "9jarocks",       api: "9jarocks" },
    { id: 19, name: "MovieSubLK",        emoji: "🎬", command: "moviesublk",     api: "moviesublk" },
];


cmd({
    pattern: "movie",
    alias: ["mv", "m"],
    desc: "🎬 Interactive movie search router",
    category: "main",
    react: "🎬",
    filename: __filename
},
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const isMvBlock = await get("MV_BLOCK");
    if (isMvBlock === "true" && !isOwner && !isMe) {
        return await conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    }

    try {
        await conn.sendPresenceUpdate('composing', from);

        const getMenuBuffer = async () => {
            try {
                const res = await axios.get("https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png", { responseType: "arraybuffer" });
                return await sharp(res.data).resize(2560, 1440, { fit: "cover", position: "centre" }).toBuffer();
            } catch (e) { console.log("Menu image resize error:", e); return null; }
        };

        if (q) {
            let sourceList = "*╭────────「 MOVIE SOURCES 」*\n";
            MOVIE_SOURCES.forEach(source => {
                sourceList += `*│* ${source.emoji} *${source.id}* ❯❯ ${source.name}\n`;
            });
            sourceList += `*╰─────────────●➤*\n\n${getFooter()}`;
            const finalCaption = `🎥 *SANDES MD CINEMA SEARCHER* 🎥\n\n*SHOWING RESULTS FOR :* \`${q}\`\n\n${sourceList}`;
            const menuBuffer = await getMenuBuffer();
            const menuMsg = await conn.sendMessage(from, {
                image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png" },
                caption: finalCaption, headerType: 4
            }, { quoted: mek });

            const sourceListener = async (update) => {
                const msg = update.messages?.[0];
                if (!msg?.message?.extendedTextMessage) return;
                const replyText = msg.message.extendedTextMessage.text.trim();
                const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
                if (replyText.toLowerCase() === "done") {
                    conn.ev.off("messages.upsert", sourceListener);
                    return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
                }
                if (repliedId === menuMsg.key.id) {
                    const sourceNum = parseInt(replyText);
                    const selectedSource = MOVIE_SOURCES.find(s => s.id === sourceNum);
                    if (!selectedSource) {
                        return conn.sendMessage(from, { text: "❌ Invalid number. Please reply with a valid number (1-19)." }, { quoted: msg });
                    }
                    await conn.sendMessage(from, { react: { text: "🔍", key: msg.key } });
                    await handleMovieSearch(conn, from, msg, q, selectedSource);
                    conn.ev.off("messages.upsert", sourceListener);
                }
            };
            conn.ev.on("messages.upsert", sourceListener);

        } else {
            let status = `📜 *SANDES MD MOVIES SEARCH MENU* 📜\n\n🎬 *AVAILABLE SOURCES* 🎬\n\n*`;
            MOVIE_SOURCES.forEach(source => { status += `\n*│* ${source.emoji} *${source.id}* ❯❯ ${source.name}`; });
            status += `\n\n⚠️ *USAGE:*\n*1. Reply with number (1-19) to select source*\n*2. Then type the movie name*\n\n*Example:*\n*→ Reply: 1*\n*→ Then reply: Avengers*\n\n*Or use directly: .movie Avengers*\n*Then select source*\n\n${getFooter()}`;
            const menuBuffer = await getMenuBuffer();
            const sentMenu = await conn.sendMessage(from, {
                image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png" },
                caption: status, headerType: 4
            }, { quoted: mek });

            const mainListener = async (update) => {
                const msg = update.messages?.[0];
                if (!msg?.message?.extendedTextMessage) return;
                const replyText = msg.message.extendedTextMessage.text.trim();
                const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
                if (replyText.toLowerCase() === "done") {
                    conn.ev.off("messages.upsert", mainListener);
                    return conn.sendMessage(from, { text: "✅ Session closed." }, { quoted: msg });
                }
                if (repliedId === sentMenu.key.id) {
                    const sourceNum = parseInt(replyText);
                    const selectedSource = MOVIE_SOURCES.find(s => s.id === sourceNum);
                    if (!selectedSource) {
                        return conn.sendMessage(from, { text: "❌ Invalid number. Please reply with a number between 1-19." }, { quoted: msg });
                    }
                    await conn.sendMessage(from, {
                        text: `✅ Selected: *${selectedSource.name}* ${selectedSource.emoji}\n\n*Now reply with the movie/series name to search:*\n\n_Example: Avengers_`
                    }, { quoted: msg });

                    const movieNameListener = async (update2) => {
                        const msg2 = update2.messages?.[0];
                        if (!msg2?.message?.extendedTextMessage) return;
                        const movieName = msg2.message.extendedTextMessage.text.trim();
                        const repliedId2 = msg2.message.extendedTextMessage.contextInfo?.stanzaId;
                        if (movieName.toLowerCase() === "done" || movieName.toLowerCase() === "cancel") {
                            conn.ev.off("messages.upsert", movieNameListener);
                            return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg2 });
                        }
                        if (repliedId2 === msg.key.id) {
                            await conn.sendMessage(from, { react: { text: "🔍", key: msg2.key } });
                            await handleMovieSearch(conn, from, msg2, movieName, selectedSource);
                            conn.ev.off("messages.upsert", movieNameListener);
                            conn.ev.off("messages.upsert", mainListener);
                        }
                    };
                    conn.ev.on("messages.upsert", movieNameListener);
                    conn.ev.off("messages.upsert", mainListener);
                }
            };
            conn.ev.on("messages.upsert", mainListener);
        }

    } catch (e) {
        console.log(e);
        await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek });
    }
});

async function fetchCinesubzDownloadNew(pageUrl) {
    try {
        if (!pageUrl || !isValidUrl(pageUrl)) return null;
        const api = `${MOCHI.cinesubzDownload}?url=${encodeURIComponent(pageUrl)}&api_key=${MOCHI_API_KEY}`;
        const res = await axios.get(api, { timeout: 60000 });
        const root = res?.data;
        if (!root) return null;
        const data = root.data || root;
        if (!data) return null;
        return data;
    } catch (e) {
        console.error("fetchCinesubzDownloadNew error:", e.message);
        return null;
    }
}

function pickCinesubzLink(dl) {
    if (!dl) return null;
    const links = Array.isArray(dl.dl_links) ? dl.dl_links
        : Array.isArray(dl.downloads) ? dl.downloads
        : Array.isArray(dl.download) ? dl.download
        : Array.isArray(dl.links) ? dl.links
        : [];
    if (links.length === 0) return null;
    const direct = links.find(l => /direct/i.test(l.type || "") && isValidUrl(l.url));
    const pixeldrain = links.find(l => /pixel/i.test(l.type || "") && isValidUrl(l.url));
    const any = links.find(l => isValidUrl(l.url));
    const chosen = direct || pixeldrain || any;
    if (!chosen) return null;
    let url = chosen.url;
    if (url.includes("pixeldrain.com/u/")) {
        url = url.replace("pixeldrain.com/u/", "pixeldrain.com/api/file/");
    }
    return {
        url,
        quality: dl.name && dl.name !== "Unknown" ? dl.name : "HD",
        size: dl.size && dl.size !== "Unknown" ? dl.size : "N/A",
        type: chosen.type || "Direct",
    };
}



async function handleMovieSearch(conn, from, quotedMsg, movieName, source) {
    try {
        let searchResults = [];
        let apiUrl = "";

        const asArray = (val) => {
            if (Array.isArray(val)) return val;
            if (val && typeof val === "object") {
                if (Array.isArray(val.results)) return val.results;
                if (Array.isArray(val.items)) return val.items;
                if (Array.isArray(val.data)) return val.data;
                if (Array.isArray(val.list)) return val.list;
                if (Array.isArray(val.posts)) return val.posts;
            }
            return [];
        };

        await conn.sendPresenceUpdate('composing', from);

        if (source.api === "cinesubz") {
            apiUrl = `${CS_API_BASE}/search?q=${encodeURIComponent(movieName)}`;
            const res = await axios.get(apiUrl, { headers: LK_HEADERS, timeout: 30000 });
            searchResults = asArray(res?.data?.result?.data) 
                || asArray(res?.data?.data) 
                || asArray(res?.data?.result) 
                || asArray(res?.data) 
                || [];
        }
        else if (source.api === "sinhalasub") {

            apiUrl = `${SS_API_BASE}/search?q=${encodeURIComponent(movieName)}`;
            const res = await axios.get(apiUrl, { headers: LK_HEADERS, timeout: 30000 });
            searchResults = asArray(res?.data?.result?.data) || asArray(res?.data?.data) || asArray(res?.data?.result) || [];
        }
        else if (source.api === "films360") {
            apiUrl = `${DARK_SHAN_BASE}/movie/films360-search?q=${encodeURIComponent(movieName)}&apikey=${DARK_SHAN_KEY}`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "films360_tv") {
            apiUrl = `${DARK_SHAN_BASE}/movie/films360-search?q=${encodeURIComponent(movieName)}&apikey=${DARK_SHAN_KEY}`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "moviebox") {
            apiUrl = `${DARK_SHAN_BASE}/movie/moviebox-search?q=${encodeURIComponent(movieName)}&apikey=${DARK_SHAN_KEY}`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "baiscope") {
            apiUrl = `https://apis.sadas.dev/api/v1/movie/baiscopes/search?q=${encodeURIComponent(movieName)}&apiKey=sandesmd2026210`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "cinetv") {
            apiUrl = `${CS_API_BASE}/search?q=${encodeURIComponent(movieName)}`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data?.results) || asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "animeheaven") {
            apiUrl = `${DARK_SHAN_BASE}/anime/animeheaven-search?q=${encodeURIComponent(movieName)}&apikey=${DARK_SHAN_KEY}`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "viki") {
            apiUrl = `${DARK_SHAN_BASE}/movie/viki-search?q=${encodeURIComponent(movieName)}`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "pupilvideo") {
            apiUrl = `https://api.chamindu.site/api/v1/cartoons/pupilvideo/search?q=${encodeURIComponent(movieName)}&api_key=chama_api_452f87a9c9bfa49ece604bd255ae2ba0`;
            const res = await axios.get(apiUrl);
            searchResults = asArray(res?.data?.data) || asArray(res?.data?.result);
        }
        else if (source.api === "cartoonslk") {
            apiUrl = `https://mr-thinuzz-api-build.vercel.app/api/cartoonslk/search?query=${encodeURIComponent(movieName)}&apiKey=${CARTOONSLK_KEY}`;
            const res = await axios.get(apiUrl);
            const d = res?.data?.data || {};
            const all = [...(d.all || []), ...(d.cartoons || []), ...(d.movies || []), ...(d.tvshows || [])];
            const seen = new Set();
            searchResults = all
                .filter(x => x?.link && !seen.has(x.link) && seen.add(x.link))
                .map(x => ({ ...x, title: (x.title || "").split("|")[0].trim(), year: x.year || (x.date?.match(/\d{4}/) || [])[0] || null }));
        }
        else if (source.api === "lankasubz") {
            apiUrl = `${LK_API_BASE}/search?q=${encodeURIComponent(movieName)}`;
            const res = await axios.get(apiUrl, { headers: LK_HEADERS });
            searchResults = asArray(res?.data?.result?.data?.results) || asArray(res?.data?.data?.results) || asArray(res?.data?.result?.data) || asArray(res?.data?.data);
        }
        else if (source.api === "sinhalacartoons") {
            apiUrl = `https://apisites-72142d808811.herokuapp.com/movie/sinhalacartoons/search?q=${encodeURIComponent(movieName)}`;
            const res = await axios.get(apiUrl, { headers: LK_HEADERS });
            searchResults = asArray(res?.data?.result?.data) || asArray(res?.data?.data);
        }
        else if (source.api === "fzmovie") {
            apiUrl = `https://apisites-72142d808811.herokuapp.com/movie/fzmovie/search?q=${encodeURIComponent(movieName)}&page=1`;
            const res = await axios.get(apiUrl, { headers: LK_HEADERS });
            searchResults = asArray(res?.data?.result?.data?.results) || asArray(res?.data?.result?.data);
        }
        else if (source.api === "bilibili") {
            apiUrl = `${MOCHI.bilibiliSearch}?q=${encodeURIComponent(movieName)}&page=1&api_key=${MOCHI_API_KEY}`;
            const res = await axios.get(apiUrl, { timeout: 30000 });
            searchResults = asArray(res?.data?.data?.results) || asArray(res?.data?.results) || [];
        }
        else if (source.api === "animegg") {
            apiUrl = `${MOCHI.animeggSearch}?q=${encodeURIComponent(movieName)}&page=1&api_key=${MOCHI_API_KEY}`;
            const res = await axios.get(apiUrl, { timeout: 30000 });
            const d = res?.data?.data || {};
            searchResults = d?.episodes?.length ? [d] : [];
        }
        else if (source.api === "anikoto") {
            apiUrl = `${MOCHI.anikotoSearch}?q=${encodeURIComponent(movieName)}&page=1&api_key=${MOCHI_API_KEY}`;
            const res = await axios.get(apiUrl, { timeout: 30000 });
            searchResults = asArray(res?.data?.data) || [];
        }
        else if (source.api === "9jarocks") {
            apiUrl = `${MOCHI.ninejaSearch}?q=${encodeURIComponent(movieName)}&page=1&api_key=${MOCHI_API_KEY}`;
            const res = await axios.get(apiUrl, { timeout: 30000 });
            searchResults = asArray(res?.data?.results) || asArray(res?.data?.data) || [];
        }
        else if (source.api === "moviesublk") {
            apiUrl = `${MOCHI.msubSearch}?q=${encodeURIComponent(movieName)}&type=all&api_key=${MOCHI_API_KEY}`;
            const res = await axios.get(apiUrl, { timeout: 30000 });
            searchResults = asArray(res?.data?.results) || asArray(res?.data?.data?.results) || [];
        }

        if (!Array.isArray(searchResults)) searchResults = asArray(searchResults);

        if (!searchResults || searchResults.length === 0) {
            return conn.sendMessage(from, { text: `❌ No results found for "${movieName}" on ${source.name}` }, { quoted: quotedMsg });
        }

        let resultText = `${source.emoji} *${source.name.toUpperCase()} SEARCH RESULTS*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n*╭────────────────────*\n`;

        searchResults.slice(0, 20).forEach((item, i) => {
            let title = (item.title || item.clean_title || item.titleLong || item.name || "Unknown")
                .replace(/\s*\|\s*සිංහල උපසිරැසි සමඟ/g, "")
                .replace(/\s*\|\s*Sinhala Subtitles/gi, "")
                .replace(/\s*Sinhala Subtitle\s*/gi, " ")
                .trim();

            let extra = "";
            if (item.imdbRating) extra += ` ⭐${item.imdbRating}`;
            else if (item.rating) extra += ` ⭐${item.rating}`;
            if (item.quality) extra += ` 🎞${item.quality}`;
            if (item.type) extra += ` [${item.type}]`;
            else if (item.year) extra += ` (${item.year})`;
            if (item.date) extra += ` 🕒${item.date}`;
            if (item.source) extra += ` 📡${item.source}`;

            resultText += `*│* *${i + 1} ❯❯ ${title}${extra}*\n`;
        });

        resultText += `*╰─────────────────*\n\n${getFooter()}`;

        const resultsMsg = await conn.sendMessage(from, { text: resultText }, { quoted: quotedMsg });

        const resultListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (replyText.toLowerCase() === "done") {
                conn.ev.off("messages.upsert", resultListener);
                return;
            }
            if (repliedId === resultsMsg.key.id) {
                const num = parseInt(replyText);
                const selected = searchResults[num - 1];
                if (!selected) return conn.sendMessage(from, { text: "❌ Invalid number." }, { quoted: msg });
                await conn.sendMessage(from, { react: { text: source.emoji, key: msg.key } });

                if (source.api === "cinesubz") await handleCinesubzSelection(conn, from, msg, selected);
                else if (source.api === "sinhalasub") await handleSinhalsubSelection(conn, from, msg, selected);
                else if (source.api === "films360") await handleFilms360Selection(conn, from, msg, selected, source);
                else if (source.api === "films360_tv") await handleFilms360TvSelection(conn, from, msg, selected);
                else if (source.api === "moviebox") await handleMovieboxSelection(conn, from, msg, selected);
                else if (source.api === "baiscope") await handleBaiscopeSelection(conn, from, msg, selected);
                else if (source.api === "cinetv") await handleCinetvSelection(conn, from, msg, selected);
                else if (source.api === "animeheaven") await handleAnimeHeavenSelection(conn, from, msg, selected);
                else if (source.api === "viki") await handleVikiSelection(conn, from, msg, selected);
                else if (source.api === "pupilvideo") await handlePupilVideoSelection(conn, from, msg, selected);
                else if (source.api === "cartoonslk") await handleCartoonsLkSelection(conn, from, msg, selected);
                else if (source.api === "lankasubz") await handleLankasubSelection(conn, from, msg, selected);
                else if (source.api === "sinhalacartoons") await handleSinhalaCartoonsSelection(conn, from, msg, selected);
                else if (source.api === "fzmovie") await handleFzMovieSelection(conn, from, msg, selected);
                else if (source.api === "bilibili") await handleBilibiliSelection(conn, from, msg, selected);
                else if (source.api === "animegg") await handleAnimeGgSelection(conn, from, msg, selected);
                else if (source.api === "anikoto") await handleAnikotoSelection(conn, from, msg, selected);
                else if (source.api === "9jarocks") await handleNineJaRocksSelection(conn, from, msg, selected);
                else if (source.api === "moviesublk") await handleMovieSubLkSelection(conn, from, msg, selected);

                conn.ev.off("messages.upsert", resultListener);
            }
        };
        conn.ev.on("messages.upsert", resultListener);

    } catch (error) {
        console.error("Search error:", error);
        await conn.sendMessage(from, { text: `❌ Search failed: ${error.message.slice(0, 80)}` }, { quoted: quotedMsg });
    }
}

async function handleSinhalsubSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.link || item.url;
        if (!pageUrl) {
            return conn.sendMessage(from, { text: "fAILED TO FETCH PAGE URL ." }, { quoted: quotedMsg });
        }

        const isTv = item.type === "tv" || /tvshows/i.test(pageUrl);
        const infoApi = isTv
            ? `${SS_API_BASE}/tvshow?url=${encodeURIComponent(pageUrl)}`
            : `${SS_API_BASE}/movie?url=${encodeURIComponent(pageUrl)}`;

        const res = await axios.get(infoApi, { headers: LK_HEADERS, timeout: 60000 });
        const data = res?.data?.result?.data || res?.data?.data;

        if (!data) {
            return conn.sendMessage(from, { text: "❌ No data received from SinhalaSub." }, { quoted: quotedMsg });
        }

        if (isTv || data.seasons) {
            const seasons = data.seasons || [];
            if (!seasons.length) {
                return conn.sendMessage(from, { text: "❌ No seasons available." }, { quoted: quotedMsg });
            }

            const title = data.title || item.title || "Unknown Series";
            const poster = data.poster || data.image || item.image || null;
            const year = data.year || item.year || "N/A";
            const genres = toText(data.genres || item.genres);
            const rating = data.rating || data.imdb?.rating || "N/A";
            const totalSeasons = data.total_seasons || seasons.length;
            const totalEpisodes = data.total_episodes || seasons.reduce((a, s) => a + (s.episodes?.length || 0), 0);

            let info = `*SANDES 〽D SINHALASUB TV SERIES*\n\n`;
            info += `*╭──【 SERIES DETAILS 】*\n`;
            info += `*│* 🎬 \`Name\` : *${title}*\n`;
            info += `*│* ⭐ \`Rating\` : ${rating}\n`;
            info += `*│* 📅 \`Year\` : ${year}\n`;
            info += `*│* 🎭 \`Genres\` : ${genres}\n`;
            info += `*│* 📺 \`Seasons\` : ${totalSeasons}\n`;
            info += `*│* 🎞 \`Episodes\` : ${totalEpisodes}\n`;
            info += `*╰─────────────●➤*\n\n`;
            info += `🦋 \`REPLY THE SEASON NUMBER\` 🔢\n\n`;
            seasons.forEach((s, i) => {
                info += `*${i + 1} ❯❯ ${s.title || `Season ${s.number}`} (${s.episodes?.length || 0} Episodes)*\n`;
            });
            info += `\n${getFooter()}`;

            const listMsg = poster && isValidUrl(poster)
                ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
                : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

            const seasonListener = async (update) => {
                const msg = update.messages?.[0];
                if (!msg?.message?.extendedTextMessage) return;
                const replyText = msg.message.extendedTextMessage.text.trim();
                const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
                if (repliedId !== listMsg.key.id) return;
                if (replyText.toLowerCase() === "done") {
                    conn.ev.off("messages.upsert", seasonListener);
                    return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
                }

                const sNum = parseInt(replyText);
                const selectedS = seasons[sNum - 1];
                if (!selectedS) return conn.sendMessage(from, { text: "❌ Invalid season number." }, { quoted: msg });

                const eps = selectedS.episodes || [];
                let epList = `*SANDES 〽D SINHALASUB — ${selectedS.title || `Season ${selectedS.number}`}*\n\n`;
                epList += `*╭──【 SEASON DETAILS 】*\n`;
                epList += `*│* 🎬 \`Series\` : *${title}*\n`;
                epList += `*│* 📂 \`Season\` : ${selectedS.title || selectedS.number}\n`;
                epList += `*│* 🎞 \`Episodes\` : ${eps.length}\n`;
                epList += `*╰─────────────●➤*\n\n`;
                epList += `🦋 \`REPLY THE EPISODE NUMBER\` 🔢\n`;
                epList += `_(Or reply 'all' to bulk download this season)_\n\n`;
                eps.forEach((ep, i) => { epList += `*${i + 1} ❯❯ ${ep.title || `Episode ${ep.episode}`}*\n`; });
                epList += `\n${getFooter()}`;

                const epMsg = await conn.sendMessage(from, { text: epList }, { quoted: msg });

                const epListener = async (update2) => {
                    const msg2 = update2.messages?.[0];
                    if (!msg2?.message?.extendedTextMessage) return;
                    const replyText2 = msg2.message.extendedTextMessage.text.trim();
                    const repliedId2 = msg2.message.extendedTextMessage.contextInfo?.stanzaId;
                    if (repliedId2 !== epMsg.key.id) return;
                    if (replyText2.toLowerCase() === "done") {
                        conn.ev.off("messages.upsert", epListener);
                        return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg2 });
                    }

                    if (/^all(\s|$)/i.test(replyText2)) {
                        const parts = replyText2.split(/\s+/);
                        const targetJid = (parts[1] || from).trim();
                        if (!targetJid.includes("@")) {
                            return conn.sendMessage(from, { text: "❌ Invalid JID format.\n\n*Example:*\nall 94712345678@s.whatsapp.net" }, { quoted: msg2 });
                        }
                        conn.ev.off("messages.upsert", epListener);
                        conn.ev.off("messages.upsert", seasonListener);
                        await conn.sendMessage(from, {
                            text: `📥 *Starting bulk download for ${title}* (${eps.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...`
                        }, { quoted: msg2 });

                        const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                        let successCount = 0, failCount = 0;
                        for (const ep of eps) {
                            try {
                                const dl = await fetchSinhalaSubEpisodeDownload(ep.link);
                                if (dl) {
                                    await conn.sendMessage(targetJid, {
                                        document: { url: dl.url },
                                        mimetype: dl.mimetype || "video/mp4",
                                        fileName: dl.fileName || `🎥 ${title} - ${ep.title}.mp4`,
                                        jpegThumbnail: thumb,
                                        caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${ep.title || ep.episode}\n*╰────────────────────╯*\n\n${getFooter()}`
                                    }, targetJid === from ? { quoted: msg2 } : undefined);
                                    successCount++;
                                } else { failCount++; }
                            } catch (e) { console.error(e); failCount++; }
                            await delay(15000);
                        }
                        return conn.sendMessage(from, {
                            text: `*📊 SINHALASUB BULK SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Series\` : *${title}*\n*┃* 📂 \`Season\` : ${selectedS.title || selectedS.number}\n*┃* 🎯 \`Target\` : ${targetJid}\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${eps.length}*\n*╰────────────────────╯*\n\n${getFooter()}`
                        }, { quoted: msg2 });
                    }

                    const num = parseInt(replyText2);
                    const ep = eps[num - 1];
                    if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number. Reply with number, 'all', or 'done'." }, { quoted: msg2 });

                    conn.ev.off("messages.upsert", epListener);
                    conn.ev.off("messages.upsert", seasonListener);

                    try {
                        await conn.sendMessage(from, { react: { text: "⬇", key: msg2.key } });
                        const dl = await fetchSinhalaSubEpisodeDownload(ep.link);
                        if (!dl) {
                            await conn.sendMessage(from, { react: { text: "❌", key: msg2.key } });
                            return conn.sendMessage(from, { text: "❌ Failed to resolve episode download link." }, { quoted: msg2 });
                        }
                        const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                        await conn.sendMessage(from, {
                            document: { url: dl.url },
                            mimetype: dl.mimetype || "video/mp4",
                            fileName: dl.fileName || `🎥 ${title} - ${ep.title}.mp4`,
                            jpegThumbnail: thumb,
                            caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${ep.title || ep.episode}\n*╰────────────────────╯*\n\n${getFooter()}`
                        }, { quoted: msg2 });
                        await conn.sendMessage(from, { react: { text: "✔", key: msg2.key } });
                    } catch (e) {
                        console.error(e);
                        conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg2 });
                    }
                };
                conn.ev.on("messages.upsert", epListener);
            };
            conn.ev.on("messages.upsert", seasonListener);
            return;
        }

        const title = data.title || data.clean_title || item.title || "Unknown";
        const poster = data.poster || data.image || item.image || null;
        const year = data.year || item.year || "N/A";
        const genres = toText(data.genres || item.genres);
        const rating = data.rating || data.imdb?.rating || "N/A";
        const runtime = data.runtime || "N/A";
        const country = data.country || "N/A";
        const language = data.language || "N/A";
        const description = data.description || data.synopsis || "";

        const allDownloads = extractSinhalaSubMovieDownloads(data);
        if (!allDownloads.length) {
            return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });
        }

        let info = `*SANDES 〽D SINHALASUB MOVIE*\n\n`;
        info += `*╭──【 MOVIE DETAILS 】*\n`;
        info += `*│* 🎬 \`Name\` : *${title}*\n`;
        info += `*│* ⭐ \`Rating\` : ${rating}\n`;
        info += `*│* 📅 \`Year\` : ${year}\n`;
        info += `*│* ⏱ \`Runtime\` : ${runtime}\n`;
        info += `*│* 🎭 \`Genres\` : ${genres}\n`;
        info += `*│* 🌍 \`Country\` : ${country}\n`;
        info += `*│* 🗣 \`Language\` : ${language}\n`;
        info += `*│* 📁 \`Downloads\` : ${allDownloads.length}\n`;
        info += `*╰─────────────●➤*\n\n`;
        info += `🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n`;
        allDownloads.forEach((d, i) => {
            info += `*0${i + 1} ❯❯ ${d.quality} — ${d.size} (${d.server})*\n`;
        });
        info += `*0${allDownloads.length + 1} ❯❯ SEE FULL DETAILS CARD*\n`;
        info += `\n${getFooter()}`;

        const dlMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [
                ["⭐ `Rating`", rating],
                ["📅 `Year`", year],
                ["⏱ `Runtime`", runtime],
                ["🎭 `Genres`", genres],
                ["🌍 `Country`", country],
                ["🗣 `Language`", language],
            ],
            description,
        };

        const getFile = async (n) => {
            const chosen = allDownloads[n - 1];
            if (!chosen) return null;

            let url = chosen.direct_url || chosen.link;
            if (!url || !isValidUrl(url)) return null;

            if (url.includes("drive.google.com") || url.includes("drive.usercontent.google.com")) {
                const r = await resolveGdriveOmni(url);
                if (r) url = r.url;
            } else if (url.includes("mediafire.com")) {
                const r = await resolveMediafireOmni(url);
                if (r) url = r.url;
            } else if (url.includes("t.me")) {
                try { url = await resolvePupilUrl(url); } catch (e) { return null; }
            }

            const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
            const { ext, mimetype } = fileTypeFromUrl(url);
            return {
                url, mimetype,
                fileName: `🎥 ${title} - ${chosen.quality}.${ext}`,
                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`QUALITY\` : ${chosen.quality}\n*│* 🗄 \`SERVER\` : ${chosen.server}\n*│* 📊 \`SIZE\` : ${chosen.size}\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb,
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            if (replyText.toLowerCase() === "done") {
                conn.ev.off("messages.upsert", dlListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            const done = await handleReply(conn, from, msg, replyText, {
                title,
                detailsNum: allDownloads.length + 1,
                card,
                getFile,
            });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);

    } catch (error) {
        console.error("handleSinhalsubSelection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

function extractSinhalaSubMovieDownloads(data) {
    const out = [];
    const arr = Array.isArray(data.downloads) ? data.downloads : [];
    const seen = new Set();
    for (const d of arr) {
        const url = d.direct_url || d.link || d.open_url || "";
        if (!url || !isValidUrl(url)) continue;
        const key = `${d.quality}-${d.server}-${url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
            quality: d.quality || d.quality_label || "HD",
            size: d.size || "N/A",
            server: d.server || "Direct",
            host: d.host || "",
            link: d.link || d.open_url || url,
            direct_url: d.direct_url || null,
            direct: !!d.direct,
        });
    }
    return out;
}

async function fetchSinhalaSubEpisodeDownload(episodeUrl) {
    try {
        if (!episodeUrl) return null;
        const api = `${SS_API_BASE}/episode?url=${encodeURIComponent(episodeUrl)}`;
        const res = await axios.get(api, { headers: LK_HEADERS, timeout: 60000 });
        const data = res?.data?.result?.data || res?.data?.data;
        if (!data) return null;

        const arr = Array.isArray(data.downloads) ? data.downloads : [];
        let chosen = arr.find(d => d.direct_url && isValidUrl(d.direct_url))
            || arr.find(d => d.link && isValidUrl(d.link))
            || arr[0];
        if (!chosen) return null;

        let url = chosen.direct_url || chosen.link;
        if (!url || !isValidUrl(url)) return null;

        if (url.includes("drive.google.com") || url.includes("drive.usercontent.google.com")) {
            const r = await resolveGdriveOmni(url);
            if (r) url = r.url;
        } else if (url.includes("mediafire.com")) {
            const r = await resolveMediafireOmni(url);
            if (r) url = r.url;
        }

        const { ext, mimetype } = fileTypeFromUrl(url);
        return {
            url, mimetype,
            fileName: `🎥 ${data.title || "Episode"}.${ext}`,
            quality: chosen.quality || "HD",
            size: chosen.size || "N/A",
        };
    } catch (e) { console.error("fetchSinhalaSubEpisodeDownload error:", e.message); return null; }
}


async function handleCinesubzSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.link || item.url || item.page || item.pageUrl;
        if (!pageUrl) {
            return conn.sendMessage(from, { text: "❌ Movie page URL එක search result එකේ හමු නොවුණා." }, { quoted: quotedMsg });
        }

        const movieApi = `${CS_API_BASE}/movie?url=${encodeURIComponent(pageUrl)}`;
        const res = await axios.get(movieApi, { headers: LK_HEADERS, timeout: 60000 });

        const movie = res?.data?.result?.data;
        if (!movie) {
            return conn.sendMessage(from, { text: "❌ No movie data received from CineSubz." }, { quoted: quotedMsg });
        }

        const dlLinks = Array.isArray(movie.downloads) ? movie.downloads : [];
        if (dlLinks.length === 0) {
            return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });
        }

        const title = movie.clean_title || movie.title || "Unknown";
        const poster = movie.poster || null;
        const year = movie.year || "N/A";
        const rating = movie.imdb?.rating || movie.rating || "N/A";
        const runtime = movie.runtime || "N/A";
        const genres = toText(movie.genres);
        const country = movie.country || "N/A";
        const language = movie.language_tag || "N/A";
        const description = movie.description || "";

        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n\n*╭──【 MOVIE DETAILS 】*\n`;
        info += `*│* 🎬 \`Name\` : *${title}*\n`;
        info += `*│* ⭐ \`IMDb\` : ${rating}\n`;
        info += `*│* 📅 \`Year\` : ${year}\n`;
        info += `*│* ⏱ \`Runtime\` : ${runtime}\n`;
        info += `*│* 🎭 \`Genres\` : ${genres}\n`;
        info += `*│* 🌍 \`Country\` : ${country}\n`;
        info += `*│* 🗣 \`Language\` : ${language}\n`;
        info += `*│* 📁 \`Downloads\` : ${dlLinks.length}\n`;
        info += `*╰─────────────●➤*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n\n`;

        dlLinks.forEach((d, i) => {
            info += `*0${i + 1} ❯❯ ${d.quality_label || d.quality || "HD"} — ${d.size || "N/A"} (${d.server || "Direct"})*\n`;
        });
        info += `*0${dlLinks.length + 1} ❯❯ SEE FULL DETAILS CARD*\n`;
        info += `\n${getFooter()}`;

        const dlMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster,
            title,
            rows: [
                ["⭐ `IMDb`", rating],
                ["📅 `Year`", year],
                ["⏱ `Runtime`", runtime],
                ["🎭 `Genres`", genres],
                ["🌍 `Country`", country],
                ["🗣 `Language`", language],
            ],
            description,
        };

        const getFile = async (n) => {
            const startIdx = n - 1;
            const order = [startIdx, ...dlLinks.map((_, i) => i).filter(i => i !== startIdx)];
            for (const idx of order) {
                const chosen = dlLinks[idx];
                if (!chosen) continue;
                const pageUrl2 = chosen.link || chosen.open_url || chosen.url || null;
                if (!pageUrl2) continue;

                const dl = await fetchCinesubzDownloadNew(pageUrl2);
                const link = pickCinesubzLink(dl);
                if (!link?.url) continue;

                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                const quality = chosen.quality_label || chosen.quality || "HD";
                const { ext, mimetype } = fileTypeFromUrl(link.url);

                return {
                    url: link.url,
                    mimetype,
                    fileName: `🎥 ${title} - ${quality}.${ext}`,
                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`QUALITY\` : ${quality}\n*│* 📊 \`SIZE\` : ${chosen.size || "N/A"}\n*│* 🗄 \`SERVER\` : ${link.type || chosen.server || "Direct"}\n*╰────────────────────╯*\n\n${getFooter()}`,
                    thumb,
                };
            }
            return null;
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;

            if (replyText.toLowerCase() === "done") {
                conn.ev.off("messages.upsert", dlListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }

            const done = await handleReply(conn, from, msg, replyText, {
                title,
                detailsNum: dlLinks.length + 1,
                card,
                getFile,
            });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);

    } catch (error) {
        console.error("handleCinesubzSelection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}
async function handleFilms360Selection(conn, from, quotedMsg, item, source) {
    try {
        const infoApi = `${DARK_SHAN_BASE}/movie/films360-info?id=${item.id}&type=${item.type || "movie"}&apikey=${DARK_SHAN_KEY}`;
        const res2 = await axios.get(infoApi);
        const movie = res2.data.data;
        if (!movie) return conn.sendMessage(from, { text: "❌ Failed to fetch details." }, { quoted: quotedMsg });

        const title = movie.titleLong || movie.title;
        const card = {
            image: movie.image, title,
            rows: [
                ["⭐ `Rating`", movie.rating],
                ["📅 `Release`", movie.releaseDate],
                ["⏱ `Runtime`", movie.runtime ? `${movie.runtime} min` : "N/A"],
                ["🎭 `Genres`", toText(movie.genres)],
                ["🌍 `Country`", toText(movie.productionCountries)],
                ["🗣 `Languages`", toText(movie.spokenLanguages)],
            ],
            description: movie.synopsis,
        };

        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n*╭───「 INFORMATION 」*\n`;
        info += `*│* 🎬 \`Name\` : *${title}*\n`;
        info += `*│* ⭐ \`Rating\` : ${toText(movie.rating)}\n`;
        info += `*│* 📅 \`Release\` : ${toText(movie.releaseDate)}\n`;
        info += `*│* ⏱ \`Runtime\` : ${toText(movie.runtime)} min\n`;
        info += `*│* 🎭 \`Genres\` : ${toText(movie.genres)}\n`;
        info += `*│* 🌍 \`Country\` : ${toText(movie.productionCountries)}\n`;
        info += `*╰─────────────●➤*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n`;
        info += `01 ❯❯ DOWNLOAD MOVIE (720P)\n02 ❯❯ SEE FULL DETAILS CARD\n\n${getFooter()}`;

        const infoMsg = await conn.sendMessage(from, { image: { url: movie.image }, caption: info }, { quoted: quotedMsg });

        const getFile = async (n) => {
            if (n !== 1) return null;
            return {
                url: movie.download,
                fileName: `🎥 ${movie.title}.mp4`,
                caption: `*╭────────────────────╮*\n*┃* 🧚‍♂️ \`TITLE\` : *${movie.title}*\n*┃* 🎥 \`QUALITY\` : *720p*\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb: await getResizedThumb(movie.image),
            };
        };

        const optionListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== infoMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: 2, card, getFile });
            if (done) conn.ev.off("messages.upsert", optionListener);
        };
        conn.ev.on("messages.upsert", optionListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}


async function handleFilms360TvSelection(conn, from, quotedMsg, item) {
    try {
        const infoApi = `${DARK_SHAN_BASE}/movie/films360-info?id=${item.id}&type=tv&apikey=${DARK_SHAN_KEY}`;
        const res2 = await axios.get(infoApi);
        const tv = res2.data.data;
        if (!tv || !tv.seasons) return conn.sendMessage(from, { text: "❌ Failed to fetch TV series details." }, { quoted: quotedMsg });

        let seasonList = "";
        tv.seasons.forEach((s, i) => { seasonList += `*${i + 1} ❯❯ ${s.name} (Episodes: ${s.numberOfEpisodes})*\n`; });

        let info = `*SANDES 〽D TV SERIES DOWNLOADER*\n\n*╭──【 SERIES DETAILS 】*\n`;
        info += `*┃* 🎬 \`Name\` : *${tv.titleLong}*\n*┃* ⭐ \`Rating\` : *${tv.rating}*\n*┃* ✨ \`M.P.A-Rating\` : *${tv.mpaRating}*\n*┃* 📅 \`Year\` : *${tv.year}*\n*┃* 🎭 \`Genres\` : *${toText(tv.genres)}*\n*┃* 💲 \`Votes\` : *${tv.voteCount}*\n*┃* 🌐 \`Language\` : *${toText(tv.spokenLanguages)}*\n*┃* 🐱‍👤 \`Countries\` : *${toText(tv.productionCountries)}*\n*╰─────────────●➤*\n\n🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n${seasonList}\n\n${getFooter()}`;

        const seasonMsg = await conn.sendMessage(from, { image: { url: tv.image }, caption: info }, { quoted: quotedMsg });

        const seasonListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (replyText.toLowerCase() === "done") {
                conn.ev.off("messages.upsert", seasonListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            if (repliedId === seasonMsg.key.id) {
                if (replyText.toLowerCase().startsWith("all ")) {
                    const parts = replyText.split(" ");
                    const sNum = parseInt(parts[1]);
                    const targetJid = parts[2] ? parts[2].trim() : from;
                    const selectedS = tv.seasons[sNum - 1];
                    if (!selectedS || !selectedS.episodes || selectedS.episodes.length === 0) {
                        return conn.sendMessage(from, { text: "❌ Invalid season number for bulk download." }, { quoted: msg });
                    }
                    await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${selectedS.name}* (${selectedS.episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });

                    const thumbBuffer = await getResizedThumb(tv.image);
                    let successCount = 0, failCount = 0;
                    for (let i = 0; i < selectedS.episodes.length; i++) {
                        const ep = selectedS.episodes[i];
                        try {
                            await conn.sendMessage(targetJid, {
                                document: { url: ep.download }, mimetype: "video/mp4",
                                fileName: `🎥 ${tv.title} - ${selectedS.name} - Ep${ep.no}.mp4`, jpegThumbnail: thumbBuffer,
                                caption: `*╭────────────────────╮*\n*┃* 🧚‍♂️ \`TITLE\` : *${tv.title}*\n*┃* 📂 \`SEASON\` : *${selectedS.name}*\n*┃* 🎥 \`EPISODE\` : *${ep.no}*\n*╰────────────────────╯*\n\n${getFooter()}`
                            }, { quoted: msg });
                            successCount++;
                            await delay(15000);
                        } catch (err) { console.error(`Failed ep ${ep.no}:`, err.message); failCount++; }
                    }
                    const summaryText = `*📊 BULK DOWNLOAD SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Series\` : *${tv.titleLong}*\n*┃* 📂 \`Season\` : *${selectedS.name}*\n*┃* 🎯 \`Target JID\` : *${targetJid}*\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${selectedS.episodes.length}*\n*╰────────────────────╯*\n\n${getFooter()}`;
                    await conn.sendMessage(targetJid, { text: summaryText }, { quoted: msg });
                    conn.ev.off("messages.upsert", seasonListener);
                    return;
                }

                const sNum = parseInt(replyText);
                const selectedS = tv.seasons[sNum - 1];
                if (!selectedS) return conn.sendMessage(from, { text: "❌ Invalid season number. To download a full season, reply like: *all 1* or *all 1 jid*" }, { quoted: msg });

                let epList = "";
                selectedS.episodes.forEach((ep, i) => { epList += `*${i + 1} ❯❯ Episode ${ep.no}*\n`; });
                const epMsg = await conn.sendMessage(from, { text: `*SANDES 〽D TV DOWNLOADER*\n\n*╭──【 ${selectedS.name.toUpperCase()} 】──────╮*\n*┃* 📂 \`Total Episodes\` : *${selectedS.numberOfEpisodes}*\n*╰───────────────╯*\n\n🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n${epList}\n\n${getFooter()}` }, { quoted: msg });

                const episodeListener = async (update2) => {
                    const msg2 = update2.messages?.[0];
                    if (!msg2?.message?.extendedTextMessage) return;
                    const replyText2 = msg2.message.extendedTextMessage.text.trim();
                    const repliedId2 = msg2.message.extendedTextMessage.contextInfo?.stanzaId;
                    if (repliedId2 === epMsg.key.id) {
                        const epNum = parseInt(replyText2);
                        const selectedEp = selectedS.episodes[epNum - 1];
                        if (!selectedEp) return conn.sendMessage(from, { text: "❌ Invalid episode number." }, { quoted: msg2 });
                        try {
                            await conn.sendMessage(from, { react: { text: "⬇️", key: msg2.key } });
                            const thumbBuffer = await getResizedThumb(tv.image);
                            await conn.sendMessage(from, {
                                document: { url: selectedEp.download }, mimetype: "video/mp4",
                                fileName: `🎥 ${tv.title} Ep${selectedEp.no}.mp4`, jpegThumbnail: thumbBuffer,
                                caption: `*╭────────────────────╮*\n*┃* 🧚‍♂️ \`TITLE\` : *${tv.title}*\n*┃* 🎥 \`EPISODE\` : *${selectedEp.no}*\n*┃* 🍟 \`BY\` : *FILMS-360*\n*╰────────────────────╯*\n\n${getFooter()}`
                            }, { quoted: msg2 });
                            await conn.sendMessage(from, { react: { text: "✔", key: msg2.key } }, { quoted: msg2 });
                            conn.ev.off("messages.upsert", episodeListener);
                            conn.ev.off("messages.upsert", seasonListener);
                        } catch (e) {
                            console.error(e);
                            conn.sendMessage(from, { text: "*Failed to download!*" }, { quoted: msg2 });
                        }
                    }
                };
                conn.ev.on("messages.upsert", episodeListener);
            }
        };
        conn.ev.on("messages.upsert", seasonListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

async function handleMovieboxSelection(conn, from, quotedMsg, item) {
    try {
        const infoApi = `${DARK_SHAN_BASE}/movie/moviebox-info?id=${item.id}&apikey=${DARK_SHAN_KEY}`;
        const res2 = await axios.get(infoApi);
        const movie = res2.data.data;
        if (!movie) return conn.sendMessage(from, { text: "❌ Failed to fetch movie details." }, { quoted: quotedMsg });

        const downloads = Array.isArray(movie.download) ? movie.download : [];
        const detailsNum = downloads.length + 1;
        const poster = movie.image;

        const card = {
            image: poster, title: movie.title,
            rows: [
                ["⭐ `Rating`", movie.rating],
                ["📅 `Release`", movie.date || movie.year],
                ["⏱ `Runtime`", movie.duration],
                ["🎭 `Genres`", movie.genre],
                ["🌍 `Country`", movie.country],
                ["🗣 `Languages`", movie.language],
            ],
            description: movie.description,
        };

        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n*╭───「  INFORMATION 」──────*\n`;
        info += `*│* 🎬 \`Name\` : *${movie.title}*\n*│* ⭐ \`Rating\` : ${toText(movie.rating)}\n*│* 📅 \`Release\` : ${toText(movie.date || movie.year)}\n*│* ⏱ \`Duration\` : ${toText(movie.duration)}\n*│* 🎭 \`Genres\` : ${toText(movie.genre)}\n*│* 🌍 \`Country\` : ${toText(movie.country)}\n*╰───────────────*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n`;

        if (downloads.length > 0) {
            downloads.forEach((dl, i) => { info += `*${i + 1} ❯❯ ${dl.quality} — ${dl.size}*\n`; });
            info += `*${detailsNum} ❯❯ SEE FULL DETAILS CARD*\n`;
        } else { info += "❌ No download links available.\n"; }
        info += `\n${getFooter()}`;

        const infoMsg = isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const getFile = async (n) => {
            const chosen = downloads[n - 1];
            if (!chosen) return null;
            return {
                url: chosen.link,
                fileName: `🎥 ${movie.title} - ${chosen.quality}.mp4`,
                caption: `*╭────────────────────╮*\n*┃* 🧚‍♂️ \`TITLE\` : *${movie.title}*\n*┃* 🎥 \`QUALITY\` : *${chosen.quality}*\n*┃* 🍟 \`SIZE\` : *${chosen.size}*\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb: await getResizedThumb(poster),
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== infoMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title: movie.title, detailsNum, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// BAISCOPE SELECTION
// ═══════════════════════════════════════════════════
async function handleBaiscopeSelection(conn, from, quotedMsg, item) {
    try {
        const movieApi = `https://apis.sadas.dev/api/v1/movie/baiscopes/infodl?q=${encodeURIComponent(item.link)}&apiKey=sandesmd2026210`;
        const movieRes = await axios.get(movieApi);
        const movieResult = movieRes.data;
        if (!movieResult.status || !movieResult.data) return conn.sendMessage(from, { text: "❌ Failed to fetch movie details." }, { quoted: quotedMsg });

        const movie = movieResult.data.movieInfo;
        const links = movieResult.data.downloadLinks;
        if (!links || links.length === 0) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        const validDownloads = links.filter(d => d.directLinkUrl || d.linkUrl);
        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n*╭───「 INFORMATION 」──────*\n`;
        info += `*│* 🎬 \`Name\` : *${movie.title}*\n*│* 🍿 \`Genres\` : *${toText(movie.genres, ', ')}*\n*│* ⭐ \`IMDb\` : ${movie.ratingValue || "N/A"}\n*│* 📅 \`Release\` : ${movie.releaseDate || "N/A"}\n*│* 🌍 \`Country\` : ${movie.country || "N/A"}\n*│* ⏱ \`Runtime\` : ${movie.runtime || "N/A"}\n*╰───────────────*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n`;

        validDownloads.forEach((d, i) => {
            let checkLink = d.directLinkUrl || d.linkUrl || "";
            let serverType = "Direct";
            if (checkLink.includes("t.me")) serverType = "Telegram";
            else if (checkLink.includes("pixeldrain.com")) serverType = "Pixeldrain";
            info += `*0${i + 1} ❯❯ ${d.quality} — ${d.size || "Unknown Size"} (${serverType})*\n`;
        });
        info += `*0${validDownloads.length + 1} ❯❯ SEE FULL DETAILS CARD*\n\n${getFooter()}`;

        const moviePoster = movie.posterUrl || "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png";
        const dlMsg = await conn.sendMessage(from, { image: { url: moviePoster }, caption: info }, { quoted: quotedMsg });

        const card = {
            image: moviePoster, title: movie.title,
            rows: [
                ["🍿 `Genres`", toText(movie.genres)],
                ["⭐ `IMDb`", movie.ratingValue],
                ["📅 `Release`", movie.releaseDate],
                ["🌍 `Country`", movie.country],
                ["⏱ `Runtime`", movie.runtime],
            ],
            description: movie.description || movie.story,
        };

        const getFile = async (n) => {
            const chosen = validDownloads[n - 1];
            if (!chosen) return null;
            let url = chosen.directLinkUrl || chosen.linkUrl;
            if (url.includes("pixeldrain.com/u/")) url = url.replace("pixeldrain.com/u/", "pixeldrain.com/api/file/");
            const { ext, mimetype } = fileTypeFromUrl(url);
            const cleanTitle = movie.title.split('|')[0].trim();
            return {
                url, mimetype,
                fileName: `🎥 ${cleanTitle} - ${chosen.quality}.${ext}`,
                caption: `*╭────────────────────╮*\n*┃* 🧚‍♂️ \`TITLE\` : *${cleanTitle}*\n*┃* 🎥 \`QUALITY\` : ${chosen.quality}\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb: await getResizedThumb(moviePoster),
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title: movie.title, detailsNum: validDownloads.length + 1, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// CINETV SELECTION
// ═══════════════════════════════════════════════════
async function handleCinetvSelection(conn, from, quotedMsg, item) {
    try {
        const infoApi = `${CS_API_BASE}/info?url=${encodeURIComponent(item.link)}`;
        const info = await axios.get(infoApi);
        const data = info.data.data || info.data.result;
        if (!data) return conn.sendMessage(from, { text: "❌ Failed to fetch series info." }, { quoted: quotedMsg });

        let seasonList = `*SANDES ヽD TV SERIES INFO*\n*╭───「 INFORMATION 」──────*\n*│* 📺 *${data.title}*\n*│* ⭐ ${data.rating}\n*│* 📅 ${data.year}\n*╰───────────────*\n\n🦋 \`REPLY THE NUMBER BELLOW TO SELECT\` 🔢\n\n🏷 *SEASONS*\n\n`;
        data.seasons.forEach((s, i) => { seasonList += `*${i + 1}  ❯❯ ${s.name}*\n`; });
        seasonList += `\n${getFooter()}`;

        const sent2 = await conn.sendMessage(from, { image: { url: data.image }, caption: seasonList }, { quoted: quotedMsg });

        const seasonListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId === sent2.key.id) {
                const sIndex = parseInt(replyText) - 1;
                const season = data.seasons[sIndex];
                if (!season) return;

                let epList = `🎞 *${season.name}*\n\n🦋 \`SELECT A EPISODE OF THIS SEASON TO DOWNLOAD\` 🔢\n\n`;
                season.episodes.forEach((e, i) => { epList += `*${i + 1} ❯❯ ${e.title}*\n`; });
                epList += `\n${getFooter()}`;

                const sent3 = await conn.sendMessage(from, { image: { url: data.image }, caption: epList }, { quoted: msg });

                const epListener = async (update2) => {
                    const msg2 = update2.messages?.[0];
                    if (!msg2?.message?.extendedTextMessage) return;
                    const replyText2 = msg2.message.extendedTextMessage.text.trim();
                    const repliedId2 = msg2.message.extendedTextMessage.contextInfo?.stanzaId;
                    if (repliedId2 === sent3.key.id) {
                        const eIndex = parseInt(replyText2) - 1;
                        const episode = season.episodes[eIndex];
                        if (!episode) return;
                        await conn.sendMessage(from, { react: { text: '🔗', key: msg2.key } });

                        const epApi = `${CS_API_BASE}/episode?url=${encodeURIComponent(episode.link)}`;
                        const ep = await axios.get(epApi);
                        const epData = ep.data.data || ep.data.result;

                        let dlList = `🎬 *${epData.title}*\n\n🦋 \`REPLY THE NUMBER BELLOW TO SELECT QUALITY\` 🔢\n\n`;
                        epData.download.forEach((d, i) => { dlList += `*0${i + 1} ❯❯ ${d.quality} (${d.size})*\n`; });
                        dlList += `\n${getFooter()}`;

                        const sent4 = await conn.sendMessage(from, { image: { url: epData.image }, caption: dlList }, { quoted: msg2 });

                        const dlListener = async (update3) => {
                            const msg3 = update3.messages?.[0];
                            if (!msg3?.message?.extendedTextMessage) return;
                            const replyText3 = msg3.message.extendedTextMessage.text.trim();
                            const repliedId3 = msg3.message.extendedTextMessage.contextInfo?.stanzaId;
                            if (repliedId3 === sent4.key.id) {
                                const dIndex = parseInt(replyText3) - 1;
                                const dl = epData.download[dIndex];
                                if (!dl) return;

                                const dlApi = `${MOCHI.cinesubzTvDl}?url=${encodeURIComponent(dl.link)}&api_key=${MOCHI_API_KEY}`;
                                const final = await axios.get(dlApi);
                                const downloadData = final?.data?.data?.download || final?.data?.result?.download || final?.data?.download;
                                if (!downloadData || !Array.isArray(downloadData)) return conn.sendMessage(from, { text: "❌ Download error" }, { quoted: msg3 });

                                const directLink = downloadData.find(d => d.name?.toLowerCase() === "unknown") || downloadData[0];
                                if (!directLink?.url) return conn.sendMessage(from, { text: "❌ Link not found" }, { quoted: msg3 });

                                await conn.sendMessage(from, { react: { text: '⬇', key: msg3.key } });
                                try {
                                    const thumb = await getResizedThumb(data.image);
                                    await conn.sendMessage(from, { react: { text: '⬆', key: msg3.key } });
                                    await conn.sendMessage(from, {
                                        document: { url: directLink.url }, mimetype: 'video/mp4',
                                        fileName: `🎥 ${epData.title}.mp4`, jpegThumbnail: thumb,
                                        caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${epData.title}*\n*│* 🎥 \`QUALITY\` : ${dl.quality}\n*╰────────────────────╯*\n\n${getFooter()}`
                                    }, { quoted: msg3 });
                                    await conn.sendMessage(from, { react: { text: '✔', key: msg3.key } });
                                    conn.ev.off("messages.upsert", dlListener);
                                    conn.ev.off("messages.upsert", epListener);
                                    conn.ev.off("messages.upsert", seasonListener);
                                } catch (e) { conn.sendMessage(from, { text: `❌ Download failed: ${e.message}` }, { quoted: msg3 }); }
                            }
                        };
                        conn.ev.on("messages.upsert", dlListener);
                    }
                };
                conn.ev.on("messages.upsert", epListener);
            }
        };
        conn.ev.on("messages.upsert", seasonListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// ANIMEHEAVEN SELECTION (සම්පූර්ණ)
// ═══════════════════════════════════════════════════
async function handleAnimeHeavenSelection(conn, from, quotedMsg, item) {
    try {
        const infoApi = `${DARK_SHAN_BASE}/anime/animeheaven-info?url=${encodeURIComponent(item.url)}&apikey=${DARK_SHAN_KEY}`;
        const infoRes = await axios.get(infoApi);
        const anime = infoRes.data.data;
        if (!anime || !anime.episodeList) return conn.sendMessage(from, { text: "❌ Failed to fetch anime details." }, { quoted: quotedMsg });

        let epList = "";
        anime.episodeList.forEach((ep) => { epList += `*${ep.episode} ❯❯ Episode ${ep.episode}* (${ep.timeAgo})\n`; });

        let caption = `*SANDES 〽D ANIME DOWNLOADER*\n*╭──【 ${anime.title} 】──────╮*\n`;
        caption += `*┃* 🇯🇵 Japanese : *${anime.titleJp || "N/A"}*\n*┃* 📅 Year : *${anime.year || "N/A"}*\n*┃* 📺 Total Episodes : *${anime.episodes || anime.episodeList.length}*\n*┃* 🎭 Genres : *${toText(anime.tags, ', ')}*\n*╰──────────────────╯*\n\n🦋 *REPLY EPISODE NUMBER* 🔢\n*(Or reply 'all [optional_jid]' e.g., 'all' or 'all 94712345678@s.whatsapp.net')*\n\n${epList}\n${getFooter()}`;

        const infoMsg = await conn.sendMessage(from, { image: { url: anime.image }, caption: caption }, { quoted: quotedMsg });

        const epListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (replyText.toLowerCase() === "done") {
                conn.ev.off("messages.upsert", epListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            if (repliedId === infoMsg.key.id) {
                if (replyText.toLowerCase().startsWith("all")) {
                    const parts = replyText.split(" ");
                    const targetJid = parts[1] ? parts[1].trim() : from;
                    const episodes = anime.episodeList;
                    if (!episodes || episodes.length === 0) return conn.sendMessage(from, { text: "❌ No episodes found." }, { quoted: msg });

                    await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${anime.title}* (${episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });

                    const thumbBuffer = await getResizedThumb(anime.image);
                    let successCount = 0, failCount = 0;
                    for (let i = 0; i < episodes.length; i++) {
                        const selectedEp = episodes[i];
                        try {
                            const dlApi = `${DARK_SHAN_BASE}/anime/animeheaven-download?key=${selectedEp.key}&apikey=${DARK_SHAN_KEY}`;
                            const dlRes = await axios.get(dlApi);
                            const dlData = dlRes.data.data;
                            if (dlData && dlData.download) {
                                await conn.sendMessage(targetJid, {
                                    document: { url: dlData.download }, mimetype: 'video/mp4',
                                    fileName: `🎥 ${anime.title} - Episode ${dlData.episodeNo}.mp4`, jpegThumbnail: thumbBuffer,
                                    caption: `*╭──────────────────╮*\n*│* ⛩ Title : *${anime.title}*\n*│* 🍒 Episode : *${dlData.episodeNo}*\n*│* 🦋 SANDES-MD ANIME ZONE\n*╰──────────────────╯*\n\n${getFooter()}`
                                }, { quoted: msg });
                                successCount++;
                            } else { failCount++; }
                            await delay(15000);
                        } catch (err) { console.error(`Failed ep ${selectedEp.episode}:`, err.message); failCount++; }
                    }
                    const summaryText = `*📊 ANIME BULK DOWNLOAD SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Anime\` : *${anime.title}*\n*┃* 🎯 \`Target JID\` : *${targetJid}*\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${episodes.length}*\n*╰────────────────────╯*\n\n${getFooter()}`;
                    await conn.sendMessage(targetJid, { text: summaryText }, { quoted: msg });
                    conn.ev.off("messages.upsert", epListener);
                    return;
                }

                const epNum = parseInt(replyText);
                const selectedEp = anime.episodeList.find(e => e.episode === epNum);
                if (!selectedEp) return conn.sendMessage(from, { text: "❌ Invalid episode number. To download all, reply with: *all* or *all jid*" }, { quoted: msg });

                try {
                    await conn.sendMessage(from, { react: { text: "⬇️", key: msg.key } });
                    const dlApi = `${DARK_SHAN_BASE}/anime/animeheaven-download?key=${selectedEp.key}&apikey=${DARK_SHAN_KEY}`;
                    const dlRes = await axios.get(dlApi);
                    const dlData = dlRes.data.data;
                    if (!dlData || !dlData.download) return conn.sendMessage(from, { text: "❌ Download link not found." }, { quoted: msg });
                    const thumb = await getResizedThumb(anime.image);
                    await conn.sendMessage(from, {
                        document: { url: dlData.download }, mimetype: 'video/mp4',
                        fileName: `🎥 ${anime.title} - Episode ${dlData.episodeNo}.mp4`, jpegThumbnail: thumb,
                        caption: `*╭──────────────────╮*\n*│* ⛩ Title : *${anime.title}*\n*│* 🍒 Episode : *${dlData.episodeNo}*\n*│* 🦋 SANDES-MD ANIME ZONE\n*╰──────────────────╯*\n\n${getFooter()}`
                    }, { quoted: msg });
                    await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
                    conn.ev.off("messages.upsert", epListener);
                } catch (e) { console.log(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
            }
        };
        conn.ev.on("messages.upsert", epListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// VIKI SELECTION
// ═══════════════════════════════════════════════════
async function handleVikiSelection(conn, from, quotedMsg, item) {
    try {
        const API_KEY = DARK_SHAN_KEY;
        const EMAIL = 'sandesisuranda2009@gmail.com';
        const PASSWORD = 'Bk#MJ8vA.S8fVzN';
        const infoApi = `${DARK_SHAN_BASE}/movie/viki-info?url=${encodeURIComponent(item.url)}&apikey=${API_KEY}`;
        const infoRes = await axios.get(infoApi);
        const tv = infoRes.data.data;

        let epList = "";
        tv.episodeList.forEach((ep, i) => { epList += `*${i + 1} ❯❯ Episode ${ep.episode}*\n`; });

        let caption = `*SANDES 〽D VIKI DOWNLOADER*\n*╭──【 SERIES DETAILS 】──────╮*\n`;
        caption += `*┃* 🎬 Title : *${tv.title}*\n*┃* 🌍 Country : *${tv.origin.country.toUpperCase()}*\n*┃* 📺 Episodes : *${tv.episode_count}*\n*┃* ⭐ Rating : *${tv.review_stats.average_rating}*\n*┃* 🗳 Votes : *${tv.review_stats.count}*\n*┃* 🔞 Rated : *${tv.rating}*\n*┃* 🎭 Type : *${tv.type}*\n*╰──────────────────╯*\n\n🦋 *REPLY EPISODE NUMBER* 🔢\n\n${epList}\n${getFooter()}`;

        const infoMsg = await conn.sendMessage(from, { image: { url: tv.poster }, caption: caption }, { quoted: quotedMsg });

        const epListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId === infoMsg.key.id) {
                const epNum = parseInt(replyText);
                const selectedEp = tv.episodeList[epNum - 1];
                if (!selectedEp) return;
                try {
                    await conn.sendMessage(from, { react: { text: "⬇️", key: msg.key } });
                    const dlApi = `${DARK_SHAN_BASE}/movie/viki-download?url=${encodeURIComponent(selectedEp.url)}&email=${encodeURIComponent(EMAIL)}&password=${encodeURIComponent(PASSWORD)}&apikey=${API_KEY}`;
                    const dlRes = await axios.get(dlApi);
                    const dl = dlRes.data.data;
                    const video = dl.download.video.find(v => v.drm === false) || dl.download.video[0];
                    const audio = dl.download.audio.find(a => a.drm === false) || dl.download.audio[0];
                    if (!video || !audio) return conn.sendMessage(from, { text: "❌ Download links not found" }, { quoted: msg });

                    const thumb = await getResizedThumb(dl.poster);
                    await conn.sendMessage(from, {
                        video: { url: video.url }, mimetype: 'video/mp4',
                        fileName: `${dl.container.title} EP ${dl.episodeNo}.mp4`, jpegThumbnail: thumb,
                        caption: `*╭──────────────────╮*\n*│* 🎬 Title : *${dl.container.title}*\n*│* 📺 Episode : *${dl.episodeNo}*\n*│* 🌍 Audio : *${dl.audio_languages[0]}*\n*│* 🎞 Quality : *${video.quality}*\n*│* 🔥 DRM : *${video.drm ? 'TRUE' : 'FALSE'}*\n*│* 🦋 SANDES-MD MOVIE ZONE\n*╰──────────────────╯*\n\n${getFooter()}`
                    }, { quoted: msg });

                    if (dl.subtitles && dl.subtitles.en) {
                        await conn.sendMessage(from, {
                            document: { url: dl.subtitles.en }, mimetype: 'text/vtt',
                            fileName: `${dl.container.title} EP${dl.episodeNo} English Subtitle.vtt`,
                            caption: '📄 English Subtitle'
                        }, { quoted: msg });
                    }
                    await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
                    conn.ev.off("messages.upsert", epListener);
                } catch (e) { console.log(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
            }
        };
        conn.ev.on("messages.upsert", epListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// PUPILVIDEO SELECTION
// ═══════════════════════════════════════════════════
async function handlePupilVideoSelection(conn, from, quotedMsg, item) {
    try {
        const infoUrl = `https://api.chamindu.site/api/v1/cartoons/pupilvideo/infodl?q=${encodeURIComponent(item.link)}&api_key=chama_api_452f87a9c9bfa49ece604bd255ae2ba0`;
        const infoRes = await axios.get(infoUrl);
        const movie = infoRes.data?.data;
        if (!movie || !movie.downloads || movie.downloads.length === 0) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        const genresText = toText(movie.genres);
        const posterImage = movie.image || (movie.gallery && movie.gallery[0]);
        const downloads = movie.downloads;

        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n\n*╭───「 INFORMATION 」──────*\n*│* 🎬 \`Name\` : *${movie.title}*\n*│* 🍿 \`Story\` : *${movie.story || "N/A"}*\n*│* ⭐ \`IMDb\`: ${movie.imdb || "N/A"}\n*│* 🎬 \`Director\` : ${movie.director || "N/A"}\n*│* 🗣️ \`Language\` : ${movie.language || "N/A"}\n*│* 🎭 \`Genres\` : ${genresText}\n*╰───────────────*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n\n`;
        downloads.forEach((d, i) => { info += `*0${i + 1} ❯❯ ${d.name}*\n`; });
        info += `*0${downloads.length + 1} ❯❯ SEE FULL DETAILS CARD*\n\n${getFooter()}`;

        let dlMsg;
        if (isValidUrl(posterImage)) dlMsg = await conn.sendMessage(from, { image: { url: posterImage }, caption: info }, { quoted: quotedMsg });
        else dlMsg = await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: posterImage, title: movie.title,
            rows: [
                ["⭐ `IMDb`", movie.imdb], ["🎬 `Director`", movie.director],
                ["🗣️ `Language`", movie.language], ["🎭 `Genres`", genresText],
                ["🌍 `Country`", movie.country],
            ],
            description: movie.story,
        };

        const getFile = async (n) => {
            const chosen = downloads[n - 1];
            if (!chosen) return null;
            return {
                url: await resolvePupilUrl(chosen.link),
                fileName: `🎥 ${movie.title}.mp4`,
                caption: `*╭────────────────────╮*\n*┃* 🧚‍♂️ \`TITLE\` : *${movie.title}*\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb: await getResizedThumb(posterImage),
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title: movie.title, detailsNum: downloads.length + 1, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// CARTOONS.LK
// ═══════════════════════════════════════════════════
async function sendCartoonsLkEpisode(conn, targetJid, quotedMsg, title, ep, thumb) {
    const dl = ep.download_links[0];
    const label = ep.label || `Episode ${ep.number}`;
    await conn.sendMessage(targetJid, {
        document: { url: dl.download_url }, mimetype: "video/mp4",
        fileName: `🎥 ${title} - ${label}.mp4`, jpegThumbnail: thumb,
        caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${label}\n*│* 🎞 \`QUALITY\` : ${dl.label || ep.resolution || "720p"}\n*│* 🍟 \`SIZE\` : ${dl.file_size || ep.file_size || "N/A"}\n*╰────────────────────╯*\n\n${getFooter()}`
    }, quotedMsg ? { quoted: quotedMsg } : undefined);
}

async function handleCartoonsLkSelection(conn, from, quotedMsg, item) {
    try {
        const infoApi = `https://mr-thinuzz-api-build.vercel.app/api/cartoonslk/info?url=${encodeURIComponent(item.link)}&apiKey=${CARTOONSLK_KEY}`;
        const infoRes = await axios.get(infoApi, { timeout: 60000 });
        const show = infoRes?.data?.data;
        const episodes = (show?.episodes || []).filter(ep => ep?.download_links?.length > 0);
        if (!show || episodes.length === 0) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        const title = (show.title || item.title || "Unknown").split("|")[0].trim();
        const poster = show.thumbnail || show.images?.[0] || "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png";

        let info = `*SANDES 〽D CARTOON DOWNLOADER*\n*╭───「 INFORMATION 」──────*\n`;
        info += `*│* 🎬 \`Name\` : *${title}*\n*│* 📺 \`Type\` : ${show.type || "N/A"}\n*│* 📅 \`Date\` : ${item.date || show.date || "N/A"}\n*│* 🎞 \`Episodes\` : ${episodes.length}\n*╰───────────────*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n\n`;
        episodes.forEach((ep, i) => { info += `*${i + 1} ❯❯ ${ep.label || `Episode ${ep.number}`} — ${ep.file_size || "N/A"}*\n`; });
        info += `\n${getFooter()}`;

        const listMsg = await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg });

        const epListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== listMsg.key.id) return;
            if (replyText.toLowerCase() === "done") {
                conn.ev.off("messages.upsert", epListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            if (/^all(\s|$)/i.test(replyText)) {
                const parts = replyText.split(/\s+/);
                const targetJid = (parts[1] || from).trim();
                if (!targetJid.includes("@")) return conn.sendMessage(from, { text: "❌ Invalid JID format.\n\n*Example:*\nall 94712345678@s.whatsapp.net" }, { quoted: msg });
                conn.ev.off("messages.upsert", epListener);
                const sameChat = targetJid === from;
                const replyTarget = sameChat ? msg : undefined;
                await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${title}* (${episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });
                const thumb = await getResizedThumb(poster);
                let successCount = 0, failCount = 0;
                for (const ep of episodes) {
                    try { await sendCartoonsLkEpisode(conn, targetJid, replyTarget, title, ep, thumb); successCount++; }
                    catch (err) { console.error(`Failed ${ep.label}:`, err.message); failCount++; }
                    await delay(15000);
                }
                return conn.sendMessage(from, { text: `*📊 CARTOONS.LK BULK SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Show\` : *${title}*\n*┃* 🎯 \`Target\` : ${targetJid}\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${episodes.length}*\n*╰────────────────────╯*\n\n${getFooter()}` }, { quoted: msg });
            }
            const num = parseInt(replyText);
            const ep = episodes[num - 1];
            if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number." }, { quoted: msg });
            conn.ev.off("messages.upsert", epListener);
            try {
                await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
                const thumb = await getResizedThumb(poster);
                await sendCartoonsLkEpisode(conn, from, msg, title, ep, thumb);
                await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
            } catch (e) { console.error(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
        };
        conn.ev.on("messages.upsert", epListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// LANKASUBZ SELECTION
// ═══════════════════════════════════════════════════
async function handleLankasubSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.url || item.link;
        if (!pageUrl) return conn.sendMessage(from, { text: "❌ Movie page URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const infoApi = `${LK_API_BASE}/movie?url=${encodeURIComponent(pageUrl)}`;
        const res = await axios.get(infoApi, { headers: LK_HEADERS, timeout: 60000 });
        const movie = res?.data?.result?.data || res?.data?.data;
        if (!movie) return conn.sendMessage(from, { text: "❌ No movie data received." }, { quoted: quotedMsg });

        const allLinks = movie.download || movie.links || [];
        if (!Array.isArray(allLinks) || allLinks.length === 0) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        const directLinks = allLinks.filter(l => l.type === "direct" && l.direct_url);
        const linksToShow = directLinks.length > 0 ? directLinks : allLinks.filter(l => l.direct_url);
        if (linksToShow.length === 0) return conn.sendMessage(from, { text: "❌ No usable download links." }, { quoted: quotedMsg });

        const title = movie.title || "Unknown";
        const poster = movie.poster || null;
        const ratingVal = movie.rating?.value || movie.imdb?.score || "N/A";
        const genres = toText(movie.genres);

        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n\n*╭──【 MOVIE DETAILS 】──────╮*\n`;
        info += `*│* 🎬 Name : *${title}*\n*│* ⭐ IMDb: ${ratingVal}\n*│* 📅 Release: ${movie.release_date || movie.year || "N/A"}\n*│* 🌍 Country: ${movie.country || "N/A"}\n*│* ⏱ Runtime: ${movie.runtime || "N/A"}\n*│* 🎭 Genres: ${genres}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n\n`;
        linksToShow.forEach((d, i) => { info += `*0${i + 1} ❯❯ ${d.quality || "HD"} — ${d.size || "N/A"}*\n`; });
        info += `*0${linksToShow.length + 1} ❯❯ SEE FULL DETAILS CARD*\n\n${getFooter()}`;

        const dlMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [
                ["⭐ `IMDb`", ratingVal], ["📅 `Release`", movie.release_date || movie.year],
                ["🌍 `Country`", movie.country], ["⏱ `Runtime`", movie.runtime],
                ["🎭 `Genres`", genres],
            ],
            description: movie.description,
        };

        const getFile = async (n) => {
            const chosen = linksToShow[n - 1];
            if (!chosen) return null;
            const url = chosen.direct_url;
            if (!isValidUrl(url)) return null;
            const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
            const quality = chosen.quality || "HD";
            return {
                url,
                fileName: `🎥 ${title} - ${quality}.mp4`,
                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* \`QUALITY\` : 🎥 ${quality}\n*│* \`SIZE\` : 🍟 ${chosen.size || "N/A"}\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb,
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: linksToShow.length + 1, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// SINHALACARTOONS SELECTION
// ═══════════════════════════════════════════════════
async function handleSinhalaCartoonsSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.link || item.url;
        if (!pageUrl) return conn.sendMessage(from, { text: "❌ Cartoon page URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const isTvShow = item.type === "tvshow";
        const endpoint = isTvShow ? "episode" : "details";
        const infoApi = `https://apisites-72142d808811.herokuapp.com/movie/sinhalacartoons/${endpoint}?url=${encodeURIComponent(pageUrl)}`;
        const res = await axios.get(infoApi, { headers: LK_HEADERS, timeout: 60000 });
        const data = res?.data?.result?.data || res?.data?.data;
        if (!data) return conn.sendMessage(from, { text: "❌ No cartoon data received." }, { quoted: quotedMsg });

        if (isTvShow || (data.episodes && data.episodes.length > 0)) {
            const episodes = data.episodes || [];
            if (episodes.length === 0) return conn.sendMessage(from, { text: "❌ No episodes available." }, { quoted: quotedMsg });

            const title = data.title || "Unknown Series";
            const poster = data.poster || null;
            const rating = data.rating || "N/A";
            const year = data.year || "N/A";
            const totalEp = data.total_episodes || episodes.length;

            let info = `*SANDES 〽D SINHALA CARTOONS SERIES*\n\n*╭──【 SERIES DETAILS 】──────╮*\n*│* 🎬 Name : *${title}*\n*│* ⭐ Rating: ${rating}\n*│* 📅 Year: ${year}\n*│* 🎞 Episodes: ${totalEp}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n`;
            episodes.slice(0, 20).forEach((ep, i) => { info += `*${i + 1} ❯❯ ${ep.title}*\n`; });
            info += `\n${getFooter()}`;

            const listMsg = poster && isValidUrl(poster)
                ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
                : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

            const epListener = async (update) => {
                const msg = update.messages?.[0];
                if (!msg?.message?.extendedTextMessage) return;
                const replyText = msg.message.extendedTextMessage.text.trim();
                const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
                if (repliedId !== listMsg.key.id) return;
                if (replyText.toLowerCase() === "done") {
                    conn.ev.off("messages.upsert", epListener);
                    return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
                }
                if (/^all(\s|$)/i.test(replyText)) {
                    const parts = replyText.split(/\s+/);
                    const targetJid = (parts[1] || from).trim();
                    if (!targetJid.includes("@")) return conn.sendMessage(from, { text: "❌ Invalid JID format.\n\n*Example:*\nall 94712345678@s.whatsapp.net" }, { quoted: msg });
                    conn.ev.off("messages.upsert", epListener);
                    const sameChat = targetJid === from;
                    const replyTarget = sameChat ? msg : undefined;
                    await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${title}* (${episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });
                    const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                    let successCount = 0, failCount = 0;
                    for (const ep of episodes) {
                        try {
                            const directUrl = ep.direct_url;
                            const epTitle = ep.title || `Episode ${ep.episode}`;
                            if (directUrl) {
                                await conn.sendMessage(targetJid, {
                                    document: { url: directUrl }, mimetype: "video/mp4",
                                    fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                                }, replyTarget ? { quoted: replyTarget } : undefined);
                                successCount++;
                            } else { failCount++; }
                        } catch (err) { console.error(err.message); failCount++; }
                        await delay(15000);
                    }
                    return conn.sendMessage(from, { text: `*📊 SINHALACARTOONS BULK SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Show\` : *${title}*\n*┃* 🎯 \`Target\` : ${targetJid}\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${episodes.length}*\n*╰────────────────────╯*\n\n${getFooter()}` }, { quoted: msg });
                }
                const num = parseInt(replyText);
                const ep = episodes[num - 1];
                if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number. To download all, reply with: *all* or *all jid*" }, { quoted: msg });
                conn.ev.off("messages.upsert", epListener);
                try {
                    await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
                    const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                    const directUrl = ep.direct_url;
                    const epTitle = ep.title || `Episode ${ep.episode}`;
                    await conn.sendMessage(from, {
                        document: { url: directUrl }, mimetype: "video/mp4",
                        fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                        caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                    }, { quoted: msg });
                    await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
                } catch (e) { console.error(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
            };
            conn.ev.on("messages.upsert", epListener);
            return;
        }

        const title = data.title || "Unknown";
        const poster = data.poster || null;
        const rating = data.rating || "N/A";
        const year = data.year || "N/A";
        const director = data.director || "N/A";
        const quality = data.quality || "HD";
        const directUrl = data.direct_url;
        const telegramUrl = data.telegram_url;

        let info = `*SANDES 〽D SINHALA CARTOONS*\n\n*╭──【 CARTOON DETAILS 】──────╮*\n*│* 🎬 Name : *${title}*\n*│* ⭐ Rating: ${rating}\n*│* 📅 Year: ${year}\n*│* 🎥 Director: ${director}\n*│* 🎞 Quality: ${quality}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n\n*01 ❯❯ Download Direct Video (${quality})*\n*03 ❯❯ See Full Details Card*\n\n${getFooter()}`;

        const dlMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [
                ["⭐ `Rating`", rating], ["📅 `Year`", year],
                ["🎥 `Director`", director], ["🎞 `Quality`", quality],
            ],
            description: data.description,
        };

        const getFile = async (n) => {
            if (n === 1) {
                if (!directUrl || !isValidUrl(directUrl)) return null;
                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                return {
                    url: directUrl, fileName: `🎥 ${title}.mp4`,
                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎞 \`QUALITY\` : ${quality}\n*╰────────────────────╯*\n\n${getFooter()}`,
                    thumb,
                };
            }
            return null;
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            const num = parseInt(replyText);
            if (isNaN(num)) return;
            if (num === 0) {
                conn.ev.off("messages.upsert", dlListener);
                return conn.sendMessage(from, { text: `📤 *Telegram Link for ${title}*:\n\n${telegramUrl || "N/A"}\n\n${getFooter()}` }, { quoted: msg });
            }
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: 3, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// FZMOVIE SELECTION
// ═══════════════════════════════════════════════════
async function handleFzMovieSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.url || item.link;
        if (!pageUrl) return conn.sendMessage(from, { text: "❌ Page URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const isTvShow = item.type === "tvshow";
        const endpoint = isTvShow ? "tvshow" : "movie";
        const infoApi = `https://apisites-72142d808811.herokuapp.com/movie/fzmovie/${endpoint}?url=${encodeURIComponent(pageUrl)}`;
        const res = await axios.get(infoApi, { headers: LK_HEADERS, timeout: 60000 });
        const data = res?.data?.result?.data || res?.data?.data;
        if (!data) return conn.sendMessage(from, { text: "❌ No data received." }, { quoted: quotedMsg });

        const title = data.title || "Unknown";
        const poster = data.poster || null;
        const year = data.year || "N/A";
        const genres = toText(data.genres);

        if (isTvShow || (data.episodes && data.episodes.length > 0)) {
            const episodes = data.episodes || [];
            if (episodes.length === 0) return conn.sendMessage(from, { text: "❌ No episodes available." }, { quoted: quotedMsg });

            let info = `*SANDES 〽D FZMOVIES SERIES*\n\n*╭──【 SERIES DETAILS 】──────╮*\n*│* 🎬 Name : *${title}*\n*│* 📅 Year: ${year}\n*│* 🎭 Genres: ${genres}\n*│* 🎞 Episodes: ${data.total_episodes || episodes.length}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n`;
            episodes.slice(0, 20).forEach((ep, i) => { info += `*${i + 1} ❯❯ ${ep.label || `Episode ${ep.episode}`}*\n`; });
            info += `\n${getFooter()}`;

            const listMsg = poster && isValidUrl(poster)
                ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
                : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

            const epListener = async (update) => {
                const msg = update.messages?.[0];
                if (!msg?.message?.extendedTextMessage) return;
                const replyText = msg.message.extendedTextMessage.text.trim();
                const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
                if (repliedId !== listMsg.key.id) return;
                if (replyText.toLowerCase() === "done") {
                    conn.ev.off("messages.upsert", epListener);
                    return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
                }
                const num = parseInt(replyText);
                const ep = episodes[num - 1];
                if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number." }, { quoted: msg });
                conn.ev.off("messages.upsert", epListener);
                try {
                    await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
                    const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                    const directUrl = ep.target || ep.link;
                    await conn.sendMessage(from, {
                        document: { url: directUrl }, mimetype: "video/mp4",
                        fileName: `🎥 ${title} - ${ep.label || `Ep${ep.episode}`}.mp4`, jpegThumbnail: thumb,
                        caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${ep.label || `Ep${ep.episode}`}\n*╰────────────────────╯*\n\n${getFooter()}`
                    }, { quoted: msg });
                    await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
                } catch (e) { console.error(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
            };
            conn.ev.on("messages.upsert", epListener);
            return;
        }

        const downloads = data.download || [];
        if (downloads.length === 0) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        let info = `*SANDES 〽D MOVIE DOWNLOADER*\n\n*╭──【 MOVIE DETAILS 】──────╮*\n*│* 🎬 Name : *${title}*\n*│* 📅 Year: ${year}\n*│* 🎭 Genres: ${genres}\n*│* ⏱ Runtime: ${data.runtime || "N/A"}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELLOW\` 🔢\n\n`;
        downloads.forEach((d, i) => { info += `*0${i + 1} ❯❯ Download Movie (${d.host || "HD"})*\n`; });
        info += `*0${downloads.length + 1} ❯❯ See Full Details Card*\n\n${getFooter()}`;

        const dlMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [
                ["📅 `Year`", year], ["🎭 `Genres`", genres],
                ["⏱ `Runtime`", data.runtime], ["🗣️ `Language`", data.language],
            ],
            description: data.synopsis,
        };

        const getFile = async (n) => {
            const chosen = downloads[n - 1];
            if (!chosen) return null;
            const url = chosen.direct_url || chosen.target || chosen.link;
            if (!isValidUrl(url)) return null;
            const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
            return {
                url, fileName: chosen.file_name || `🎥 ${title}.mp4`,
                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb,
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: downloads.length + 1, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error(error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// BILIBILI TV SELECTION
// ═══════════════════════════════════════════════════
async function handleBilibiliSelection(conn, from, quotedMsg, item) {
    try {
        const isSeries = item.type === "series";
        const pageUrl = item.url;
        if (!pageUrl) return conn.sendMessage(from, { text: "❌ Bilibili URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        if (isSeries) {
            const epApi = `${MOCHI.bilibiliEpisodes}?url=${encodeURIComponent(pageUrl)}&api_key=${MOCHI_API_KEY}`;
            const epRes = await axios.get(epApi, { timeout: 60000 });
            const epData = epRes?.data?.data || epRes?.data;
            const episodes = epData?.episodes || epData?.results || [];
            if (!episodes.length) return conn.sendMessage(from, { text: "❌ No episodes available." }, { quoted: quotedMsg });

            const title = item.title || "Unknown Series";
            const poster = item.thumbnail || null;
            const views = item.views || "N/A";
            const episodesInfo = item.episodesInfo || `${episodes.length} Episodes`;

            let info = `*SANDES 〽D BILIBILI TV SERIES*\n\n*╭──【 SERIES DETAILS 】──────╮*\n*│* 🎬 \`Name\` : *${title}*\n*│* 👁 \`Views\` : ${views}\n*│* 🎞 \`Episodes\` : ${episodesInfo}\n*│* 📦 \`Total\` : ${episodes.length}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELOW\` 🔢\n_(Or reply 'all [optional_jid]' to bulk download)_\n\n`;
            episodes.slice(0, 30).forEach((ep, i) => {
                const epTitle = ep.title || ep.name || `Episode ${ep.episode || ep.number || i + 1}`;
                const epDur = ep.duration ? ` — ${ep.duration}` : "";
                info += `*${i + 1} ❯❯ ${epTitle}${epDur}*\n`;
            });
            info += `\n${getFooter()}`;

            const listMsg = poster && isValidUrl(poster)
                ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
                : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

            const epListener = async (update) => {
                const msg = update.messages?.[0];
                if (!msg?.message?.extendedTextMessage) return;
                const replyText = msg.message.extendedTextMessage.text.trim();
                const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
                if (repliedId !== listMsg.key.id) return;
                if (replyText.toLowerCase() === "done") {
                    conn.ev.off("messages.upsert", epListener);
                    return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
                }
                if (/^all(\s|$)/i.test(replyText)) {
                    const parts = replyText.split(/\s+/);
                    const targetJid = (parts[1] || from).trim();
                    if (!targetJid.includes("@")) return conn.sendMessage(from, { text: "❌ Invalid JID format.\n\n*Example:*\nall 94712345678@s.whatsapp.net" }, { quoted: msg });
                    conn.ev.off("messages.upsert", epListener);
                    const sameChat = targetJid === from;
                    const replyTarget = sameChat ? msg : undefined;
                    await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${title}* (${episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });
                    const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                    let successCount = 0, failCount = 0;
                    for (const ep of episodes) {
                        try {
                            const directUrl = ep.download_url || ep.direct_url || ep.url || ep.download;
                            const epTitle = ep.title || ep.name || `Episode ${ep.episode || ep.number}`;
                            if (directUrl && isValidUrl(directUrl)) {
                                await conn.sendMessage(targetJid, {
                                    document: { url: directUrl }, mimetype: "video/mp4",
                                    fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                                }, replyTarget ? { quoted: replyTarget } : undefined);
                                successCount++;
                            } else { failCount++; }
                        } catch (err) { console.error(err.message); failCount++; }
                        await delay(15000);
                    }
                    return conn.sendMessage(from, { text: `*📊 BILIBILI BULK SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Series\` : *${title}*\n*┃* 🎯 \`Target\` : ${targetJid}\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${episodes.length}*\n*╰────────────────────╯*\n\n${getFooter()}` }, { quoted: msg });
                }
                const num = parseInt(replyText);
                const ep = episodes[num - 1];
                if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number. To download all, reply with: *all* or *all jid*" }, { quoted: msg });
                conn.ev.off("messages.upsert", epListener);
                try {
                    await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
                    const directUrl = ep.download_url || ep.direct_url || ep.url || ep.download;
                    const epTitle = ep.title || ep.name || `Episode ${ep.episode || ep.number}`;
                    if (!directUrl || !isValidUrl(directUrl)) {
                        await conn.sendMessage(from, { react: { text: "❌", key: msg.key } });
                        return conn.sendMessage(from, { text: "❌ No direct download link." }, { quoted: msg });
                    }
                    const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                    await conn.sendMessage(from, {
                        document: { url: directUrl }, mimetype: "video/mp4",
                        fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                        caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                    }, { quoted: msg });
                    await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
                } catch (e) { console.error(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
            };
            conn.ev.on("messages.upsert", epListener);
            return;
        }

        // Single video
        const title = item.title || "Unknown";
        const poster = item.thumbnail || null;
        const author = item.author || "N/A";
        const duration = item.duration || "N/A";
        const views = item.views || "N/A";

        let directUrl = item.download_url || item.direct_url || null;
        if (!directUrl || !isValidUrl(directUrl) || directUrl.includes("bilibili.tv")) {
            try {
                const epApi = `${MOCHI.bilibiliEpisodes}?url=${encodeURIComponent(pageUrl)}&api_key=${MOCHI_API_KEY}`;
                const epRes = await axios.get(epApi, { timeout: 60000 });
                const epData = epRes?.data?.data || epRes?.data;
                const first = epData?.episodes?.[0] || epData?.results?.[0] || epData;
                directUrl = first?.download_url || first?.direct_url || first?.url || first?.download || null;
            } catch (e) { console.error("Bilibili video resolve error:", e.message); }
        }

        let info = `*SANDES 〽D BILIBILI VIDEO*\n\n*╭──【 VIDEO DETAILS 】──────╮*\n*│* 🎬 \`Name\` : *${title}*\n*│* 👤 \`Author\` : ${author}\n*│* ⏱ \`Duration\` : ${duration}\n*│* 👁 \`Views\` : ${views}\n*╰────────────────────╯*\n\n🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n*01 ❯❯ Download Video (${duration})*\n*02 ❯❯ See Full Details Card*\n\n${getFooter()}`;

        const dlMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [["👤 `Author`", author], ["⏱ `Duration`", duration], ["👁 `Views`", views]],
            description: item.description || `Bilibili video by ${author}`,
        };

        const getFile = async (n) => {
            if (n !== 1) return null;
            if (!directUrl || !isValidUrl(directUrl)) return null;
            const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
            return {
                url: directUrl, fileName: `🎥 ${title}.mp4`,
                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* ⏱ \`DURATION\` : ${duration}\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb,
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== dlMsg.key.id) return;
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: 2, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error("Bilibili selection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// ANIMEGG SELECTION
// ═══════════════════════════════════════════════════
async function handleAnimeGgSelection(conn, from, quotedMsg, item) {
    try {
        const seriesUrl = item.url;
        if (!seriesUrl) return conn.sendMessage(from, { text: "❌ AnimeGG series URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const infoApi = `${MOCHI.animeggInfo}?url=${encodeURIComponent(seriesUrl)}&api_key=${MOCHI_API_KEY}`;
        const infoRes = await axios.get(infoApi, { timeout: 60000 });
        const data = infoRes?.data?.data || infoRes?.data;
        const episodes = data?.episodes || [];
        if (!episodes.length) return conn.sendMessage(from, { text: "❌ No episodes available." }, { quoted: quotedMsg });

        const title = data.title || item.title || "Unknown Anime";
        const poster = data.image || item.image || null;
        const description = data.description || item.description || "";
        const totalEp = data.totalEpisodes || episodes.length;

        let info = `🌸 *SANDES 〽D ANIMEGG DOWNLOADER*\n\n*╭──【 ANIME DETAILS 】──────╮*\n*│* 🎬 \`Name\` : *${title}*\n*│* 🎞 \`Episodes\` : ${totalEp}\n*│* 📦 \`Available\` : ${episodes.length}\n*╰────────────────────╯*\n\n`;
        if (description) info += `📝 *DESCRIPTION*\n${description.slice(0, 300)}${description.length > 300 ? "..." : ""}\n\n`;
        info += `🦋 \`REPLY THE NUMBER BELOW\` 🔢\n_(Or reply 'all [optional_jid]' to bulk download)_\n\n`;
        episodes.slice(0, 30).forEach((ep, i) => { info += `*${i + 1} ❯❯ ${ep.title || `Episode ${ep.episodeNumber || i + 1}`}*\n`; });
        if (episodes.length > 30) info += `*│* _...and ${episodes.length - 30} more episodes_\n`;
        info += `\n${getFooter()}`;

        const listMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const epListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== listMsg.key.id) return;
            if (replyText.toLowerCase() === "done" || replyText.toLowerCase() === "cancel") {
                conn.ev.off("messages.upsert", epListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            if (/^all(\s|$)/i.test(replyText)) {
                const parts = replyText.split(/\s+/);
                const targetJid = (parts[1] || from).trim();
                if (!targetJid.includes("@")) return conn.sendMessage(from, { text: "❌ Invalid JID format.\n\n*Example:*\nall 94712345678@s.whatsapp.net" }, { quoted: msg });
                conn.ev.off("messages.upsert", epListener);
                const sameChat = targetJid === from;
                const replyTarget = sameChat ? msg : undefined;
                await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${title}* (${episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });
                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                let successCount = 0, failCount = 0;
                for (const ep of episodes) {
                    try {
                        const epUrl = ep.url;
                        const epTitle = ep.title || `Episode ${ep.episodeNumber}`;
                        const direct = await resolveAnimeggDirect(epUrl);
                        if (direct) {
                            await conn.sendMessage(targetJid, {
                                document: { url: direct }, mimetype: "video/mp4",
                                fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                            }, replyTarget ? { quoted: replyTarget } : undefined);
                            successCount++;
                        } else { failCount++; }
                    } catch (err) { console.error(err.message); failCount++; }
                    await delay(15000);
                }
                return conn.sendMessage(from, { text: `*📊 ANIMEGG BULK SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Anime\` : *${title}*\n*┃* 🎯 \`Target\` : ${targetJid}\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${episodes.length}*\n*╰────────────────────╯*\n\n${getFooter()}` }, { quoted: msg });
            }
            const num = parseInt(replyText);
            const ep = episodes[num - 1];
            if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number. To download all, reply with: *all* or *all jid*" }, { quoted: msg });
            conn.ev.off("messages.upsert", epListener);
            try {
                await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
                const epTitle = ep.title || `Episode ${ep.episodeNumber}`;
                const direct = await resolveAnimeggDirect(ep.url);
                if (!direct) {
                    await conn.sendMessage(from, { react: { text: "❌", key: msg.key } });
                    return conn.sendMessage(from, { text: "❌ Failed to resolve direct download link." }, { quoted: msg });
                }
                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                await conn.sendMessage(from, {
                    document: { url: direct }, mimetype: "video/mp4",
                    fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                }, { quoted: msg });
                await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
            } catch (e) { console.error(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
        };
        conn.ev.on("messages.upsert", epListener);
    } catch (error) {
        console.error("handleAnimeGgSelection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// ANIKOTO SELECTION (Paginated 30/page + 'more'/'back')
// ═══════════════════════════════════════════════════
async function handleAnikotoSelection(conn, from, quotedMsg, item) {
    try {
        const seriesUrl = item.url;
        if (!seriesUrl) return conn.sendMessage(from, { text: "❌ AniKoto series URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const infoApi = `${MOCHI.anikotoInfo}?url=${encodeURIComponent(seriesUrl)}&api_key=${MOCHI_API_KEY}`;
        const infoRes = await axios.get(infoApi, { timeout: 60000 });
        const data = infoRes?.data?.data || infoRes?.data;
        const episodes = data?.episodes || [];
        if (!episodes.length) return conn.sendMessage(from, { text: "❌ No episodes available." }, { quoted: quotedMsg });

        const title = data.title || item.title || "Unknown Anime";
        const poster = data.poster || item.thumbnail || null;
        const synopsis = data.synopsis || "";
        const totalEp = episodes.length;

        let page = 0;
        const totalPages = Math.ceil(totalEp / ANIKOTO_PAGE_SIZE);
        let currentPageMsgId = null;

        const buildPageText = (pageIdx) => {
            const start = pageIdx * ANIKOTO_PAGE_SIZE;
            const end = Math.min(start + ANIKOTO_PAGE_SIZE, totalEp);
            const slice = episodes.slice(start, end);

            let text = `⛩️ *SANDES 〽D ANIKOTO DOWNLOADER*\n\n`;
            text += `*╭──【 ANIME DETAILS 】──────╮*\n`;
            text += `*│* 🎬 \`Name\` : *${title}*\n`;
            text += `*│* 🎞 \`Total Episodes\` : ${totalEp}\n`;
            text += `*│* 📄 \`Page\` : ${pageIdx + 1}/${totalPages}\n`;
            text += `*│* 📦 \`Showing\` : ${start + 1}-${end}\n`;
            text += `*╰────────────────────╯*\n\n`;
            if (pageIdx === 0 && synopsis) text += `📝 *SYNOPSIS*\n${synopsis.slice(0, 300)}${synopsis.length > 300 ? "..." : ""}\n\n`;
            text += `🦋 \`REPLY THE NUMBER BELOW\` 🔢\n_(Reply 'more' for next page, 'back' for previous, 'all' to download all, 'done' to cancel)_\n\n`;
            slice.forEach((ep, i) => {
                const epNum = start + i + 1;
                const epTitle = ep.title || `Episode ${ep.number || epNum}`;
                text += `*${epNum} ❯❯ ${epTitle}*\n`;
            });
            if (pageIdx < totalPages - 1) text += `\n*➡️ Reply \`more\` for next ${Math.min(ANIKOTO_PAGE_SIZE, totalEp - end)} episodes*\n`;
            if (pageIdx > 0) text += `*⬅️ Reply \`back\` for previous page*\n`;
            text += `\n${getFooter()}`;
            return text;
        };

        const sendPage = async (pageIdx, quoted) => {
            const txt = buildPageText(pageIdx);
            if (poster && isValidUrl(poster)) return conn.sendMessage(from, { image: { url: poster }, caption: txt }, { quoted });
            return conn.sendMessage(from, { text: txt }, { quoted });
        };

        const listMsg = await sendPage(0, quotedMsg);
        currentPageMsgId = listMsg.key.id;

        const epListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== listMsg.key.id && repliedId !== currentPageMsgId) return;

            const low = replyText.toLowerCase();
            if (low === "done" || low === "cancel") {
                conn.ev.off("messages.upsert", epListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            if (low === "more") {
                if (page >= totalPages - 1) return conn.sendMessage(from, { text: "❌ Already on the last page." }, { quoted: msg });
                page++;
                const newMsg = await sendPage(page, msg);
                currentPageMsgId = newMsg.key.id;
                return;
            }
            if (low === "back") {
                if (page <= 0) return conn.sendMessage(from, { text: "❌ Already on the first page." }, { quoted: msg });
                page--;
                const newMsg = await sendPage(page, msg);
                currentPageMsgId = newMsg.key.id;
                return;
            }
            if (/^all(\s|$)/i.test(replyText)) {
                const parts = replyText.split(/\s+/);
                const targetJid = (parts[1] || from).trim();
                if (!targetJid.includes("@")) return conn.sendMessage(from, { text: "❌ Invalid JID format.\n\n*Example:*\nall 94712345678@s.whatsapp.net" }, { quoted: msg });
                conn.ev.off("messages.upsert", epListener);

                const testDirect = await resolveAnikotoDirect(episodes[0]?.ids, seriesUrl);
                if (!testDirect) {
                    return conn.sendMessage(from, { text: `⏳ *BULK DOWNLOAD NOT RELEASED YET*\n\n*╭────────────────────╮*\n*│* 🎬 \`TITLE\` : *${title}*\n*│* 📦 \`TOTAL\` : ${episodes.length} Episodes\n*│* 📡 \`STATUS\` : *Pending*\n*╰────────────────────╯*\n\n🚧 AniKoto download API එක තවම release වෙලා නෑ.\n⏳ ටිකකින් ආයෙ try කරන්න.\n\n${getFooter()}` }, { quoted: msg });
                }

                const sameChat = targetJid === from;
                const replyTarget = sameChat ? msg : undefined;
                await conn.sendMessage(from, { text: `📥 *Starting bulk download for ${title}* (${episodes.length} episodes).\n🎯 *Destination:* \`${targetJid}\`\n⏳ 15 seconds delay per episode. Please wait...` }, { quoted: msg });

                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                let successCount = 0, failCount = 0;
                const failedEps = [];
                for (let i = 0; i < episodes.length; i++) {
                    const ep = episodes[i];
                    const epTitle = ep.title || `Episode ${ep.number || i + 1}`;
                    try {
                        const direct = await resolveAnikotoDirect(ep.ids, seriesUrl);
                        if (direct) {
                            await conn.sendMessage(targetJid, {
                                document: { url: direct }, mimetype: "video/mp4",
                                fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*│* 📊 \`PART\` : ${i + 1}/${episodes.length}\n*╰────────────────────╯*\n\n${getFooter()}`
                            }, replyTarget ? { quoted: replyTarget } : undefined);
                            successCount++;
                        } else { failCount++; failedEps.push(epTitle); }
                    } catch (err) { console.error(err.message); failCount++; failedEps.push(epTitle); }
                    if (i < episodes.length - 1) await delay(15000);
                }
                let summary = `*📊 ANIKOTO BULK SUMMARY*\n\n*╭────────────────────╮*\n*┃* 🎬 \`Anime\` : *${title}*\n*┃* 🎯 \`Target\` : ${targetJid}\n*┃* ✅ \`Sent\` : *${successCount}*\n*┃* ❌ \`Failed\` : *${failCount}*\n*┃* 📦 \`Total\` : *${episodes.length}*\n*╰────────────────────╯*\n\n`;
                if (failedEps.length) { summary += `❌ *Failed episodes:*\n`; failedEps.slice(0, 10).forEach(e => summary += `• ${e}\n`); }
                summary += `\n${getFooter()}`;
                return conn.sendMessage(from, { text: summary }, { quoted: msg });
            }

            const num = parseInt(replyText);
            const ep = episodes[num - 1];
            if (!ep) return conn.sendMessage(from, { text: "❌ Invalid episode number.\n\n*Commands:*\n• Number → download that episode\n• `more` → next page\n• `back` → previous page\n• `all` → bulk download\n• `done` → cancel" }, { quoted: msg });

            conn.ev.off("messages.upsert", epListener);
            try {
                await conn.sendMessage(from, { react: { text: "⬇", key: msg.key } });
                const epTitle = ep.title || `Episode ${ep.number || num}`;
                const direct = await resolveAnikotoDirect(ep.ids, seriesUrl);
                if (!direct) {
                    await conn.sendMessage(from, { react: { text: "⏳", key: msg.key } });
                    return conn.sendMessage(from, { text: `⏳ *DOWNLOAD NOT RELEASED YET*\n\n*╭────────────────────╮*\n*│* 🎬 \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*│* 📡 \`STATUS\` : *Pending*\n*╰────────────────────╯*\n\n🚧 AniKoto download API එක තවම release වෙලා නෑ.\n⏳ ටිකකින් ආයෙ try කරන්න.\n\n${getFooter()}` }, { quoted: msg });
                }
                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                await conn.sendMessage(from, {
                    document: { url: direct }, mimetype: "video/mp4",
                    fileName: `🎥 ${title} - ${epTitle}.mp4`, jpegThumbnail: thumb,
                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`EPISODE\` : ${epTitle}\n*╰────────────────────╯*\n\n${getFooter()}`
                }, { quoted: msg });
                await conn.sendMessage(from, { react: { text: "✔", key: msg.key } });
            } catch (e) { console.error(e); conn.sendMessage(from, { text: `❌ Download failed\n\n${e.message}` }, { quoted: msg }); }
        };
        conn.ev.on("messages.upsert", epListener);
    } catch (error) {
        console.error("handleAnikotoSelection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// 9JAROCKS SELECTION
// ═══════════════════════════════════════════════════
async function handleNineJaRocksSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.url;
        if (!pageUrl) return conn.sendMessage(from, { text: "❌ 9jaRocks page URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const infoApi = `${MOCHI.ninejaInfo}?url=${encodeURIComponent(pageUrl)}&direct=false&api_key=${MOCHI_API_KEY}`;
        const infoRes = await axios.get(infoApi, { timeout: 60000 });
        const data = infoRes?.data?.data || infoRes?.data;
        if (!data) return conn.sendMessage(from, { text: "❌ Failed to fetch 9jaRocks details." }, { quoted: quotedMsg });

        const downloads = data.downloads || [];
        if (!downloads.length) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        const title = data.title || item.title || "Unknown";
        const poster = data.poster || item.thumb || null;
        const categories = toText(data.categories);
        const synopsis = data.synopsis || "";
        const date = item.date || "N/A";

        let info = `🎥 *SANDES 〽D 9JAROCKS DOWNLOADER*\n\n*╭──【 VIDEO DETAILS 】──────╮*\n`;
        info += `*│* 🎬 \`Name\` : *${title}*\n`;
        info += `*│* 📅 \`Date\` : ${date}\n`;
        info += `*│* 🗂 \`Categories\` : ${categories}\n`;
        info += `*│* 📁 \`Downloads\` : ${downloads.length}\n`;
        info += `*╰────────────────────╯*\n\n`;
        if (synopsis) info += `📝 *SYNOPSIS*\n${synopsis.slice(0, 300)}${synopsis.length > 300 ? "..." : ""}\n\n`;
        info += `🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n`;
        downloads.forEach((d, i) => { info += `*0${i + 1} ❯❯ ${d.label || `Download ${i + 1}`}*\n`; });
        info += `*0${downloads.length + 1} ❯❯ SEE FULL DETAILS CARD*\n\n${getFooter()}`;

        const infoMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [
                ["📅 `Date`", date], ["🗂 `Categories`", categories],
                ["📁 `Downloads`", `${downloads.length} options`],
            ],
            description: synopsis,
        };

        const getFile = async (n) => {
            const chosen = downloads[n - 1];
            if (!chosen) return null;
            const fileUrl = chosen.fileUrl;
            if (!fileUrl || !isValidUrl(fileUrl)) return null;
            try {
                const dlApi = `${MOCHI.ninejaDl}?url=${encodeURIComponent(fileUrl)}&api_key=${MOCHI_API_KEY}`;
                const dlRes = await axios.get(dlApi, { timeout: 60000 });
                const dlData = dlRes?.data?.data || dlRes?.data;
                const direct = dlData?.directUrl || dlData?.direct_url || dlData?.url;
                if (!direct || !isValidUrl(direct)) return null;
                const filename = dlData?.filename || `🎥 ${title}.mp4`;
                const size = dlData?.size || "N/A";
                const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
                const ext = (filename.match(/\.([a-z0-9]+)$/i) || [])[1] || "mp4";
                const mimetype = fileTypeFromUrl("x." + ext).mimetype;
                return {
                    url: direct, mimetype, fileName: filename,
                    caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 📦 \`FILE\` : ${filename}\n*│* 📊 \`SIZE\` : ${size}\n*╰────────────────────╯*\n\n${getFooter()}`,
                    thumb,
                };
            } catch (e) { console.error("9jaRocks dl resolve error:", e.message); return null; }
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== infoMsg.key.id) return;
            if (replyText.toLowerCase() === "done" || replyText.toLowerCase() === "cancel") {
                conn.ev.off("messages.upsert", dlListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: downloads.length + 1, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error("handleNineJaRocksSelection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

// ═══════════════════════════════════════════════════
// MOVIESUBLK SELECTION (GDrive + MediaFire)
// ═══════════════════════════════════════════════════
async function handleMovieSubLkSelection(conn, from, quotedMsg, item) {
    try {
        const pageUrl = item.url;
        if (!pageUrl) return conn.sendMessage(from, { text: "❌ MovieSubLK page URL එක හමු නොවුණා." }, { quoted: quotedMsg });

        const isTv = /series|tv/i.test(item.type || "") || /s\d{2}/i.test(item.title || "");
        const infoApi = `${isTv ? MOCHI.msubTv : MOCHI.msubMovie}?url=${encodeURIComponent(pageUrl)}&api_key=${MOCHI_API_KEY}`;
        const infoRes = await axios.get(infoApi, { timeout: 60000 });
        const data = infoRes?.data?.data || infoRes?.data;
        if (!data) return conn.sendMessage(from, { text: "❌ Failed to fetch MovieSubLK details." }, { quoted: quotedMsg });

        const allDownloads = extractMovieSubLkDownloads(data);
        if (!allDownloads.length) return conn.sendMessage(from, { text: "❌ No download links available." }, { quoted: quotedMsg });

        const title = data.title || item.title || "Unknown";
        const poster = data.poster || data.thumbnail || item.thumbnail || null;
        const year = data.year || item.year || "N/A";
        const type = data.type || item.type || "N/A";
        const categories = toText(data.categories || item.categories);
        const description = data.description || data.synopsis || data.plot || "";

        let info = `🎬 *SANDES 〽D MOVIESUBLK DOWNLOADER*\n\n*╭──【 ${isTv ? "SERIES" : "MOVIE"} DETAILS 】──────╮*\n`;
        info += `*│* 🎬 \`Name\` : *${title}*\n*│* 📅 \`Year\` : ${year}\n*│* 🎭 \`Type\` : ${type}\n*│* 🗂 \`Categories\` : ${categories}\n*│* 📁 \`Downloads\` : ${allDownloads.length}\n*╰────────────────────╯*\n\n`;
        if (description) info += `📝 *DESCRIPTION*\n${description.slice(0, 300)}${description.length > 300 ? "..." : ""}\n\n`;
        info += `🦋 \`REPLY THE NUMBER BELOW\` 🔢\n\n`;
        allDownloads.forEach((d, i) => {
            const host = d.host ? ` (${d.host})` : "";
            const size = d.size ? ` — ${d.size}` : "";
            info += `*0${i + 1} ❯❯ ${d.quality}${size}${host}*\n`;
        });
        info += `*0${allDownloads.length + 1} ❯❯ SEE FULL DETAILS CARD*\n\n${getFooter()}`;

        const infoMsg = poster && isValidUrl(poster)
            ? await conn.sendMessage(from, { image: { url: poster }, caption: info }, { quoted: quotedMsg })
            : await conn.sendMessage(from, { text: info }, { quoted: quotedMsg });

        const card = {
            image: poster, title,
            rows: [
                ["📅 `Year`", year], ["🎭 `Type`", type],
                ["🗂 `Categories`", categories],
                ["📁 `Downloads`", `${allDownloads.length} options`],
            ],
            description,
        };

        const getFile = async (n) => {
            const chosen = allDownloads[n - 1];
            if (!chosen) return null;
            let direct = chosen.url;
            if (!direct || !isValidUrl(direct)) return null;

            let fileName = `🎥 ${title} - ${chosen.quality}.${fileTypeFromUrl(direct).ext}`;
            let fileSize = chosen.size || null;
            let mimetype = fileTypeFromUrl(direct).mimetype;

            if (direct.includes("drive.google.com") || direct.includes("drive.usercontent.google.com")) {
                const r = await resolveGdriveOmni(direct);
                if (!r) return null;
                direct = r.url;
                if (r.fileName) fileName = r.fileName;
                if (r.fileSize) fileSize = r.fileSize;
                const ext = (fileName.match(/\.([a-z0-9]+)$/i) || [])[1] || "mp4";
                mimetype = fileTypeFromUrl("x." + ext).mimetype;
            } else if (direct.includes("mediafire.com")) {
                const r = await resolveMediafireOmni(direct);
                if (!r) return null;
                direct = r.url;
                if (r.fileName) fileName = r.fileName;
                if (r.fileSize) fileSize = r.fileSize;
                const ext = (fileName.match(/\.([a-z0-9]+)$/i) || [])[1] || "mp4";
                mimetype = fileTypeFromUrl("x." + ext).mimetype;
            }

            const thumb = poster && isValidUrl(poster) ? await getResizedThumb(poster) : null;
            return {
                url: direct, mimetype, fileName,
                caption: `*╭────────────────────╮*\n*│* 🧚‍♂️ \`TITLE\` : *${title}*\n*│* 🎥 \`QUALITY\` : ${chosen.quality}\n*│* 🗄 \`HOST\` : ${chosen.host || "Direct"}\n*│* 📊 \`SIZE\` : ${fileSize || "N/A"}\n*╰────────────────────╯*\n\n${getFooter()}`,
                thumb,
            };
        };

        const dlListener = async (update) => {
            const msg = update.messages?.[0];
            if (!msg?.message?.extendedTextMessage) return;
            const replyText = msg.message.extendedTextMessage.text.trim();
            const repliedId = msg.message.extendedTextMessage.contextInfo?.stanzaId;
            if (repliedId !== infoMsg.key.id) return;
            if (replyText.toLowerCase() === "done" || replyText.toLowerCase() === "cancel") {
                conn.ev.off("messages.upsert", dlListener);
                return conn.sendMessage(from, { text: "✅ Cancelled." }, { quoted: msg });
            }
            const done = await handleReply(conn, from, msg, replyText, { title, detailsNum: allDownloads.length + 1, card, getFile });
            if (done) conn.ev.off("messages.upsert", dlListener);
        };
        conn.ev.on("messages.upsert", dlListener);
    } catch (error) {
        console.error("handleMovieSubLkSelection error:", error);
        await conn.sendMessage(from, { text: `❌ Error: ${error.message}` }, { quoted: quotedMsg });
    }
}

function extractMovieSubLkDownloads(data) {
    const out = [];
    const push = (quality, host, url, size) => {
        if (!url || !isValidUrl(url)) return;
        out.push({ quality: quality || "HD", host: host || "Direct", url, size: size || null });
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


cmd({ pattern: "cine", alias: ["cinesub", "cinesubz"], desc: "🎬 Search CineSub", category: "media", react: "🎬", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .cine <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "cinesubz")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "sinhalasub", alias: ["ssub", "sinhala"], desc: "🇱🇰 Search SinhalaSub", category: "media", react: "🇱🇰", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .sinhalasub <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "sinhalasub")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "cinetv", alias: ["ctv"], desc: "📺 Search CineTV", category: "media", react: "📺", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .cinetv <series name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "cinetv")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "film", alias: ["films360", "f360"], desc: "🍿 Search Films360", category: "media", react: "🍿", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .film <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "films360")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "tv", alias: ["tvshows", "films360tv"], desc: "📺 Search TV Shows", category: "media", react: "📺", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .tv <series name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "films360_tv")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "moviebox", alias: ["moviepro", "mbox"], desc: "🍟 Search MovieBox", category: "media", react: "🍟", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .moviebox <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "moviebox")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "baiscope", alias: ["bai"], desc: "🇱🇰 Search BaiScope", category: "media", react: "🇱🇰", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .baiscope <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "baiscope")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "anime", alias: ["animeheaven", "ah"], desc: "🍥 Search AnimeHeaven", category: "media", react: "🍥", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .anime <anime name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "animeheaven")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "viki", alias: ["vikimv", "vikidrama"], desc: "🎭 Search Viki", category: "media", react: "🎭", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .viki <drama name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "viki")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "pupil", alias: ["pupilvideo", "cartoon"], desc: "🧸 Search PupilVideo", category: "media", react: "🧸", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .pupil <cartoon name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "pupilvideo")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "cartoonslk", alias: ["cartoonlk", "clk"], desc: "🎀 Search Cartoons.lk", category: "media", react: "🎀", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .cartoonslk <cartoon name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "cartoonslk")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "lankasub", alias: ["lankasubz", "lk"], desc: "🇱🇰 Search LankaSubz", category: "media", react: "🇱🇰", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .lankasub <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "lankasubz")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "sinhalacartoons", alias: ["scartoon", "scl"], desc: "🖍️ Search SinhalaCartoons", category: "media", react: "🖍️", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .sinhalacartoons <cartoon name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "sinhalacartoons")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "fzmovie", alias: ["fz", "fzmovies"], desc: "🎥 Search FzMovies", category: "media", react: "🎥", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .fzmovie <movie name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "fzmovie")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "bilibili", alias: ["bili"], desc: "📺 Search Bilibili TV", category: "media", react: "📺", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .bilibili <title>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "bilibili")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "animegg", alias: ["agg"], desc: "🌸 Search AnimeGG", category: "media", react: "🌸", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .animegg <anime name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "animegg")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "anikoto", alias: ["ak"], desc: "⛩️ Search AniKoto", category: "media", react: "⛩️", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .anikoto <anime name>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "anikoto")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "9jarocks", alias: ["9ja"], desc: "🎥 Search 9jaRocks", category: "media", react: "🎥", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .9jarocks <title>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "9jarocks")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});

cmd({ pattern: "moviesublk", alias: ["msub"], desc: "🎬 Search MovieSubLK", category: "media", react: "🎬", filename: __filename },
async (conn, mek, m, { from, q, isOwner, isMe }) => {
    const b = await get("MV_BLOCK");
    if (b === "true" && !isOwner && !isMe) return conn.sendMessage(from, { text: "*Only owner can use this command !* 🕵️‍♂️" }, { quoted: mek });
    if (!q) return conn.sendMessage(from, { text: "❌ Use: .moviesublk <title>" }, { quoted: mek });
    try { await conn.sendPresenceUpdate('composing', from); await handleMovieSearch(conn, from, mek, q, MOVIE_SOURCES.find(s => s.api === "moviesublk")); }
    catch (e) { await conn.sendMessage(from, { text: `❌ Error: ${String(e).slice(0, 100)}` }, { quoted: mek }); }
});