// config/index.js
const path = require('path');

const CONFIG = {
    REDIS: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379')
    },
    PATHS: {
        ORIGINALS: './storage/originals',
        INSTRUMENTALS: './storage/instrumentals',
        HLS: './storage/hls',
        TEMP: './storage/temp'
    },
    SERVER: {
        port: parseInt(process.env.PORT || '3000'),
        host: process.env.HOST || 'http://localhost:3000'
    },
    QUEUE: {
        CONCURRENCY: parseInt(process.env.QUEUE_CONCURRENCY || '2')
    }
};

module.exports = { CONFIG };
