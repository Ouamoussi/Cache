const ETE_LOWER = 'abcdefghijklmnopqrstuvwxyz';
const ETE_UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const ETE_DIGITS = '0123456789';
const ETE_SPECIAL = '!@#$%^&*()-_=+[]{};:,.<>?~';
const ETE_ALL = ETE_LOWER + ETE_UPPER + ETE_DIGITS + ETE_SPECIAL;

export const ETE_TOKEN_LENGTH = 128;

export function generateEteToken(): string {
  const bytes = new Uint32Array(ETE_TOKEN_LENGTH);
  crypto.getRandomValues(bytes);

  const chars: string[] = [];
  for (let i = 0; i < ETE_TOKEN_LENGTH; i++) {
    chars.push(ETE_ALL[bytes[i] % ETE_ALL.length]);
  }

  const extra = new Uint32Array(4);
  crypto.getRandomValues(extra);
  chars[0] = ETE_UPPER[extra[0] % ETE_UPPER.length];
  chars[31] = ETE_LOWER[extra[1] % ETE_LOWER.length];
  chars[63] = ETE_DIGITS[extra[2] % ETE_DIGITS.length];
  chars[95] = ETE_SPECIAL[extra[3] % ETE_SPECIAL.length];

  return chars.join('');
}

export function maskEteToken(token: string): string {
  if (token.length < 20) return '••••••••';
  return `${token.slice(0, 10)}••••••••${token.slice(-10)}`;
}

export function analyzeEteToken(token: string): {
  length: number;
  upper: number;
  lower: number;
  digits: number;
  special: number;
} {
  let upper = 0;
  let lower = 0;
  let digits = 0;
  let special = 0;

  for (const ch of token) {
    if (ETE_UPPER.includes(ch)) upper++;
    else if (ETE_LOWER.includes(ch)) lower++;
    else if (ETE_DIGITS.includes(ch)) digits++;
    else special++;
  }

  return { length: token.length, upper, lower, digits, special };
}

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Computes SHA-256 hex digest of a message payload string.
 */
export async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', enc);
  return bytesToHex(digest);
}

/**
 * Computes HMAC-SHA256 hex proof for automatic API ETE challenge verification.
 * Format: HMAC_SHA256(key = 128-char ETE token, message = "${nonce}:${threadId}:${timestamp}:${payloadHash}")
 */
export async function signEteChallenge(params: {
  eteToken: string;
  nonce: string;
  threadId: string;
  timestamp: string;
  payloadHash: string;
}): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(params.eteToken),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const message = `${params.nonce}:${params.threadId}:${params.timestamp}:${params.payloadHash}`;
  const signature = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return bytesToHex(signature);
}
