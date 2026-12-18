/**
 * Dirty Dozen security rule verification specification for Cache Firestore rules.
 * Run with @firebase/rules-unit-testing against the Firestore emulator in CI.
 */
export const DIRTY_DOZEN_CASES = [
  { name: 'Self-assigned admin role on /users/{uid}', expected: 'PERMISSION_DENIED' },
  { name: 'Admin registry spoof without verified owner email', expected: 'PERMISSION_DENIED' },
  { name: 'Shadow field injection (isVerified: true) on /users/{uid}', expected: 'PERMISSION_DENIED' },
  { name: 'Cross-user PII read on /users/bob/private/info', expected: 'PERMISSION_DENIED' },
  { name: 'Unauthorized #me reservation or existing handle hijack', expected: 'PERMISSION_DENIED' },
  { name: 'Oversized 200-char document ID poisoning on /caches', expected: 'PERMISSION_DENIED' },
  { name: 'Unfiltered list query on /threads outside memberIds', expected: 'PERMISSION_DENIED' },
  { name: 'Message injection into thread without membership', expected: 'PERMISSION_DENIED' },
  { name: 'Sender impersonation on /threads/{id}/messages', expected: 'PERMISSION_DENIED' },
  { name: 'Client-forged createdAt timestamp instead of request.time', expected: 'PERMISSION_DENIED' },
  { name: 'Repeated likesCount +1 spam without toggling /likes/{uid}', expected: 'PERMISSION_DENIED' },
  { name: 'Non-admin write to /lookupEntries/{id}', expected: 'PERMISSION_DENIED' },
] as const;
