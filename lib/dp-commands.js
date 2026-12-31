const sharp = require('sharp');
const { downloadMediaMessage, jidNormalizedUser, getContentType } = require('@whiskeysockets/baileys');

const DP_MAX_SIZE = Math.max(640, Math.min(2048, parseInt(process.env.DP_MAX_SIZE || '1080', 10) || 1080));
const DP_MAX_BYTES = 2 * 1024 * 1024;

async function dpRender(buf, mode, size) {
    const base = () => sharp(buf, { failOn: 'none' }).rotate();
    let pipeline;
    if (mode === 'normal') {
        pipeline = base().resize(size, size, { fit: 'cover', position: 'centre', kernel: 'lanczos3' });
    } else if (mode === 'full') {
        pipeline = base().resize(size, size, { fit: 'inside', kernel: 'lanczos3' });
    } else {
        const fg = await base().resize(size, size, { fit: 'inside', kernel: 'lanczos3' }).png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
        if (fg.info.width === size && fg.info.height === size) pipeline = sharp(fg.data);
        else {
            const canvas = await base().resize(size, size, { fit: 'cover' }).blur(40).modulate({ brightness: 0.75 }).png({ compressionLevel: 1 }).toBuffer();
            pipeline = sharp(canvas).composite([{ input: fg.data, gravity: 'centre' }]);
        }
    }
    let out;
    for (const quality of [100, 97, 95]) {
        out = await pipeline.clone().jpeg({ quality, chromaSubsampling: '4:4:4' }).toBuffer();
        if (out.length <= DP_MAX_BYTES) break;
    }
    return out;
}

async function dpUpload(sock, jid, img) {
    if (typeof sock.query !== 'function') return sock.updateProfilePicture(jid, img);
    const me = jidNormalizedUser(sock.user?.id || '');
    const target = jidNormalizedUser(jid);
    await sock.query({
        tag: 'iq',
        attrs: { ...(target && target !== me ? { target } : {}), to: '@s.whatsapp.net', type: 'set', xmlns: 'w:profile:picture' },
        content: [{ tag: 'picture', attrs: { type: 'image' }, content: img }]
    });
}

async function setDp(sock, jid, buf, mode = 'full') {
    const meta = await sharp(buf, { failOn: 'none' }).metadata();
    const swap = (meta.orientation || 1) >= 5;
    const w = (swap ? meta.height : meta.width) || 640;
    const h = (swap ? meta.width : meta.height) || 640;
    const natural = mode === 'full' ? Math.max(w, h) : Math.min(w, h);
    const top = Math.max(640, Math.min(DP_MAX_SIZE, natural));
    const ladder = [...new Set([top, Math.min(top, 960), Math.min(top, 720), 640])];
    let lastErr;
    for (const m of mode === 'full' ? ['full', 'padded'] : ['normal']) {
        for (const size of ladder) {
            try {
                await dpUpload(sock, jid, await dpRender(buf, m, size));
                return m;
            } catch (e) { lastErr = e; }
        }
    }
    throw lastErr || new Error('WhatsApp refused the picture');
}

async function getImageBuffer(sock, msg) {
    const unwrap = (m) => m?.ephemeralMessage?.message || m?.viewOnceMessage?.message || m?.documentWithCaptionMessage?.message || m;
    const isImg = (type, media) => type === 'imageMessage' || (type === 'documentMessage' && /^image\//i.test(media?.mimetype || ''));
    const m = unwrap(msg.message);
    const own = m && getContentType(m);
    if (own && isImg(own, m[own])) {
        return downloadMediaMessage(msg, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
    }
    const ctx = m && (m.extendedTextMessage?.contextInfo || m[own]?.contextInfo);
    const q = unwrap(ctx?.quotedMessage);
    const qt = q && getContentType(q);
    if (qt && isImg(qt, q[qt])) {
        const fake = { key: { remoteJid: msg.key.remoteJid, id: ctx.stanzaId, participant: ctx.participant, fromMe: false }, message: q };
        return downloadMediaMessage(fake, 'buffer', {}, { reuploadRequest: sock.updateMediaMessage });
    }
    return null;
}

module.exports = { setDp, getImageBuffer, dpRender, dpUpload };
