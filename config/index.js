const path = require('path');

const CONFIG = {
    REDIS: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379')
    },
    PATHS: {
        ORIGINALS: './storage/originals',
        INSTRUMENTALS: './storage/instrumentals',
        HLS: path.join(__dirname, '../storage/hls'),
        MODELS: path.join(__dirname, '../models')
    },
    SERVER: {
        port: parseInt(process.env.PORT || '8100'),
        host: process.env.HOST || 'http://localhost:8100'
    },
    QUEUE: {
        CONCURRENCY: parseInt(process.env.QUEUE_CONCURRENCY || '2')
    }
};

module.exports = { CONFIG };

