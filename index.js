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

const app = express();
const audioQueue = new AudioQueue();


app.use(helmet());
app.use(express.json({ limit: '1mb' }));
app.use(cors());



app.use(morgan('dev')); // Logging des requêtes HTTP
app.use((req, res, next) => {
    console.log(`[${new Date().toISOString()}] ${req.method} ${req.url}`);
    next();
});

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
app.use('/api/audio', audioRoutes);
app.use('/api/upload', uploadRoutes);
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
