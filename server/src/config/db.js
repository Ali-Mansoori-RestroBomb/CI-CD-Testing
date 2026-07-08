import mongoose from 'mongoose';

const connectDB = async () => {
  // Dev safety: opt in with USE_DEV_DB=1 to connect to MONGODB_URI_DEV (e.g. the
  // isolated restrobomb_test DB) instead of production. Production (no flag) is
  // unaffected. This prevents `npm run dev` from ever writing to the live DB.
  const useDev = process.env.USE_DEV_DB === '1';
  if (useDev && !process.env.MONGODB_URI_DEV) {
    console.error('USE_DEV_DB=1 but MONGODB_URI_DEV is not set — refusing to fall back to prod.');
    process.exit(1);
  }
  const uri = useDev ? process.env.MONGODB_URI_DEV : process.env.MONGODB_URI;
  try {
    const conn = await mongoose.connect(uri);
    const { host, port, name } = conn.connection;
    console.log(`MongoDB connected: host=${host} port=${port} name=${name}${useDev ? '  [DEV DB — USE_DEV_DB=1]' : ''}`);
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  }
};

mongoose.connection.on('disconnected', () => {
  console.log('MongoDB disconnected');
});

mongoose.connection.on('error', (err) => {
  console.error('MongoDB error:', err);
});

export default connectDB;
