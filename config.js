 ﻿const fs = require('fs');
if (fs.existsSync('config.env')) require('dotenv').config({ path: './config.env' });

function convertToBool(text, fault = 'true') {
    return text === fault ? true : false;
}

module.exports = {
SESSION_ID: process.env.SESSION_ID || "DxRXTQRT#GfCnzPbazK8L2lizvFmjfinfAHR9DMQhPrkI_fSHXU0",
ALIVE_IMG : process.env.ALIVE_IMG || "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png",
AUTO_READ_STATUS: process.env.AUTO_READ_STATUS || "true",  
};
