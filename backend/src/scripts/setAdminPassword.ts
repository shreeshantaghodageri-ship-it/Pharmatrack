import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { PharmaDatabase } from '../db/database.ts';
import { env } from '../config/env.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootEnvPath = path.resolve(__dirname, '../../../.env');

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });

    const stdin = process.stdin;
    let muted = false;

    const onData = (char: Buffer) => {
      if (!muted) return;
      const str = char.toString('utf8');
      if (str === '\r' || str === '\n' || str === '\u0004') {
        process.stdout.write('\n');
      } else if (str === '\u0003') {
        process.exit(1);
      } else {
        readline.moveCursor(process.stdout, -1, 0);
        readline.clearLine(process.stdout, 1);
      }
    };

    if (stdin.isTTY) {
      muted = true;
      stdin.on('data', onData);
    }

    rl.question(question, (answer) => {
      muted = false;
      stdin.off('data', onData);
      rl.close();
      resolve(answer);
    });
  });
}

function upsertEnvKey(filePath: string, key: string, value: string): void {
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf-8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const safeVal = /[\s#"']/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
  const idx = lines.findIndex((line) => line.startsWith(`${key}=`));
  if (idx >= 0) {
    lines[idx] = `${key}=${safeVal}`;
  } else {
    lines.push(`${key}=${safeVal}`);
  }
  fs.writeFileSync(filePath, lines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n') + '\n', 'utf-8');
}

async function main(): Promise<void> {
  console.log(`Pharma Treck — Administrator Credential Setup`);
  console.log(`Target .env file: ${rootEnvPath}`);
  console.log(`Current ADMIN_EMAIL: ${env.adminEmail}\n`);

  const password = await promptHidden('Enter new administrator password (min 8 characters): ');
  if (password.length < 8) {
    console.error('Error: Password must be at least 8 characters.');
    process.exit(1);
  }

  const confirm = await promptHidden('Confirm new administrator password: ');
  if (password !== confirm) {
    console.error('Error: Passwords do not match.');
    process.exit(1);
  }

  upsertEnvKey(rootEnvPath, 'ADMIN_PASSWORD', password);

  const db = new PharmaDatabase();
  db.syncAdminFromEnv(new Date().toISOString(), env.adminEmail, password, env.adminName);
  db.close();

  console.log('\nSuccess: Administrator password updated in .env and hashed into SQLite.');
  console.log('Restart the backend server if it is currently running.');
}

void main();

