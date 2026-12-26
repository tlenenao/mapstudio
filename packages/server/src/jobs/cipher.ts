import { createCipheriv, createDecipheriv, type KeyObject, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const NONCE = 12;
const TAG = 16;

/** Of whom the text is. Moved to another job, or its job given to another person, the text no longer opens. */
export type Owner = { job: string; author: string };
const bytesOf = ({ job, author }: Owner) => Buffer.from(JSON.stringify([job, author]));

/** Nonce, tag, then the text closed. */
export function seal(key: KeyObject, owner: Owner, text: string): Buffer {
  const nonce = randomBytes(NONCE);
  const cipher = createCipheriv(ALGORITHM, key, nonce, { authTagLength: TAG }).setAAD(bytesOf(owner));
  const closed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), closed]);
}

/** Throws when anything was changed: the key, the owner or a single byte. */
export function unseal(key: KeyObject, owner: Owner, bytes: Uint8Array): string {
  const decipher = createDecipheriv(ALGORITHM, key, bytes.subarray(0, NONCE), { authTagLength: TAG })
    .setAAD(bytesOf(owner))
    .setAuthTag(bytes.subarray(NONCE, NONCE + TAG));
  return Buffer.concat([decipher.update(bytes.subarray(NONCE + TAG)), decipher.final()]).toString('utf8');
}
