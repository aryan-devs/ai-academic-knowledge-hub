import 'dotenv/config';
import app from './app.js';
import { connectDatabase } from './config/db.js';

const PORT = Number(process.env.PORT) || 5000;

try {
  await connectDatabase();

  app.listen(PORT, () => {
    console.log(`Knowledge Hub API listening on http://localhost:${PORT}`);
  });
} catch {
  console.error('Knowledge Hub API startup aborted because MongoDB is unavailable.');
  process.exitCode = 1;
}
