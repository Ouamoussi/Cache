# Cache Firestore Security Specification

## 1. Data Invariants
1. **Identity & PII Separation**: Public profiles in `/users/{uid}` never contain emails, phones, or addresses. Emails live exclusively in `/users/{uid}/private/info`, readable only by the owning user or a verified admin.
2. **Admin Privilege Integrity**: Users can never self-assign `role: 'admin'` on `/users/{uid}` or create records in `/admins/{uid}`. Only the bootstrapped verified owner (`t.louams@gmail.com` with `email_verified == true`) can create or revoke `/admins/{uid}` and claim `/handles/me`.
3. **Unique #handle Registry**: Every handle reservation in `/handles/{handleKey}` binds a lowercase handle to its creator `ownerId` and cannot be reassigned or stolen.
4. **Thread Membership Master Gate**: Reading or writing `/threads/{threadId}/messages/{messageId}` requires membership in the parent `/threads/{threadId}` document's bounded `memberIds` list (`<= 25`).
5. **Strict Payload & Size Caps**: Every document enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, `request.time` on `createdAt`/`updatedAt`, regex-validated IDs, and bounded string/list lengths so documents stay under Firestore limits.
6. **Cache Interaction Ownership**: Users can only create/delete their own `/caches/{cacheId}/likes/{uid}` doc and can only create comments with their own `authorId == request.auth.uid`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Assigned Admin Role**: Creating `/users/alice` with `role: "admin"` as a regular user -> `PERMISSION_DENIED`.
2. **Admin Registry Spoof**: Creating `/admins/alice` as a non-bootstrapped email or unverified token (`email_verified: false`) -> `PERMISSION_DENIED`.
3. **Shadow Field Injection**: Creating `/users/alice` with extra field `isVerified: true` -> `PERMISSION_DENIED`.
4. **Cross-User PII Read**: Reading `/users/bob/private/info` as `alice` -> `PERMISSION_DENIED`.
5. **Handle Hijack**: Creating `/handles/me` as a regular user, or overwriting `/handles/yasser` owned by another UID -> `PERMISSION_DENIED`.
6. **Oversized ID Poisoning**: Creating `/caches/<200-char-junk>` -> `PERMISSION_DENIED`.
7. **Unauthorized Thread Scraping**: Listing `/threads` without matching `request.auth.uid in resource.data.memberIds` -> `PERMISSION_DENIED`.
8. **Foreign Message Injection**: Creating `/threads/t1/messages/m1` when caller is not in `t1.memberIds` -> `PERMISSION_DENIED`.
9. **Sender Impersonation**: Creating `/threads/t1/messages/m1` with `senderId: "bob"` while signed in as `alice` -> `PERMISSION_DENIED`.
10. **Client Timestamp Forgery**: Creating `/caches/c1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: Updating `/caches/c1` `caption` with a 5,000-character string or changing `authorId` -> `PERMISSION_DENIED`.
12. **Unauthorized Lookup Table Write**: Creating `/lookupEntries/e1` as a non-admin user -> `PERMISSION_DENIED`.
