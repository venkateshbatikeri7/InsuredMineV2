const mongoose = require('mongoose');

const policySchema = new mongoose.Schema(
  {
    policyNumber: { type: String, required: true, trim: true, unique: true },
    policyStartDate: { type: Date, default: null },
    policyEndDate: { type: Date, default: null },
    policyCategoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'LOB', required: true },
    companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Carrier', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    agentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', default: null },
    accountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    // Additional columns present in the assessment sheet
    policyMode: { type: Number, default: null },
    policyType: { type: String, trim: true, default: '' },
    premiumAmount: { type: Number, default: null },
    premiumAmountWritten: { type: Number, default: null },
    producer: { type: String, trim: true, default: '' },
    csr: { type: String, trim: true, default: '' },
    primary: { type: String, trim: true, default: null },
    applicantId: { type: String, trim: true, default: null },
    agencyId: { type: String, trim: true, default: null },
    hasActiveClientPolicy: { type: Boolean, default: null },
  },
  { timestamps: true, collection: 'policies' }
);

policySchema.index({ userId: 1, policyStartDate: -1 });

module.exports = mongoose.model('Policy', policySchema);
