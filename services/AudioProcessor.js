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
    

        /**
         * Generate both instrumental and accapella (vocal-only) versions for a given fileId.
         * Instrumental is stored in INSTRUMENTALS, accapella in ACCAPELLAS. Both are converted to HLS.
         * Returns { instrumentalPath, accapellaPath }
         */
        async createInstrumentalAndAccapella(fileId) {
                const inputPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);
                const storagePath = path.join(homedir, 'tiakalo-storage');
                // Instrumental
                const instrumentalDir = path.join(CONFIG.PATHS.INSTRUMENTALS, fileId);
                // Accapella
                const accapellaDir = path.join(CONFIG.PATHS.ACCAPELLAS, fileId);
                try {
                        // Clean and prepare output dirs
                        await fs.remove(instrumentalDir);
                        await fs.ensureDir(instrumentalDir);
                        await fs.remove(accapellaDir);
                        await fs.ensureDir(accapellaDir);

                        // Instrumental Docker command
                        const instrumentalDocker = `docker run -v ${storagePath}:/workdir beveradb/audio-separator \
                            --model_filename UVR-MDX-NET-Inst_HQ_3.onnx \
                            --single_stem=Instrumental \
                            --output_format=MP3 \
                            --output_dir=/workdir/instrumentals/${path.basename(instrumentalDir)} \
                            /workdir/originals/${path.basename(inputPath)}`;
                        // Accapella Docker command
                        const accapellaDocker = `docker run -v ${storagePath}:/workdir beveradb/audio-separator \
                            --model_filename UVR-MDX-NET-Inst_HQ_3.onnx \
                            --single_stem=Vocals \
                            --output_format=MP3 \
                            --output_dir=/workdir/accapellas/${path.basename(accapellaDir)} \
                            /workdir/originals/${path.basename(inputPath)}`;

                        // Run both extractions sequentially (could be parallelized if needed)
                        console.log(`[Instrumental] Running Docker command for ${fileId}`);
                        const { stdout: iStdout, stderr: iStderr } = await execAsync(instrumentalDocker);
                        console.log(`[Instrumental] Docker stdout:`, iStdout);
                        if (iStderr) console.error(`[Instrumental] Docker stderr:`, iStderr);

                        console.log(`[Accapella] Running Docker command for ${fileId}`);
                        const { stdout: aStdout, stderr: aStderr } = await execAsync(accapellaDocker);
                        console.log(`[Accapella] Docker stdout:`, aStdout);
                        if (aStderr) console.error(`[Accapella] Docker stderr:`, aStderr);

                        // Find output files inside working dirs
                        const iFiles = await fs.readdir(instrumentalDir);
                        const aFiles = await fs.readdir(accapellaDir);
                        const instrumentalFile = iFiles.find(file => file.endsWith('.mp3'));
                        const accapellaFile = aFiles.find(file => file.endsWith('.mp3'));
                        if (!instrumentalFile) throw new Error(`No MP3 file found in instrumental output for ${fileId}`);
                        if (!accapellaFile) throw new Error(`No MP3 file found in accapella output for ${fileId}`);
                        const instrumentalSrcPath = path.join(instrumentalDir, instrumentalFile);
                        const accapellaSrcPath = path.join(accapellaDir, accapellaFile);

                        // Copy to canonical persistent paths so other jobs (VAD) can access them after we clean temp folders
                        const destInstrumentalPath = path.join(CONFIG.PATHS.INSTRUMENTALS, `${fileId}.mp3`);
                        const destAccapellaPath = path.join(CONFIG.PATHS.ACCAPELLAS, `${fileId}.mp3`);
                        await fs.ensureDir(path.dirname(destInstrumentalPath));
                        await fs.ensureDir(path.dirname(destAccapellaPath));
                        await fs.copy(instrumentalSrcPath, destInstrumentalPath, { overwrite: true });
                        await fs.copy(accapellaSrcPath, destAccapellaPath, { overwrite: true });

                        // Convert both to HLS using the persistent files
                        console.log(`[Instrumental] Starting HLS conversion for ${fileId}`);
                        await this.convertToHLS(destInstrumentalPath, fileId, true);
                        console.log(`[Accapella] Starting HLS conversion for ${fileId}`);
                        await this.convertToHLS(destAccapellaPath, fileId, 'accapella');

                        // Clean up working dirs but keep the canonical files
                        await fs.remove(instrumentalDir);
                        await fs.remove(accapellaDir);

                        return { instrumentalPath: destInstrumentalPath, accapellaPath: destAccapellaPath };
                } catch (error) {
                        console.error(`[Instrumental/Accapella] Error processing ${fileId}:`, error);
                        await fs.remove(instrumentalDir).catch(() => {});
                        await fs.remove(accapellaDir).catch(() => {});
                        throw error;
                }
        }

    /**
     * Convert audio to HLS. If type is 'instrumental', 'accapella', or false (original).
     */
    async convertToHLS(inputPath, fileId, type) {
        let subfolder;
        if (type === true) subfolder = 'instrumentals';
        else if (type === 'accapella') subfolder = 'accapellas';
        else subfolder = 'originals';
        const hlsDir = path.join(CONFIG.PATHS.HLS, subfolder, fileId);
        await fs.ensureDir(hlsDir);
        const outputPath = path.join(hlsDir, `${fileId}.m3u8`);
        console.log(`[HLS] Starting conversion for ${fileId} (${subfolder})`);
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
