const fs = require('fs');
const path = require('path');
const multer = require('multer');
const env = require('../config/env');
const { AppError } = require('./errorHandler');

const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const ALLOWED_EXTS = new Set(['.xlsx', '.xls', '.csv']);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) =>
      cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}-${file.originalname}`),
  }),
  limits: { fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      return cb(new AppError(400, 'Only .xlsx, .xls, and .csv files are permitted.'));
    }
    cb(null, true);
  },
});

module.exports = upload;
