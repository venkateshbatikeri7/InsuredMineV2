require('dotenv').config();
const { z } = require('zod');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGO_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/policy_platform'),
  MAX_UPLOAD_WORKERS: z.coerce.number().int().min(1).max(8).default(2),
  MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(100).default(25),
  CPU_THRESHOLD: z.coerce.number().min(10).max(100).default(70),
  CPU_CHECK_INTERVAL_MS: z.coerce.number().int().min(500).default(2000),
  CPU_BREACH_STREAK: z.coerce.number().int().min(1).default(2),
});

module.exports = envSchema.parse(process.env);
