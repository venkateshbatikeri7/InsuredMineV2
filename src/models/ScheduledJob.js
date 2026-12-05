const mongoose = require('mongoose');

const scheduledJobSchema = new mongoose.Schema(
  {
    message: { type: String, required: true, trim: true },
    scheduledDay: { type: String, required: true },
    scheduledTime: { type: String, required: true },
    runAt: { type: Date, required: true },
    status: {
      type: String,
      enum: ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'],
      default: 'PENDING',
    },
    lockedAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true, collection: 'scheduled_jobs' }
);

scheduledJobSchema.index({ status: 1, runAt: 1 });

module.exports = mongoose.model('ScheduledJob', scheduledJobSchema);
