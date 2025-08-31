// routes/upload.js
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs-extra');
const crypto = require('crypto');
const ffmpeg = require('fluent-ffmpeg');
const { CONFIG } = require('../config');
const { AudioProcessor } = require('../services/AudioProcessor');
const {Readable} = require("stream");
const {AudioQueue} = require("../services/AudioQueue");
const { VadProcessor } = require('../services/VadProcessor');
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
    res.setHeader('X-File-Id', videoId);
    // send stream to client
    readStream.pipe(res)

    readStream.on('end', () => {
        res.status(200).send()
    })
}
const router = express.Router();
const audioProcessor = new AudioProcessor();

// Configuration du stockage temporaire
const storage = multer.diskStorage({
    destination: async function (req, file, cb) {
        const tempDir = path.join(CONFIG.PATHS.ORIGINALS, 'temp');
        await fs.ensureDir(tempDir);
        cb(null, tempDir);
    },
    filename: function (req, file, cb) {
        // Générer un ID unique pour le fichier
        const fileId = crypto.randomBytes(8).toString('hex');
        // Conserver l'extension originale
        const ext = path.extname(file.originalname);
        cb(null, `${fileId}${ext}`);
    }
});

const fileFilter = (req, file, cb) => {
    // Accepter uniquement les fichiers audio
    const allowedMimes = ['audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/aac'];
    if (allowedMimes.includes(file.mimetype)) {
        cb(null, true);
    } else {
        cb(new Error('Type de fichier invalide. Seuls les fichiers audio sont acceptés.'), false);
    }
};

const upload = multer({
    storage: storage,
    fileFilter: fileFilter,
    limits: {
        fileSize: 50 * 1024 * 1024 // Limite de 50MB
    }
});


router.post('/audio', upload.single('audioFile'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'Aucun fichier uploadé' });
        }

        // Le nom du fichier est maintenant déjà crypté depuis le frontend
        const fileId = path.parse(req.file.originalname).name; // On utilise originalname au lieu de filename
        const tempPath = req.file.path;
        const finalPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);

        if (await fs.pathExists(finalPath)) {
            return xor_encrypt(res, fileId, finalPath);
        }

        // Si le fichier n'est pas en MP3, le convertir
        if (path.extname(req.file.originalname).toLowerCase() !== '.mp3') {
            console.log(`[Upload] Converting ${fileId} to MP3`);
            await new Promise((resolve, reject) => {
                ffmpeg(tempPath)
                    .toFormat('mp3')
                    .audioBitrate('192k')
                    .on('end', () => resolve())
                    .on('error', (err) => reject(err))
                    .save(finalPath);
            });

            // Supprimer le fichier temporaire
            await fs.remove(tempPath);
        } else {
            // Si c'est déjà un MP3, le déplacer
            await fs.move(tempPath, finalPath, { overwrite: true });
        }

        // Avant d'envoyer la réponse, on ajoute le X-File-Id pour le frontend
        //res.setHeader('X-File-Id', fileId);
        console.log('finalPath', finalPath);
          xor_encrypt(res, fileId, finalPath);
          // Queue instrumental generation in background. Optionally trigger VAD via ?vad=true or body.vad
          try {
            const vad = (req.query && (req.query.vad === 'true' || req.query.vad === '1')) || (req.body && (req.body.vad === true || req.body.vad === 'true')) || false;
            const { instrumentalJob } = await audioQueue.getJobStatus(fileId);
            if (!instrumentalJob) {
                await audioQueue.instrumentalQueue.add({ videoId: fileId, vad });
            }
            } catch (error) {
                console.error('[Queue] Error adding instrumental job:', error);
            }
    } catch (error) {
        console.error('[ERROR] Upload failed:', error);

        // Nettoyer les fichiers en cas d'erreur
        if (req.file) {
            const tempPath = req.file.path;
            const fileId = path.parse(req.file.originalname).name;
            const finalPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);

            await Promise.all([
                fs.remove(tempPath).catch(() => {}),
                fs.remove(finalPath).catch(() => {})
            ]);
        }

        res.status(500).json({
            error: 'Upload failed',
            message: error.message
        });
    }
});

// Endpoint pour vérifier le statut d'un fichier
router.get('/audio/:fileId', async (req, res) => {
    try {
        const { fileId } = req.params;
        const filePath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);

        // Vérification de l'existence du fichier
        if (!await fs.pathExists(filePath)) {
            return res.status(404).json({ 
                error: 'Fichier non trouvé',
                message: `Le fichier ${fileId}.mp3 n'existe pas`
            });
        }

        try {
            // Application du chiffrement XOR et envoi du fichier
            xor_encrypt(res, fileId, filePath);
        } catch (error) {
            console.error('[ERROR] Échec du chiffrement du fichier:', error);
            return res.status(500).json({
                error: 'Échec du chiffrement',
                message: 'Impossible de traiter le fichier audio'
            });
        }

    } catch (error) {
        console.error('[ERROR] Échec de récupération du fichier:', error);
        res.status(500).json({
            error: 'Erreur serveur',
            message: 'Impossible de récupérer le fichier audio'
        });
    }
});

router.post('/vad/:fileId', async(req, res) => {
    const { fileId } = req.params;
    const { lyricsText } = req.body;
    if (!lyricsText) {
        return res.status(400).json({ error: 'Missing lyrics text' });
    }
    const result = await vadProcess.processAudioWithSync(fileId, lyricsText);
    res.json(result);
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

// Nettoyer les fichiers temporaires périodiquement
const cleanupTempFiles = async () => {
    try {
        const tempDir = path.join(CONFIG.PATHS.ORIGINALS, 'temp');
        const files = await fs.readdir(tempDir);

        for (const file of files) {
            const filePath = path.join(tempDir, file);
            const stats = await fs.stat(filePath);

            // Supprimer les fichiers de plus d'une heure
            if (Date.now() - stats.mtimeMs > 3600000) {
                await fs.remove(filePath);
            }
        }
    } catch (error) {
        console.error('[ERROR] Temp cleanup failed:', error);
    }
};

// Lancer le nettoyage toutes les heures
setInterval(cleanupTempFiles, 3600000);

module.exports = router;
