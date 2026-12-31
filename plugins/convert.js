const { cmd } = require('../command');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const crypto = require('crypto');
const path = require('path');
const { exec, execFile } = require('child_process');
const { promisify } = require('util');
const ffmpegPath = require('ffmpeg-static');

const execFileAsync = promisify(execFile);
const getRandom = (ext) => `${Math.floor(Math.random() * 100000)}${ext}`;

const STICKER_PACK = "SANDES-MD";
const STICKER_AUTHOR = "MR.SANDES 🍒";

// ---------- Helpers ----------

function getMime(m) {
    const q = m.quoted || {};
    const msg = q.msg || q.message || {};
    return (
        msg.mimetype ||
        q.mimetype ||
        msg.videoMessage?.mimetype ||
        msg.audioMessage?.mimetype ||
        msg.imageMessage?.mimetype ||
        msg.documentMessage?.mimetype ||
        msg.stickerMessage?.mimetype ||
        ""
    );
}

function getFileName(m, fallback = "file.bin") {
    const q = m.quoted?.msg || m.quoted || {};
    const inner = q.message || {};
    return (
        q.fileName ||
        q.filename ||
        inner.documentMessage?.fileName ||
        inner.documentMessage?.filename ||
        fallback
    );
}

function getExt(mime) {
    if (mime.includes("video")) return ".mp4";
    if (mime.includes("audio")) return ".mp3";
    if (mime.includes("webp")) return ".webp";
    if (mime.includes("gif")) return ".gif";
    if (mime.includes("image")) return ".jpg";
    return ".bin";
}

async function runFfmpeg(args) {
    await execFileAsync(ffmpegPath, args);
}

function streamToBuf(stream) {
    return new Promise((res, rej) => {
        const chunks = [];
        stream.on('data', c => chunks.push(c));
        stream.on('end', () => res(Buffer.concat(chunks)));
        stream.on('error', rej);
    });
}

async function downloadQuotedInner(conn, innerMsg) {
    const stream = await conn.downloadMediaMessage({ msg: innerMsg });
    if (Buffer.isBuffer(stream)) return stream;
    return streamToBuf(stream);
}

// ---------- Sticker EXIF (FIXED) ----------

async function addWebpExif(webpBuf, packname = STICKER_PACK, author = STICKER_AUTHOR) {
    try {
        const webpmux = require('node-webpmux');
        const img = new webpmux.Image();
        await img.load(webpBuf);
        const json = {
            "sticker-pack-id": "sandes-md-pack",
            "sticker-pack-name": packname,
            "sticker-pack-publisher": author,
            "emojis": ["✨"]
        };
        const exifAttr = Buffer.from([
            0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
            0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
            0x00, 0x00, 0x16, 0x00, 0x00, 0x00
        ]);
        const jsonBuf = Buffer.from(JSON.stringify(json), "utf8");
        const exif = Buffer.concat([exifAttr, jsonBuf]);
        exif.writeUIntLE(jsonBuf.length, 14, 4);
        img.exif = exif;
        // FIX: save(null) fails — must pass a Buffer
        const out = Buffer.alloc(0);
        const saved = await img.save(out);
        return saved || out;
    } catch (e) {
        console.error('addWebpExif failed:', e.message || e);
        return webpBuf;
    }
}

// =====================================================================
// EXISTING CONVERT COMMANDS (FIXED)
// =====================================================================

