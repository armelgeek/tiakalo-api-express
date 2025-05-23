const fs = require('fs-extra');
const path = require('path');
const { CONFIG } = require('../config');
const { promisify } = require('util');
const { exec } = require('child_process');
const execAsync = promisify(exec);
class VadProcessor {
    async synchronizeTimelineWithLyrics(fileId, lyricsText) {
        try {
            console.log(`[Sync] Starting timeline synchronization for ${fileId}`);

            // Chemin du fichier VAD JSON
            const vadJsonPath = path.join(CONFIG.PATHS.VAD, `${fileId}.json`);

            // Vérifier que le fichier VAD existe
            if (!await fs.pathExists(vadJsonPath)) {
                throw new Error(`VAD JSON file not found: ${vadJsonPath}`);
            }

            // Vérifier que le texte des paroles est fourni
            if (!lyricsText || typeof lyricsText !== 'string') {
                throw new Error('Lyrics text parameter is required and must be a string');
            }

            // Lire le fichier VAD JSON
            const vadData = await fs.readJson(vadJsonPath);
            console.log(`[Sync] Loaded VAD data with ${vadData.segments.length} segments`);

            // Traiter le texte des paroles passé en paramètre
            const lyricsLines = lyricsText
                .split('\n')
                .map(line => line.trim())
                .filter(line => line.length > 0); // Supprimer les lignes vides

            console.log(`[Sync] Loaded ${lyricsLines.length} lyrics lines`);

            // Extraire uniquement les segments de parole
            const speechSegments = vadData.segments.filter(segment => segment.type === 'SPEECH');
            console.log(`[Sync] Found ${speechSegments.length} speech segments`);

            // Vérifier la cohérence
            if (speechSegments.length === 0) {
                throw new Error('No speech segments found in VAD data');
            }

            if (lyricsLines.length === 0) {
                throw new Error('No lyrics lines found in text file');
            }

            // Créer la synchronisation
            const synchronizedData = [];

            // Si nous avons plus de segments que de lignes, nous devons regrouper
            // Si nous avons plus de lignes que de segments, nous devons diviser

            if (speechSegments.length >= lyricsLines.length) {
                // Plus de segments que de lignes : associer plusieurs segments à une ligne si nécessaire
                const segmentsPerLine = Math.ceil(speechSegments.length / lyricsLines.length);

                for (let i = 0; i < lyricsLines.length; i++) {
                    const startSegmentIndex = i * segmentsPerLine;
                    const endSegmentIndex = Math.min((i + 1) * segmentsPerLine, speechSegments.length);

                    const associatedSegments = speechSegments.slice(startSegmentIndex, endSegmentIndex);
                    const firstSegment = associatedSegments[0];
                    const lastSegment = associatedSegments[associatedSegments.length - 1];

                    synchronizedData.push({
                        id: i + 1,
                        text: lyricsLines[i],
                        start_seconds: firstSegment.start_seconds,
                        end_seconds: lastSegment.end_seconds,
                        duration_seconds: lastSegment.end_seconds - firstSegment.start_seconds,
                        start_formatted: firstSegment.start_formatted,
                        end_formatted: lastSegment.end_formatted,
                        duration_formatted: this.formatDuration(lastSegment.end_seconds - firstSegment.start_seconds),
                        segment_ids: associatedSegments.map(seg => seg.id),
                        confidence: associatedSegments.length === 1 ? 'high' : 'medium'
                    });
                }
            } else {
                // Plus de lignes que de segments : diviser proportionnellement
                for (let i = 0; i < lyricsLines.length; i++) {
                    const segmentRatio = (speechSegments.length - 1) / (lyricsLines.length - 1);
                    const segmentIndex = Math.round(i * segmentRatio);
                    const actualIndex = Math.min(segmentIndex, speechSegments.length - 1);

                    const segment = speechSegments[actualIndex];

                    // Si plusieurs lignes partagent le même segment, diviser la durée
                    const linesPerSegment = lyricsLines.length / speechSegments.length;
                    let estimatedDuration = segment.duration_seconds / linesPerSegment;
                    let estimatedStart = segment.start_seconds;
                    let estimatedEnd = segment.start_seconds + estimatedDuration;

                    // Ajuster pour éviter les chevauchements
                    if (i > 0) {
                        const previousItem = synchronizedData[i - 1];
                        if (estimatedStart < previousItem.end_seconds) {
                            estimatedStart = previousItem.end_seconds;
                            estimatedEnd = estimatedStart + estimatedDuration;
                        }
                    }

                    // S'assurer de ne pas dépasser la fin du segment original
                    if (estimatedEnd > segment.end_seconds) {
                        estimatedEnd = segment.end_seconds;
                        estimatedDuration = estimatedEnd - estimatedStart;
                    }

                    synchronizedData.push({
                        id: i + 1,
                        text: lyricsLines[i],
                        start_seconds: parseFloat(estimatedStart.toFixed(3)),
                        end_seconds: parseFloat(estimatedEnd.toFixed(3)),
                        duration_seconds: parseFloat(estimatedDuration.toFixed(3)),
                        start_formatted: this.formatTime(estimatedStart),
                        end_formatted: this.formatTime(estimatedEnd),
                        duration_formatted: this.formatDuration(estimatedDuration),
                        original_segment_id: segment.id,
                        confidence: linesPerSegment > 2 ? 'low' : 'medium'
                    });
                }
            }

            // Créer l'objet de retour complet
            const result = {
                file_info: {
                    fileId: fileId,
                    original_audio: vadData.file_info,
                    sync_timestamp: new Date().toISOString(),
                    total_lyrics_lines: lyricsLines.length,
                    total_speech_segments: speechSegments.length,
                    lyrics_source: 'parameter'
                },
                sync_metadata: {
                    method: speechSegments.length >= lyricsLines.length ? 'segment_grouping' : 'proportional_division',
                    confidence_level: this.calculateOverallConfidence(synchronizedData),
                    total_synchronized_items: synchronizedData.length
                },
                synchronized_lyrics: synchronizedData
            };

            // Sauvegarder le résultat
            const outputPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}_synchronized.json`);
            await fs.writeJson(outputPath, result, { spaces: 2 });

            console.log(`[Sync] Synchronization completed for ${fileId}`);
            console.log(`[Sync] Output saved to: ${outputPath}`);

            return result;

        } catch (error) {
            console.error(`[Sync] Error synchronizing ${fileId}:`, error);
            throw error;
        }
    }

    // Fonction utilitaire pour formater le temps
    formatTime(seconds) {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        const milliseconds = Math.floor((seconds % 1) * 1000);

        return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
    }

    // Fonction utilitaire pour formater la durée
    formatDuration(seconds) {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const secs = Math.floor(seconds % 60);
        const milliseconds = Math.floor((seconds % 1) * 1000);

        return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${milliseconds.toString().padStart(3, '0')}`;
    }

