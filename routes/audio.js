// routes/audio.js
const path = require('path');
const fs = require('fs-extra');
const express = require('express');
const Ymp3 = require('../services/Ymp3');
const { AudioQueue } = require('../services/AudioQueue');
const { CONFIG } = require('../config');

const router = express.Router();
const audioQueue = new AudioQueue();

router.get('/download/:videoId', async (req, res) => {
    const { videoId } = req.params;
    // Utiliser path.resolve pour obtenir un chemin absolu
    const filePath = path.resolve(process.cwd(), CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`);

    try {
        // Vérifier si le fichier existe déjà
        if (await fs.pathExists(filePath)) {
            res.setHeader('Content-Type', 'audio/mpeg');
            return res.sendFile(filePath);
        }

        // Si le fichier n'existe pas, on le télécharge
        const ymp3 = new Ymp3();
        let downloadStarted = false;

        ymp3.on('start', () => {
            downloadStarted = true;
            console.log(`[Download] Started for ${videoId}`);
        });

        ymp3.on('progress', (progress) => {
            console.log(`[Download] Progress for ${videoId}:`, progress);
        });

        ymp3.on('finish', async (tempFile) => {
            console.log(`[Download] Completed for ${videoId}`);
            // Si le fichier a été créé ailleurs, le déplacer
            if (tempFile !== filePath) {
                await fs.move(tempFile, filePath, { overwrite: true });
            }

            // Lancer la génération d'instrumental et HLS en arrière-plan
            try {
                const { instrumentalJob } = await audioQueue.getJobStatus(videoId);
                if (!instrumentalJob) {
                    await audioQueue.instrumentalQueue.add({ videoId });
                }
            } catch (error) {
                console.error('[Queue] Error adding instrumental job:', error);
            }
        });

        ymp3.on('error', (error) => {
            console.error(`[Download] Error for ${videoId}:`, error);
            if (!res.headersSent) {
                res.status(500).json({
                    error: 'Download failed',
                    message: error.message
                });
            }
        });

        // Démarrer le téléchargement
        ymp3.Download(`https://www.youtube.com/watch?v=${videoId}`);

        // Attendre que le téléchargement commence
        let attempts = 0;
        while (!downloadStarted && attempts < 10) {
            await new Promise(resolve => setTimeout(resolve, 500));
            attempts++;
        }

        if (!downloadStarted) {
            throw new Error('Download failed to start');
        }

        // Configurer les headers pour le streaming
        res.setHeader('Content-Type', 'audio/mpeg');
        res.sendFile(filePath, { root: '/' });

    } catch (error) {
        console.error('[ERROR] Download failed:', error);
        if (!res.headersSent) {
            res.status(500).json({
                error: 'Download failed',
                message: error.message
            });
        }
    }
});

// Route stream existante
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
            return res.json({ url: streamUrl });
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
            return res.json({ url: streamUrl });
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

        return res.json({ url: streamUrl });

    } catch (error) {
        console.error('[ERROR] Stream request failed:', error);
        res.status(500).json({
            error: 'Processing failed',
            message: error.message
        });
    }
});

// Route status existante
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

        // Ajouter des informations sur le MP3 si disponible
        const mp3Path = path.join(CONFIG.PATHS.ORIGINALS, `${job.data.videoId}.mp3`);
        status.mp3Ready = await fs.pathExists(mp3Path);
        if (status.mp3Ready) {
            status.mp3Url = `${CONFIG.SERVER.host}/api/audio/download/${job.data.videoId}`;
        }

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
