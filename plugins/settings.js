const { cmd } = require('../command')
const axios = require('axios')
const sharp = require("sharp")
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const { tmpdir } = require('os');
const config = require('../config')
const { input, updb } = require("../lib/database");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const OWNER_LID = "123017090887835@lid"
const OWNER_NUMBER = "94787518010"
const MENU_IMAGE = "https://database.ominisave.store/image/OMINISAVE_1793367040142_IY2OMG.png"

let getLiveSettings = () => {
    return {
        AUTO_TYPING: config.AUTO_TYPING === "true",
        AUTO_RECORDING: config.AUTO_RECORDING === "true",
        AUTO_READ: config.CMD_ONLY_READ === "true",
        ALWAYS_ONLINE: config.ALLWAYS_OFFLINE !== "true",
        ANTI_BAD: config.ANTI_BAD === "true",
        ANTI_BOT: config.ANTI_BOT === "true",
        ANTI_LINK: config.ANTI_LINK === "true",
        AUTO_REPLY: config.CHAT_BOT === "true",
        AUTO_VOICE: config.AUTO_VOICE === "true",
        ANTI_COMMAND: config.XNXX_BLOCK === "true",
        WORK_MODE: config.WORK_TYPE || "public",
        MV_BLOCK: config.MV_BLOCK === "true",
        ANTI_DELETE: config.ANTI_DELETE === "true",
        ANTI_DELETE_TYPE: config.ANTI_DELETE_TYPE || "chat",
        STATUS_REACT: config.AUTO_REACT_STATUS === "true",
        STATUS_REACT_EMOJI: config.STATUS_REACT_EMOJI || "random"
    }
}

let warnCount = {}
let linkWarnCount = {}
let cmdWarnCount = {}
let menuMsgId = null

