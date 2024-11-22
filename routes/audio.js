// routes/audio.js
const path = require('path');
const fs = require('fs-extra');
const express = require('express');
const { AudioQueue } = require('../services/AudioQueue');
const { CONFIG } = require('../config');

const router = express.Router();
const audioQueue = new AudioQueue();

router.get('/stream/:videoId', async (req, res) => {
    const { videoId } = req.params;
    const instrumental = req.query.instrumental === 'true';

    console.log(`[DEBUG] Received request for videoId: ${videoId}, instrumental: ${instrumental}`);

    try {
        await ensureDirectories();

        // Déterminer quelle URL retourner selon le paramètre instrumental
        const streamUrl = instrumental
            ? `${CONFIG.SERVER.host}/storage/hls/instrumentals/${videoId}/${videoId}.m3u8`
            : `${CONFIG.SERVER.host}/storage/hls/originals/${videoId}/${videoId}.m3u8`;

        // Vérifier si le fichier demandé existe déjà en HLS
        const requestedFileExists = await fs.pathExists(
            path.join(CONFIG.PATHS.HLS,
                instrumental ? 'instrumentals' : 'originals',
                videoId,
                `${videoId}.m3u8`
            )
        );

        if (requestedFileExists) {
            return res.json({ streamUrl });
        }

        // Vérifier si l'original existe (nécessaire dans tous les cas)
        const originalExists = await fs.pathExists(path.join(CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`));
        const { downloadJob, instrumentalJob } = await audioQueue.getJobStatus(videoId);

        // Si on demande l'original et qu'il existe en MP3 mais pas en HLS
        if (!instrumental && originalExists) {
            await audioQueue.processor.convertToHLS(
                path.join(CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`),
                videoId,
                false
            );
            return res.json({ streamUrl });
        }

        // Si l'original n'existe pas, il faut d'abord le télécharger
        if (!originalExists && !downloadJob) {
            await audioQueue.addToQueue({
                videoId,
                isInstrumental: instrumental,
                timestamp: new Date().toISOString()
            });
        }

        // Si on demande l'instrumental
        if (instrumental && originalExists && !instrumentalJob) {
            await audioQueue.instrumentalQueue.add({ videoId });
        }

        return res.json({ streamUrl });

    } catch (error) {
        console.error('[ERROR] Stream request failed:', error);
        res.status(500).json({
            error: 'Processing failed',
            message: error.message
        });
    }
});

router.get('/status/:jobId', async (req, res) => {
    try {
        const { jobId } = req.params;
        const job = await audioQueue.downloadQueue.getJob(jobId);

        if (!job) {
            return res.status(404).json({ error: 'Job not found' });
        }

        const status = {
            id: job.id,
            state: await job.getState(),
            progress: await job.progress()
        };

        res.json(status);
    } catch (error) {
        console.error('[ERROR] Status check failed:', error);
        res.status(500).json({ error: error.message });
    }
});

router.get('/test', (req, res) => {
    res.json({
        status: 'ok',
        message: 'Audio API is working',
        queueStatus: {
            isReady: audioQueue?.downloadQueue?.isReady() || false
        }
    });
});

async function ensureDirectories() {
    const directories = [
        CONFIG.PATHS.ORIGINALS,
        CONFIG.PATHS.INSTRUMENTALS,
        path.join(CONFIG.PATHS.HLS, 'originals'),
        path.join(CONFIG.PATHS.HLS, 'instrumentals')
    ];

    for (const dir of directories) {
        await fs.ensureDir(dir);
    }
}

module.exports = router;
