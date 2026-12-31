const { cmd } = require('../command');
const { input, updb } = require('../lib/database');
const config = require('../config');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

cmd({
    pattern: "setmvfooter",
    alias: ["setmf", "setfooter"],
    react: "🎬",
    desc: "Update the Movie Footer text in MongoDB database",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { from, reply, sender, q }) => {
    
    const isOwner = sender === "123017090887835@lid" || sender.includes("94787518010") || m.fromMe;
    if (!isOwner) return reply("*You Are not the owner !*");

    if (!q) {
        return reply(`
*Oops ❗ Wrong usage* .setmvfooter new footer`);
    }

    try {
        await input("MOVIE_FOOTER", q); 
        config.MOVIE_FOOTER = q; 
        await conn.sendMessage(from, { react: { text: "✔️", key: m.key } });
        await reply(`*Movie Footer Updated Successfully!* 📝\n\n> *New Footer:* ${q}\n\n🔄 *Bot Restarting...*`);
        
        await delay(3000); 
        process.exit(1); 
        
    } catch (e) {
        console.error(e);
        reply("Error: " + e.message);
    }
});

cmd({
    pattern: "setmvlimit",
    alias: ["setlimit", "setmvl"],
    react: "🔢",
    desc: "Update the Daily Movie Download Limit in MongoDB database",
    category: "main",
    filename: __filename
}, async (conn, mek, m, { from, reply, sender, q }) => {
    
    const isOwner = sender === "123017090887835@lid" || sender.includes("94787518010") || m.fromMe;
    if (!isOwner) return reply("*You Are not the owner !*");

    if (!q || isNaN(q)) {
        return reply(`
*Oops ❗ Wrong usage* .setmvlimit <number>`);
    }

    try {
        await input("MOVIE_LIMIT", q); 
        config.MOVIE_LIMIT = q; 
        await conn.sendMessage(from, { react: { text: "✔️", key: m.key } });
        await reply(`*Movie Daily Limit Updated Successfully!* 🔢\n\n> *New Daily Limit:* ${q}\n\n🔄 *Bot Restarting...*`);
        
        await delay(3000); 
        process.exit(1); 
        
    } catch (e) {
        console.error(e);
        reply("Error: " + e.message);
    }
});