    // Fonction pour calculer le niveau de confiance global
    calculateOverallConfidence(synchronizedData) {
        const confidenceLevels = synchronizedData.map(item => item.confidence);
        const highCount = confidenceLevels.filter(c => c === 'high').length;
        const mediumCount = confidenceLevels.filter(c => c === 'medium').length;
        const lowCount = confidenceLevels.filter(c => c === 'low').length;

        const total = confidenceLevels.length;

        if (highCount / total > 0.7) return 'high';
        if ((highCount + mediumCount) / total > 0.8) return 'medium';
        return 'low';
    }

    // Fonction pour traiter un fichier complet (VAD + synchronisation)
    async processAudioWithSync(fileId, lyricsText) {
        try {
            console.log(`[Process] Starting complete audio processing for ${fileId}`);


            // Validation du paramètre lyricsText
            if (!lyricsText || typeof lyricsText !== 'string') {
                throw new Error('Lyrics text parameter is required and must be a string');
            }
            // 1. Vérifier si le fichier audio existe
            const inputPath = path.join(CONFIG.PATHS.ORIGINALS, `${fileId}.mp3`);
            if (!await fs.pathExists(inputPath)) {
                throw new Error(`Audio file not found: ${inputPath}`);
            }
            console.log(`[Process] Audio file found: ${inputPath}`);
            // 2. Exécuter le VAD
            const vadOutputPath = path.join(CONFIG.PATHS.VAD, `${fileId}.json`);

            const vadCommand = `vad ${inputPath} --output ${vadOutputPath}`;
            console.log(`[Process] Running VAD command: ${vadCommand}`);

            const { stdout, stderr } = await execAsync(vadCommand, { 
            maxBuffer: 1024 * 1024 * 10, // 10MB buffer
            timeout: 300000 // 5 minutes timeout
             });
            if (stderr) console.error(`[Process] VAD stderr:`, stderr);

            // 3. Synchroniser avec les paroles passées en paramètre
            const syncResult = await this.synchronizeTimelineWithLyrics(fileId, lyricsText);

            console.log(`[Process] Complete processing finished for ${fileId}`);
            return {
                instrumental_created: true,
                vad_analysis: vadOutputPath,
                synchronized_lyrics: syncResult
            };

        } catch (error) {
            console.error(`[Process] Error in complete processing for ${fileId}:`, error);
            throw error;
        }
    }
}
module.exports = { VadProcessor };
