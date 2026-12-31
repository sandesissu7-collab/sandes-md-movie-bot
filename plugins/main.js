const config = require('../config')
const os = require('os')
const axios = require('axios');
const mimeTypes = require("mime-types");
const fs = require('fs');
const path = require('path');
const { generateForwardMessageContent, prepareWAMessageFromContent, generateWAMessageContent, generateWAMessageFromContent } = require('@whiskeysockets/baileys');
const { cmd, commands } = require('../command')
const { getBuffer, getGroupAdmins, getRandom, h2k, isUrl, Json, runtime, sleep, fetchJson} = require('../lib/functions')
const https = require("https")
const { URL } = require('url');
const file_size_url = (...args) => import('file_size_url')
    .then(({ default: file_size_url }) => file_size_url(...args));

const { setDp, getImageBuffer } = require('../lib/dp-commands');

async function handleDp(conn, mek, m, from, args, mode, command) {
    const forMe = !from.endsWith('@g.us') || args[0] === 'me';
    const buf = await getImageBuffer(conn, mek);
    if (!buf) return conn.sendMessage(from, { text: `Reply to a photo with .${command}` }, { quoted: m });
    try {
        const done = await setDp(conn, forMe ? conn.user.id : from, buf, mode);
        const how = done === 'full' ? 'full size' : done === 'padded' ? 'on a square' : 'normal size';
        await conn.sendMessage(from, { text: `❏ *Picture Updated*\n${forMe ? 'Bot' : 'Group'} picture • ${how}` }, { quoted: m });
    } catch (e) {
        await conn.sendMessage(from, { text: `Could not update the picture: ${e.message}` }, { quoted: m });
    }
}

cmd({
    pattern: "fulldp1",
    react: "🧧",
    category: "owner",
    use: '.fulldp (reply to a photo)',
    filename: __filename
}, async (conn, mek, m, { from, args, isOwner, isMe }) => {
    if (!isMe && !isOwner) return;
    await handleDp(conn, mek, m, from, args, 'full', 'fulldp');
});

cmd({
    pattern: "fulldp",
    react: "🖼️",
    category: "owner",
    use: '.setdp (reply to a photo)',
    filename: __filename
}, async (conn, mek, m, { from, args, isOwner, isMe }) => {
    if (!isMe && !isOwner) return;
    await handleDp(conn, mek, m, from, args, 'normal', 'setdp');
});



cmd({
    pattern: "f",
    alias: ["forward", "sendall"],
    react:"📽",
    desc: "Forward images or documents/messages to JIDs and get a summary report",
    category: "owner",
    use: '.f < Jid address >',
    filename: __filename
},
async (conn, mek, m, { from, q, isOwner, isMe, reply }) => {
    try {
        
        if (!isMe && !isOwner) {
            return await reply(`*You Don't have Permission to use this command* ❗`)
        }

        
        if (!q || !m.quoted) {
            return await reply(`❌ *Please quote a message and provide JID(s)*\n\n*Example: .f jid1,jid2*`)
        }

        const jids = q.split(',').map(jid => jid.trim());
        const quotedMsg = m.quoted;
        const msgType = quotedMsg.type;
        
        let successJids = [];

        for (const jid of jids) {
            try {
                
                if (msgType === "imageMessage") {
                    const cap = quotedMsg.imageMessage?.caption || '';
                    let image = await quotedMsg.download();
                    await conn.sendMessage(jid, { image: image, caption: cap });
                } 
                
 else {
                    let message = {};
                    message.key = {
                        remoteJid: from,
                        fromMe: true,
                        id: quotedMsg.id,
                        participant: conn.user.id.split(':')[0]
                    };

                    if (quotedMsg.documentWithCaptionMessage?.message?.documentMessage) {
                        quotedMsg.documentWithCaptionMessage.message.documentMessage.fileName = quotedMsg.documentWithCaptionMessage.message.documentMessage.fileName;
                    }
                    
                    message.message = quotedMsg;
                    await conn.forwardMessage(jid, message, false);
                }

                successJids.push(jid); 
                await sleep(1000);

            } catch (err) {
                console.log(`Failed to send to ${jid}:`, err);
               
            }
        }

       
        if (successJids.length > 0) {
            let report = `*✅ File sent to:*\n`;
            successJids.forEach(sJid => {
                report += `• ${sJid}\n`;
            });
            
            await reply(report);
            m.react("✔️");
        } else {
            await reply ("❌ *Failed to forward to any of the provided JIDs.*");
        }

    } catch (e) {
        console.log(e);
        return reply('Error: ' + e.message);
    }
});
