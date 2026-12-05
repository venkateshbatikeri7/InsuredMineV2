const path = require('path');
const env = require('../config/env');
const BoundedWorkerPool = require('../workers/workerPool');
const { AppError } = require('../middleware/errorHandler');

const ingestionPool = new BoundedWorkerPool(
  path.join(__dirname, '../workers/uploadWorker.js'),
  env.MAX_UPLOAD_WORKERS
);

exports.uploadSheet = async (req, res, next) => {
  try {
    if (!req.file) {
      throw new AppError(400, 'Attach a CSV or XLSX file under form-data key "file".');
    }

    const summary = await ingestionPool.run({
      filePath: req.file.path,
      mongoUri: env.MONGO_URI,
    });

    return res.status(200).json({
      message: 'Data ingested successfully across all 6 collections.',
      summary,
    });
  } catch (err) {
    return next(err);
  }
};
