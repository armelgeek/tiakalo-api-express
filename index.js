const express = require("express");
const bodyParser = require("body-parser");
const ytdl = require("ytdl-core");
const ytsr = require("@distube/ytsr");
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const app = express();
const http = require("http");
const {promisify} = require("util");
const Ymp3 = require('./libs/streams/index');
const server = http.createServer(app);
const cors = require("cors");
require("dotenv").config();
const exec = promisify(require('child_process').exec);
const { exec: processExec } = require('child_process');
const dest = path.join(__dirname, 'audios/chunks');
app.use(
  cors({
    origin: "*",
  })
);
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));
app.use("/audios", express.static("audios"));
function xor_encrypt(res,videoId) {
  let buff = fs.readFileSync(`./audios/${videoId}.mp3`)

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
function logError(errorMsg) {
  fs.appendFile('./error.log', `${new Date().toISOString()} - ${errorMsg}\n`, (err) => {
      if (err) {
          console.error(`Error writing to log file: ${err.message}`);
      }
  });
}
async function generateInstrumental(videoId){
  const directoryPath = path.join(__dirname, 'audios', 'instrumentals');
  const fileIdRegex = new RegExp(videoId);
  const files = await fs.promises.readdir(directoryPath);
  const oldFileName = files.find(file => fileIdRegex.test(file));
  const oldFilePath = path.join(directoryPath, oldFileName);
  const newFileName = `${videoId}.mp3`;
  const newFilePath = path.join(directoryPath, newFileName);

  await fs.promises.rename(oldFilePath, newFilePath);

  if (!isInstrumentalHLSAvailable(videoId)) {
      await transformInstrumentalToHLS(newFilePath, videoId);
  }
  /**const results = await new Promise((resolve, reject) => {
      connection.query('SELECT instrumental_generated FROM audios WHERE audio_name = ?', [videoId], (error, results) => {
          if (error) {
              console.error('Error querying database:', error);
              reject(error);
              return;
          }
          resolve(results);
      });
  });

  if (results.length > 0 && results[0].instrumental_generated) {
     // res.status(200).send('Instrumental already generated and webhook sent');
  } else {
      await new Promise((resolve, reject) => {
          connection.query('INSERT INTO audios (audio_name, instrumental_generated) VALUES (?, true) ON DUPLICATE KEY UPDATE instrumental_generated = true',
          [videoId, true], (err) => {
              if (err) {
                  console.error('Error updating database:', err);
                  reject(err);
                  return;
              }
              resolve();
          });
      });
     // res.status(200).send('Instrumental generated and webhook sent');
  }**/
}
function isMusicDownloaded(videoId) {
  const audioPath = path.join(__dirname, 'audios', `${videoId}.mp3`);
  return fs.existsSync(audioPath);
}
function isHLSAvailable(videoId) {
  const hlsPath = path.join(__dirname, 'audios', 'chunks', videoId, `${videoId}.m3u8`);
  return fs.existsSync(hlsPath);
}
async function transformToHLS(audioPath, videoId) {
  const dest = path.join(__dirname, 'audios', 'chunks', videoId);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const cmd = `ffmpeg -i "${audioPath}" -profile:v baseline -level 3.0 -s 640x360 -start_number 0 -hls_time 10 -hls_list_size 0 -f hls "${dest}/${videoId}.m3u8"`;

  try {
    const { stdout, stderr } = await exec(cmd);
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
  } catch (error) {
    console.error('Error during HLS transformation:', error);
    throw error;
  }
}
async function isInstrumentalGenerated(videoId) {
  /**const results = await new Promise((resolve, reject) => {
    connection.query('SELECT instrumental_generated FROM audios WHERE audio_name = ?', [videoId], (error, results) => {
        if (error) {
            console.error('Error querying database:', error);
            reject(error);
            return;
        }
        resolve(results);
    });
});
return results.length > 0 && results[0].instrumental_generated;**/
return false;
}
app.get('/youtube/stream', async (req, res) => {
  const videoId = req.query.videoId;
  const isEditor =  !!req.query.isEditor || false;
  const audioPath = path.join(__dirname, 'audios', `${videoId}.mp3`);
  const audioP = `./audios/${videoId}.mp3`;
  const outputDir = './audios/instrumentals';

  if (!isEditor && await isInstrumentalGenerated(videoId)) {
    res.json({
      url: `${process.env.WEB_HOST_API}/audios/instrumentals/chunks/${videoId}/${videoId}.m3u8`
    });
    return;
  }

  if (isMusicDownloaded(videoId)) {
    if(isEditor){
      xor_encrypt(res, videoId);
    }else{
      if (isHLSAvailable(videoId)) {
        res.json({
          url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
        });
      } else {
        try {
          await transformToHLS(audioPath, videoId);
          res.json({
            url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
          });
        } catch (error) {
          res.json({
            error: "Une erreur s'est produite lors de la transformation en HLS"
          });
        }
      }
    }
  } else {
    const y = new Ymp3();
    y.Download(`https://www.youtube.com/watch?v=${videoId}`)
        .catch(() => {
          res.json({
            error: "Une erreur s'est produite lors du téléchargement"
          });
        });

    y.on('finish', async function (fileName) {
      try {
        await transformToHLS(fileName, videoId);
        if(isEditor){
          xor_encrypt(res, videoId);
        }else{
          res.json({
            url: `${process.env.WEB_HOST_API}/audios/chunks/${videoId}/${videoId}.m3u8`
          });
        }
      } catch (error) {
        res.json({
          error: "Une erreur s'est produite lors de la transformation en HLS"
        });
      }
    });
  }
});

function isInstrumentalHLSAvailable(videoId) {
  const hlsPath = path.join(__dirname, 'audios','instrumentals', 'chunks', videoId, `${videoId}.m3u8`);
  return fs.existsSync(hlsPath);
}
async function transformInstrumentalToHLS(audioPath, videoId) {
  const dest = path.join(__dirname, 'audios','instrumentals', 'chunks', videoId);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(dest, { recursive: true });
  }

  const cmd = `ffmpeg -i "${audioPath}" -profile:v baseline -level 3.0 -s 640x360 -start_number 0 -hls_time 10 -hls_list_size 0 -f hls "${dest}/${videoId}.m3u8"`;

  try {
    const { stdout, stderr } = await exec(cmd);
    if (stdout) console.log(stdout);
    if (stderr) console.error(stderr);
  } catch (error) {
    console.error('Error during Instrumental HLS transformation:', error);
    throw error;
  }
}

