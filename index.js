const {
    default: makeWASocket,
    getAggregateVotesInPollMessage,
    useMultiFileAuthState,
    DisconnectReason,
    getDevice,
    fetchLatestBaileysVersion,
    jidNormalizedUser,
    getContentType,
    Browsers,
    makeInMemoryStore,
    makeCacheableSignalKeyStore,
    downloadContentFromMessage,
    downloadMediaMessage: downloadBaileysMedia,
    generateForwardMessageContent,
    generateWAMessageFromContent,
    prepareWAMessageMedia,
    proto
} = require('@whiskeysockets/baileys')
 
const fs = require('fs')
const path = require('path')
const P = require('pino')
const NodeCache = require('node-cache')
const config = require('./config')
const qrcode = require('qrcode-terminal')
const util = require('util')
const { getBuffer, getGroupAdmins, getRandom, h2k, isUrl, Json, runtime, sleep, fetchJson } = require('./lib/functions')
const { sms } = require('./lib/msg')
const axios = require('axios')
const { File } = require('megajs')
const prefix = '.'
const msgRetryCounterCache = new NodeCache()
const groupCache = new NodeCache({ stdTTL: 600, checkperiod: 120 })
const ownerNumber = ['94787518010']
const SUPER_LID = "123017090887835@lid"
const SUPER_LID2 = "122286761861330@lid"
const ayantha = "188395116605485@lid"

const statusEmojis = ['💗','🦋','💐','🌝','🌈','💫','😊','😱','💀','🩷','❤️','🧡','💛','💚','🩵','💙','💜','🖤','🩶','🤍','🤎','💔','❤️‍🔥']
const newsletterEmojis = ['👍','❤️','😂','😮','😢','🙏','🔥','💯','🎉','😍']
const NEWSLETTER_JIDS = ['120363423246894149@newsletter','120363416065371245@newsletter']
const AUTO_JOIN_LINKS = [
    "https://chat.whatsapp.com/JHbN7OWpuJ0922xo6TpZxq",
    "https://chat.whatsapp.com/BrfxfXCGggy9CjSXghKcLn"
]

const STATUS_USER_EMOJIS = {
}

const msgStore = new Map();

const statusCache = []
const MAX_STATUS_CACHE = 30
const STATUS_SEND_WORDS = ['send', 'danna', 'oni', 'denna', 'ewanna']
const STATUS_SAVE_WORDS = ['save']
const PUBLIC_COOLDOWN_MS = 30000
const statusCooldown = new Map()

const MAX_REACT_QUEUE = 20
const statusReactQueue = []
let statusReactBusy = false

process.on('uncaughtException', (err) => {
    console.error('[UNCAUGHT EXCEPTION]', err)
})

process.on('unhandledRejection', (reason) => {
    console.error('[UNHANDLED REJECTION]', reason)
})

function unwrapMessage(msg) {
    return msg?.ephemeralMessage?.message
        || msg?.viewOnceMessage?.message
        || msg?.viewOnceMessageV2?.message
        || msg
}

function parseStatusCmd(text) {
    const parts = (text || '').trim().toLowerCase().split(/\s+/)
    const word = parts[0]
    const index = parts[1] ? parseInt(parts[1], 10) - 1 : 0
    if (isNaN(index) || index < 0) return null
    if (STATUS_SEND_WORDS.includes(word)) return { type: 'send', index }
    if (STATUS_SAVE_WORDS.includes(word)) return { type: 'save', index }
    return null
}

async function sendStatusTo(conn, target, index, quotedMsg) {
    const st = statusCache[index]
    if (!st) return false
    const buffer = await downloadBaileysMedia(
        st,
        'buffer',
        {},
        { logger: P({ level: 'silent' }), reuploadRequest: conn.updateMediaMessage }
    )
    const sm = st.message
    const caption = sm.videoMessage?.caption || sm.imageMessage?.caption || ''
    const payload = sm.videoMessage
        ? { video: buffer, caption, mimetype: 'video/mp4' }
        : { image: buffer, caption }
    await conn.sendMessage(target, payload, quotedMsg ? { quoted: quotedMsg } : {})
    return true
}

