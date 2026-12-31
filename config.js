 ﻿const fs = require('fs');
if (fs.existsSync('config.env')) require('dotenv').config({ path: './config.env' });

function convertToBool(text, fault = 'true') {
    return text === fault ? true : false;
}

module.exports = {
SESSION_ID: process.env.SESSION_ID || "itR0BAzK#zHSRj43M-rUdIevE-1m1wdf1DgpyqueZuu7xBTwjdaI",
ALIVE_IMG : process.env.ALIVE_IMG || "https://upld.zone.id/uploads/d4i0x5iq/v3-logo.webp",
AUTO_READ_STATUS: process.env.AUTO_READ_STATUS || "true",  
};