cmd({
    pattern: "toptt",
    alias: ["ptt"],
    react: "🎤",
    desc: "Convert to voice note",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `ptt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.opus`;
    try {
        if (!m.quoted) return reply("*Reply to media!*");
        const mime = getMime(m);
        if (!mime.includes("audio") && !mime.includes("video")) {
            return reply("*Reply to audio/video!*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile, '-vn', '-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', outFile
        ]);

        await conn.sendMessage(from, {
            audio: await fsp.readFile(outFile),
            mimetype: "audio/ogg; codecs=opus",
            ptt: true
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Conversion failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "tomp3",
    alias: ["mp3"],
    react: "🎵",
    desc: "Convert to MP3",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `mp3_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to media!*");
        const mime = getMime(m);
        if (!mime.includes("audio") && !mime.includes("video")) {
            return reply("*Reply to audio/video!*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile, '-vn', '-ar', '44100', '-ac', '2', '-b:a', '192k', outFile
        ]);

        await conn.sendMessage(from, {
            audio: await fsp.readFile(outFile),
            mimetype: "audio/mpeg"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Conversion Error!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "tomp4",
    alias: ["tovideo"],
    react: "🎬",
    desc: "Convert anything to MP4",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `mp4_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp4`;
    try {
        if (!m.quoted) return reply("*Reply to media!*");
        const mime = getMime(m);
        if (!mime.includes("video") && !mime.includes("image") && !mime.includes("webp")) {
            return reply("*Reply to video/gif/sticker!*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile, '-movflags', '+faststart', '-pix_fmt', 'yuv420p',
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30', outFile
        ]);

        await conn.sendMessage(from, {
            video: await fsp.readFile(outFile),
            caption: "*Converted to Normal Video* ✅\n\n*POWERED BY SANDES 〽️D ㋡*"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Conversion Error!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "toimage",
    react: "🖼️",
    alias: ["toimg"],
    desc: "Sticker to Image",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.webp`;
    const outFile = `${base}.png`;
    try {
        if (!m.quoted) return reply("*Reply to a sticker!*");
        const mime = getMime(m);
        if (!mime.includes("webp")) return reply("*Reply to a sticker!*");

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg(['-i', inFile, outFile]);

        await conn.sendMessage(from, {
            image: await fsp.readFile(outFile),
            caption: "*Converted to Image* ✅\n\n*POWERED BY SANDES 〽️D ㋡*"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Conversion Error!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "sticker",
    alias: ["s"],
    react: "✨",
    desc: "Convert image or GIF to sticker",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `stk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.webp`;
    try {
        if (!m.quoted) return reply("*Reply to an image or GIF!*");
        const mime = getMime(m);
        const isImg = mime.includes("image") && !mime.includes("webp");
        const isGif = mime.includes("gif") || (mime.includes("video") && (m.quoted?.msg?.gifPlayback || m.quoted?.gifPlayback));

        if (!isImg && !isGif) {
            return reply("*Reply to a normal image or GIF!*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        if (isGif) {
            await runFfmpeg([
                '-i', inFile,
                '-vf', 'fps=15,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
                '-c:v', 'libwebp', '-q:v', '50', '-compression_level', '3', '-loop', '0',
                outFile
            ]);
        } else {
            await runFfmpeg([
                '-i', inFile,
                '-vf', 'scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
                '-c:v', 'libwebp', '-q:v', '75', '-compression_level', '3',
                outFile
            ]);
        }

        const rawWebp = await fsp.readFile(outFile);
        const finalWebp = await addWebpExif(rawWebp, STICKER_PACK, STICKER_AUTHOR);

        await conn.sendMessage(from, { sticker: finalWebp }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to create sticker!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "take",
    alias: ["steal"],
    react: "🏷️",
    desc: "Change sticker pack and author name. Usage: .take Pack|Author",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    try {
        if (!m.quoted) return reply("*Reply to a sticker!*");
        const mime = getMime(m);
        if (!mime.includes("webp")) return reply("*Reply to a sticker (.webp)!*");

        const text = (q || (args || []).join(" ") || "").trim();
        let pack = STICKER_PACK;
        let author = STICKER_AUTHOR;

        if (text) {
            const parts = text.split("|");
            pack = (parts[0] || STICKER_PACK).trim();
            author = (parts[1] || STICKER_AUTHOR).trim();
        }

        const buf = await m.quoted.download();
        const updated = await addWebpExif(buf, pack, author);

        await conn.sendMessage(from, { sticker: updated }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to take sticker!*");
    }
});

cmd({
    pattern: "bass",
    alias: ["bassboost"],
    react: "🔊",
    desc: "Apply bass boost to audio. Usage: .bass 12",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    const base = path.join(os.tmpdir(), `bass_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to an audio or voice note!*");
        const mime = getMime(m);
        if (!mime.includes("audio") && !mime.includes("video")) {
            return reply("*Reply to an audio file!*");
        }

        const rawGain = Number(q || (args && args[0]) || 12);
        const gain = Number.isFinite(rawGain) ? Math.min(Math.max(rawGain, 1), 25) : 12;

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile,
            '-af', `bass=g=${gain}:f=110:w=0.6`,
            '-vn', '-ar', '44100', '-ac', '2', '-b:a', '192k',
            outFile
        ]);

        await conn.sendMessage(from, {
            audio: await fsp.readFile(outFile),
            mimetype: "audio/mpeg"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Bass boost failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "togif",
    alias: ["gif"],
    react: "🎞️",
    desc: "Convert video or animated sticker to GIF",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `gif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp4`;
    try {
        if (!m.quoted) return reply("*Reply to a video or sticker!*");
        const mime = getMime(m);
        if (!mime.includes("video") && !mime.includes("webp") && !mime.includes("gif")) {
            return reply("*Reply to a video or animated sticker!*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile,
            '-movflags', '+faststart',
            '-pix_fmt', 'yuv420p',
            '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=15',
            '-an',
            outFile
        ]);

        await conn.sendMessage(from, {
            video: await fsp.readFile(outFile),
            gifPlayback: true,
            caption: "*Converted to GIF* ✅"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to convert to GIF!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "mute",
    alias: ["novoice"],
    react: "🔇",
    desc: "Remove audio from video",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `mute_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.mp4`;
    const outFile = `${base}_muted.mp4`;
    try {
        if (!m.quoted) return reply("*Reply to a video!*");
        const mime = getMime(m);
        if (!mime.includes("video")) return reply("*Reply to a video!*");

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg(['-i', inFile, '-c:v', 'copy', '-an', outFile]);

        await conn.sendMessage(from, {
            video: await fsp.readFile(outFile),
            caption: "*Video Muted* 🔇"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to mute video!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

// ---------- setthumb (FIXED) ----------

cmd({
    pattern: "setthumb",
    alias: ["docthumb", "addthumb"],
    react: "🖼️",
    desc: "Attach thumbnail to a document. Usage: reply doc + .setthumb [imageURL]",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    const base = path.join(os.tmpdir(), `thumb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const thumbIn = `${base}_in`;
    const thumbOut = `${base}.jpg`;
    try {
        if (!m.quoted) {
            return reply("*Reply to a document, then run .setthumb. For image: pass URL or reply to image that quotes document.*");
        }

        const qMime = getMime(m);
        let docMsg = null;
        let imgBuffer = null;

        // Case 1: replied directly to a document
        if (qMime.includes("document") || qMime.includes("application") || m.quoted?.msg?.documentMessage) {
            docMsg = m.quoted;
        }

        // Case 2: replied to image — check if it quotes a document
        if (!docMsg && qMime.includes("image")) {
            imgBuffer = await m.quoted.download();
            const inner = m.quoted?.msg?.contextInfo?.quotedMessage;
            if (inner?.documentMessage) {
                docMsg = {
                    msg: inner.documentMessage,
                    download: async () => downloadQuotedInner(conn, inner.documentMessage)
                };
            }
        }

        // Case 3: image URL passed
        const urlArg = (q || (args && args[0]) || "").trim();
        if (!imgBuffer && /^https?:\/\//i.test(urlArg)) {
            const res = await fetch(urlArg);
            if (res.ok) imgBuffer = Buffer.from(await res.arrayBuffer());
        }

        if (!docMsg) {
            return reply("*Please reply to a document file to attach a thumbnail!*");
        }
        if (!imgBuffer) {
            return reply("*Provide thumbnail: reply to image OR pass image URL: `.setthumb https://...`*");
        }

        const docBuffer = await docMsg.download();
        const fileName = getFileName({ quoted: docMsg }, "document.bin");
        const mimetype = getMime({ quoted: docMsg }) || "application/octet-stream";

        await fsp.writeFile(thumbIn, imgBuffer);
        await runFfmpeg([
            '-i', thumbIn,
            '-vf', 'scale=300:300:force_original_aspect_ratio=decrease,pad=300:300:(ow-iw)/2:(oh-ih)/2:color=white',
            '-q:v', '4',
            thumbOut
        ]);

        const jpegThumb = await fsp.readFile(thumbOut);

        await conn.sendMessage(from, {
            document: docBuffer,
            fileName,
            mimetype,
            jpegThumbnail: jpegThumb
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to attach thumbnail to document!*");
    } finally {
        fsp.unlink(thumbIn).catch(() => {});
        fsp.unlink(thumbOut).catch(() => {});
    }
});

cmd({
    pattern: "todoc",
    alias: ["tofile", "asdoc"],
    react: "📄",
    desc: "Convert any replied media/file into a document. Usage: .todoc [filename]",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    try {
        if (!m.quoted) return reply("*Reply to any media or file!*");

        const mime = getMime(m) || "application/octet-stream";
        let ext = ".bin";
        if (mime.includes("jpeg") || mime.includes("jpg")) ext = ".jpg";
        else if (mime.includes("png")) ext = ".png";
        else if (mime.includes("webp")) ext = ".webp";
        else if (mime.includes("gif")) ext = ".gif";
        else if (mime.includes("mp4") || mime.includes("video")) ext = ".mp4";
        else if (mime.includes("mp3") || mime.includes("audio")) ext = ".mp3";
        else if (mime.includes("ogg") || mime.includes("opus")) ext = ".ogg";
        else if (mime.includes("pdf")) ext = ".pdf";

        const customName = (q || (args && args[0]) || "").trim();
        const origName = getFileName(m, `file_${Date.now()}${ext}`);
        const finalName = customName
            ? (path.extname(customName) ? customName : `${customName}${path.extname(origName) || ext}`)
            : origName;

        const media = await m.quoted.download();

        await conn.sendMessage(from, {
            document: media,
            fileName: finalName,
            mimetype: mime
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to convert to document!*");
    }
});

// ---------- runfile ----------

const BLOCKED_CMD_PATTERNS = [
    /\brm\s+-rf\s+\/(\s|\*|$)/i,
    /\bmkfs\b/i,
    /\bdd\s+if=/i,
    /\bshutdown\b|\breboot\b|\bpoweroff\b/i,
    /:\(\)\s*\{\s*:\|:&\s*\};:/
];

cmd({
    pattern: "runfile",
    alias: ["doccmd", "rundoc"],
    react: "⚙️",
    desc: "Execute commands listed inside a replied document",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    try {
        if (!m.quoted) return reply("*Reply to a text/command document!*");

        const mime = getMime(m);
        const fileName = getFileName(m, "").toLowerCase();
        const isTextLike =
            mime.includes("text") ||
            mime.includes("json") ||
            mime.includes("javascript") ||
            mime.includes("shell") ||
            mime.includes("document") ||
            /\.(txt|sh|bash|cmd|bat|ps1|js|py|log)$/i.test(fileName);

        if (!isTextLike) return reply("*Reply to a text or script document!*");

        const rawBuf = await m.quoted.download();
        const content = rawBuf.toString("utf8");

        const lines = content
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l && !l.startsWith("#") && !l.startsWith("//"));

        if (!lines.length) return reply("*No runnable command lines found!*");

        for (const cmdLine of lines) {
            if (BLOCKED_CMD_PATTERNS.some((rx) => rx.test(cmdLine))) {
                return reply(`*Blocked unsafe command:* \`${cmdLine}\``);
            }
        }

        const results = [];
        for (const cmdLine of lines.slice(0, 15)) {
            try {
                const { stdout, stderr } = await execFileAsync(
                    process.platform === "win32" ? "cmd.exe" : "sh",
                    process.platform === "win32" ? ["/c", cmdLine] : ["-c", cmdLine],
                    { timeout: 15000, maxBuffer: 1024 * 1024 }
                );
                const outText = (stdout || stderr || "(no output)").trim().slice(0, 800);
                results.push(`*Command:* \`${cmdLine}\`\n\`\`\`\n${outText}\n\`\`\``);
            } catch (err) {
                const errText = String(err.stderr || err.message || err).trim().slice(0, 800);
                results.push(`*Command:* \`${cmdLine}\`\n❌ *Error:*\n\`\`\`\n${errText}\n\`\`\``);
            }
        }

        if (lines.length > 15) {
            results.push(`_Skipped ${lines.length - 15} extra line(s)._`);
        }

        await reply(results.join("\n\n").slice(0, 3900));
    } catch (e) {
        console.error(e);
        reply("*Failed to process commands!*");
    }
});

// ---------- audiosticker (FIXED video detection) ----------

const AS_MAX_SECONDS = 10;
const AS_MAX_WEBP = 900 * 1024;
const AS_ATTEMPTS = [{ fps: 15, q: 55 }, { fps: 15, q: 38 }, { fps: 12, q: 22 }];
const AS_AUDIO_MIME = 'audio/ogg; codecs=opus';

async function asMakeWebp(inFile, base, full = false) {
    let last = null;
    for (const a of AS_ATTEMPTS) {
        const out = `${base}_${a.q}.webp`;
        await runFfmpeg([
            '-i', inFile, '-t', String(AS_MAX_SECONDS), '-an',
            '-vf', (full
                ? `fps=${a.fps},scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000`
                : `fps=${a.fps},scale=512:512:force_original_aspect_ratio=increase:flags=lanczos,crop=512:512,format=rgba`),
            '-c:v', 'libwebp', '-q:v', String(a.q), '-compression_level', '2', '-loop', '0', out
        ]);
        last = await fsp.readFile(out);
        fsp.unlink(out).catch(() => {});
        if (last.length <= AS_MAX_WEBP) break;
    }
    return last;
}

async function asMakeAudio(inFile, out) {
    await runFfmpeg([
        '-i', inFile, '-t', String(AS_MAX_SECONDS),
        '-vn', '-ac', '1', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', out
    ]);
    return fsp.readFile(out);
}

function asSupported(proto) {
    try {
        if (!proto?.Message) return false;
        const probe = proto.Message.fromObject({ audioStickerMessage: { message: { stickerMessage: {} } } });
        return !!probe.audioStickerMessage;
    } catch {
        return false;
    }
}

const asVarint = (n) => {
    const o = [];
    while (n > 127) {
        o.push((n & 127) | 128);
        n = Math.floor(n / 128);
    }
    o.push(n);
    return Buffer.from(o);
};

const asField = (num, buf) => Buffer.concat([asVarint(num * 8 + 2), asVarint(buf.length), buf]);

let asEncodePatched = false;
function asPatchEncode(proto) {
    if (asEncodePatched || !proto?.Message) return;
    const M = proto.Message;
    const orig = M.encode;
    M.encode = function (m, w) {
        const out = orig.call(this, m, w);
        if (m && m.__ext134) out.uint32(134 * 8 + 2).bytes(m.__ext134);
        return out;
    };
    asEncodePatched = true;
}

function asRawAudioSticker(proto, stickerMessage, audioMessage) {
    const M = proto.Message;
    const sticker = Buffer.from(M.StickerMessage.encode({ ...stickerMessage, isAnimated: true }).finish());
    const audio = Buffer.from(M.AudioMessage.encode(audioMessage).finish());
    const stickerFullBuf = Buffer.concat([sticker, asField(26, audio)]);
    const m = M.create({});
    m.__ext134 = asField(1, asField(26, stickerFullBuf));
    asPatchEncode(proto);
    return m;
}

cmd({
    pattern: "audiosticker",
    alias: ["asticker", "as"],
    react: "✨",
    desc: "Make audio sticker from video",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `as_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.mp4`;
    const audioFile = `${base}.ogg`;
    try {
        if (!m.quoted) {
            return reply(`*🚩 Reply to a video (max ${AS_MAX_SECONDS} seconds) with .audiosticker*`);
        }

        const mime = getMime(m);
        const isVideo =
            mime.includes("video") ||
            !!(m.quoted?.msg?.videoMessage) ||
            !!(m.quoted?.message?.videoMessage) ||
            !!(m.quoted?.msg?.contextInfo?.quotedMessage?.videoMessage);

        if (!isVideo) {
            return reply(`*🚩 Reply to a video (max ${AS_MAX_SECONDS} seconds) with .audiosticker*`);
        }

        const buf = await m.quoted.download();
        await fsp.writeFile(inFile, buf);

        const [audio, webp0] = await Promise.all([
            asMakeAudio(inFile, audioFile).catch((e) => {
                console.warn('[audiosticker] no sound:', String(e.message || e).slice(0, 120));
                return null;
            }),
            asMakeWebp(inFile, base, false)
        ]);

        const webp = await addWebpExif(webp0, STICKER_PACK, STICKER_AUTHOR);

        if (!audio) {
            await conn.sendMessage(from, { sticker: webp }, { quoted: mek });
            return reply('🔇 This video has no sound, so the sticker is silent.');
        }

        const baileys = require('@whiskeysockets/baileys');
        const proto = baileys.proto;
        const prepareWAMessageMedia = conn.prepareWAMessageMedia || baileys.prepareWAMessageMedia;
        const generateWAMessageFromContent = conn.generateWAMessageFromContent || baileys.generateWAMessageFromContent;

        let done = false;
        let why = '';
        try {
            const upload = conn.waUploadToServer;
            const [{ audioMessage }, { stickerMessage }] = await Promise.all([
                prepareWAMessageMedia({ audio, mimetype: AS_AUDIO_MIME }, { upload }),
                prepareWAMessageMedia({ sticker: webp }, { upload })
            ]);

            if (asSupported(proto) && generateWAMessageFromContent) {
                const content = {
                    audioStickerMessage: {
                        message: {
                            stickerMessage: { ...stickerMessage, isAnimated: true, audioMessage }
                        }
                    }
                };
                const msg = generateWAMessageFromContent(from, content, { quoted: mek, userJid: conn.user?.id });
                await conn.relayMessage(from, msg.message, { messageId: msg.key.id });
            } else if (proto?.Message) {
                const raw = asRawAudioSticker(proto, stickerMessage, audioMessage);
                await conn.relayMessage(from, raw, { messageId: '3EB0' + crypto.randomBytes(9).toString('hex').toUpperCase() });
            } else {
                throw new Error('Proto unavailable');
            }
            done = true;
        } catch (e) {
            why = 'relay failed: ' + String(e.message || e).slice(0, 200);
            console.warn('[audiosticker] relay failed:', e.message || e);
        }

        if (!done) {
            await conn.sendMessage(from, { sticker: webp }, { quoted: mek });
            await conn.sendMessage(from, { audio, mimetype: AS_AUDIO_MIME, ptt: true }, { quoted: mek });
            console.warn('[audiosticker] sent as sticker + voice note. Reason: ' + why);
        }
    } catch (e) {
        console.error('audiosticker error:', e.message || e);
        reply(`❌ Could not make the audio sticker.\n*Reason: ${String(e.message || e).slice(0, 140)}*`);
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(audioFile).catch(() => {});
    }
});

// =====================================================================
// NEW CONVERT COMMANDS
// =====================================================================

cmd({
    pattern: "toaudio",
    alias: ["extractaudio", "getaudio"],
    react: "🔊",
    desc: "Extract audio from video",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `ta_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to a video!*");
        const mime = getMime(m);
        if (!mime.includes("video")) return reply("*Reply to a video!*");

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile, '-vn', '-ar', '44100', '-ac', '2', '-b:a', '192k', outFile
        ]);

        await conn.sendMessage(from, {
            audio: await fsp.readFile(outFile),
            mimetype: "audio/mpeg"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to extract audio!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "reverse",
    alias: ["rev"],
    react: "⏪",
    desc: "Reverse audio or video",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `rev_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp4`;
    const outAud = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to audio or video!*");
        const mime = getMime(m);
        const isVid = mime.includes("video");
        const isAud = mime.includes("audio");
        if (!isVid && !isAud) return reply("*Reply to audio or video!*");

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        if (isVid) {
            await runFfmpeg([
                '-i', inFile, '-vf', 'reverse', '-af', 'areverse',
                '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
                '-c:a', 'aac', '-b:a', '128k', outFile
            ]);
            await conn.sendMessage(from, {
                video: await fsp.readFile(outFile),
                caption: "*Reversed Video* ⏪"
            }, { quoted: mek });
        } else {
            await runFfmpeg(['-i', inFile, '-af', 'areverse', '-b:a', '192k', outAud]);
            await conn.sendMessage(from, {
                audio: await fsp.readFile(outAud),
                mimetype: "audio/mpeg"
            }, { quoted: mek });
        }
    } catch (e) {
        console.error(e);
        reply("*Reverse failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
        fsp.unlink(outAud).catch(() => {});
    }
});

cmd({
    pattern: "speed",
    alias: ["spd"],
    react: "⏩",
    desc: "Change audio speed. Usage: .speed 2 (double) or .speed 0.5 (half)",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    const base = path.join(os.tmpdir(), `spd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to audio/video and give speed (0.25 – 4)!*");
        const mime = getMime(m);
        if (!mime.includes("audio") && !mime.includes("video")) {
            return reply("*Reply to audio/video!*");
        }

        let speed = Number(q || (args && args[0]) || 1.5);
        if (!Number.isFinite(speed)) speed = 1.5;
        speed = Math.min(Math.max(speed, 0.25), 4);

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile,
            '-filter:a', `atempo=${speed}`,
            '-vn', '-b:a', '192k', outFile
        ]);

        await conn.sendMessage(from, {
            audio: await fsp.readFile(outFile),
            mimetype: "audio/mpeg"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Speed change failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "trim",
    alias: ["cut"],
    react: "✂️",
    desc: "Trim audio/video. Usage: .trim <start> <end> (seconds)",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    const base = path.join(os.tmpdir(), `trim_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp4`;
    const outAud = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to audio/video!*");
        const mime = getMime(m);
        const isVid = mime.includes("video");
        const isAud = mime.includes("audio");
        if (!isVid && !isAud) return reply("*Reply to audio/video!*");

        const parts = (q || (args || []).join(" ")).trim().split(/\s+/);
        const start = Number(parts[0] || 0);
        const end = Number(parts[1] || 0);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
            return reply("*Usage: .trim <start> <end> (seconds). Example: .trim 0 10*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        if (isVid) {
            await runFfmpeg([
                '-ss', String(start), '-to', String(end),
                '-i', inFile, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
                '-c:a', 'aac', outFile
            ]);
            await conn.sendMessage(from, {
                video: await fsp.readFile(outFile),
                caption: `*Trimmed ${start}s – ${end}s* ✂️`
            }, { quoted: mek });
        } else {
            await runFfmpeg(['-ss', String(start), '-to', String(end), '-i', inFile, outAud]);
            await conn.sendMessage(from, {
                audio: await fsp.readFile(outAud),
                mimetype: "audio/mpeg"
            }, { quoted: mek });
        }
    } catch (e) {
        console.error(e);
        reply("*Trim failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
        fsp.unlink(outAud).catch(() => {});
    }
});

cmd({
    pattern: "volume",
    alias: ["vol"],
    react: "🔊",
    desc: "Change audio volume. Usage: .vol 2 (2x) or .vol 0.5",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, args, q, reply }) => {
    const base = path.join(os.tmpdir(), `vol_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp3`;
    try {
        if (!m.quoted) return reply("*Reply to audio!*");
        const mime = getMime(m);
        if (!mime.includes("audio") && !mime.includes("video")) {
            return reply("*Reply to audio!*");
        }

        let vol = Number(q || (args && args[0]) || 2);
        if (!Number.isFinite(vol)) vol = 2;
        vol = Math.min(Math.max(vol, 0.1), 10);

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile, '-af', `volume=${vol}`, '-vn', '-b:a', '192k', outFile
        ]);

        await conn.sendMessage(from, {
            audio: await fsp.readFile(outFile),
            mimetype: "audio/mpeg"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Volume change failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "circle",
    alias: ["circleimg", "round"],
    react: "⭕",
    desc: "Make circular image from image/sticker",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `cir_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.png`;
    try {
        if (!m.quoted) return reply("*Reply to an image or sticker!*");
        const mime = getMime(m);
        if (!mime.includes("image") && !mime.includes("webp")) {
            return reply("*Reply to an image or sticker!*");
        }

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg([
            '-i', inFile,
            '-vf', 'scale=512:512:force_original_aspect_ratio=increase,crop=512:512,format=rgba,geq=r=\'r(X,Y)\':g=\'g(X,Y)\':b=\'b(X,Y)\':a=\'if(lte(hypot(X-256,Y-256),256),255,0)\'',
            outFile
        ]);

        await conn.sendMessage(from, {
            image: await fsp.readFile(outFile),
            caption: "*Circle Image* ⭕"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Circle failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "crop",
    alias: ["sq"],
    react: "🪄",
    desc: "Crop video/image to square",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `crop_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.mp4`;
    const outImg = `${base}.png`;
    try {
        if (!m.quoted) return reply("*Reply to video/image!*");
        const mime = getMime(m);
        const isVid = mime.includes("video");
        const isImg = mime.includes("image") && !mime.includes("webp");
        if (!isVid && !isImg) return reply("*Reply to video or image!*");

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        if (isVid) {
            await runFfmpeg([
                '-i', inFile,
                '-vf', 'crop=min(iw\\,ih):min(iw\\,ih)',
                '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28',
                '-c:a', 'copy', outFile
            ]);
            await conn.sendMessage(from, {
                video: await fsp.readFile(outFile),
                caption: "*Cropped to Square* 🪄"
            }, { quoted: mek });
        } else {
            await runFfmpeg([
                '-i', inFile,
                '-vf', 'crop=min(iw\\,ih):min(iw\\,ih)', outImg
            ]);
            await conn.sendMessage(from, {
                image: await fsp.readFile(outImg),
                caption: "*Cropped to Square* 🪄"
            }, { quoted: mek });
        }
    } catch (e) {
        console.error(e);
        reply("*Crop failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
        fsp.unlink(outImg).catch(() => {});
    }
});

cmd({
    pattern: "audioimage",
    alias: ["tomp4img", "imgvid"],
    react: "🖼️",
    desc: "Turn image into video with audio. Reply image that quotes audio",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const imgFile = `${base}.img`;
    const audFile = `${base}.aud`;
    const outFile = `${base}.mp4`;
    try {
        const mime = getMime(m);
        if (!mime.includes("image")) return reply("*Reply to an image that quotes an audio!*");
        const inner = m.quoted?.msg?.contextInfo?.quotedMessage;
        if (!inner?.audioMessage) return reply("*The image must quote an audio message!*");

        const imgBuf = await m.quoted.download();
        const audBuf = await downloadQuotedInner(conn, inner.audioMessage);

        await fsp.writeFile(imgFile, imgBuf);
        await fsp.writeFile(audFile, audBuf);

        await runFfmpeg([
            '-loop', '1', '-i', imgFile, '-i', audFile,
            '-c:v', 'libx264', '-tune', 'stillimage', '-c:a', 'aac', '-b:a', '128k',
            '-pix_fmt', 'yuv420p', '-shortest', outFile
        ]);

        await conn.sendMessage(from, {
            video: await fsp.readFile(outFile),
            caption: "*Image + Audio → Video* 🎬"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Failed to merge image+audio!*");
    } finally {
        fsp.unlink(imgFile).catch(() => {});
        fsp.unlink(audFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

cmd({
    pattern: "topdf",
    alias: ["img2pdf", "pdf"],
    react: "📕",
    desc: "Convert replied image to PDF",
    category: "convert",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const base = path.join(os.tmpdir(), `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    const inFile = `${base}.in`;
    const outFile = `${base}.pdf`;
    try {
        if (!m.quoted) return reply("*Reply to an image!*");
        const mime = getMime(m);
        if (!mime.includes("image")) return reply("*Reply to an image!*");

        const media = await m.quoted.download();
        await fsp.writeFile(inFile, media);

        await runFfmpeg(['-i', inFile, '-frames:v', '1', '-f', 'pdf', outFile]);

        await conn.sendMessage(from, {
            document: await fsp.readFile(outFile),
            fileName: `image_${Date.now()}.pdf`,
            mimetype: "application/pdf",
            caption: "*Image → PDF* 📕"
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*PDF conversion failed!*");
    } finally {
        fsp.unlink(inFile).catch(() => {});
        fsp.unlink(outFile).catch(() => {});
    }
});

// =====================================================================
// TOOLS COMMANDS
// =====================================================================

cmd({
    pattern: "urldl",
    alias: ["dlurl", "fetchurl"],
    react: "🌐",
    desc: "Download media from URL. Usage: .urldl <url>",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const url = (q || "").trim();
        if (!/^https?:\/\//i.test(url)) return reply("*Usage: .urldl https://...*");

        const res = await fetch(url);
        if (!res.ok) return reply(`*Download failed: ${res.status}*`);
        const buf = Buffer.from(await res.arrayBuffer());
        const ct = res.headers.get("content-type") || "application/octet-stream";

        if (ct.startsWith("image/")) {
            await conn.sendMessage(from, { image: buf, caption: "*Downloaded*" }, { quoted: mek });
        } else if (ct.startsWith("video/")) {
            await conn.sendMessage(from, { video: buf, caption: "*Downloaded*" }, { quoted: mek });
        } else if (ct.startsWith("audio/")) {
            await conn.sendMessage(from, { audio: buf, mimetype: ct }, { quoted: mek });
        } else {
            const name = decodeURIComponent(url.split("/").pop() || "file.bin").split("?")[0];
            await conn.sendMessage(from, {
                document: buf, fileName: name, mimetype: ct
            }, { quoted: mek });
        }
    } catch (e) {
        console.error(e);
        reply("*URL download failed!*");
    }
});

cmd({
    pattern: "ssweb",
    alias: ["webshot", "screenshot"],
    react: "📸",
    desc: "Screenshot a website. Usage: .ssweb https://google.com",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const url = (q || "").trim();
        if (!/^https?:\/\//i.test(url)) return reply("*Usage: .ssweb https://example.com*");

        const shot = `https://image.thum.io/get/width/1080/crop/1200/${encodeURIComponent(url)}`;
        const res = await fetch(shot);
        if (!res.ok) return reply("*Screenshot service unavailable!*");
        const buf = Buffer.from(await res.arrayBuffer());

        await conn.sendMessage(from, {
            image: buf,
            caption: `*Website Screenshot*\n${url}`
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*Screenshot failed!*");
    }
});

cmd({
    pattern: "tourl",
    alias: ["upload", "tmpfile"],
    react: "🔗",
    desc: "Upload replied media and get a URL",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    try {
        if (!m.quoted) return reply("*Reply to media/document!*");
        const media = await m.quoted.download();
        if (!media || !media.length) return reply("*Nothing to upload!*");

        const form = new FormData();
        form.append("file", new Blob([media]), getFileName(m, "file.bin"));

        const res = await fetch("https://tmpfiles.org/api/v1/upload", {
            method: "POST", body: form
        });
        if (!res.ok) return reply("*Upload failed!*");
        const json = await res.json();
        const url = json?.data?.url?.replace("tmpfiles.org/", "tmpfiles.org/dl/");
        if (!url) return reply("*Upload failed!*");

        await reply(`*Uploaded ✅*\n${url}`);
    } catch (e) {
        console.error(e);
        reply("*Upload failed!*");
    }
});

cmd({
    pattern: "base64",
    alias: ["b64"],
    react: "🔐",
    desc: "Encode/decode base64. Usage: .b64 enc <text> | .b64 dec <base64>",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const text = (q || "").trim();
        const [mode, ...rest] = text.split(/\s+/);
        const body = rest.join(" ");
        if (!mode || !body) return reply("*Usage: .b64 enc <text> | .b64 dec <base64>*");

        if (mode === "enc" || mode === "encode") {
            return reply(Buffer.from(body, "utf8").toString("base64"));
        } else if (mode === "dec" || mode === "decode") {
            return reply(Buffer.from(body, "base64").toString("utf8"));
        }
        reply("*Mode must be enc or dec!*");
    } catch (e) {
        console.error(e);
        reply("*Base64 failed!*");
    }
});

cmd({
    pattern: "hash",
    alias: ["checksum", "md5"],
    react: "🧮",
    desc: "Hash text or replied file. Usage: .hash md5 <text> | reply file + .hash sha256",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const algo = ((q || "").trim().split(/\s+/)[0] || "md5").toLowerCase();
        if (!["md5", "sha1", "sha256", "sha512"].includes(algo)) {
            return reply("*Algo: md5 | sha1 | sha256 | sha512*");
        }
        const text = (q || "").trim().split(/\s+/).slice(1).join(" ");

        if (m.quoted && !text) {
            const media = await m.quoted.download();
            const h = crypto.createHash(algo).update(media).digest("hex");
            return reply(`*${algo.toUpperCase()}:*\n\`${h}\``);
        }
        if (!text) return reply("*Give text or reply to a file!*");
        const h = crypto.createHash(algo).update(text).digest("hex");
        reply(`*${algo.toUpperCase()}:*\n\`${h}\``);
    } catch (e) {
        console.error(e);
        reply("*Hash failed!*");
    }
});

cmd({
    pattern: "calc",
    alias: ["calculate", "math"],
    react: "➗",
    desc: "Calculate math expression. Usage: .calc 2+2*3",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const expr = (q || "").trim();
        if (!expr) return reply("*Usage: .calc 2+2*3*");
        if (!/^[0-9+\-*/().%\s^]+$/.test(expr)) {
            return reply("*Only numbers and + - * / ( ) . % ^ allowed!*");
        }
        const safe = expr.replace(/\^/g, "**");
        // eslint-disable-next-line no-new-func
        const result = Function(`"use strict"; return (${safe});`)();
        reply(`*${expr} = ${result}*`);
    } catch {
        reply("*Invalid expression!*");
    }
});

cmd({
    pattern: "shorturl",
    alias: ["short", "tinyurl"],
    react: "🔗",
    desc: "Shorten a URL. Usage: .shorturl https://...",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const url = (q || "").trim();
        if (!/^https?:\/\//i.test(url)) return reply("*Usage: .shorturl https://...*");

        const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`);
        if (!res.ok) return reply("*Shorten failed!*");
        const short = (await res.text()).trim();
        reply(`*Short URL:*\n${short}`);
    } catch (e) {
        console.error(e);
        reply("*Shorten failed!*");
    }
});

cmd({
    pattern: "qr",
    alias: ["qrcode"],
    react: "📱",
    desc: "Make QR code from text/URL. Usage: .qr <text>",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const text = (q || "").trim();
        if (!text) return reply("*Usage: .qr <text or URL>*");

        const url = `https://api.qrserver.com/v1/create-qr-code/?size=500x500&data=${encodeURIComponent(text)}`;
        const res = await fetch(url);
        if (!res.ok) return reply("*QR generation failed!*");
        const buf = Buffer.from(await res.arrayBuffer());

        await conn.sendMessage(from, {
            image: buf,
            caption: `*QR Code*\n${text}`
        }, { quoted: mek });
    } catch (e) {
        console.error(e);
        reply("*QR failed!*");
    }
});

cmd({
    pattern: "trt",
    alias: ["translate"],
    react: "🌍",
    desc: "Translate text. Usage: .trt <lang> <text> (e.g. .trt si Hello)",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const parts = (q || "").trim().split(/\s+/);
        const lang = parts.shift() || "en";
        const text = parts.join(" ");
        if (!text) return reply("*Usage: .trt <lang> <text>*");

        const res = await fetch(
            `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(lang)}&dt=t&q=${encodeURIComponent(text)}`
        );
        if (!res.ok) return reply("*Translate failed!*");
        const json = await res.json();
        const translated = json?.[0]?.map(x => x?.[0]).filter(Boolean).join("") || "";
        reply(`*Translated (${lang}):*\n${translated}`);
    } catch (e) {
        console.error(e);
        reply("*Translate failed!*");
    }
});

cmd({
    pattern: "ipinfo",
    alias: ["ip"],
    react: "🌐",
    desc: "IP address info. Usage: .ip 8.8.8.8",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, q, reply }) => {
    try {
        const ip = (q || "").trim();
        if (!ip) return reply("*Usage: .ip 8.8.8.8*");
        const res = await fetch(`https://ipwho.is/${encodeURIComponent(ip)}`);
        if (!res.ok) return reply("*Lookup failed!*");
        const j = await res.json();
        if (!j.success) return reply("*Invalid IP!*");

        reply(
            `*IP Info*\n` +
            `IP: ${j.ip}\n` +
            `Country: ${j.country} ${j.flag?.emoji || ""}\n` +
            `Region: ${j.region}\n` +
            `City: ${j.city}\n` +
            `ISP: ${j.connection?.isp || "-"}\n` +
            `Timezone: ${j.timezone?.id || "-"}`
        );
    } catch (e) {
        console.error(e);
        reply("*IP lookup failed!*");
    }
});

cmd({
    pattern: "ping2",
    alias: ["latency"],
    react: "⚡",
    desc: "Bot response time",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    const t0 = Date.now();
    await conn.sendMessage(from, { text: `*Pong!* 🏓\n*Latency:* ${Date.now() - t0} ms` }, { quoted: mek });
});

cmd({
    pattern: "stickerinfo",
    alias: ["sinfo"],
    react: "🔍",
    desc: "Read sticker pack metadata",
    category: "tools",
    filename: __filename
},
async (conn, mek, m, { from, reply }) => {
    try {
        if (!m.quoted) return reply("*Reply to a sticker!*");
        const mime = getMime(m);
        if (!mime.includes("webp")) return reply("*Reply to a .webp sticker!*");

        const buf = await m.quoted.download();
        const webpmux = require('node-webpmux');
        const img = new webpmux.Image();
        await img.load(buf);

        if (!img.exif) return reply("*No EXIF data in this sticker.*");

        const jsonStr = img.exif.slice(14).toString("utf8").replace(/\0+$/g, "");
        let info = jsonStr;
        try {
            const j = JSON.parse(jsonStr);
            info =
                `*Sticker Info*\n` +
                `Pack: ${j["sticker-pack-name"] || "-"}\n` +
                `Author: ${j["sticker-pack-publisher"] || "-"}\n` +
                `ID: ${j["sticker-pack-id"] || "-"}\n` +
                `Emojis: ${(j.emojis || []).join(" ") || "-"}`;
        } catch {}
        await reply(info.slice(0, 3900));
    } catch (e) {
        console.error(e);
        reply("*Failed to read sticker info!*");
    }
});