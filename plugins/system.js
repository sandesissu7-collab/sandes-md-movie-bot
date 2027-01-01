const config = require('../config');
const { cmd } = require('../command');
const os = require("os");
const fs = require("fs");
const { runtime } = require('../lib/functions');
const axios = require('axios');
const sharp = require("sharp");

function detectHost() {
    if (process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_STATIC_URL) {
        return "RAILWAY 🚮";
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
        return "REPLIT 🟢";
    }
    if (process.env.PROJECT_DOMAIN) {
        return "GLITCH 💨";
    }
    return "Unknown / Localhost";
}

function getDiskUsage() {
    try {
        if (typeof fs.statfsSync === "function") {
            const stat = fs.statfsSync("/");
            const total = stat.blocks * stat.bsize;
            const free = stat.bfree * stat.bsize;
            const used = total - free;
            return {
                total: (total / 1024 / 1024 / 1024).toFixed(2),
                used: (used / 1024 / 1024 / 1024).toFixed(2),
                free: (free / 1024 / 1024 / 1024).toFixed(2),
                percent: ((used / total) * 100).toFixed(1)
            };
        }
    } catch (e) {
        console.log("Disk stat error:", e);
    }
    return null;
}

async function getNetworkSpeed() {
    try {
        const startD = Date.now();
        const res = await axios.get("https://speed.cloudflare.com/__down?bytes=10000000", {
            responseType: "arraybuffer",
            timeout: 15000
        });
        const timeD = (Date.now() - startD) / 1000;
        const downSpeed = ((res.data.byteLength * 8) / timeD / 1000000).toFixed(2); 

        const startU = Date.now();
        await axios.post("https://speed.cloudflare.com/__up", Buffer.alloc(2000000), {
            timeout: 15000,
            headers: { "Content-Type": "application/octet-stream" }
        });
        const timeU = (Date.now() - startU) / 1000;
        const upSpeed = ((2000000 * 8) / timeU / 1000000).toFixed(2);

        return { down: downSpeed, up: upSpeed };
    } catch (e) {
        console.log("Speed test error:", e);
        return null;
    }
}

cmd({
    pattern: "system",
    alias: ["status", "info"],
    desc: "Check uptime, RAM, CPU, OS, disk and network info",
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
        const arch = os.arch();
        const usedRam = (process.memoryUsage().heapUsed / 1024 / 1024).toFixed(2);
        const totalRam = (os.totalmem() / 1024 / 1024).toFixed(2);
        const freeRam = (os.freemem() / 1024 / 1024).toFixed(2);
        const ramPercent = ((usedRam / totalRam) * 100).toFixed(1);
        const disk = getDiskUsage();

        await conn.sendPresenceUpdate('composing', from);

        const speed = await getNetworkSpeed();

        let status = `
*╭──「 SYSTEM INFO 」────●➤*
*│* 🦹‍♂️ \`USER\` : ${pushname}
*│* 👨‍💻 \`OWNER\` : MR.SANDES 🍒
*╰────────────●➤*

*╭──「 PLATFORM DETAILS 」────●➤*
*│* ⏰ \`UPTIME\` : ${runtime(process.uptime())}
*│* 💾 \`RAM\` : ${usedRam}MB / ${totalRam}MB (${ramPercent}%)
*│* 🆓 \`FREE RAM\` : ${freeRam}MB
*╰────────────●➤*

*╭──「 CPU 」────●➤*
*│* 🖮 \`CPU\` : ${cpuModel}
*│* 🧠 \`CORES\` : ${cpuCores}
*│* ⚡ \`SPEED\` : ${cpuSpeed} MHz
*│* 🔧 \`ARCH\` : ${arch}
*╰────────────●➤*

*╭──「 OPARATING SYSTEM 」────●➤*
*│* 💻 \`OS\` : ${osType}
*│* 🗂 \`PLATFORM\` : ${platform}
*│* ⚙ \`VERSION\` : ${release}
*╰────────────●➤*

*╭──「 STORAGE 」────●➤*
*│* 💽 \`TOTAL\` : ${disk ? disk.total + " GB" : "N/A"}
*│* 📦 \`USED\` : ${disk ? disk.used + " GB" : "N/A"}
*│* 🆓 \`FREE\` : ${disk ? disk.free + " GB" : "N/A"}
*│* 📊 \`USAGE\` : ${disk ? disk.percent + "%" : "N/A"}
*╰────────────●➤*

*╭──「 NETWORK 」────●➤*
*│* 📥 \`DOWNLOAD\` : ${speed ? speed.down + " Mbps" : "N/A"}
*│* 📤 \`UPLOAD\` : ${speed ? speed.up + " Mbps" : "N/A"}
*╰────────────●➤*

*╭──「 HOST 」────●➤*
*│* ⚙️ \`HOST\` : ${host}
*│* 🖥️ \`HOSTNAME\` : ${hostname}
*╰────────────●➤*

*⏤͟͟͞͞★ 𝟚𝟘𝟚𝟝 SANDES MD BY MR.SANDES ツ ★⏤͟͟͞͞*
`;

        const menuBuffer = await (async () => {
            try {
                const res = await axios.get("https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png", { responseType: "arraybuffer" });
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

        await conn.sendMessage(from, {
            image: menuBuffer ? menuBuffer : { url: "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png" },
            caption: status,
            headerType: 4
        }, { quoted: mek });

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
