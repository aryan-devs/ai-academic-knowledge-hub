import mongoose from 'mongoose';

const extractedPageSchema = new mongoose.Schema({
  pageNumber: {
    type: Number,
    required: true,
    min: 1
  },
  text: {
    type: String,
    required: true
  }
}, { _id: false });

const documentSchema = new mongoose.Schema({
  title: {
    type: String,
    required: true,
    trim: true,
    maxlength: 200
  },
  originalName: {
    type: String,
    required: true,
    maxlength: 255
  },
  storedFilename: {
    type: String,
    required: true,
    select: false
  },
  subject: {
    type: String,
    trim: true,
    maxlength: 120,
    default: ''
  },
  uploadedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  fileSize: {
    type: Number,
    required: true,
    min: 1
  },
  pageCount: {
    type: Number,
    required: true,
    min: 1
  },
  processingStatus: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'failed'],
    default: 'pending',
    required: true
  },
  extractedText: {
    type: [extractedPageSchema],
    default: []
  }
}, { timestamps: true });

export default mongoose.models.Document || mongoose.model('Document', documentSchema);
