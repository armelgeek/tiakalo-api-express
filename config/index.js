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
    },
    UPLOAD: {
        MAX_FILE_SIZE: 50 * 1024 * 1024, // 50MB
        ALLOWED_TYPES: ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/aac']
    }
};

module.exports = { CONFIG };
