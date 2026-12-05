const mongoose = require('mongoose');

const userSchema = new mongoose.Schema(
  {
    firstName: { type: String, required: true, trim: true },
    dob: { type: Date, default: null },
    address: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    phoneNumber: { type: String, trim: true, default: '' },
    state: { type: String, trim: true, default: '' },
    zipCode: { type: String, trim: true, default: '' },
    email: { type: String, trim: true, lowercase: true, default: '' },
    gender: { type: String, trim: true, default: '' },
    userType: { type: String, trim: true, default: '' },
  },
  { timestamps: true, collection: 'users' }
);

// Case-insensitive search index on firstName
userSchema.index({ firstName: 1 }, { collation: { locale: 'en', strength: 2 } });
// Composite natural key: email is shared across multiple distinct users in the dataset
userSchema.index({ firstName: 1, email: 1 }, { unique: true });
userSchema.index({ email: 1 });

module.exports = mongoose.model('User', userSchema);
