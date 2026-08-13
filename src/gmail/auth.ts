import fs from 'fs';
import readline from 'readline';
import { google } from 'googleapis';
import { PATHS } from '../config';

const SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.modify',
];

// Use OOB-style: after auth Google shows a blank page at localhost
// We ask the user to copy the full redirect URL from the browser address bar
const REDIRECT_URI = 'http://localhost';

function loadCredentials(): { client_id: string; client_secret: string; redirect_uris: string[] } {
  if (!fs.existsSync(PATHS.CREDENTIALS)) {
    throw new Error(
      `credentials.json not found at ${PATHS.CREDENTIALS}\n` +
      `Please follow the setup instructions in the README to create a Google Cloud OAuth client.`
    );
  }
  const raw = JSON.parse(fs.readFileSync(PATHS.CREDENTIALS, 'utf-8'));
  const creds = raw.installed || raw.web;
  if (!creds) {
    throw new Error('Invalid credentials.json format. Expected "installed" or "web" key.');
  }
  return creds;
}

export async function getGmailClient() {
  const { client_id, client_secret } = loadCredentials();

  const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, REDIRECT_URI);

  if (fs.existsSync(PATHS.TOKEN)) {
    const token = JSON.parse(fs.readFileSync(PATHS.TOKEN, 'utf-8'));
    oAuth2Client.setCredentials(token);

    // Refresh if expired
    const expiry = token.expiry_date;
    if (expiry && Date.now() > expiry - 60_000) {
      try {
        const { credentials } = await oAuth2Client.refreshAccessToken();
        oAuth2Client.setCredentials(credentials);
        saveToken(credentials);
      } catch (err: any) {
        if (err?.response?.data?.error === 'invalid_grant') {
          printAuthReissueBanner();
          process.exit(75); // EX_TEMPFAIL — transient, needs human re-auth
        }
        throw err;
      }
    }
  } else {
    throw new Error(
      `No OAuth token found. Run "npm run auth" first to authorize Poor Phill with your Gmail account.`
    );
  }

  return google.gmail({ version: 'v1', auth: oAuth2Client });
}

function saveToken(token: object): void {
  fs.mkdirSync('credentials', { recursive: true });
  fs.writeFileSync(PATHS.TOKEN, JSON.stringify(token, null, 2));
}

function printAuthReissueBanner(): void {
  // Google OAuth clients in "Testing" publishing status expire refresh tokens
  // after 7 days, which is why this keeps recurring.
  const lines = [
    '',
    '================================================================',
    '⛔  GMAIL OAUTH REFRESH TOKEN EXPIRED OR REVOKED',
    '================================================================',
    '',
    'The stored refresh token is no longer valid. To restore the',
    'workflow, reauthorize locally and update the GitHub secret:',
    '',
    '  1. cd to this repo locally',
    '  2. npm run auth           # opens browser, paste redirect URL',
    '  3. base64 -i credentials/token.json | pbcopy',
    '  4. Update GitHub secret TOKEN_JSON_B64 (paste from clipboard)',
    '',
    'Root cause: the OAuth client is likely in "Testing" publishing',
    'status in Google Cloud Console, which caps refresh tokens at 7',
    'days. Publish the OAuth app to make tokens long-lived.',
    '================================================================',
    '',
  ];
  for (const line of lines) console.error(line);
  if (process.env.GITHUB_STEP_SUMMARY) {
    try {
      fs.appendFileSync(
        process.env.GITHUB_STEP_SUMMARY,
        `## Gmail OAuth re-auth required\n\nRefresh token expired or revoked. Run \`npm run auth\` locally and update the \`TOKEN_JSON_B64\` secret.\n`,
      );
    } catch {
      // non-fatal
    }
  }
}

function prompt(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

// Called by `npm run auth`
export async function runAuthFlow(): Promise<void> {
  const { client_id, client_secret } = loadCredentials();

  const oAuth2Client = new google.auth.OAuth2(client_id, client_secret, REDIRECT_URI);

  const authUrl = oAuth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
  });

  const { CASE } = await import('../config');

  console.log('\n=== Poor Phill — Gmail authorisation ===\n');
  console.log('1. Open this URL in your browser:\n');
  console.log('   ' + authUrl);
  console.log(`\n2. Sign in as ${CASE.config.claimant.email} and click Continue.`);
  console.log('   Google will warn that the app is unverified — it is your own OAuth client.');
  console.log('   Click "Advanced" then "Go to (your app)".');
  console.log('\n3. After authorising, the browser lands on a blank or error page. That is expected.');
  console.log('   Copy the FULL URL from the address bar and paste it below.\n');

  // Best-effort browser launch; harmless if the platform command is absent.
  const { exec } = await import('child_process');
  const opener =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
  exec(`${opener} "${authUrl}"`, () => {});

  const redirected = await prompt('Paste the full redirect URL here: ');

  // Extract code from URL
  let code: string;
  try {
    const parsed = new URL(redirected);
    const extracted = parsed.searchParams.get('code');
    if (!extracted) throw new Error('No code found in URL');
    code = extracted;
  } catch {
    // Maybe they pasted just the code directly
    code = redirected.replace(/^code=/, '').trim();
    if (!code) throw new Error('Could not extract authorization code from input.');
  }

  const { tokens } = await oAuth2Client.getToken(code);
  oAuth2Client.setCredentials(tokens);
  saveToken(tokens);

  console.log('\n✓ Authorised. Token saved to credentials/token.json');
  console.log('Next: npm run check   (confirm it finds your case emails)\n');
}