app.post('/webhook', async (req, res) => {
  try {
      const data = req.body;
      console.log('Webhook reçu avec les données :', data);
      const fileId = data.name;

      if (!fileId) {
          return res.status(400).send('fileId manquant dans la requête');
      }

      const directoryPath = path.join(__dirname, 'audios', 'instrumentals');
      const fileIdRegex = new RegExp(fileId);
      const files = await fs.promises.readdir(directoryPath);

      const oldFileName = files.find(file => fileIdRegex.test(file));
      if (!oldFileName) {
          return res.status(404).send('Fichier non trouvé');
      }

      const oldFilePath = path.join(directoryPath, oldFileName);
      const newFileName = `${fileId}.mp3`;
      const newFilePath = path.join(directoryPath, newFileName);

      await fs.promises.rename(oldFilePath, newFilePath);

      if (!isInstrumentalHLSAvailable(fileId)) {
          await transformInstrumentalToHLS(newFilePath, fileId);
      }
      const results = await new Promise((resolve, reject) => {
          /**connection.query('SELECT instrumental_generated FROM audios WHERE audio_name = ?', [fileId], (error, results) => {
              if (error) {
                  console.error('Error querying database:', error);
                  reject(error);
                  return;
              }
              resolve(results);
          });**/
      });

      /**if (results.length > 0 && results[0].instrumental_generated) {
          res.status(200).send('Instrumental already generated and webhook sent');
      } else {
          await new Promise((resolve, reject) => {
              connection.query('INSERT INTO audios (audio_name, instrumental_generated) VALUES (?, true) ON DUPLICATE KEY UPDATE instrumental_generated = true',
              [fileId, true], (err) => {
                  if (err) {
                      console.error('Error updating database:', err);
                      reject(err);
                      return;
                  }
                  resolve();
              });
          });
          res.status(200).send('Instrumental generated and webhook sent');
      }**/
  } catch (error) {
      console.error('Une erreur s\'est produite:', error);
      res.status(500).send('Internal Server Error');
  }
});


app.get("/audio", function (req, res) {
  res.setHeader('Access-Control-Allow-Origin','*')
  xor_encrypt(res)
})
server.listen(8100, () => {
  console.log("Le serveur écoute sur le port 8100");
});
module.exports = { app };
