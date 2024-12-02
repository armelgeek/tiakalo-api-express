// services/Ymp3.js
const ytdl = require('ytdl-core');
const FFmpeg = require('fluent-ffmpeg');
const EventEmitter = require('events');
const path = require('path');
const fs = require('fs-extra');
const {CONFIG} = require("../config");
const cookies = [{"domain":".youtube.com","expirationDate":1767282367.93867,"hostOnly":false,"httpOnly":true,"name":"HSID","path":"/","sameSite":"unspecified","secure":false,"session":false,"storeId":"0","value":"AJzp6eH_Y49HmR9Du","index":0,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.938787,"hostOnly":false,"httpOnly":true,"name":"SSID","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"AbGck0IjyeEjd9WiF","index":1,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.938756,"hostOnly":false,"httpOnly":false,"name":"APISID","path":"/","sameSite":"unspecified","secure":false,"session":false,"storeId":"0","value":"ggqDri7Q2B4mjzxD/AywztE_PC_gJOt5mn","index":2,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.938813,"hostOnly":false,"httpOnly":false,"name":"SAPISID","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"UQNa0z_UppBiY6rM/AOe2m3QuwS7S450hq","index":3,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.938838,"hostOnly":false,"httpOnly":false,"name":"__Secure-1PAPISID","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"UQNa0z_UppBiY6rM/AOe2m3QuwS7S450hq","index":4,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.938865,"hostOnly":false,"httpOnly":false,"name":"__Secure-3PAPISID","path":"/","sameSite":"no_restriction","secure":true,"session":false,"storeId":"0","value":"UQNa0z_UppBiY6rM/AOe2m3QuwS7S450hq","index":5,"isSearch":false},{"domain":".youtube.com","expirationDate":1767717981.021542,"hostOnly":false,"httpOnly":false,"name":"PREF","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"tz=Etc.GMT-3&f4=4000000&f6=40000000&f7=100","index":6,"isSearch":false},{"domain":".youtube.com","expirationDate":1767115515.634824,"hostOnly":false,"httpOnly":true,"name":"LOGIN_INFO","path":"/","sameSite":"no_restriction","secure":true,"session":false,"storeId":"0","value":"AFmmF2swRQIhAN3aIumtz38LmeRLKedpR5sQKcyaT-bl3f4WCKVixlg6AiBNSS6J14CqPm9cFLicSXdNKAjtTQdwA6lcw4WGjtYUrg:QUQ3MjNmeWVaUTBUT2h1d0dNcDBQTVV0eFpscWJGa0xvb3kzempRckgwQXdhOG55WXJudXJrMkZGeWdQLUpQLVlMeFJNUHFUS1BubUpZLXFKckNIOHpSWjhWeUctTGhfU1Jyc2xHdFVkLVBwcE1SU2NjelhfMC0zcTdqNXhidXUxeGx1QW1KVExZX0hKbkNGX1BDdjJoTUhuQWFOX180Nlhn","index":7,"isSearch":false},{"domain":".youtube.com","hostOnly":false,"httpOnly":false,"name":"wide","path":"/","sameSite":"unspecified","secure":false,"session":true,"storeId":"0","value":"1","index":8,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.938966,"hostOnly":false,"httpOnly":false,"name":"SID","path":"/","sameSite":"unspecified","secure":false,"session":false,"storeId":"0","value":"g.a000qwjE0xWmtysei-FFw2hls0lx1ktih-1hMJ3h4wPI86XLcITKV1RRfHvEPfFC5Hac33A6iAACgYKAeQSARYSFQHGX2MiQkQUaduQMBw0HJfWuc3gBBoVAUF8yKpyQFHYoKTz5tDstJOudA5c0076","index":9,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.93899,"hostOnly":false,"httpOnly":true,"name":"__Secure-1PSID","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"g.a000qwjE0xWmtysei-FFw2hls0lx1ktih-1hMJ3h4wPI86XLcITKKFT9CQGBvCwr8_X8JdMyNQACgYKAUMSARYSFQHGX2MicI4wMOTP8QEVTzpLjsQN-xoVAUF8yKpwAku3t2qgNePUHv6Sz3ku0076","index":10,"isSearch":false},{"domain":".youtube.com","expirationDate":1767282367.939015,"hostOnly":false,"httpOnly":true,"name":"__Secure-3PSID","path":"/","sameSite":"no_restriction","secure":true,"session":false,"storeId":"0","value":"g.a000qwjE0xWmtysei-FFw2hls0lx1ktih-1hMJ3h4wPI86XLcITKCdh0W_f10hEuCoX4oOroyAACgYKAWISARYSFQHGX2MiFSfpmgKxkL_ZdXb0oI0qfRoVAUF8yKq86MDNijQPFX8hdRM5-dty0076","index":11,"isSearch":false},{"domain":".youtube.com","expirationDate":1764693990.113927,"hostOnly":false,"httpOnly":true,"name":"__Secure-1PSIDTS","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"sidts-CjIBQT4rX50h96avsCVmT_PIB_i5_1t_Fk8YZxAuAwtFzTKko2vQdmt2ylt0Q2yjtvRcQxAA","index":12,"isSearch":false},{"domain":".youtube.com","expirationDate":1764693990.114069,"hostOnly":false,"httpOnly":true,"name":"__Secure-3PSIDTS","path":"/","sameSite":"no_restriction","secure":true,"session":false,"storeId":"0","value":"sidts-CjIBQT4rX50h96avsCVmT_PIB_i5_1t_Fk8YZxAuAwtFzTKko2vQdmt2ylt0Q2yjtvRcQxAA","index":13,"isSearch":false},{"domain":".youtube.com","expirationDate":1764694009.161509,"hostOnly":false,"httpOnly":false,"name":"SIDCC","path":"/","sameSite":"unspecified","secure":false,"session":false,"storeId":"0","value":"AKEyXzUAvSWhIMfujiKqx1VDHYxeG9WICy2CZXzDixaCTrHraHka6NhjSEWQgakfeQUk8eg8FqPQ","index":14,"isSearch":false},{"domain":".youtube.com","expirationDate":1764694009.161626,"hostOnly":false,"httpOnly":true,"name":"__Secure-1PSIDCC","path":"/","sameSite":"unspecified","secure":true,"session":false,"storeId":"0","value":"AKEyXzXUsX9T6_ETocICAPOFgrqD6nwka_JyrbaxKGyiOSVY58x3Y4wuRFHiZFjierRRHJLhvHk","index":15,"isSearch":false},{"domain":".youtube.com","expirationDate":1764694009.161674,"hostOnly":false,"httpOnly":true,"name":"__Secure-3PSIDCC","path":"/","sameSite":"no_restriction","secure":true,"session":false,"storeId":"0","value":"AKEyXzVV8z4lmf4k2DPiMGIiBahFA6b6YCHi1b1d6u3ATLZyPgF4m4QfVvpaQDvDuZKKLt1tWYA","index":16,"isSearch":false}];
function getRandomUserAgent() {
    const agents = [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15'
    ];
    return agents[Math.floor(Math.random() * agents.length)];
}

const agent = ytdl.createAgent(cookies);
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
            const videoInfo = await ytdl.getInfo(url, {
                agent
            });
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
