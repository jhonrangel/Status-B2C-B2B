# Firestore Security Specification (FlowSync BI)

## 1. Data Invariants
1. No user may list `/dashboards` or read/write `/admins` to escalate privileges.
2. Only verified administrator accounts (`email_verified == true` and email in allowlist or document in `/admins/{uid}`) may create, update, or delete `/dashboards/{boardId}` or `/dataset_snapshots/{snapshotId}`.
3. Every write must pass strict key allowlists (`hasAll` + `hasOnly`), bounded string/list lengths, regex-validated IDs (`^[a-zA-Z0-9_-]+$`), identity matching (`updatedByUid == request.auth.uid` / `ownerUid == request.auth.uid`), and server timestamps (`request.time`).
4. `createdAt`, `updatedByUid` / `ownerUid` are immutable on update.
5. `allow list` on `/dataset_snapshots` enforces `resource.data.ownerUid == request.auth.uid` without `get()`/`exists()` queries.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. Unauthenticated write to `/dashboards/b2c_latest`.
2. Non-admin authenticated user writing to `/dashboards/b2c_latest`.
3. Admin email with `email_verified: false` spoofing write to `/dashboards/b2c_latest`.
4. Verified admin injecting ghost field `isVerified: true` (Shadow Update).
5. Verified admin omitting required field `fileName` on create.
6. Verified admin sending client-forged `updatedAt` timestamp instead of `request.time`.
7. Verified admin mutating immutable `createdAt` during update.
8. Verified admin setting `ownerUid` to another user's UID in `/dataset_snapshots`.
9. Malicious 200-char or invalid-regex document ID `bad/../../id` on `/dashboards/{boardId}`.
10. Invalid `source` enum value (e.g., `"hacked"`) on `/dashboards/b2c_latest`.
11. Unbounded `sheets` array (`size > 10`) or oversized `fileName` (`size > 160`) (Denial of Wallet).
12. Any user attempting `list` on `/dashboards` or `create`/`update` on `/admins/{uid}`.
