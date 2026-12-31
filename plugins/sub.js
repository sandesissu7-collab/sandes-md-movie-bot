const { cmd } = require("../command");
const axios = require("axios");
const sharp = require("sharp");
const config = require("../config");

const SUBDL_API_KEY = "subdl_wQ0hYENbNxspurlluAIIluu7IQCZRkPnZZOh6xX3_64";
const getFooter = () => config.MOVIE_FOOTER || "*⏤ ͟͞ ❮❮ SANDES MOVIES ツ ❯❯ ⏤ ヤ*";

async function getResizedThumb(url) {
    try {
        const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 10000 });
        const buffer = Buffer.from(response.data, 'binary');
        return await sharp(buffer)
            .resize(200, 200, { fit: 'cover' }) 
            .jpeg({ quality: 80 }) 
            .toBuffer();
    } catch (e) {
        return null;
    }
}

async function getSubtitles(query) {
    try {
        const searchUrl = `https://api.subdl.com/api/v1/subtitles?api_key=${SUBDL_API_KEY}&film_name=${encodeURIComponent(query)}&languages=sd,en,sinhala,english&subs_per_page=50`;
        const res = await axios.get(searchUrl, { timeout: 15000 });

        if (!res.data || !res.data.status || !res.data.subtitles || res.data.subtitles.length === 0) {
            return null;
        }

        const rawSubs = res.data.subtitles;

        rawSubs.sort((a, b) => {
            const langA = (a.language || "").toLowerCase();
            const langB = (b.language || "").toLowerCase();
            const isSinA = langA.includes("sinhala") || langA.includes("sinhalese") || langA === "sd";
            const isSinB = langB.includes("sinhala") || langB.includes("sinhalese") || langB === "sd";

            if (isSinA && !isSinB) return -1;
            if (!isSinA && isSinB) return 1;
            return 0;
        });

        const subList = [];
        const topSubs = rawSubs.slice(0, 30);

        topSubs.forEach((item, index) => {
            if (item.url) {
                let rawLang = (item.language || "English").toLowerCase();
                let langName = "🎀 " + (item.language || "English");

                if (rawLang === "sd" || rawLang.includes("sinhala") || rawLang.includes("sinhalese")) {
                    langName = "🇱🇰 Sinhala";
                }

                const fullName = item.release_name || item.name || item.film_name || query;

                subList.push({
                    number: (index + 1).toString(),
                    language: langName,
                    fullName: fullName,
                    url: `https://dl.subdl.com${item.url}`
                });
            }
        });

        return subList.length > 0 ? subList : null;

    } catch (e) {
        console.error("SubDL Fetch Error:", e.message);
        return null;
    }
}

cmd({
    pattern: "subtitle",
    alias: ["sub", "srt", "sbdl"],
    desc: "Search and download subtitles",
    category: "download",
    react: "🎬",
    filename: __filename
}, async (conn, mek, m, { from, q, reply, sender }) => {
    try {
        if (!q) return reply("📌 *Use:* .subtitle <movie name>");

        await conn.sendMessage(from, { react: { text: "⏳", key: mek.key } });

        const subList = await getSubtitles(q);

        if (!subList) {
            await conn.sendMessage(from, { react: { text: "❌", key: mek.key } });
            return reply(`❌ *No subtitles found for:* ${q}`);
        }

        let menuMsg = `*╭━〔 SANDES 〽D SUB DOWNLOADER 〕━━━━━━╮*\n`;
        menuMsg += `*│* 🎬 \`MOVIE NAME\` : *${q.toUpperCase()}*\n`;
        menuMsg += `*│* 📑 \`RESULTS FOUND\` : *${subList.length} Subtitles*\n`;
        menuMsg += `*╰━━━━━━━━━━━━━━━━━━━━╯*\n\n`;

        subList.forEach((sub) => {
            menuMsg += `*${sub.number}.* ${sub.language}\n`;
            menuMsg += `   └ 📁 _${sub.fullName}_\n\n`;
        });

        menuMsg += `🦋 \`REPLY THE NUMBER ABOVE\` 🔢\n\n${getFooter()}`;

        const menuBuffer = await (async () => {
            try {
                const res = await axios.get("https://database.ominisave.store/image/OMINISAVE_1786606609426_JZ2NQO.jpg", { responseType: "arraybuffer" });
                return await sharp(res.data)
                    .resize(2560, 1440, {
                        fit: "cover",
                        position: "centre"
                    })
                    .toBuffer();
            } catch (e) {
                console.log("Menu image resize error:", e);
                return null;
            }
        })();

        const sentMenu = await conn.sendMessage(from, { 
            image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1786606609426_JZ2NQO.jpg" },
            caption: menuMsg,
            headerType: 4 
        }, { quoted: mek });

        await conn.sendMessage(from, { react: { text: "🔢", key: mek.key } });

        const logoUrl = "https://database.ominisave.store/image/OMINISAVE_1786547331729_GTGDIV.jpg";
        const thumbBuffer = await getResizedThumb(logoUrl);

        const listener = async (messageUpdate) => {
            try {
                const mek2 = messageUpdate.messages[0];
                if (!mek2 || !mek2.message) return;

                const msgType = Object.keys(mek2.message)[0];
                let userText = "";
                
                if (msgType === "conversation") {
                    userText = mek2.message.conversation;
                } else if (msgType === "extendedTextMessage") {
                    userText = mek2.message.extendedTextMessage?.text || "";
                }

                const contextInfo = mek2.message?.extendedTextMessage?.contextInfo || mek2.message?.[msgType]?.contextInfo;
                const quotedStanzaId = contextInfo?.stanzaId;

                if (quotedStanzaId === sentMenu.key.id) {
                    const replier = mek2.key.participant || mek2.key.remoteJid;
                    if (replier !== sender) return;

                    const choice = userText.trim();
                    const selectedSub = subList.find(s => s.number === choice);

                    if (!selectedSub) {
                        return reply("⚠️ *Invalid number! Please reply with a number from the menu.*");
                    }

                    await conn.sendMessage(from, { react: { text: "⬇️", key: mek2.key } });

                    const fileRes = await axios.get(selectedSub.url, {
                        responseType: 'arraybuffer',
                        headers: { 
                            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                            'Accept': '*/*'
                        },
                        maxRedirects: 5
                    });

                    const fileBuffer = Buffer.from(fileRes.data);
                    const cleanLang = selectedSub.language.replace(/[^a-zA-Z0-9]/g, "");
                    const safeFileName = `${q}_${cleanLang}.zip`.replace(/[^a-zA-Z0-9_.-]/g, "_");

                    await conn.sendMessage(from, { react: { text: "⬆️", key: mek2.key } });

                    await conn.sendMessage(from, {
                        document: fileBuffer,
                        mimetype: "application/zip",
                        fileName: safeFileName,
                        jpegThumbnail: thumbBuffer,
                        caption: `*╭━━━━━━━━━━━━━━━━━━━━╮*\n*│* 🎬 \`MOVIE NAME\` : *${q}*\n*│* 🌐 \`LANG\` : *${selectedSub.language}*\n*╰━━━━━━━━━━━━━━━━━━━━╯*\n\n${getFooter()}`
                    }, { quoted: mek2 });

                    await conn.sendMessage(from, { react: { text: "✔", key: mek2.key } });

                    conn.ev.off("messages.upsert", listener);
                }
            } catch (err) {
                console.error("Reply Execution Error:", err);
            }
        };

        conn.ev.on("messages.upsert", listener);

    } catch (e) {
        console.log(e);
        reply("❌ Error processing request:\n" + e.message);
    }
});
