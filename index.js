const vadTestRouter = require('./routes/vadtest');

app.use('/', vadTestRouter);
app.use('/', vadTestRouter);

// Health check endpoint
require('dotenv').config();
const morgan = require('morgan');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const pump = require('pump');
const { CONFIG } = require('./config');
const uploadRoutes = require('./routes/upload');
const audioRoutes = require('./routes/audio');
const { AudioQueue } = require('./services/AudioQueue');
const { DashboardSetup } = require('./dashboard');
const { dashboardAuth } = require('./middleware/auth');
const homedir = require('os').homedir();
const path = require('path');
const storagePath = path.join(homedir, 'tiakalo-storage');

const app = express();
const audioQueue = new AudioQueue();

const corsOptions = {
  origin: ['https://tiakalo.org', 'http://localhost:3000'], // Ajoutez tous les domaines autorisés
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization','lxm'],
  credentials: true, // Important pour les cookies/auth
  exposedHeaders: ['Content-Range', 'X-Content-Range']
};

app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" },
    crossOriginOpenerPolicy: { policy: "same-origin" },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'", "https://tiakalo.org", "https://api.tiakalo.org"],
      }
    }
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(cors(corsOptions));


app.use(morgan('dev')); // Logging des requêtes HTTP
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
});

// Dans votre configuration Express
app.use('/storage', express.static(storagePath));

app.use(async (req, res, next) => {
    if (!req.url.startsWith('/api')) return next();

    try {
        const redisClient = audioQueue.downloadQueue.client;
        await redisClient.ping();
        next();
    } catch (error) {
        console.error('Redis connection error:', error);
        res.status(500).json({ error: 'Queue system unavailable' });
    }
});
app.use('/storage', express.static('storage'));

const dashboard = new DashboardSetup(audioQueue.getQueues());
app.use('/admin/queues', dashboardAuth, dashboard.getRouter());
app.use('/api/audio', audioRoutes, cors(corsOptions));
app.use('/api/upload', uploadRoutes, cors(corsOptions));
// Health check endpoint
app.get('/health', (req, res) => {
    res.json({
        status: 'ok',
        queues: {
            download: {
                name: audioQueue.downloadQueue.name,
                count: audioQueue.downloadQueue.count()
            },
            instrumental: {
                name: audioQueue.instrumentalQueue.name,
                count: audioQueue.instrumentalQueue.count()
            }
        }
    });
});

app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({
        error: 'Something went wrong!',
        message: err.message
    });
});

app.listen(CONFIG.SERVER.port, () => {
    console.log(`
🚀 Server running on port ${CONFIG.SERVER.port}
📊 Dashboard available at ${CONFIG.SERVER.host}/admin/queues
🔐 Default credentials: admin/admin
  `);
});

module.exports = app;