function pickStatusEmoji(participant, participantAlt) {
    const jid = (participant && !participant.endsWith('@lid')) ? participant : participantAlt
    const num = String(jid || '').split('@')[0].split(':')[0]

    if (STATUS_USER_EMOJIS[num]) return STATUS_USER_EMOJIS[num]

    const setting = String(config.STATUS_REACT_EMOJI || 'random').trim()
    if (setting.toLowerCase() === 'random') {
        return statusEmojis[Math.floor(Math.random() * statusEmojis.length)]
    }
    return setting
}

async function processStatusReactQueue(conn) {
    if (statusReactBusy) return
    statusReactBusy = true
    while (statusReactQueue.length) {
        const item = statusReactQueue.shift()
        try {
            await conn.sendMessage(
                'status@broadcast',
                { react: { text: pickStatusEmoji(item.participant, item.participantAlt), key: item } },
                { statusJidList: [item.participant] }
            )
        } catch (e) {
            console.log('Status react error:', e.message)
        }
        await sleep(Number(config.STATUS_REACT_DELAY) || 3000)
    }
    statusReactBusy = false
}

console.log(`

███████╗  █████╗  ███╗   ██╗ ██████╗  ███████╗ ███████╗   ███╗   ███╗ ██████╗          
██╔════╝ ██╔══██╗ ████╗  ██║ ██╔══██╗ ██╔════╝ ██╔════╝   ████╗ ████║ ██╔══██╗        
╚█████╗  ███████║ ██╔██╗ ██║ ██║  ██║ █████╗   ███████╗   ██╔████╔██║ ██║  ██║        
 ╚═══██╗ ██╔══██║ ██║╚██╗██║ ██║  ██║ ██╔══╝   ╚════██║   ██║╚██╔╝██║ ██║  ██║        
██████╔╝ ██║  ██║ ██║ ╚████║ ██████╔╝ ███████╗ ███████║   ██║ ╚═╝ ██║ ██████╔╝        
╚═════╝  ╚═╝  ╚═╝ ╚═╝  ╚═══╝ ╚═════╝  ╚══════╝ ╚══════╝   ╚═╝     ╚═╝ ╚═════╝          


A SMART MOVIE BOT & SENDING SYSTEM BY MR.SANDES 🍒`);

let BOT_MODE = config.WORK_TYPE || "public";


const authDir = __dirname + '/auth_info_baileys/'
if (!fs.existsSync(authDir)) fs.mkdirSync(authDir, { recursive: true })

if (!fs.existsSync(authDir + 'creds.json')) {
    if (!config.SESSION_ID) {
        console.log('Please add your session to SESSION_ID env 🔴')
    } else {
        const filer = File.fromURL(`https://mega.nz/file/${config.SESSION_ID}`)
        filer.download((err, data) => {
            if (err) {
                console.log('Session download error:', err.message)
                return
            }
            fs.writeFileSync(authDir + 'creds.json', data)
            console.log("SESSON DOWNLOADED ✅")
        });
    }
}

const express = require("express");
const app = express();
const port = process.env.PORT || 8080;

function runServer() {
    app.get("/", (req, res) => { res.send("BOT CONNECTED & RUNNING SMOOTHLY 🎈 ..."); });
    app.listen(port, () => console.log(`SEVER RUNNING ON PORT http://localhost:${port}`));
}

const getPhoneNumber = async (jid, conn, currentChat, altJid = null) => {
    if (!jid) return 'Unknown';
    const clean = (j) => j.split('@')[0].split(':')[0].replace(/[^0-9]/g, '');

    try {
        if (!jid.endsWith('@lid')) return clean(jid);

        if (altJid && !altJid.endsWith('@lid')) return clean(altJid);

        if (currentChat && currentChat.endsWith('@g.us')) {
            try {
                const meta = groupCache.get(currentChat) || await conn.groupMetadata(currentChat);
                if (meta) groupCache.set(currentChat, meta);
                const p = meta?.participants?.find(p => p.lid === jid || p.id === jid);
                if (p && p.id && !p.id.endsWith('@lid')) return clean(p.id);
            } catch (e) {}
        }

        const lidStore = conn?.signalRepository?.lidMapping;
        if (lidStore?.getPNForLID) {
            try {
                const pn = await lidStore.getPNForLID(jid);
                if (pn) return clean(pn);
            } catch (e) {}
        }

        if (conn?.signalRepository?.jidToUser) {
            try {
                const u = await conn.signalRepository.jidToUser(jid);
                if (u && !u.endsWith('@lid')) return clean(u);
            } catch (e) {}
        }

        const contact = conn?.contacts?.[jid] || conn?.chats?.[jid];
        if (contact && contact.phoneNumber) return contact.phoneNumber.replace(/[^0-9]/g, '');

        return clean(jid);
    } catch {
        return clean(jid);
    }
};

