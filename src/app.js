const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const mongoose = require('mongoose');
const apiRoutes = require('./routes');
const { errorHandler } = require('./middleware/errorHandler');

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    pid: process.pid,
    dbReadyState: mongoose.connection.readyState,
    uptimeSec: Math.round(process.uptime()),
  });
});

app.use('/api', apiRoutes);
app.use(errorHandler);

module.exports = app;
