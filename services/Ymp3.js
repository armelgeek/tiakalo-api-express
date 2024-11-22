// services/Ymp3.js
const ytdl = require('ytdl-core');
const FFmpeg = require('fluent-ffmpeg');
const EventEmitter = require('events');
const path = require('path');
const fs = require('fs-extra');

class Ymp3 extends EventEmitter {
    constructor(options = {}) {
        super();
        this.videoParams = options.videoParams ?? {
            quality: 'highestaudio',
            filter: 'audioonly',
        };
        this.outputPath = options.outputPath;
    }

    async Download(url) {
        try {
            const videoInfo = await ytdl.getInfo(url);
            const videoId = videoInfo.videoDetails.videoId;

            // Utiliser le chemin fourni ou créer un par défaut
            const outputPath = this.outputPath || path.join(process.cwd(), 'audios', `${videoId}.mp3`);

            // S'assurer que le dossier de destination existe
            await fs.ensureDir(path.dirname(outputPath));

            const stream = ytdl(url, this.videoParams);

            // Configuration de ffmpeg
            const ffmpeg = FFmpeg(stream)
                .audioBitrate(192)
                .withAudioCodec('libmp3lame')
                .toFormat('mp3')
                .on('start', (commandLine) => {
                    this.emit('start', commandLine);
                })
                .on('progress', (progress) => {
                    this.emit('progress', progress);
                })
                .on('error', (err) => {
                    console.error('FFmpeg error:', err);
                    this.emit('error', err);
                })
                .on('end', () => {
                    this.emit('finish', outputPath);
                });

            // Sauvegarder dans le fichier de sortie
            ffmpeg.save(outputPath);

            return videoInfo;
        } catch (error) {
            console.error('Download error:', error);
            this.emit('error', error);
            throw error;
        }
    }
}

module.exports = Ymp3;
