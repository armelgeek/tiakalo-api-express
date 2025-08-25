const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs-extra');
const { spawn } = require('child_process');
const router = express.Router();

const upload = multer({ dest: path.join(__dirname, '../uploads') });

// Page HTML simple pour upload
router.get('/vad-test', (req, res) => {
  res.send(`
    <html>
      <body>
        <h2>Test VAD to JSON</h2>
        <form action="/vad-test" method="post" enctype="multipart/form-data">
          <input type="file" name="audio" accept="audio/*" required />
          <button type="submit">Analyser</button>
        </form>
      </body>
    </html>
  `);
});

// Endpoint POST pour lancer vad_to_json.py
router.post('/vad-test', upload.single('audio'), async (req, res) => {
  if (!req.file) {
    return res.status(400).send('Aucun fichier audio envoyé.');
  }
  const audioPath = req.file.path;
  const outputJson = audioPath + '.json';
  try {
    await runVadScript(audioPath, outputJson);
    const vadResult = await fs.readJson(outputJson);
    res.json({ vad: vadResult });
  } catch (err) {
    res.status(500).send('Erreur VAD: ' + err.message);
  } finally {
    fs.remove(audioPath).catch(() => {});
    fs.remove(outputJson).catch(() => {});
  }
});

function runVadScript(audioPath, outputJson) {
  const os = require('os');
  const pythonFromEnv = process.env.SILERO_PYTHON || path.join(os.homedir(), 'silero-venv', 'bin', 'python');
  return new Promise((resolve, reject) => {
    const pythonBin = fs.pathExistsSync(pythonFromEnv) ? pythonFromEnv : 'python3';
    const scriptPath = path.join(__dirname, '../services/vad_to_json.py');
    const py = spawn(pythonBin, [scriptPath, audioPath, outputJson]);
    let stderr = '';
    py.stderr.on('data', (data) => { stderr += data.toString(); });
    py.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr || `vad_to_json.py exited with code ${code}`));
    });
  });
}

module.exports = router;