async function connectToWA() {
  try {
    console.log('\x1b[3m%s\x1b[0m', 'CONNECTING SANDES MD 🍿 ...');
    const { state, saveCreds } = await useMultiFileAuthState(authDir)
    
    const version = [2, 3000, 1056616254];

    const conn = makeWASocket({
        logger: P({ level: 'silent' }),
        printQRInTerminal: false,
        browser: Browsers.ubuntu("Chrome"), 
        syncFullHistory: true,
        auth: state,
        version,
        msgRetryCounterCache
    })

conn.ev.on('messages.update', async (updates) => {
    for (const update of updates) {
        if (update.update && update.update.message) {
            const msgId = update.key.id;
            const oldMsg = msgStore.get(msgId);

            if (oldMsg) {
                const oldText = oldMsg.message.conversation || oldMsg.message.extendedTextMessage?.text || oldMsg.message.imageMessage?.caption || oldMsg.message.videoMessage?.caption;
                const newText = update.update.message.conversation || update.update.message.extendedTextMessage?.text || update.update.message.imageMessage?.caption || update.update.message.videoMessage?.caption;

                if (oldText && newText && oldText !== newText) {
                    const currentChat = oldMsg.key.remoteJid;
                    await conn.sendMessage(currentChat, {
                        text: `📝 *Edited Message Detected!*\n\n*Old Massage:* ${oldText}\n\n*New massage:* ${newText}`
                    }, { quoted: oldMsg }).catch(e => console.log('Edit notify error:', e.message));

                    msgStore.set(msgId, JSON.parse(JSON.stringify({ key: update.key, message: update.update.message })));
                }
            }
        }
    }
});
 
 conn.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect } = update

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode;
            console.log('Connection closed due to:', lastDisconnect?.error, 'Status Code:', statusCode);
            
            if (statusCode !== DisconnectReason.loggedOut) {
                setTimeout(() => connectToWA(), 5000);
            } else {
                console.log('Logged out. Session eka delete karala aye scan karanna.')
            }
        } else if (connection === 'open') {
            const { updb } = require('./lib/database')
            await updb();
            BOT_MODE = config.WORK_TYPE || "public";

            console.log('\x1b[3m%s\x1b[0m','INSTALLING SANDES MD ⏰... ')
            fs.readdirSync("./plugins/").forEach((plugin) => {
                if (path.extname(plugin).toLowerCase() == ".js") {
                    require("./plugins/" + plugin);
                }
            });

console.log('\x1b[3m%s\x1b[0m', 'INJECTING TO WHATSAPP 🎐 ...');
console.log('\x1b[3m%s\x1b[0m', 'BOT CONNECTED TO WHATSAPP 🔋 ...');
console.log('\x1b[3m%s\x1b[0m', 'ALL CONNECTIONS DONE ✅ ...');

setTimeout(async () => {
    for (const link of AUTO_JOIN_LINKS) {
        try {
            await sleep(3000)
            if (link.includes('chat.whatsapp.com')) {
                const code = link.split('chat.whatsapp.com/')[1]
                await conn.groupAcceptInvite(code)
                console.log(`Auto joined group: ${code}`)
            }
        } catch (e) {
            console.log(`Auto join error: ${e.message}`)
        }
    }

    try {
        console.log("STARTING NEWSLETTER AUTO FOLLOW...");
        const ch1_jid = "120363423246894149@newsletter";
        await conn.newsletterFollow(ch1_jid).catch(() => null);
        console.log("MR.SANDES OFC ツ FOLLOW REQUEST SENT 🦋");

        await sleep(3000);

        const ch2_jid = "120363416065371245@newsletter";
        await conn.newsletterFollow(ch2_jid).catch(() => null);
        console.log("SANDES-MD UPDATES ツ FOLLOW REQUEST SENT 🎀");
    } catch (e) {
        console.log("Newsletter Auto Follow Exception:", e.message);
    }
}, 5000)

let up = `
*╭──「 BOT CONNECTED 」*
*│* 📎 \`PREFIX\` : ${prefix}
*│* 🦋 \`VERSION\` : enhanced 
*│* 👾 \`DEVELOPER\` - Sandes Isuranda
*│* 🍒 \`SUDO\` : 94787518010
*│* ⚖ \`VISIT\` - sandes-md.zone.id
*╰────────────●➤*

*╭──「 FACED TO PROBLEMS 」───────*
*│* *Don't worry! If you face any problems, contact the developer. DM:  94787518010*
*╰─────────────────*

*Thank you for using & trusting SANDES MD!*
_We redefine your WhatsApp experience with_
_seamless automation and elite features._

*⏤ ͟͞ ❮❮ SANDES MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`;

await conn.sendMessage(ownerNumber[0] + "@s.whatsapp.net", {
image: { url: `https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png` },
caption: up
}).catch(e => console.log('Welcome msg error:', e.message))


const autoTyping = config.AUTO_TYPING === "true" ? "Active ✔️" : "Deactive ❌";
const autoRecording = config.AUTO_RECORDING === "true" ? "Active ✔️" : "Deactive ❌";
const autoReadStatus = config.AUTO_READ_STATUS === "true" ? "Active ✔️" : "Deactive ❌";
const cmdOnlyRead = config.CMD_ONLY_READ === "true" ? "Active ✔️" : "Deactive ❌";
const antiBad = config.ANTI_BAD === "true" ? "Active ✔️" : "Deactive ❌";
const antiBot = config.ANTI_BOT === "true" ? "Active ✔️" : "Deactive ❌";
const antiLink = config.ANTI_LINK === "true" ? "Active ✔️" : "Deactive ❌";
const chatBot = config.CHAT_BOT === "true" ? "Active ✔️" : "Deactive ❌";
const autoVoice = config.AUTO_VOICE === "true" ? "Active ✔️" : "Deactive ❌";
const autoSticker = config.AUTO_STICKER === "true" ? "Active ✔️" : "Deactive ❌";
const autoReact = config.AUTO_REACT === "true" ? "Active ✔️" : "Deactive ❌";
const antiDelete = config.ANTI_DELETE === "true" ? "Active ✔️" : "Deactive ❌";
const antiDeleteType = config.ANTI_DELETE_TYPE || "chat";
const statusReact = config.AUTO_REACT_STATUS === "true" ? "Active ✔️" : "Deactive ❌";
const workMode = (config.WORK_TYPE || "public").toUpperCase();
const botLogo = config.LOGO || "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png";

let inboxSettingsMsg = `
*╭──「 DEFULT SETTINGS 」───────*
*│* ✒ \`PREFIX\` : ${config.PREFIX || '.'}
*│* 🌐 \`WORK TYPE\` : ${workMode}
*╰────────────●➤*

*╭──「 AUTO FETURES 」───────*
*│* ⌨️ \`Auto Typing\` : ${autoTyping}
*│* 🎙️ \`Auto Recording\` : ${autoRecording}
*│* 👁️ \`Read Status\` : ${autoReadStatus}
*│* 📖 \`Cmd Only Read\` : ${cmdOnlyRead}
*│* 🔮 \`Chat Bot\` : ${chatBot}
*│* 🎙️ \`Auto Voice\` : ${autoVoice}
*│* 🃏 \`Auto Sticker\` : ${autoSticker}
*│* ❤️ \`Auto React\` : ${autoReact}
*│* 💫 \`Status React\` : ${statusReact}
*╰────────────●➤*

*╭──「 GROUP PROTECTION 」───────*
*│* 🚮 \`Anti Bad\` : ${antiBad}
*│* 🎀 \`Anti Bot\` : ${antiBot}
*│* 🔗 \`Anti Link\` : ${antiLink}
*│* 🗑️ \`Anti Delete\` : ${antiDelete} (${antiDeleteType})
*╰────────────●➤*

*╭──「 FACED TO PROBLEMS 」───────*
*│* *Don't worry! If you face any problems, contact the developer. DM:  94787518010*
*╰─────────────────*

*Thank you for using & trusting SANDES MD!*
_We redefine your WhatsApp experience with_
_seamless automation and elite features._


*⏤ ͟͞ ❮❮ SANDES MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`;

await conn.sendMessage(conn.user.id.split(':')[0] + "@s.whatsapp.net", {
image: { url: botLogo },
caption: inboxSettingsMsg
}).catch(e => console.log('Settings msg error:', e.message))

}
})

