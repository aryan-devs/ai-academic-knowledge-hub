import mongoose from 'mongoose';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
    match: EMAIL_PATTERN
  },
  passwordHash: {
    type: String,
    required: true,
    select: false
  }
}, { timestamps: true });

function removeSensitiveFields(_document, value) {
  delete value.passwordHash;
  delete value.__v;
  return value;
}

userSchema.set('toJSON', { transform: removeSensitiveFields });
userSchema.set('toObject', { transform: removeSensitiveFields });

export default mongoose.models.User || mongoose.model('User', userSchema);
