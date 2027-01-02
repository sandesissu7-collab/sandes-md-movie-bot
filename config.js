 ﻿const fs = require('fs');
if (fs.existsSync('config.env')) require('dotenv').config({ path: './config.env' });

function convertToBool(text, fault = 'true') {
    return text === fault ? true : false;
}

module.exports = {
SESSION_ID: process.env.SESSION_ID || "z0Qh3bID#Aj2f5WgCUWSAQ41e5h4J5zAXQ25VN18_uLRPLFIflKg",
ALIVE_IMG : process.env.ALIVE_IMG || "https://database.ominisave.store/image/OMINISAVE_1798707790710_C5883F_file.png",
AUTO_READ_STATUS: process.env.AUTO_READ_STATUS || "true",  
};
