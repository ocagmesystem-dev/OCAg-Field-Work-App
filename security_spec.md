# Security Specification & Red-Team Audit Plan

## 1. Data Invariants
1. **Strict RBAC & Approval Gate**: A worker cannot self-approve (`status == 'approved'`) or promote themselves to admin on creation or update. Only a verified admin can change a worker's `status` (`pending` -> `approved` / `suspended`).
2. **Admin-Only Office Assignment**: Non-admin worker registrations must initialize `department` to `'Pending Office Assignment'`. Only an admin can assign or reassign a worker's Office (`department`) upon approval or profile edit.
3. **Approved Worker Write Gate (Suspend = Read-Only)**: Only verified users whose `/workers/{uid}` document has `status == 'approved'` (or an admin) can create, update, or delete `field_activities`, `activity_photos`, or `field_work_plans`.
4. **Identity & Office Binding**: Every non-admin `field_activities` and `field_work_plans` write must bind `workerId == request.auth.uid`, `workerName == myWorker().fullName`, `employeeId == myWorker().employeeId`, and (if supplied) `department == myWorker().department`. `workerId`, `employeeId`, `department`, and `createdAt` remain immutable for workers after creation; once approved, `fullName`, `designation`, and `assignedZone` are also admin-locked.
4. **Atomic Photo-Activity Binding**: `field_activities` (when `hasPhoto == true`) and `activity_photos` must be created together in a single batch (`existsAfter`/`getAfter` cross-check on `activityId` and `photoId`).
5. **PII Isolation**: Worker profiles (`/workers/{workerId}`) contain `email` and `contactNumber`. Only the owning worker or an admin may `get` a worker document, and only an admin (or owner-scoped query) may `list` workers.
6. **Immutable Photo Evidence & Audit Logs**: `activity_photos/{photoId}` cannot be updated (`allow update: if false`), and `audit_logs/{logId}` is strictly append-only for admins (`allow update, delete: if false`).
7. **Temporal Integrity**: `createdAt` and `updatedAt` must equal `request.time` on creation/update.

## 2. Attack Payloads (All Must Fail with PERMISSION_DENIED)
1. **Self-Approval Registration**: Worker creates `/workers/{uid}` with `status: "approved"`.
2. **Post-Approval Role/Zone Escalation**: Approved worker updates `/workers/{uid}` to change `employeeId`, `designation`, `assignedZone`, `fullName`, or `status`.
3. **Ghost Field Injection (Shadow Update)**: Worker creates `/workers/{uid}` with extra field `isAdmin: true`.
4. **Cross-User PII Read**: Worker A attempts `get` on `/workers/{workerB_uid}`.
5. **Unscoped PII List Scraping**: Worker A attempts `list` on `/workers` without owner filter.
6. **Pending or Suspended Worker Write/Delete**: Worker with `status: "pending"` or `"suspended"` attempts to create, update, or delete `/field_activities/{id}` or `/field_work_plans/{id}`.
7. **Worker Name / Employee ID Spoofing**: Approved Worker A creates `/field_activities/{id}` with `workerId: workerB_uid` OR with Worker B's `workerName` / `employeeId`.
8. **Orphaned Photo / Cross-Activity Photo Attach**: Worker creates `/activity_photos/{photoId}` referencing another worker's `activityId` or without batch-creating the matching `field_activities` doc.
9. **Pre-Verified / Locked Activity Tampering**: Worker creates `/field_activities/{id}` with `verificationStatus: "verified"` or edits a verified activity.
10. **Oversized ID Poisoning**: Attacker creates `/field_activities/{150_char_invalid_id}` or invalid regex ID `act/../../etc`.
11. **Backdated Timestamp Spoofing**: Worker creates `/field_activities/{id}` with client-supplied past `createdAt` (`!= request.time`).
12. **Unverified Email Token Bypass & Audit Tampering**: Unverified token attempts any write, or any user attempts to update/delete `/audit_logs/{logId}`.
13. **Self-Assigned or Spoofed Office**: Worker self-registers with `department != "Pending Office Assignment"`, updates their own `department`, or submits a `field_activities` / `field_work_plans` document tagged with a different Office than `myWorker().department`.
14. **Designated Office Admin Cross-Office Access**: Designated Admin for Office A attempts to list `/workers`, `/field_activities`, or `/field_work_plans` without `department == "Office A"`, attempts to read `/activity_photos/{id}` belonging to Office B, or attempts to create/modify `/offices/{id}` or `/admins/{id}` for another Office.

