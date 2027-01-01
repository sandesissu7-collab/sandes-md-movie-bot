const config = require('../config')
const { cmd } = require('../command')
const os = require("os")
const { runtime, sleep } = require('../lib/functions')
const fs = require('fs')
const { exec } = require('child_process')
const axios = require('axios')
const ffmpegPath = require('ffmpeg-static')
const sharp = require("sharp")

cmd({
    pattern: "alive",
    desc: "Movie bot alive check with voice & text",
    react: "🎬",
    category: "main",
    filename: __filename
},
async (conn, mek, m, { from, pushname }) => {
    try {

        const movieQuotes = [
            "🎥 \"Life is like a movie — make yours a blockbuster.\"",
            "🍿 \"Every great story starts with a single scene.\"",
            "🎞️ \"Don't pause your dreams — press play.\"",
            "⭐ \"You are the hero of your own movie.\"",
            "🎬 \"Lights. Camera. Action. Your story begins now.\"",
            "🌌 \"Some movies end, but the best ones live forever.\"",
            "🎭 \"Play your role so well the world remembers your name.\"",
            "🔥 \"No rewinds — only new scenes ahead.\""
        ];
        const randomQuote = movieQuotes[Math.floor(Math.random() * movieQuotes.length)];

        await conn.sendPresenceUpdate('recording', from)

        const audioUrl = "https://saviya-kolla-database.vercel.app/AUDIO/1769602714131_d5higo.mp3"
        const inputPath = `./temp_alive_${Date.now()}.mp3`
        const outputPath = `./temp_alive_${Date.now()}.opus`

        const response = await axios({
            method: 'get',
            url: audioUrl,
            responseType: 'stream'
        })

        const writer = fs.createWriteStream(inputPath)
        response.data.pipe(writer)

        writer.on('finish', () => {
            exec(`"${ffmpegPath}" -i ${inputPath} -c:a libopus -b:a 64k -vbr on -f ogg ${outputPath}`, async (error) => {
                if (error) {
                    console.error("FFmpeg Error:", error)
                    await conn.sendMessage(from, { audio: { url: audioUrl }, mimetype: "audio/mpeg", ptt: true }, { quoted: mek })
                } else {
                    const buffer = fs.readFileSync(outputPath)
                    await conn.sendMessage(from, {
                        audio: buffer,
                        mimetype: 'audio/ogg; codecs=opus',
                        ptt: true
                    }, { quoted: mek })
                }

                if (fs.existsSync(inputPath)) fs.unlinkSync(inputPath)
                if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath)
            })
        })

        await sleep(1000)

        await conn.sendPresenceUpdate('composing', from)

        let aliveText = `
🎬 *HELLO ${pushname} — SANDES MOVIE BOT IS ALIVE!* 🍿

*╭──「 🎥 MOVIE QUOTE OF THE DAY 」*
*│* 💡 \`QUOTE\` : *${randomQuote}*
*╰────────────●➤*

*╭──「 🎞️ SYSTEM INFORMATION 」*
*│* 📌 \`STATUS\` : *Active & Running*
*│* 📟 \`RUNTIME\` : *${runtime(process.uptime())}*
*│* 📂 \`RAM USAGE\` : *${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)}MB / ${(os.totalmem() / 1024 / 1024).toFixed(2)}MB*
*│* ✈ \`HOST\` : *${os.hostname()}*
*╰────────────●➤*

*╭──「 🎥 BOT VERSIONS 」*
*│* 🤖 \`BOT VERSION\` : *SANDES MOVIE V4.0*
*│* ✔️ \`LAST UPDATE\` : *Movie Engine + Cinesubz & Sinhalasub Support*
*╰────────────●➤*

*╭──「 🌐 DEPLOY & MORE 」*
*│* 🔥 \`DEPLOY\` : *sandes-md.zone.id*
*│* 📍 \`TUTORIAL\` : *https://youtu.be/E1mYVRFpx6U?si=ctc8eZlr-YZ5FPcy*
*╰────────────●➤*

🍿 \`REPLY THE NUMBER BELOW\` 🔢

01 ❯❯ 🎬 MOVIE MENU
02 ❯❯ ⚡ BOT SPEED
03 ❯❯ 📁 MAIN MENU

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`

        const imageBuffer = await (async () => {
            try {
                const res = await axios.get(config.ALIVE_IMG, { responseType: "arraybuffer" })
                return await sharp(res.data)
                    .resize(2560, 1440, {
                        fit: "cover",
                        position: "centre"
                    })
                    .toBuffer()
            } catch (e) {
                console.log("Image resize error:", e)
                return null
            }
        })()

        const sentAlive = await conn.sendMessage(from, {
            image: imageBuffer ? imageBuffer : { url: config.ALIVE_IMG },
            caption: aliveText,
            headerType: 4
        }, { quoted: mek })

        await conn.sendPresenceUpdate('paused', from)

        const aliveMsgId = sentAlive.key.id
        const aliveHandler = async (msgData) => {
            const msg = msgData.messages[0]
            if (!msg?.message) return
            const replyId = msg.message.extendedTextMessage?.contextInfo?.stanzaId
            const text = msg.message.conversation || msg.message.extendedTextMessage?.text
            if (replyId !== aliveMsgId) return

            if (text === "1" || text === "01") {
                await conn.sendMessage(from, {
                    text: `🎬 *MOVIE MENU*\n\n🎥 .cinesub — Cinesubz movies\n🎥 .cinetv — Cinesubz TV shows\n🎥 .sinhalasub — Sinhalasub.lk movies\n🎥 .movie — Search & download movies\n🎥 .tv — TV series\n🎥 .anime — Animeheaven anime\n🎥 .baiscope — Baiscope.lk movies\n🎥 .moviepro — Moviebox movies\n🎥 .subtitle — Movie & TV subtitles\n\n*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`
                }, { quoted: msg })
            } else if (text === "2" || text === "02") {
                await conn.sendMessage(from, { text: `⚡ *Pong!* ${Date.now() - mek.messageTimestamp * 1000}ms` }, { quoted: msg })
            } else if (text === "3" || text === "03") {
                await conn.sendMessage(from, { text: ".menu" })
            }
        }
        conn.ev.on("messages.upsert", aliveHandler)
        setTimeout(() => conn.ev.off("messages.upsert", aliveHandler), 300000)

    } catch (e) {
        console.log(e)
    }
})

