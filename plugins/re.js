const config = require('../config');
const { cmd, commands } = require('../command');

cmd({
    pattern: "rename",
    alias: ["re"],
    desc: "Rename document caption instantly up to 2GB+ without forwarded tag",
    category: "convert",
    react: "⏳",
    filename: __filename
},
async (
    conn,
    mek,
    m,
    {
        from, quoted, body, isCmd, command, args, q, isGroup,
        sender, senderNumber, botNumber2, botNumber, pushname,
        isMe, isOwner, groupMetadata, groupName, participants,
        groupAdmins, isBotAdmins, isAdmins, reply
    }
) => {
    try {

        const newCaption = args.join(" ");
        if (!newCaption) {
            return reply("*Please reply to a document massage Whith new caption !*");
        }


        const targetMessage = m.quoted || quoted || m.message?.extendedTextMessage?.contextInfo?.quotedMessage;
        if (!targetMessage) {
            return reply("*Please reply to a document massage !*");
        }

        const msgStructure = m.quoted?.message || targetMessage;
        const contentCloned = JSON.parse(JSON.stringify(msgStructure));
        const mtype = Object.keys(contentCloned)[0];

        if (!mtype || !contentCloned[mtype]) {
            return reply("*No document massage found !*");
        }

        contentCloned[mtype].caption = `${newCaption}`;

        
        await conn.sendMessage(from, {
            forward: {
                key: m.quoted?.key || { id: m.quoted?.id, remoteJid: from },
                message: contentCloned
            },
            contextInfo: {
                forwardingScore: 0,
                isForwarded: false
            }
        }, { quoted: mek });

        await conn.sendMessage(from, { react: { text: '✔️', key: mek.key } });

    } catch (e) {
        console.log(e);
        reply("*Error !*");
    }
});