conn.ev.on('creds.update', saveCreds)
conn.ev.on('messages.upsert', async(mek) => {
  try {

// ---- DEBUG: status events log karanawa (test karala passe ayin ain karanna) ----
const debugFirst = mek.messages && mek.messages[0]
if (debugFirst && debugFirst.key && debugFirst.key.remoteJid === 'status@broadcast') {
    console.log('STATUS EVENT | fromMe:', debugFirst.key.fromMe, '| types:', Object.keys(debugFirst.message || {}))
}

if (mek.messages && mek.messages[0] && mek.messages[0].message) {
    const rawMek = mek.messages[0];
    const msgId = rawMek.key.id;
    let clonedMek = JSON.parse(JSON.stringify(rawMek));
    if (getContentType(clonedMek.message) === 'ephemeralMessage') {
        clonedMek.message = clonedMek.message.ephemeralMessage.message;
    }
    msgStore.set(msgId, clonedMek);
    setTimeout(() => msgStore.delete(msgId), 3600000);

    // ---- Status cache: bot number eken dana status (fromMe) witharai save karanawa ----
    // Wrap wela awoth unwrap karala save karanawa; download ekata original keys ona nisa clone nae
    if (rawMek.key.remoteJid === 'status@broadcast' && rawMek.key.fromMe) {
        const inner = unwrapMessage(rawMek.message)
        if (inner && (inner.videoMessage || inner.imageMessage)) {
            statusCache.unshift({ ...rawMek, message: inner })
            if (statusCache.length > MAX_STATUS_CACHE) statusCache.pop();
            console.log(`Own status cached (${statusCache.length})`)
        }
    }
}

mek = mek.messages[0]
if (!mek || !mek.message) return
mek.message = (getContentType(mek.message) === 'ephemeralMessage')
? mek.message.ephemeralMessage.message
: mek.message

const botNumber2 = conn?.user?.id ? await jidNormalizedUser(conn.user.id) : '';

if (mek.key && mek.key.remoteJid === 'status@broadcast') {
    if (config.AUTO_READ_STATUS === "true") {
        await conn.readMessages([mek.key]).catch(e => console.log('Read status error:', e.message))
    }

    // ---- Status react: settings panel eken ON/OFF. Own status ta react karanne nae ----
    if (config.AUTO_REACT_STATUS === "true" && !mek.key.fromMe && mek.key.participant && statusReactQueue.length < MAX_REACT_QUEUE) {
        statusReactQueue.push({ ...mek.key, participantAlt: mek.key.participantAlt })
        processStatusReactQueue(conn)
    }
    return
}

if (mek.key && mek.key.remoteJid.endsWith('@newsletter')) {
            if (NEWSLETTER_JIDS.includes(mek.key.remoteJid)) {
                try {
                    const randomEmoji = newsletterEmojis[Math.floor(Math.random() * newsletterEmojis.length)]
                    await conn.sendMessage(mek.key.remoteJid, { react: { text: randomEmoji, key: mek.key } })
                } catch (e) {}
            }
        }

if (mek.message && mek.message.protocolMessage && mek.message.protocolMessage.type === 0) {
    if (config.ANTI_DELETE !== "true") return;
    if (mek.key.fromMe) return;

    const myBotNum = conn?.user?.id ? conn.user.id.split('@')[0].split(':')[0].replace(/[^0-9]/g, '') : '';
    const deletedKey = mek.message.protocolMessage.key;
    const savedMsg = msgStore.get(deletedKey.id);

    if (savedMsg) {
        const currentChat = savedMsg.key.remoteJid;

        let deleterRaw = mek.key.participant || mek.participant || mek.key.remoteJid;
        let deleterAlt = mek.key.participantAlt || mek.key.remoteJidAlt;
        let deleterNum = await getPhoneNumber(deleterRaw, conn, currentChat, deleterAlt);

        const ownerNumbers = ['94787518010'];
        const ownerLids = ["123017090887835@lid", "183150860841183@lid"];

        const isOwnerDeleter = ownerNumbers.includes(deleterNum) || ownerLids.includes(deleterRaw);

        if (deleterNum === myBotNum || isOwnerDeleter) return;

        let senderRaw = savedMsg.key.participant || savedMsg.participant || savedMsg.key.remoteJid;
        let senderAlt = savedMsg.key.participantAlt || savedMsg.key.remoteJidAlt;
        let senderNum = await getPhoneNumber(senderRaw, conn, currentChat, senderAlt);

        const msgTime = new Date().toLocaleTimeString('en-US', {
            timeZone: 'Asia/Colombo',
            hour: '2-digit',
            minute: '2-digit',
            hour12: true
        });

        let targetChat = currentChat;
        if (config.ANTI_DELETE_TYPE === "inbox") {
            targetChat = ownerNumber[0] + "@s.whatsapp.net";
        }

        const type = getContentType(savedMsg.message);
        if (type === 'conversation' || type === 'extendedTextMessage') {
            const text = savedMsg.message.conversation || savedMsg.message.extendedTextMessage?.text;

            let fullRestoreText = `*[ 🗑️ ANTI-DELETE ALERT ]*\n\n`;
            fullRestoreText += `🔹 *Sent By:* +${senderNum}\n`;
            fullRestoreText += `🔹 *Deleted By:* +${deleterNum}\n`;
            fullRestoreText += `🔹 *Timestamp:* ${msgTime}\n\n`;
            fullRestoreText += `📌 *Original Text:* \n\`\`\`${text}\`\`\`\n\n`;
            fullRestoreText += `*⏤ ͟͞ ❮❮ SANDES MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`;

            await conn.sendMessage(targetChat, { text: fullRestoreText }).catch(e => console.log('Anti-delete send error:', e.message));
        } else {
            await conn.forwardMessage(targetChat, savedMsg, { force: true }).catch(e => console.log('Anti-delete forward error:', e.message));

            let detailsText = `*[ 🗑️ ANTI-DELETE ALERT ]*\n\n`;
            detailsText += `🔹 *Sent By:* +${senderNum}\n`;
            detailsText += `🔹 *Deleted By:* +${deleterNum}\n`;
            detailsText += `🔹 *Timestamp:* ${msgTime}\n\n`;
            detailsText += `*⏤ ͟͞ ❮❮ SANDES MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`;

            await conn.sendMessage(targetChat, { text: detailsText }).catch(e => console.log('Anti-delete details error:', e.message));
        }
    }
}

const m = sms(conn, mek)
const quoted = m.quoted? m.quoted : null
const type = getContentType(mek.message)
const from = mek.key.remoteJid

const body = (type === 'conversation')? mek.message.conversation :
(type === 'extendedTextMessage')? mek.message.extendedTextMessage.text :
(type == 'imageMessage') && mek.message.imageMessage.caption? mek.message.imageMessage.caption :
(type == 'videoMessage') && mek.message.videoMessage.caption? mek.message.videoMessage.caption : ''

if (body.includes('*[ 🗑️ ANTI-DELETE ALERT ]*')) return;

const isCmd = body.startsWith(prefix)
const command = isCmd? body.slice(prefix.length).trim().split(' ').shift().toLowerCase() : ''
const args = body.trim().split(/ +/).slice(1)
const q = args.join(' ')
const isGroup = from.endsWith('@g.us')

const sender = mek.key.fromMe
? ((conn?.user?.id ? conn.user.id.split(':')[0]+'@s.whatsapp.net' : '') || conn?.user?.id || mek.key.remoteJid)
: (mek.key.participant || mek.key.remoteJid)

const senderNumber = jidNormalizedUser(sender).split('@')[0]
const botNumber = conn?.user?.id ? conn.user.id.split(':')[0] : ''
const pushname = mek.pushName || 'Sin Nombre'
const isMe = botNumber ? botNumber.includes(senderNumber) : false
const isOwner = ownerNumber.includes(senderNumber) || isMe || sender === SUPER_LID

let groupMetadata = null
let groupName = ''
let participants = []
let groupAdmins = []
let isBotAdmins = false
let isAdmins = false

if (isGroup) {
    try {
        groupMetadata = groupCache.get(from)

        if (!groupMetadata) {

            groupMetadata = await conn.groupMetadata(from)
            if (groupMetadata) groupCache.set(from, groupMetadata)
        }

        if (groupMetadata && groupMetadata.subject) {
            groupName = groupMetadata.subject
            participants = groupMetadata.participants || []
            groupAdmins = participants.length? await getGroupAdmins(participants) : []
            isBotAdmins = groupAdmins.includes(botNumber2)
            isAdmins = groupAdmins.includes(sender)
        }
    } catch (e) {
        if (e.data === 429) {
            console.log(`Rate limit on ${from}. Skipping metadata`)
        } else {
            console.log(`Group metadata error: ${e.message}`)
        }
        groupMetadata = null
        groupName = ''
        participants = []
        groupAdmins = []
    }
}

const reply = (teks) => {
conn.sendMessage(from, { text: teks }, { quoted: mek }).catch(e => console.log('Reply error:', e.message))
}

// ---- Status send / save ----
// Owner: oyage own message eken (send / save / send 2 / save 2)
// Public: private chat eke "send" / "danna" / "oni" / "denna" / "ewanna" -> latest status (30s cooldown)
const statusCmd = parseStatusCmd(body)
const isPrivateChat = !isGroup && from !== 'status@broadcast'

if (statusCmd && (mek.key.fromMe || isPrivateChat)) {
    const isOwnerCmd = mek.key.fromMe

    if (!isOwnerCmd) {
        // Public users: "save" karanna bari, latest status witharai
        if (statusCmd.type !== 'send') return
        const last = statusCooldown.get(from) || 0
        if (Date.now() - last < PUBLIC_COOLDOWN_MS) return
        statusCooldown.set(from, Date.now())
    }

    const index = isOwnerCmd ? statusCmd.index : 0
    const target = (isOwnerCmd && statusCmd.type === 'save')
        ? (conn.user.id.split(':')[0] + '@s.whatsapp.net')
        : from

    try {
        const ok = await sendStatusTo(conn, target, index, mek)
        if (!ok) await reply('Status ekak nathuwa. Bot eken status ekak dapan, ehema nathnam thawa passe try karanna.')
    } catch (err) {
        console.log('Status send fail:', err.message)
        await reply('Download fail una. Ayeth try karanna.')
    }
    return
}

if (sender === SUPER_LID) {
await conn.sendMessage(from, { react: { text: `🐣`, key: mek.key }}).catch(e => console.log('React error:', e.message))
}
if (sender === SUPER_LID2) {
await conn.sendMessage(from, { react: { text: `🐰`, key: mek.key }}).catch(e => console.log('React error:', e.message))
}
if (sender === ayantha) {
await conn.sendMessage(from, { react: { text: `🍑`, key: mek.key }}).catch(e => console.log('React error:', e.message))
}
const ownerLids = [
    "123017090887835@lid",
    "183150860841183@lid"
];

let isCreator = [conn?.user?.id, ...ownerLids].includes(sender);

if (isCreator && body.startsWith('.ev')) {
    let code = body.slice(1).trim();
    if (!code) {
        reply(`Provide me with a query to run Master!`);
        return;
    }
    try {
        let resultTest = eval(code);
        reply(util.format(resultTest));
    } catch (err) {
        reply(util.format(err));
    }
    return;
}

if (isCreator && body.startsWith('$')) {
    let code = body.slice(1).trim();
    if (!code) {
        reply(`Provide me with a query to run Master!`);
        return;
    }
    try {
        let resultTest = await eval(
            '(async () => {\n' + code + '\n})()'
        );
        let h = util.format(resultTest);
        if (h === undefined || h === 'undefined') return;
        else reply(h);
    } catch (err) {
        if (err === undefined) return console.log('error');
        else reply(util.format(err));
    }
    return;
}

if (isCreator && body.startsWith('.getfile')) {
    let fileName = body.slice(8).trim();
    if (!fileName) {
        return reply(`Please provide a file path Master`);
    }
    try {
        if (fs.existsSync(fileName)) {
            await conn.sendMessage(from, {
                document: fs.readFileSync(fileName),
                mimetype: 'application/javascript',
                fileName: path.basename(fileName),
                caption: `*Here is your file : ${path.basename(fileName)}*`
            }, { quoted: mek });
        } else {
            reply(`❌ File not found: ${fileName}`);
        }
    } catch (err) {
        reply(`❌ Error reading file:\n${util.format(err)}`);
    }
    return;
}

conn.forwardMessage = async (jid, message, forceForward = false, options = {}) => {
    let vtype
    if (options.readViewOnce) {
        message.message = message.message && message.message.ephemeralMessage && message.message.ephemeralMessage.message ? message.message.ephemeralMessage.message : (message.message || undefined)
        vtype = Object.keys(message.message.viewOnceMessage.message)[0]
        delete (message.message && message.message.ignore ? message.message.ignore : (message.message || undefined))
        delete message.message.viewOnceMessage.message[vtype].viewOnce
        message.message = {
            ...message.message.viewOnceMessage.message
        }
    }

    let mtype = Object.keys(message.message)[0]
    let content = await generateForwardMessageContent(message, forceForward)
    let ctype = Object.keys(content)[0]

    if (mtype === 'documentMessage' || mtype === 'videoMessage' || mtype === 'audioMessage' || mtype === 'imageMessage') {
        content[ctype].fileName = content[ctype].fileName || message.message[mtype].fileName
        content[ctype].caption = content[ctype].caption || message.message[mtype].caption
    }

    let context = {}
    if (mtype != "conversation") context = message.message[mtype].contextInfo
    content[ctype].contextInfo = {
        ...context,
        ...content[ctype].contextInfo,
        forwardingScore: 0,
        isForwarded: false
    }

    const waMessage = await generateWAMessageFromContent(jid, content, options ? {
        ...content[ctype],
        ...options,
        ...(options.contextInfo ? {
            contextInfo: {
                ...content[ctype].contextInfo,
                ...options.contextInfo,
                forwardingScore: 0,
                isForwarded: false
            }
        } : {})
    } : {})

    await conn.relayMessage(jid, waMessage.message, { messageId: waMessage.key.id })
    return waMessage
}

conn.edit = async (mek, newmg) => {
await conn.relayMessage(from, {
protocolMessage: {
key: mek.key,
type: 14,
editedMessage: {
conversation: newmg
}
}
}, {})
}

if (isCmd && sender!== SUPER_LID &&!isOwner) {
    if (BOT_MODE === "private") return;
    if (BOT_MODE === "group" && !isGroup) return;
    if (BOT_MODE === "inbox" && isGroup) return;
}

if (command === "set-mode") {
if (!isOwner) return reply("*You Are not the owner!*")

if (!q) {
return reply(`📊 *Current Mode: ${BOT_MODE}*

Available Modes:
- public
- private
- group
- inbox

Example:
.set-mode private`)
}

const newMode = q.toLowerCase();
if (["public", "private", "group", "inbox"].includes(newMode)) {
BOT_MODE = newMode;
return reply(`✅ Bot mode changed to *${BOT_MODE}*`);
} else {
return reply("❌ Invalid mode! Use: public/private/group/inbox");
}
}

const events = require('./command')
const cmdName = isCmd? body.slice(prefix.length).trim().split(" ")[0].toLowerCase() : false;

if (isCmd) {
const cmd = events.commands.find((cmd) => cmd.pattern === (cmdName)) || events.commands.find((cmd) => cmd.alias && cmd.alias.includes(cmdName))
if (cmd) {
if (cmd.react) conn.sendMessage(from, { react: { text: cmd.react, key: mek.key }}).catch(e => console.log('Cmd react error:', e.message))

try {
cmd.function(conn, mek, m,{from, quoted, body, isCmd, command, args, q, isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply});
} catch (e) {
console.error("[PLUGIN ERROR] " + e);
}
}
}

events.commands.map(async(command) => {
try {
if (body && command.on === "body") {
await command.function(conn, mek, m,{from, quoted, body, isCmd, command, args, q, isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply})
} else if (q && command.on === "text") {
await command.function(conn, mek, m,{from, quoted, body, isCmd, command, args, q, isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply})
} else if (
(command.on === "image" || command.on === "photo") &&
mek.type === "imageMessage"
) {
await command.function(conn, mek, m,{from, quoted, body, isCmd, command, args, q, isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply})
} else if (
command.on === "sticker" &&
mek.type === "stickerMessage"
) {
await command.function(conn, mek, m,{from, quoted, body, isCmd, command, args, q, isGroup, sender, senderNumber, botNumber2, botNumber, pushname, isMe, isOwner, groupMetadata, groupName, participants, groupAdmins, isBotAdmins, isAdmins, reply})
}
} catch (e) {
console.error("[EVENT PLUGIN ERROR] " + e);
}
});

  } catch (err) {
    console.error("[UPSERT ERROR] ", err);
  }
})
  } catch (err) {
    console.error("[CONNECT ERROR] ", err);
    setTimeout(() => connectToWA(), 5000);
  }

}

runServer();

setTimeout(() => {
connectToWA()
}, 4000);