/* ============================================================
   🎬 SETTINGS PANEL — SANDES MOVIE MD
============================================================ */
cmd({
    pattern: "settings",
    alias: ["panel", "config", "st"],
    react: "🎬",
    desc: "Show movie bot control panel",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { from, reply, sender }) => {

    const isOwner = sender === OWNER_LID || sender.includes(OWNER_NUMBER) || m.fromMe
    if (!isOwner) return reply("*🎬 Sorry, this cinema panel is for the Director only!*")

    const CURRENT_SETTINGS = getLiveSettings();

    let menuText = `
🎬 *SANDES MOVIE MD SETTINGS PANEL* 

*╭───「  DEFAULT SETTINGS  」*
*│* ⌨️ \`Auto Typing\` : ${CURRENT_SETTINGS.AUTO_TYPING ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🎙️ \`Auto Recording\` : ${CURRENT_SETTINGS.AUTO_RECORDING ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 📖 \`Auto Read\` : ${CURRENT_SETTINGS.AUTO_READ ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🪄 \`Always Online\` : ${CURRENT_SETTINGS.ALWAYS_ONLINE ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🚮 \`Anti Bad Word\` : ${CURRENT_SETTINGS.ANTI_BAD ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🎀 \`Anti Bot\` : ${CURRENT_SETTINGS.ANTI_BOT ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🔗 \`Anti Link\` : ${CURRENT_SETTINGS.ANTI_LINK ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🚫 \`Anti Command\` : ${CURRENT_SETTINGS.ANTI_COMMAND ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🔮 \`Auto Reply\` : ${CURRENT_SETTINGS.AUTO_REPLY ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🔮 \`Auto Voice\` : ${CURRENT_SETTINGS.AUTO_VOICE ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🎬 \`Movie Block\` : ${CURRENT_SETTINGS.MV_BLOCK ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 🛡️ \`Anti Delete\` : ${CURRENT_SETTINGS.ANTI_DELETE ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 📥 \`Anti Delete Type\` : ${CURRENT_SETTINGS.ANTI_DELETE_TYPE.toUpperCase()}
*│* 💫 \`Status React\` : ${CURRENT_SETTINGS.STATUS_REACT ? '🎥 ON ✔️' : '🎬 OFF ❌'}
*│* 💬 \`Status React Emoji\` : ${CURRENT_SETTINGS.STATUS_REACT_EMOJI}
*│* 🌐 \`Work Mode\` : ${CURRENT_SETTINGS.WORK_MODE.toUpperCase()}
*╰━━━━━━━━━━━━━━━━━━╯*

🍿 \`REPLY THE NUMBER TO CHANGE THE SCENE\` 🔢

⌨️ \`Auto Typing\`
*1.1 ❯❯ 🎥 Auto Typing ON*
*1.2 ❯❯ 🎬 Auto Typing OFF*

🎙️ \`Auto Recording\`
*2.1 ❯❯ 🎥 Auto Recording ON*
*2.2 ❯❯ 🎬 Auto Recording OFF*

📖 \`Auto Read\`
*3.1 ❯❯ 🎥 Auto Read ON*
*3.2 ❯❯ 🎬 Auto Read OFF*

🪄 \`Always Online\`
*4.1 ❯❯ 🎥 Always Online ON*
*4.2 ❯❯ 🎬 Always Online OFF*

🚮 \`Anti Bad Word\`
*5.1 ❯❯ 🎥 Anti Bad ON*
*5.2 ❯❯ 🎬 Anti Bad OFF*

🎀 \`Anti Bot\`
*6.1 ❯❯ 🎥 Anti Bot ON*
*6.2 ❯❯ 🎬 Anti Bot OFF*

🌐 \`Work Mode\`
*7.1 ❯❯ 🎥 Work Mode: PRIVATE*
*7.2 ❯❯ 🎥 Work Mode: GROUP*
*7.3 ❯❯ 🎥 Work Mode: INBOX*
*7.4 ❯❯ 🎥 Work Mode: PUBLIC*

🚫 \`Anti Command\`
*8.1 ❯❯ 🎥 Anti Command ON*
*8.2 ❯❯ 🎬 Anti Command OFF*

🔮 \`Auto Reply\`
*9.1 ❯❯ 🎥 Auto Reply ON*
*9.2 ❯❯ 🎬 Auto Reply OFF*

🔮 \`Auto Voice\`
*10.1 ❯❯ 🎥 Auto Voice ON*
*10.2 ❯❯ 🎬 Auto Voice OFF*

🔗 \`Anti Link\`
*11.1 ❯❯ 🎥 Anti Link ON*
*11.2 ❯❯ 🎬 Anti Link OFF*

🎬 \`Movie Block\`
*12.1 ❯❯ 🎥 Movie Block ON*
*12.2 ❯❯ 🎬 Movie Block OFF*

🛡️ \`Anti Delete\`
*13.1 ❯❯ 🎥 Anti Delete ON*
*13.2 ❯❯ 🎬 Anti Delete OFF*

💥 \`Anti Delete Target\`
*14.1 ❯❯ 🎥 Anti Delete: CHAT*
*14.2 ❯❯ 🎥 Anti Delete: INBOX*

💫 \`Status React\`
*15.1 ❯❯ 🎥 Status React ON*
*15.2 ❯❯ 🎬 Status React OFF*

💬 \`Status React Emoji\`
*16.1 ❯❯ 🎲 Random*
*16.2 ❯❯ 💗*
*16.3 ❯❯ ❤️*
*16.4 ❯❯ 🔥*

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`

    const imageBuffer = await (async () => {
        try {
            const res = await axios.get(MENU_IMAGE, { responseType: "arraybuffer" })
            return await sharp(res.data)
                .resize(2560, 1440, {
                    fit: "cover",
                    position: "centre"
                })
                .toBuffer()
        } catch (e) {
            console.log("🎬 [MENU IMAGE] Resize error:", e)
            return null
        }
    })()

    const sentMsg = await conn.sendMessage(m.chat, {
        image: imageBuffer ? imageBuffer : { url: MENU_IMAGE },
        caption: menuText,
        headerType: 4
    }, { quoted: mek })

    menuMsgId = sentMsg.key.id
})


