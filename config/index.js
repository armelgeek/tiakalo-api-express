const homedir = require('os').homedir();

const path = require('path');

const CONFIG = {
    JWT_SECRET: process.env.JWT_SECRET || 'your-secret-key',
    APP_VER: process.env.APP_VER || '1.0.0',
    BASE_URL_BACKEND: process.env.BASE_URL_BACKEND || 'http://localhost:8100',

    REDIS: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379')
    },
    ALLOWED_ORIGINS: '*',
    TOKEN_DURATION: parseInt(process.env.TOKEN_DURATION || '3600'),
    PATHS: {
        ORIGINALS: path.join(homedir, 'tiakalo-storage/originals'),
        INSTRUMENTALS: path.join(homedir, 'tiakalo-storage/instrumentals'),
        ACCAPELLAS: path.join(homedir, 'tiakalo-storage/accapellas'),
        HLS: path.join(homedir, 'tiakalo-storage/hls'),
        VAD: path.join(homedir, 'tiakalo-storage/vad'),
        TEMP: path.join(homedir, 'tiakalo-storage/temp')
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