/* ============================================================
   🎬 MENU COMMAND — SANDES MOVIE MD (ALL COMMANDS)
============================================================ */
cmd({
    pattern: "menu",
    desc: "Movie bot menu with all commands",
    react: "🎬",
    category: "main",
    filename: __filename
},
async (conn, mek, m, { from, pushname }) => {
    try {

        await conn.sendPresenceUpdate('composing', from)

        let menuText =
`🎬 *HELLO ${pushname}* 🍿

✨ *SANDES MOVIE MD — V4 NEXT GEN'Z MOVIE BOT* 🔥

*╭───「 🎥 BOT INFORMATION 」*
*│* 👤 \`USER\`     : *${pushname}*
*│* ⏰ \`UPTIME\`   : *${runtime(process.uptime())}*
*│* ⚡ \`VERSION\`  : *MOVIE-BOT*
*│* 💾 \`RAM USAGE\`: *${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)}MB / ${(os.totalmem() / 1024 / 1024).toFixed(2)}MB*
*│* 👨‍💻 \`OWNER\`   : *MR.SANDES* 🍒
*│* 📦 \`COMMANDS\` : *65+ MOVIE & TOOLS CMD*
*│* 🟢 \`MODE\`     : *${config.WORK_TYPE}*
*╰─────────────●➤*

🍿 *REPLY THE NUMBER BELOW* 🔢

🎬 01 |❯❯ 🎥 MOVIE MENU
⚙️ 02 |❯❯ 🛠 MOVIE ADMIN MENU
🔄 03 |❯❯ 🎞️ CONVERT MENU
🔧 04 |❯❯ 🛠️ TOOLS MENU

🌐 *Web:* sandes-md.zone.id
📂 *Github:* https://github.com/teach-sandes/SANDES-MD-V3-NEW

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`

        const menuBuffer = await (async () => {
            try {
                const res = await axios.get("https://database.ominisave.store/image/OMINISAVE_1797106811504_VRQJUD.png", { responseType: "arraybuffer" })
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

        const sentMenu = await conn.sendMessage(from, {
            image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1797106811504_VRQJUD.png" },
            caption: menuText,
            headerType: 4
        }, { quoted: mek })

        await conn.sendPresenceUpdate('paused', from)

        const menuMsgId = sentMenu.key.id
        const handler = async (msgData) => {
            try {
                const msg = msgData.messages[0]
                if (!msg?.message) return
                const replyId = msg.message.extendedTextMessage?.contextInfo?.stanzaId
                const text = msg.message.conversation || msg.message.extendedTextMessage?.text
                if (!text || replyId !== menuMsgId) return
                const fromUser = msg.key.remoteJid
                const menuImageBuffer = menuBuffer

                await conn.sendMessage(fromUser, { react: { text: "🎬", key: msg.key } })
                await conn.sendPresenceUpdate('composing', fromUser)

                const IMG = menuImageBuffer ? menuImageBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1797106811504_VRQJUD.png" }

                if (text === "1" || text === "01") {
                    return conn.sendMessage(fromUser, {
                        image: IMG,
                        caption: `
*╭────「 🎥 MOVIE MENU 」*
*│* ◈ \`RAM USAGE\` : *${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)}MB / ${(os.totalmem() / 1024 / 1024).toFixed(2)}MB*
*│* ◈ \`USER\` : *${pushname}*
*│* ◈ \`TOTAL\` : *19 CMD*
*╰─────────────●➤*

*╭────────────────────●➤*
*│*  🎥 Command - .cinesub
*│*  🛠️ Usage - Cinesubz movies
*│*  🎥 Command - .sinhalasub
*│*  🛠️ Usage - Sinhalasub.lk movies
*│*  🎥 Command - .films360
*│*  🛠️ Usage - Films360 movies
*│*  🎥 Command - .films360tv
*│*  🛠️ Usage - Films360 TV shows
*│*  🎥 Command - .moviebox
*│*  🛠️ Usage - Moviebox movies
*│*  🎥 Command - .baiscope
*│*  🛠️ Usage - Baiscope.lk movies
*│*  🎥 Command - .cinetv
*│*  🛠️ Usage - Cinesubz TV shows
*│*  🎥 Command - .animeheaven
*│*  🛠️ Usage - Animeheaven anime
*│*  🎥 Command - .viki
*│*  🛠️ Usage - Viki movies
*│*  🎥 Command - .pupilvideo
*│*  🛠️ Usage - Pupilvideo cartoons
*│*  🎥 Command - .cartoonslk
*│*  🛠️ Usage - Cartoons.lk cartoons
*│*  🎥 Command - .lankasubz
*│*  🛠️ Usage - Lankasubz movies
*│*  🎥 Command - .sinhalacartoons
*│*  🛠️ Usage - Sinhala Cartoons
*│*  🎥 Command - .fzmovie
*│*  🛠️ Usage - Fzmovie movies
*│*  🎥 Command - .bilibili
*│*  🛠️ Usage - Bilibili videos
*│*  🎥 Command - .animegg
*│*  🛠️ Usage - Animegg anime
*│*  🎥 Command - .anikoto
*│*  🛠️ Usage - Anikoto anime
*│*  🎥 Command - .9jarocks
*│*  🛠️ Usage - 9jarocks movies
*│*  🎥 Command - .moviesublk
*│*  🛠️ Usage - MovieSub.lk movies
*╰────────────●➤*

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`
                    }, { quoted: msg })
                }

                if (text === "2" || text === "02") {
                    return conn.sendMessage(fromUser, {
                        image: IMG,
                        caption: `
*╭────「 ⚙️ MOVIE ADMIN MENU 」*
*│* ◈ \`RAM USAGE\` : *${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)}MB / ${(os.totalmem() / 1024 / 1024).toFixed(2)}MB*
*│* ◈ \`USER\` : *${pushname}*
*│* ◈ \`TOTAL\` : *08 CMD*
*╰─────────────●➤*

*╭────────────────────●➤*
*│*  🎬 Command - .apply
*│*  🛠️ Usage - Join movie groups from invite links
*│*  🎥 Command - .setmvjids
*│*  🛠️ Usage - Set send/series/request JIDs
*│*  🟢 Command - .mvon
*│*  🛠️ Usage - Turn movie system ON
*│*  🔴 Command - .mvoff
*│*  🛠️ Usage - Turn movie system OFF
*│*  👋 Command - .mvwelcome
*│*  🛠️ Usage - Send movie group welcome message
*│*  ⏰ Command - .mvtime
*│*  🛠️ Usage - Set auto open/close time
*│*  🗑 Command - .removejid
*│*  🛠️ Usage - Remove saved movie JIDs
*│*  ⚙️ Command - .mvsettings
*│*  🛠️ Usage - Open movie bot settings panel
*╰────────────●➤*

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`
                    }, { quoted: msg })
                }

                if (text === "3" || text === "03") {
                    return conn.sendMessage(fromUser, {
                        image: IMG,
                        caption: `
*╭────「 🎞️ CONVERT MENU 」*
*│* ◈ \`RAM USAGE\` : *${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)}MB / ${(os.totalmem() / 1024 / 1024).toFixed(2)}MB*
*│* ◈ \`USER\` : *${pushname}*
*│* ◈ \`TOTAL\` : *25 CMD*
*╰─────────────●➤*

*╭────────────────────●➤*
*│*  🎤 Command - .toptt
*│*  🛠️ Usage - Convert to voice note
*│*  🎵 Command - .tomp3
*│*  🛠️ Usage - Convert to MP3
*│*  🎬 Command - .tomp4
*│*  🛠️ Usage - Convert to normal video
*│*  🖼️ Command - .toimage
*│*  🛠️ Usage - Sticker to image
*│*  ✨ Command - .sticker
*│*  🛠️ Usage - Image or GIF to sticker
*│*  🏷️ Command - .take
*│*  🛠️ Usage - Change sticker pack & author
*│*  🔊 Command - .bass
*│*  🛠️ Usage - Apply bass boost to audio
*│*  🎞️ Command - .togif
*│*  🛠️ Usage - Convert video/sticker to GIF
*│*  🔇 Command - .mute
*│*  🛠️ Usage - Remove audio from video
*│*  🖼️ Command - .setthumb
*│*  🛠️ Usage - Attach thumbnail to document
*│*  📄 Command - .todoc
*│*  🛠️ Usage - Convert any media to document
*│*  ⚙️ Command - .runfile
*│*  🛠️ Usage - Run commands inside a document
*│*  ✨ Command - .audiosticker
*│*  🛠️ Usage - Make audio sticker from video
*│*  🔊 Command - .toaudio
*│*  🛠️ Usage - Extract audio from video
*│*  ⏪ Command - .reverse
*│*  🛠️ Usage - Reverse audio or video
*│*  ⏩ Command - .speed
*│*  🛠️ Usage - Change audio speed
*│*  ✂️ Command - .trim
*│*  🛠️ Usage - Trim audio/video
*│*  🔊 Command - .volume
*│*  🛠️ Usage - Change audio volume
*│*  ⭕ Command - .circle
*│*  🛠️ Usage - Make circular image
*│*  🪄 Command - .crop
*│*  🛠️ Usage - Crop video/image to square
*│*  🖼️ Command - .audioimage
*│*  🛠️ Usage - Image + Audio → Video
*│*  📕 Command - .topdf
*│*  🛠️ Usage - Convert image to PDF
*╰────────────●➤*

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`
                    }, { quoted: msg })
                }

                if (text === "4" || text === "04") {
                    return conn.sendMessage(fromUser, {
                        image: IMG,
                        caption: `
*╭────「 🛠️ TOOLS MENU 」*
*│* ◈ \`RAM USAGE\` : *${(process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2)}MB / ${(os.totalmem() / 1024 / 1024).toFixed(2)}MB*
*│* ◈ \`USER\` : *${pushname}*
*│* ◈ \`TOTAL\` : *14 CMD*
*╰─────────────●➤*

*╭────────────────────●➤*
*│*  🌐 Command - .urldl
*│*  🛠️ Usage - Download media from URL
*│*  📸 Command - .ssweb
*│*  🛠️ Usage - Screenshot a website
*│*  🔗 Command - .tourl
*│*  🛠️ Usage - Upload media and get URL
*│*  🔐 Command - .base64
*│*  🛠️ Usage - Encode/decode base64
*│*  🧮 Command - .hash
*│*  🛠️ Usage - Hash text or file
*│*  ➗ Command - .calc
*│*  🛠️ Usage - Calculate math expression
*│*  🔗 Command - .shorturl
*│*  🛠️ Usage - Shorten a URL
*│*  📱 Command - .qr
*│*  🛠️ Usage - Make QR code from text/URL
*│*  🌍 Command - .trt
*│*  🛠️ Usage - Translate text
*│*  🌐 Command - .ipinfo
*│*  🛠️ Usage - IP address info
*│*  ⚡ Command - .ping2
*│*  🛠️ Usage - Bot response time
*│*  🔍 Command - .stickerinfo
*│*  🛠️ Usage - Read sticker pack metadata
*╰────────────●➤*

*⏤ ͟͞ ❮❮ SANDES MOVIE MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`
                    }, { quoted: msg })
                }

                await conn.sendMessage(fromUser, {
                    text: "*🎬 Oops ❗ Invalid scene! Reply only 01 - 04*"
                }, { quoted: msg })

            } catch (err) {
                console.log("🎬 [REPLY ERROR]", err)
            }
        }

        conn.ev.on("messages.upsert", handler)

        setTimeout(() => {
            conn.ev.off("messages.upsert", handler)
        }, 300000)

    } catch (e) {
        console.log("🎬 [MENU ERROR]", e)
    }
})
