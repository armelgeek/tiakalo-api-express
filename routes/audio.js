// routes/audio.js
const path = require('path');
const fs = require('fs-extra');
const express = require('express');
const { Readable } = require('stream');
const Ymp3 = require('../services/Ymp3');
const { AudioQueue } = require('../services/AudioQueue');
const { CONFIG } = require('../config');
const { VadProcessor } = require('../services/VadProcessor');

const router = express.Router();
const audioQueue = new AudioQueue();
const vadProcess = new VadProcessor();

function xor_encrypt(res, videoId, filePath) {
    let buff = fs.readFileSync(filePath);

    let key = buff[buff.length-1]

    buff = buff.map(x => x ^ key).map(x => ~x)

    buff[buff.length-1] = key

    let readStream = Readable.from(buff)
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', buff.length);

    // send stream to client
    readStream.pipe(res)

    readStream.on('end', () => {
        res.status(200).send()
    })
}

router.get('/download/:videoId', async (req, res) => {
    const { videoId } = req.params;
    const filePath = path.resolve(process.cwd(), CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`);

    try {
        // Return existing file if it exists
        if (await fs.pathExists(filePath)) {
            return xor_encrypt(res, videoId, filePath);
        }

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

            if (tempFile !== filePath) {
                await fs.move(tempFile, filePath, { overwrite: true });
            }

            xor_encrypt(res, videoId, filePath);

            // Queue instrumental generation in background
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

        ymp3.Download(`https://www.youtube.com/watch?v=${videoId}`);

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
    const instrumental = true;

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

// Add this route in audio.js

router.get('/process/:videoId', async (req, res) => {
    const { videoId } = req.params;
    const instrumental = true;

    try {
        await ensureDirectories();

        const { downloadJob, instrumentalJob } = await audioQueue.getJobStatus(videoId);
        const originalExists = await fs.pathExists(path.join(CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`));

        let response = {
            videoId,
            queueStatus: {
                originalExists,
                downloadJobExists: !!downloadJob,
                instrumentalJobExists: !!instrumentalJob
            },
            actions: []
        };

        // Start download if original doesn't exist and no download job
        if (!originalExists && !downloadJob) {
            const job = await audioQueue.addToQueue({
                videoId,
                isInstrumental: instrumental,
                timestamp: new Date().toISOString()
            });
            response.actions.push({
                type: 'download',
                jobId: job.id,
                status: 'queued'
            });
        }

        // Add instrumental job if requested and original exists
        if (instrumental && originalExists && !instrumentalJob) {
            const job = await audioQueue.instrumentalQueue.add({ videoId });
            response.actions.push({
                type: 'instrumental',
                jobId: job.id,
                status: 'queued'
            });
        }

        res.json(response);

    } catch (error) {
        console.error('[ERROR] Manual process request failed:', error);
        res.status(500).json({
            error: 'Processing failed',
            message: error.message
        });
    }
});
router.post('/vad/:fileId', async(req, res) => {
    const { fileId } = req.params;
    const { lyricsText } = req.body;
     const outputPath = path.join(CONFIG.PATHS.VAD, `${fileId}.json`);
    if (!lyricsText) {
        return res.status(400).json({ error: 'Missing lyrics text' });
    }
    const res = await vadProcess.processAudioWithSync(fileId, lyricsText);
    res.json(res);
})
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
