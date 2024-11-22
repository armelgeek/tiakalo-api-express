// services/AudioProcessor.js
const ytdl = require('ytdl-core');
const ffmpeg = require('fluent-ffmpeg');
const { promisify } = require('util');
const fs = require('fs-extra');
const path = require('path');
const { exec } = require('child_process');
const { CONFIG } = require('../config');

const execAsync = promisify(exec);

class AudioProcessor {
    constructor() {
        this.hlsSegmentTime = 10;
        Object.values(CONFIG.PATHS).forEach(path => {
            fs.ensureDirSync(path);
        });
    }

    async downloadAndProcess(videoId) {
        const outputPath = path.join(CONFIG.PATHS.ORIGINALS, `${videoId}.mp3`);

        try {
            console.log(`[Download] Starting download for ${videoId}`);
            await new Promise((resolve, reject) => {
                const stream = ytdl(`https://www.youtube.com/watch?v=${videoId}`, {
                    quality: 'highestaudio'
                });

                ffmpeg(stream)
                    .toFormat('mp3')
                    .on('progress', (progress) => {
                        console.log(`[Download] Progress for ${videoId}:`, progress);
                    })
                    .on('end', () => {
                        console.log(`[Download] Completed for ${videoId}`);
                        resolve();
                    })
                    .on('error', (err) => {
                        console.error(`[Download] Error for ${videoId}:`, err);
                        reject(err);
                    })
                    .save(outputPath);
            });

            await this.convertToHLS(outputPath, videoId, false);
            return outputPath;
        } catch (error) {
            console.error(`[Download] Fatal error for ${videoId}:`, error);
            throw error;
        }
    }

    async createInstrumental(videoId) {
        try {
            console.log(`[Instrumental] Starting process for ${videoId}`);
            const inputPath = CONFIG.PATHS.ORIGINALS + `/${videoId}.mp3`;
            const workingDir = path.join(CONFIG.PATHS.INSTRUMENTALS, videoId);

            // Nettoyer et créer le dossier de travail
            await fs.remove(workingDir);
            await fs.ensureDir(workingDir);

            // Exécuter Docker avec attente active
            const dockerCommand = `docker run -v \`pwd\`:/workdir beveradb/audio-separator --model_filename UVR-MDX-NET-Inst_HQ_3.onnx --single_stem=Instrumental --output_format=MP3 --output_dir=${workingDir} ${inputPath}`;

            console.log(`[Instrumental] Command ${dockerCommand}`);
            console.log(`[Instrumental] Running Docker command for ${videoId}`);

            const { stdout, stderr } = await execAsync(dockerCommand);
            console.log(`[Instrumental] Docker stdout:`, stdout);
            if (stderr) console.error(`[Instrumental] Docker stderr:`, stderr);

            // Trouver le fichier exporté dans le dossier de travail
            const files = await fs.readdir(workingDir);
            const exportedFile = files.find(file => file.endsWith('.mp3'));

            if (!exportedFile) {
                throw new Error(`No MP3 file found in output directory for ${videoId}`);
            }

            // Construire les chemins des fichiers
            const exportedFilePath = path.join(workingDir, exportedFile);

            // Convertir l'instrumental en HLS
            console.log(`[Instrumental] Starting HLS conversion for ${videoId}`);
            await this.convertToHLS(exportedFilePath, videoId, true);

            console.log(`[Instrumental] Process completed for ${videoId}`);

            await fs.remove(workingDir);

            return exportedFilePath;

        } catch (error) {
            console.error(`[Instrumental] Error processing ${videoId}:`, error);
            // Nettoyage en cas d'erreur
            const workingDir = path.join(CONFIG.PATHS.INSTRUMENTALS, videoId);
            await fs.remove(workingDir).catch(console.error);
            throw error;
        }
    }

    async convertToHLS(inputPath, videoId, isInstrumental) {
        const hlsDir = path.join(CONFIG.PATHS.HLS, isInstrumental ? 'instrumentals' : 'originals', videoId);
        await fs.ensureDir(hlsDir);

        const outputPath = path.join(hlsDir, `${videoId}.m3u8`);
        console.log(`[HLS] Starting conversion for ${videoId} (${isInstrumental ? 'instrumental' : 'original'})`);

        return new Promise((resolve, reject) => {
            ffmpeg(inputPath)
                .outputOptions([
                    '-profile:v baseline',
                    '-level 3.0',
                    '-start_number 0',
                    `-hls_time ${this.hlsSegmentTime}`,
                    '-hls_list_size 0',
                    '-f hls'
                ])
                .on('progress', (progress) => {
                    console.log(`[HLS] Conversion progress for ${videoId}:`, progress);
                })
                .on('end', () => {
                    console.log(`[HLS] Conversion completed for ${videoId}`);
                    resolve(outputPath);
                })
                .on('error', (error) => {
                    console.error(`[HLS] Conversion error for ${videoId}:`, error);
                    reject(error);
                })
                .output(outputPath)
                .run();
        });
    }

    async checkHLSExists(videoId, isInstrumental) {
        const hlsPath = path.join(
            CONFIG.PATHS.HLS,
            isInstrumental ? 'instrumentals' : 'originals',
            videoId,
            `${videoId}.m3u8`
        );
        return fs.pathExists(hlsPath);
    }
}

module.exports = { AudioProcessor };
