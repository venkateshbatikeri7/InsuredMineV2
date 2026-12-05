const mongoose = require('mongoose');

const messageSchema = new mongoose.Schema(
  {
    message: { type: String, required: true, trim: true },
    scheduledDay: { type: String, required: true },
    scheduledTime: { type: String, required: true },
    scheduledJobId: { type: mongoose.Schema.Types.ObjectId, ref: 'ScheduledJob', unique: true },
    insertedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'messages' }
);

module.exports = mongoose.model('Message', messageSchema);
