// services/AudioProcessor.js
const homedir = require('os').homedir();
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

    async processAudioFile(filePath, fileId) {
        try {
            console.log(`[Process] Starting processing for ${fileId}`);
            const outputPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);

            // Convert to MP3 if needed
            if (path.extname(filePath) !== '.mp3') {
                await new Promise((resolve, reject) => {
                    ffmpeg(filePath)
                        .toFormat('mp3')
                        .audioBitrate('192k')
                        .on('progress', (progress) => {
                            console.log(`[Process] Progress for ${fileId}:`, progress);
                        })
                        .on('end', () => {
                            console.log(`[Process] Completed for ${fileId}`);
                            resolve();
                        })
                        .on('error', (err) => {
                            console.error(`[Process] Error for ${fileId}:`, err);
                            reject(err);
                        })
                        .save(outputPath);
                });
            }

            await this.convertToHLS(outputPath, fileId, false);
            return outputPath;
        } catch (error) {
            console.error(`[Process] Fatal error for ${fileId}:`, error);
            throw error;
        }
    }

    async createInstrumental(fileId) {
        try {
            console.log(`[Instrumental] Starting process for ${fileId}`);
            const inputPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);
            const workingDir = path.join(CONFIG.PATHS.INSTRUMENTALS, fileId);

            await fs.remove(workingDir);
            await fs.ensureDir(workingDir);

            const storagePath = path.join(homedir, 'tiakalo-storage');

            const dockerCommand = `docker run -v ${storagePath}:/workdir beveradb/audio-separator \
              --model_filename UVR-MDX-NET-Inst_HQ_3.onnx \
              --single_stem=Instrumental \
              --output_format=MP3 \
              --output_dir=/workdir/instrumentals/${path.basename(workingDir)} \
              /workdir/originals/${path.basename(inputPath)}`;

            console.log(`[Instrumental] Running Docker command for ${fileId}`);
            const { stdout, stderr } = await execAsync(dockerCommand);
            console.log(`[Instrumental] Docker stdout:`, stdout);
            if (stderr) console.error(`[Instrumental] Docker stderr:`, stderr);

            const files = await fs.readdir(workingDir);
            const exportedFile = files.find(file => file.endsWith('.mp3'));

            if (!exportedFile) {
                throw new Error(`No MP3 file found in output directory for ${fileId}`);
            }

            const exportedFilePath = path.join(workingDir, exportedFile);

            // Convert instrumental to HLS
            console.log(`[Instrumental] Starting HLS conversion for ${fileId}`);
            await this.convertToHLS(exportedFilePath, fileId, true);

            console.log(`[Instrumental] Process completed for ${fileId}`);
            await fs.remove(workingDir);

            return exportedFilePath;

        } catch (error) {
            console.error(`[Instrumental] Error processing ${fileId}:`, error);
            const workingDir = path.join(CONFIG.PATHS.INSTRUMENTALS, fileId);
            await fs.remove(workingDir).catch(console.error);
            throw error;
        }
    }

    async convertToHLS(inputPath, fileId, isInstrumental) {
        const hlsDir = path.join(CONFIG.PATHS.HLS, isInstrumental ? 'instrumentals' : 'originals', fileId);
        await fs.ensureDir(hlsDir);

        const outputPath = path.join(hlsDir, `${fileId}.m3u8`);
        console.log(`[HLS] Starting conversion for ${fileId} (${isInstrumental ? 'instrumental' : 'original'})`);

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
                    console.log(`[HLS] Conversion progress for ${fileId}:`, progress);
                })
                .on('end', () => {
                    console.log(`[HLS] Conversion completed for ${fileId}`);
                    resolve(outputPath);
                })
                .on('error', (error) => {
                    console.error(`[HLS] Conversion error for ${fileId}:`, error);
                    reject(error);
                })
                .output(outputPath)
                .run();
        });
    }

    async checkHLSExists(fileId, isInstrumental) {
        const hlsPath = path.join(
            CONFIG.PATHS.HLS,
            isInstrumental ? 'instrumentals' : 'originals',
            fileId,
            `${fileId}.m3u8`
        );
        return fs.pathExists(hlsPath);
    }
}

module.exports = { AudioProcessor };
