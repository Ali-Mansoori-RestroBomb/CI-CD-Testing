import mongoose from 'mongoose';
import LedgerLock from '../models/LedgerLock.js';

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
    const conn = await mongoose.connect(uri, {
      // Belt-and-suspenders: the Atlas connection string already carries
      // retryWrites=true&w=majority, but that only helps if it survives someone
      // hand-editing the URI later. Both let the driver silently retry a write/read
      // that hits a "not writable primary" error — exactly what a rolling index
      // build's brief end-of-build primary stepdown, or a normal Atlas election,
      // produces for a few seconds. Without this, that window surfaces as a request
      // error instead of the driver quietly retrying once against the new primary.
      retryWrites: true,
      retryReads: true,
      // Long enough to ride out a normal few-second primary election/stepdown
      // without every in-flight request failing; short enough that a genuinely
      // dead cluster still surfaces as an error instead of Express hanging forever.
      serverSelectionTimeoutMS: 15000,
    });
    const { host, port, name } = conn.connection;
    console.log(`MongoDB connected: host=${host} port=${port} name=${name}${useDev ? '  [DEV DB — USE_DEV_DB=1]' : ''}`);

    // Assert the pay-ledger lease's unique index rather than trusting
    // `autoIndex`. The whole exclusion guarantee in ledgerLock.service.js rests
    // on it: `acquireOnce` treats a duplicate-key 11000 AS the contention
    // signal, so with no unique index on `key` the upsert simply inserts a
    // second row, every caller believes it holds the lease, and concurrent
    // approvals of one person's repayments interleave again — over-recovering
    // somebody's pay. That failure is entirely SILENT: no error anywhere, just
    // wrong money. `autoIndex: false` is a standard production hardening (this
    // repo already hand-rolls index migrations), and the existing tests would
    // not catch it because they call `LedgerLock.init()` themselves.
    //
    // Idempotent, and deliberately fatal: a process that cannot prove the guard
    // exists must not start and quietly move money without it.
    try {
      await LedgerLock.init();
    } catch (err) {
      console.error('Pay-ledger lock index could not be built — refusing to start:', err.message);
      process.exit(1);
    }
  } catch (err) {
    console.error('MongoDB connection error:', err.message);
    process.exit(1);
  }
};

// The driver already retries and reconnects on its own in the background — these
// handlers are observability only. Deliberately NOT exiting/restarting on
// 'disconnected': this process runs as a single PM2 instance (fork mode, no
// redundant worker to absorb traffic), so killing it on every transient blip
// would turn a self-healing few-second reconnect into a real outage until PM2
// notices and restarts it. If 'disconnected' fires without a matching
// 'connected'/'reconnected' within a reasonable window, that's the signal to
// manually `pm2 restart` rather than something this process should do to itself.
mongoose.connection.on('disconnected', () => {
  console.log('MongoDB disconnected');
});

mongoose.connection.on('reconnected', () => {
  console.log('MongoDB reconnected');
});

mongoose.connection.on('error', (err) => {
  console.error('MongoDB error:', err);
});

export default connectDB;
