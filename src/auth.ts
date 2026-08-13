// Standalone auth script — run with: npm run auth
import { runAuthFlow } from './gmail/auth';

runAuthFlow()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('[POOR PHILL] Auth failed:', err.message);
    process.exit(1);
  });