cmd({ on: "body" }, async (conn, mek, m, { body, isGroup, isCmd, reply, sender, from }) => {

    try {
        const isOwner = sender === OWNER_LID || sender.includes(OWNER_NUMBER) || m.fromMe
        const text = body ? body.toLowerCase() : ""

        const replyPath = path.join(__dirname, '../lib/auto_reply.json');
        const voicePath = path.join(__dirname, '../lib/auto_voice.json');

        const CURRENT_SETTINGS = getLiveSettings();

        if (CURRENT_SETTINGS.ALWAYS_ONLINE) {
            await conn.sendPresenceUpdate('available', from)
        } else {
            await conn.sendPresenceUpdate('unavailable', from)
        }

        let senderIsAdmin = false;

        if (isGroup) {
            const groupMetadata = await conn.groupMetadata(from).catch(() => null);
            if (groupMetadata) {
                const participants = groupMetadata.participants || [];
                const senderObj = participants.find(p => p.id === sender);
                senderIsAdmin = senderObj ? (senderObj.admin === 'admin' || senderObj.admin === 'superadmin') : false;
            }
        }

        if (isGroup && text.length > 0) {
            console.log(`🎬 [SCENE RECEIVED] Actor: ${sender} | Director: ${senderIsAdmin} | BadWord Guard: ${CURRENT_SETTINGS.ANTI_BAD}`);
        }

    
        if (CURRENT_SETTINGS.ANTI_BAD && isGroup && !senderIsAdmin && !isOwner) {
            const badWords = ['paka', 'naginawada', 'pakaya', 'pgy', 'tahukanna', 'bahukapn', 'ammata hukanna', 'athe gahapn', 'උට්ටො', 'උට්ට', 'හිකෙ', 'හැමිනෙනවා', 'කැරියා', 'pki', 'pakkaya', 'huthe', 'hutta', 'huththa', 'puca', 'pagor', 'tahike', 'tahukanna', 'apoo', 'ammat hukanna', 'belli', 'balli', 'balla', 'bella', 'kariyo', 'fuck', 'shit', 'bitch', 'asshole', 'motherfucker', 'pky', 'naginwd', 'puka sududa', 'wesi', 'gay', 'huththo']

            const messageWords = text.split(/\s+/);
            const hasBadWord = badWords.some(word => {
                const lowerWord = word.toLowerCase();
                return text.includes(lowerWord) || messageWords.some(msgWord => msgWord.startsWith(lowerWord) || msgWord.endsWith(lowerWord));
            });

            if (hasBadWord) {
                console.log(`🚨 [CUT!] Bad word detected from ${sender}. Cutting the scene...`);

                try {
                    await conn.sendMessage(from, { delete: mek.key })
                    console.log(`✅ [SCENE CUT] Message deleted from the reel.`);

                    warnCount[sender] = (warnCount[sender] || 0) + 1
                    console.log(`ℹ️ [TAKE ${warnCount[sender]}/3] ${sender} warning count updated.`);

                    if (warnCount[sender] >= 3) {
                        console.log(`🚷 [FINAL CUT] Removing ${sender} from the movie set.`);
                        await reply(`🚫 @${sender.split('@')[0]} has been *cut from the movie* for using bad words! 🎬 (3/3)`, { mentions: [sender] })
                        await conn.groupParticipantsUpdate(m.chat, [sender], 'remove');
                        warnCount[sender] = 0
                    } else {
                        await reply(`⚠️ *🎬 BAD WORD DETECTED!*\n🎥 Warning Take: ${warnCount[sender]}/3`, { mentions: [sender] })
                    }
                    return
                } catch (err) {
                    console.log(`⚠️ [DIRECTOR BYPASSED] Bot is not admin — bad word scene ignored.`);
                }
            }
        }

        if (CURRENT_SETTINGS.ANTI_LINK && isGroup && !senderIsAdmin && !isOwner) {
            const linkRegex = /chat\.whatsapp\.com|(https?:\/\/[^\s]+)/gi;
            if (linkRegex.test(body || '')) {
                console.log(`🔗 [LINK DETECTED] Link found from ${sender}. Cutting the scene...`);
                try {
                    await conn.sendMessage(from, { delete: mek.key })
                    console.log(`✅ [LINK CUT] Link removed from the reel.`);

                    linkWarnCount[sender] = (linkWarnCount[sender] || 0) + 1
                    console.log(`ℹ️ [LINK TAKE ${linkWarnCount[sender]}/3] ${sender} link warning updated.`);

                    if (linkWarnCount[sender] >= 3) {
                        console.log(`🚷 [FINAL CUT] Removing ${sender} for links.`);
                        await reply(`🚫 @${sender.split('@')[0]} has been *cut from the movie* for sharing links! 🎬 (3/3)`, { mentions: [sender] })
                        await conn.groupParticipantsUpdate(m.chat, [sender], 'remove');
                        linkWarnCount[sender] = 0
                    } else {
                        await reply(`⚠️ *🎬 LINKS ARE NOT ALLOWED IN THIS SCENE!*\n🎥 Warning Take: ${linkWarnCount[sender]}/3`, { mentions: [sender] })
                    }
                    return;
                } catch (err) {
                    console.log(`⚠️ [DIRECTOR BYPASSED] Bot is not admin — link scene ignored.`);
                }
            }
        }

   
        if (CURRENT_SETTINGS.ANTI_BOT && isGroup && !senderIsAdmin && !isOwner) {
            if (mek.key.id.startsWith("BAE5") || mek.key.id.length === 16 || sender.includes("bot")) {
                console.log(`🤖 [EXTRA DETECTED] Another bot in the scene: ${sender}`);
                try {
                    await conn.groupParticipantsUpdate(m.chat, [sender], 'remove');
                    await reply(`🚫 *🎬 Another Bot Entered The Scene! Kicking...* 🍿`)
                    return;
                } catch (err) {
                    console.log(`⚠️ [DIRECTOR BYPASSED] Bot is not admin — can't kick extra bot.`);
                }
            }
        }

        if (!isOwner) {
            if (CURRENT_SETTINGS.WORK_MODE === "gc" && !isGroup) return
            if (CURRENT_SETTINGS.WORK_MODE === "pc" && isGroup) return
            if (CURRENT_SETTINGS.WORK_MODE === "private") return
        }


        if (CURRENT_SETTINGS.AUTO_REPLY === true && fs.existsSync(replyPath)) {
            const replyData = JSON.parse(fs.readFileSync(replyPath, 'utf8'));
            for (const key in replyData) {
                if (text === key.toLowerCase()) {
                    await m.reply(replyData[key]);
                }
            }
        }

        if (CURRENT_SETTINGS.AUTO_VOICE === true && fs.existsSync(voicePath)) {
            const voiceData = JSON.parse(fs.readFileSync(voicePath, 'utf8'));
            for (const key in voiceData) {
                if (text === key.toLowerCase()) {
                    try {
                        await conn.sendPresenceUpdate('recording', from);
                        const audioUrl = voiceData[key];
                        const inputPath = path.join(tmpdir(), `temp_${Date.now()}.mp3`);
                        const outputPath = path.join(tmpdir(), `temp_${Date.now()}.opus`);

                        const response = await axios({ method: 'get', url: audioUrl, responseType: 'stream' });
                        const writer = fs.createWriteStream(inputPath);
                        response.data.pipe(writer);

                        await new Promise((resolve) => writer.on('finish', resolve));

                        exec(`"${ffmpegPath}" -i ${inputPath} -c:a libopus -b:a 64k -vbr on -f ogg ${outputPath}`, async (error) => {
                            if (error) {
                                console.error("🎬 [FFmpeg] Audio mix error:", error);
                                await conn.sendMessage(from, { audio: { url: audioUrl }, mimetype: "audio/mpeg", ptt: true }, { quoted: mek });
                            } else {
                                const buffer = fs.readFileSync(outputPath);
                                await conn.sendMessage(from, {
                                    audio: buffer,
                                    mimetype: 'audio/ogg; codecs=opus',
                                    ptt: true
                                }, { quoted: mek });

                                if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath);
                                if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
                            }
                        });
                    } catch (err) { console.log("🎬 [AUTO VOICE] Error:", err) }
                }
            }
        }

        if (CURRENT_SETTINGS.AUTO_READ) await conn.readMessages([m.key])

        if (!isCmd && !m.fromMe) {
            if (CURRENT_SETTINGS.AUTO_TYPING) await conn.sendPresenceUpdate('composing', from)
            if (CURRENT_SETTINGS.AUTO_RECORDING) await conn.sendPresenceUpdate('recording', from)
        }

  
        if (CURRENT_SETTINGS.ANTI_COMMAND && isGroup && isCmd && !isOwner && !senderIsAdmin) {
            try {
                await conn.sendMessage(from, { delete: mek.key })
                cmdWarnCount[sender] = (cmdWarnCount[sender] || 0) + 1

                if (cmdWarnCount[sender] >= 3) {
                    await reply(`🚫 @${sender.split('@')[0]} has been *cut from the movie* for using commands here! 🎬 (3/3)`, { mentions: [sender] })
                    await conn.groupParticipantsUpdate(m.chat, [sender], "remove")
                    cmdWarnCount[sender] = 0
                } else {
                    await reply(`⚠️ *🎬 COMMANDS ARE NOT ALLOWED IN THIS SCENE!*\n🎥 Message Deleted! Warning Take: ${cmdWarnCount[sender]}/3`, { mentions: [sender] })
                }
                return
            } catch (err) {
                console.log("🎬 [DIRECTOR BYPASSED] Bot is not admin — anti-command ignored.");
            }
        }


        if (m.quoted && m.quoted.id === menuMsgId && isOwner) {
            const inputVal = body.trim();
            let msg = "";
            let changed = false;

            const directSettings = {
                "1.1": { key: "AUTO_TYPING", value: "true", name: "🎥 Auto Typing ON" },
                "1.2": { key: "AUTO_TYPING", value: "false", name: "🎬 Auto Typing OFF" },

                "2.1": { key: "AUTO_RECORDING", value: "true", name: "🎥 Auto Recording ON" },
                "2.2": { key: "AUTO_RECORDING", value: "false", name: "🎬 Auto Recording OFF" },

                "3.1": { key: "CMD_ONLY_READ", value: "true", name: "🎥 Auto Read ON" },
                "3.2": { key: "CMD_ONLY_READ", value: "false", name: "🎬 Auto Read OFF" },

                "4.1": { key: "ALLWAYS_OFFLINE", value: "false", name: "🎥 Always Online ON" },
                "4.2": { key: "ALLWAYS_OFFLINE", value: "true", name: "🎬 Always Online OFF" },

                "5.1": { key: "ANTI_BAD", value: "true", name: "🎥 Anti Bad Word ON" },
                "5.2": { key: "ANTI_BAD", value: "false", name: "🎬 Anti Bad Word OFF" },

                "6.1": { key: "ANTI_BOT", value: "true", name: "🎥 Anti Bot ON" },
                "6.2": { key: "ANTI_BOT", value: "false", name: "🎬 Anti Bot OFF" },

                "7.1": { key: "WORK_TYPE", value: "private", name: "🎥 Work Mode: PRIVATE" },
                "7.2": { key: "WORK_TYPE", value: "group", name: "🎥 Work Mode: GROUP" },
                "7.3": { key: "WORK_TYPE", value: "inbox", name: "🎥 Work Mode: INBOX" },
                "7.4": { key: "WORK_TYPE", value: "public", name: "🎥 Work Mode: PUBLIC" },

                "8.1": { key: "XNXX_BLOCK", value: "true", name: "🎥 Anti Command ON" },
                "8.2": { key: "XNXX_BLOCK", value: "false", name: "🎬 Anti Command OFF" },

                "9.1": { key: "CHAT_BOT", value: "true", name: "🎥 Auto Reply ON" },
                "9.2": { key: "CHAT_BOT", value: "false", name: "🎬 Auto Reply OFF" },

                "10.1": { key: "AUTO_VOICE", value: "true", name: "🎥 Auto Voice ON" },
                "10.2": { key: "AUTO_VOICE", value: "false", name: "🎬 Auto Voice OFF" },

                "11.1": { key: "ANTI_LINK", value: "true", name: "🎥 Anti Link ON" },
                "11.2": { key: "ANTI_LINK", value: "false", name: "🎬 Anti Link OFF" },

                "12.1": { key: "MV_BLOCK", value: "true", name: "🎥 Movie Block ON" },
                "12.2": { key: "MV_BLOCK", value: "false", name: "🎬 Movie Block OFF" },

                "13.1": { key: "ANTI_DELETE", value: "true", name: "🎥 Anti Delete ON" },
                "13.2": { key: "ANTI_DELETE", value: "false", name: "🎬 Anti Delete OFF" },

                "14.1": { key: "ANTI_DELETE_TYPE", value: "chat", name: "🎥 Anti Delete Target: CHAT" },
                "14.2": { key: "ANTI_DELETE_TYPE", value: "inbox", name: "🎥 Anti Delete Target: INBOX" },

                "15.1": { key: "AUTO_REACT_STATUS", value: "true", name: "🎥 Status React ON" },
                "15.2": { key: "AUTO_REACT_STATUS", value: "false", name: "🎬 Status React OFF" },

                "16.1": { key: "STATUS_REACT_EMOJI", value: "random", name: "🎲 Status React Emoji: RANDOM" },
                "16.2": { key: "STATUS_REACT_EMOJI", value: "💗", name: "💗 Status React Emoji: 💗" },
                "16.3": { key: "STATUS_REACT_EMOJI", value: "❤️", name: "❤️ Status React Emoji: ❤️" },
                "16.4": { key: "STATUS_REACT_EMOJI", value: "🔥", name: "🔥 Status React Emoji: 🔥" }
            };

            if (directSettings[inputVal]) {
                const selection = directSettings[inputVal];

                await input(selection.key, selection.value);
                config[selection.key] = selection.value;

                msg = `🎬 Scene updated to *${selection.name}*`;
                changed = true;
            }

            if (changed) {
                await conn.sendMessage(from, { react: { text: "✔️", key: m.key } });
                await reply(`🎥 *Settings updated:*\n ${msg}`);

                await updb();
                await reply("🎬 *The movie set is reloading to apply the new scene...* 🍿");
                await delay(2000);
                process.exit(1);
            }
        }

    } catch (e) {
        console.error("🎬 [MOVIE BOT ERROR]", e)
    }
})