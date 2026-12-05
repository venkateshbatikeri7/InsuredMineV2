const mongoose = require('mongoose');

const agentSchema = new mongoose.Schema(
  {
    agentName: { type: String, required: true, trim: true, unique: true },
  },
  { timestamps: true, collection: 'agents' }
);

module.exports = mongoose.model('Agent', agentSchema);
