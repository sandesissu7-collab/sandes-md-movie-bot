const config = require('../config');
const { cmd } = require('../command');
const os = require("os");
const { runtime } = require('../lib/functions');
const axios = require('axios');
const sharp = require("sharp");
 
function detectHost() {
    if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_STATIC_URL) {
        return "RAILWAY 🚇";
    }
    if (process.env.DYNO) {
        return "HEROKU 🟣";
    }
    if (process.env.GITHUB_ACTIONS) {
        return "GITHUB WORKFLOWS 🐙";
    }
    if (process.env.SSH_CONNECTION || process.env.SSH_CLIENT) {
        return "VPS 🖥";
    }
    if (process.env.REPL_ID) {
        return "REPLIT 🟠";
    }
    if (process.env.PROJECT_DOMAIN) {
        return "GLITCH 💨";
    }
    return "Unknown / Localhost ";
}

cmd({
    pattern: "system",
    alias: ["status", "info"],
    desc: "Check uptime, RAM, CPU, OS and system info",
    category: "main",
    react: "⚙️",
    filename: __filename
},
async (conn, mek, m, { from, pushname, reply }) => {
    try {
        const host = detectHost();
        const hostname = os.hostname();
        const cpus = os.cpus();
        const cpuModel = cpus[0].model;
        const cpuCores = cpus.length;
        const cpuSpeed = cpus[0].speed; 
        const osType = os.type();      
        const platform = os.platform();
        const release = os.release();
        const usedRam = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2);
        const totalRam = (os.totalmem() / 1024 / 1024).toFixed(2);
     
    await conn.sendPresenceUpdate('composing', from);
    

        let status = `
*╭━━〔 SYSTEM INFORMATION 〕━━━━━━╮*
*│* 🦹‍♂️ \`USER\` : ${pushname}
*│* 👨‍💻 \`OWNER\` : MR.SANDES 🍒
*╰━━━━━━━━━━━━━━━━━━━━━━╯*

*╭━━〔 PLATFORM DETAILS 〕━━━━━━╮*
*│* ⏰ \`UPTIME\` : ${runtime(process.uptime())}
*│* 💾 \`RAM\` : ${usedRam}MB / ${totalRam}MB
*╰━━━━━━━━━━━━━━━━━━╯*
*│*
*│* 🔮 \`CPU\` : ${cpuModel}
*│* 🧠 \`CORES\` : ${cpuCores}
*╰━━━━━━━━━━━━━━━━━╯*
*│*
*│* ⚡ \`SPEED\` : ${cpuSpeed} MHz
*│* 💻 \`OS\` : ${osType}
*╰━━━━━━━━━━━━━━━━━━╯*
*│*
*│* 📦 \`PLATFORM\` : ${platform}
*│* ☢ \`VERSION\` : ${release}
*╰━━━━━━━━━━━━━━━━━╯*
*│*
*│* ⚙️ \`HOST\` : ${host}
*│* 🖥️ \`HOSTNAME\` : ${hostname}
*╰━━━━━━━━━━━━━━━━━━╯*

*⏤ ͟͞ ❮❮ SANDES MD BY MR.SANDES ツ ❯❯ ⏤ ヤ*`;
        
 const menuBuffer = await (async () => {
            try {
                const res = await axios.get("https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png", { responseType: "arraybuffer" })
                return await sharp(res.data)
                    .resize(2560, 1440, {
                        fit: "cover",
                        position: "centre"
                    })
                    .toBuffer()
            } catch (e) {
                console.log("Menu image resize error:", e)
                return null
            }
        })()

        const sentMenu = await conn.sendMessage(from, { 
            image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png" },
            caption: status,
            headerType: 4 
        }, { quoted: mek })
        
    } catch (e) {
        console.log(e);
        reply(String(e));
    }
});

cmd({
    pattern: "repo",
    alias: ["script", "bot"],
    desc: "Check uptime, RAM, CPU, OS and system info",
    category: "main",
    react: "🐣",
    filename: __filename
},
async (conn, mek, m, { from, pushname, reply }) => {
    try {
     
        await conn.sendPresenceUpdate('composing', from);
    
        let status2 = `
*⦁⦂⦁━┉━┉━┉━┉━┉━┉━┉━┉━┉━┉━┉━⦁⦂⦁*     

👋 HELLOW THERE I'M SANDES 〽D 

*╭━〔 DEPLOY SOURCES 〕━━━━━━╮*
*│* 📂 \`GITHUB REPO\` : https://github.com/isurahupa-tech/SANDES-MD-V2
*│* 🔮 \`WHATSAPP CHANEL\` : https://whatsapp.com/channel/0029VbAEkzNFi8xevDsbJS1L
*│* 🌐 \`OFFICIAL WEB\` : https://sandes-md.zone.id
*╰━━━━━━━━━━━━━╯*

*╭━〔 DEPLOY TURTORAILS 〕━━━━╮*
*│* 🎥 \`TURTORIAL\` : https://youtu.be/E1mYVRFpx6U?si=ctc8eZlr-YZ5FPcy
*╰━━━━━━━━━━━━━╯*

*⦁⦂⦁━┉━┉━┉━┉━┉━┉━┉━┉━┉━┉━┉━⦁⦂⦁* 

*SANDES 〽D ㋡ 2026 | All Rights Reseved*`;
        
 const menuBuffer = await (async () => {
            try {
                const res = await axios.get("https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png", { responseType: "arraybuffer" })
                return await sharp(res.data)
                    .resize(2560, 1440, {
                        fit: "cover",
                        position: "centre"
                    })
                    .toBuffer()
            } catch (e) {
                console.log("Menu image resize error:", e)
                return null
            }
        })()

            /*await conn.sendMessage(from, { 
            image: menuBuffer ? menuBuffer : { url: "https://upld.zone.id/uploads/d4i0x5iq/sandes-md-v2.webp" },
            caption: status2,
            headerType: 4 
        }, { quoted: mek })
*/
           const sentMenu = await conn.sendMessage(
            from,
            {
            image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png" },
            caption: status2,
            contextInfo: {
            mentionedJid: [m.sender],
            forwardingScore: 999,
            isForwarded: true,
            forwardedNewsletterMessageInfo: {
            newsletterJid: '120363416065371245@newsletter',
            newsletterName: "⏤ ͟͞ ❮❮ SANDES MD UPDATES ツ ❯❯ ⏤ ヤ",
            serverMessageId: 143
                    }
                }
            },
            { quoted: mek }
        );

    } catch (e) {
        console.log(e);
        reply(String(e));
    }
});
