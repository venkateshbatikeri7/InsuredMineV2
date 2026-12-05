const express = require('express');
const { z } = require('zod');
const upload = require('../middleware/upload');
const validate = require('../middleware/validate');
const uploadController = require('../controllers/uploadController');
const policyController = require('../controllers/policyController');
const messageController = require('../controllers/messageController');

const router = express.Router();

const searchQuerySchema = z.object({
  username: z.string().trim().min(1),
  mode: z.enum(['contains', 'prefix', 'exact']).default('contains'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

const scheduleBodySchema = z.object({
  message: z.string().trim().min(1).max(2000),
  day: z.string().trim().min(1),
  time: z.string().trim().min(1),
});

router.post('/upload', upload.single('file'), uploadController.uploadSheet);
router.get('/policies/search', validate(searchQuerySchema, 'query'), policyController.searchByUsername);
router.get('/policies/aggregated', validate(paginationQuerySchema, 'query'), policyController.aggregateByUser);
router.post('/messages/schedule', validate(scheduleBodySchema, 'body'), messageController.scheduleMessage);

module.exports = router;
