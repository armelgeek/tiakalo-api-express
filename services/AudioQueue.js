const Bull = require('bull');
const { AudioProcessor } = require('./AudioProcessor');
const { CONFIG } = require('../config');
const fs = require('fs-extra');
const { sendJobWebhook } = require('./webhook');
const path = require('path');

class AudioQueue {
    constructor() {
        this.downloadQueue = new Bull('audio-processing', {
            redis: CONFIG.REDIS,
            defaultJobOptions: {
                removeOnComplete: false,
                removeOnFail: false,
                attempts: 3
            }
        });

        this.instrumentalQueue = new Bull('instrumental-processing', {
            redis: CONFIG.REDIS,
            defaultJobOptions: {
                removeOnComplete: false,
                removeOnFail: false,
                attempts: 3
            }
        });

    this.processor = new AudioProcessor();
    // Lazy require pour éviter les cycles
    const { VadQueue } = require('./VadQueue');
    this.vadQueue = new VadQueue();
    this.setupQueueHandlers();
    }

    setupQueueHandlers() {
        // Handler pour le téléchargement
        this.downloadQueue.process(CONFIG.QUEUE.CONCURRENCY, async (job) => {
            const { videoId, vad } = job.data;
            await sendJobWebhook('start', 'download', { videoId, vad });

            try {
                console.log(`[Queue] Starting download process for ${videoId}`);
                job.progress(10);

                // Télécharger et convertir en MP3
                await this.processor.downloadAndProcess(videoId);

                job.progress(100);
                console.log(`[Queue] Download completed for ${videoId}`);
                await sendJobWebhook('success', 'download', { videoId, vad });

                // Si instrumental demandé, ajouter à la queue instrumentale
                if (job.data.isInstrumental) {
                    console.log(`[Queue] Adding to instrumental queue: ${videoId} (vad=${!!vad})`);
                    await sendJobWebhook('queued', 'instrumental', { videoId, vad });
                    await this.instrumentalQueue.add({ videoId, vad });
                }

                return { success: true, videoId };
            } catch (error) {
                console.error(`[Queue] Download error for ${videoId}:`, error);
                await sendJobWebhook('error', 'download', { videoId, vad }, { error: error.message });
                throw error;
            }
        });

        // Handler pour la création d'instrumental
        this.instrumentalQueue.process(CONFIG.QUEUE.CONCURRENCY, async (job) => {
            const { videoId, vad } = job.data;
            await sendJobWebhook('start', 'instrumental', { videoId, vad });
            const originalPath = path.join(CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`);
            try {
                // Vérifier si le fichier original existe
                if (!await fs.pathExists(originalPath)) {
                    console.log(`[Queue] Original file not found for ${videoId}, retrying download`);
                    await this.downloadQueue.add({ videoId, isInstrumental: true, vad });
                    throw new Error(`Original file not found: ${originalPath}`);
                }
                console.log(`[Queue] Starting instrumental/accapella process for ${videoId}`);
                job.progress(10);
                // Génère instrumental ET accapella
                const { accapellaPath } = await this.processor.createInstrumentalAndAccapella(videoId);
                job.progress(80);
                // Lance le job VAD sur l'accapella seulement si demandé
                if (vad) {
                    await sendJobWebhook('queued', 'vad', { videoId, accapellaPath });
                    await this.vadQueue.addToQueue(videoId, accapellaPath);
                }
                job.progress(100);
                console.log(`[Queue] Instrumental/Accapella${vad ? ' + VAD' : ''} completed for ${videoId}`);
                await sendJobWebhook('success', 'instrumental', { videoId, vad });
                return { success: true, videoId };
            } catch (error) {
                console.error(`[Queue] Instrumental/Accapella error for ${videoId}:`, error);
                await sendJobWebhook('error', 'instrumental', { videoId, vad }, { error: error.message });
                throw error;
            }
        });

        // Event handlers
        [this.downloadQueue, this.instrumentalQueue].forEach(queue => {
            queue.on('completed', (job) => {
                console.log(`✅ ${queue.name} completed for video ${job.data.videoId}`);
            });

            queue.on('failed', (job, error) => {
                console.error(`❌ ${queue.name} failed for video ${job.data.videoId}:`, error);
            });

            queue.on('progress', (job, progress) => {
                console.log(`📈 ${queue.name} ${job.data.videoId} progress: ${progress}%`);
            });
        });
    }

    async addToQueue(data) {
        const { videoId, isInstrumental, vad } = data;

        try {
            // Vérifier si le fichier existe déjà
            const originalPath = path.join(CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`);
            const originalExists = await fs.pathExists(originalPath);

        if (originalExists) {
                console.log(`[Queue] File already exists for ${videoId}`);

                if (isInstrumental) {
                    // Si le fichier existe et on veut l'instrumental, on ajoute directement à la queue instrumentale
            return await this.instrumentalQueue.add({ videoId, vad });
                }

                return null; // Pas besoin de télécharger à nouveau
            }

            // Si le fichier n'existe pas, on lance le téléchargement
            console.log(`[Queue] Adding new download job for ${videoId}`);
            return await this.downloadQueue.add(data, {
                priority: data.priority || 0,
                attempts: 3,
                backoff: {
                    type: 'exponential',
                    delay: 1000
                }
            });
        } catch (error) {
            console.error(`[Queue] Error adding to queue:`, error);
            throw error;
        }
    }

    async getJobStatus(videoId) {
        const [downloadJobs, instrumentalJobs] = await Promise.all([
            this.downloadQueue.getJobs(['active', 'waiting', 'delayed']),
            this.instrumentalQueue.getJobs(['active', 'waiting', 'delayed'])
        ]);

        return {
            downloadJob: downloadJobs.find(job => job.data.videoId === videoId),
            instrumentalJob: instrumentalJobs.find(job => job.data.videoId === videoId)
        };
    }

    getQueues() {
        return [this.downloadQueue, this.instrumentalQueue];
    }
}

module.exports = { AudioQueue };
