const Bull = require('bull');
const { CONFIG } = require('../config');
const fs = require('fs-extra');
const path = require('path');
const { spawn } = require('child_process');
const { sendJobWebhook } = require('./webhook');

class VadQueue {
    constructor() {
        this.vadQueue = new Bull('vad-processing', {
            redis: CONFIG.REDIS,
            defaultJobOptions: {
                removeOnComplete: false,
                removeOnFail: false,
                attempts: 2
            }
        });
        this.setupQueueHandlers();
    }

    setupQueueHandlers() {
        this.vadQueue.process(CONFIG.QUEUE.CONCURRENCY, async (job) => {
            const { fileId, accapellaPath } = job.data;
            const outputJson = path.join(CONFIG.PATHS.VAD, `${fileId}.json`);
            await sendJobWebhook('start', 'vad', { fileId, accapellaPath });
            try {
                // Lancer le script Python pour générer le JSON VAD
                await this.runVadScript(accapellaPath, outputJson);
                await sendJobWebhook('success', 'vad', { fileId, accapellaPath, outputJson });
                return { success: true, fileId, outputJson };
            } catch (error) {
                console.error(`[VAD Queue] Error for ${fileId}:`, error);
                await sendJobWebhook('error', 'vad', { fileId, accapellaPath }, { error: error.message });
                throw error;
            }
        });
        this.vadQueue.on('completed', (job) => {
            console.log(`✅ vad-processing completed for ${job.data.fileId}`);
        });
        this.vadQueue.on('failed', (job, error) => {
            console.error(`❌ vad-processing failed for ${job.data.fileId}:`, error);
        });
    }

    async runVadScript(accapellaPath, outputJson) {
        const os = require('os');
        const pythonFromEnv = process.env.SILERO_PYTHON || path.join(os.homedir(), 'silero-venv', 'bin', 'python');
        return new Promise((resolve, reject) => {
            const pythonBin = fs.pathExistsSync(pythonFromEnv) ? pythonFromEnv : 'python3';
            const scriptPath = path.join(__dirname, 'vad_to_json.py');
            // Try to set venv env (PATH, VIRTUAL_ENV) so child process runs like activated venv
            let childEnv = Object.assign({}, process.env);
            try {
                const venvBinDir = path.dirname(pythonBin);
                const venvDir = path.dirname(venvBinDir);
                childEnv.VIRTUAL_ENV = venvDir;
                childEnv.PATH = `${venvBinDir}:${childEnv.PATH}`;
                console.log(`[VAD Queue] Using python binary: ${pythonBin}, VENV: ${venvDir}`);
            } catch (e) {
                console.log(`[VAD Queue] Using python binary: ${pythonBin} (no venv adjustments)`);
            }
            const py = spawn(pythonBin, [scriptPath, accapellaPath, outputJson], { env: childEnv });
            let stderr = '';
            py.stderr.on('data', (data) => { stderr += data.toString(); });
            py.on('close', (code) => {
                if (code === 0) resolve();
                else reject(new Error(stderr || `vad_to_json.py exited with code ${code}`));
            });
        });
    }

    async addToQueue(fileId, accapellaPath) {
        return this.vadQueue.add({ fileId, accapellaPath });
    }
}

module.exports = { VadQueue };
