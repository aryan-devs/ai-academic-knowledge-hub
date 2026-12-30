import mongoose from 'mongoose';

export async function connectDatabase() {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    console.error('MongoDB connection failed: MONGODB_URI is not configured.');
    throw new Error('MONGODB_URI is not configured.');
  }

  try {
    await mongoose.connect(uri);
    console.log('MongoDB connected successfully.');
  } catch {
    console.error('MongoDB connection failed. Check the URI and Atlas network access.');
    throw new Error('MongoDB connection failed.');
  }
}
