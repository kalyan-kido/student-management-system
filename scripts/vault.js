'use strict';
// Encrypts or decrypts one file with a passphrase you type (input is hidden).
//   node scripts/vault.js encrypt <file>        -> writes <file>.enc
//   node scripts/vault.js decrypt <file>.enc    -> writes <file>
// Add --force to replace an existing output file. Your original is never deleted.
const fs = require('fs');
const crypto = require('crypto');

const MAGIC = Buffer.from('CSV1');
const SALT_LEN = 16, IV_LEN = 12, TAG_LEN = 16;
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

function askHidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('Run this in a normal terminal window.'));
    process.stdout.write(prompt);
    let value = '';
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    function finish() {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
      process.stdout.write('\n');
    }
    function onData(chunk) {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') { finish(); return resolve(value); }
        if (c === '\u0003') { finish(); return reject(new Error('Cancelled.')); }
        if (c === '\u007f' || c === '\b') { value = value.slice(0, -1); continue; }
        if (c >= ' ') value += c;
      }
    }
    process.stdin.on('data', onData);
  });
}

function deriveKey(pass, salt) { return crypto.scryptSync(pass, salt, 32, SCRYPT); }

function encryptBuffer(data, pass) {
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(pass, salt), iv);
  const enc = Buffer.concat([cipher.update(data), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), enc]);
}

function decryptBuffer(buf, pass) {
  const minLen = MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;
  if (buf.length < minLen || !buf.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('This file was not made by this tool.');
  }
  let o = MAGIC.length;
  const salt = buf.subarray(o, o + SALT_LEN); o += SALT_LEN;
  const iv = buf.subarray(o, o + IV_LEN); o += IV_LEN;
  const tag = buf.subarray(o, o + TAG_LEN); o += TAG_LEN;
  const data = buf.subarray(o);
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(pass, salt), iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(data), decipher.final()]);
  } catch (e) {
    throw new Error('Wrong passphrase, or the file was changed.');
  }
}

function writeSafely(outPath, buffer) {
  const tmp = outPath + '.tmp';
  fs.writeFileSync(tmp, buffer, { mode: 0o600 });
  fs.renameSync(tmp, outPath);
}

async function main() {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const [cmd, target] = args.filter(a => a !== '--force');
  if (!['encrypt', 'decrypt'].includes(cmd) || !target) {
    throw new Error('Usage: node scripts/vault.js encrypt|decrypt <file> [--force]');
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('File not found: ' + target);

  if (cmd === 'encrypt') {
    const outPath = target + '.enc';
    if (fs.existsSync(outPath) && !force) throw new Error(outPath + ' already exists. Use --force to replace it.');
    const p1 = await askHidden('Passphrase (12+ characters): ');
    if (p1.length < 12) throw new Error('The passphrase must be at least 12 characters.');
    const p2 = await askHidden('Repeat passphrase: ');
    if (p1 !== p2) throw new Error('The two passphrases do not match.');
    writeSafely(outPath, encryptBuffer(fs.readFileSync(target), p1));
    console.log('Encrypted: ' + outPath);
    console.log('Your original file was NOT deleted. Delete it yourself once you have checked the .enc file.');
  } else {
    if (!target.endsWith('.enc')) throw new Error('Decrypt needs a file ending in .enc');
    const outPath = target.slice(0, -4);
    if (fs.existsSync(outPath) && !force) throw new Error(outPath + ' already exists. Use --force to replace it.');
    const pass = await askHidden('Passphrase: ');
    writeSafely(outPath, decryptBuffer(fs.readFileSync(target), pass));
    console.log('Decrypted: ' + outPath);
  }
}

main().catch(e => { console.error('Error: ' + e.message); process.exit(1); });