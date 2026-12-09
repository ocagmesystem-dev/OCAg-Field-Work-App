# OCAg Fieldwork App – Security Audit & Hardening Plan

*Office of the City Agriculturist, Maasin City · Prepared December 7, 2026*

## 1. Executive Summary

This report reviews the uploaded project files for the OCAg Fieldwork web app (React + Vite PWA, Firebase Auth, Cloud Firestore, Google Maps, optional Gemini server). It lists the weaknesses found, how to fix each one, and what to do before and after launch.

**Overall assessment:** the foundation is good. The final `firestore.rules` uses default deny, strict field allowlists, size limits, verified-email checks, timestamp pinning, and an approval gate for workers. The remaining risks are mostly gaps between what the security spec promises and what the rules actually enforce, plus missing platform-level protections (App Check, admin MFA, security headers, key restrictions, backups).

**An honest note on "no loopholes":** no system can be guaranteed loophole-free. What you can do is (1) close every known gap, (2) prove the rules with automated tests, (3) add layered defenses so one failure is not fatal, and (4) monitor and review regularly. This document gives you that process.

**Scope:** firestore.rules, DRAFT\_firestore.rules, firebase-blueprint.json, firebase-applet-config.json, security\_spec.md, eslint config, package.json, bun.lock, tsconfig.json, vite.config.ts, index.html, metadata.json, README.md, .env.example, .gitignore. **Not reviewed:** the React source (`src/`), any server code, Firebase Console settings, and hosting configuration, because they were not provided. Section 8 lists what to check there.

## 2. Risk Summary

| ID | Finding | Severity | Effort |
| --- | --- | --- | --- |
| F1 | Workers can spoof name and employee ID on activity logs | High | Low |
| F2 | Suspended workers can still edit and delete their records | High | Low |
| F3 | Photos are not bound to the creator's activity | Medium–High | Medium |
| F4 | Admin access depends on a hardcoded email in the rules | Medium–High | Low |
| F5 | No App Check; open self-registration invites abuse and cost attacks | Medium–High | Medium |
| F6 | No MFA or hardening for admin accounts | Medium–High | Low |
| F7 | Workers can change their own designation, department, and zone after approval | Medium | Low |
| F8 | Admins cannot create plans for other workers (rule vs. blueprint mismatch) | Medium (functional) | Low |
| F9 | Client-supplied GPS, date, and time cannot be verified by rules | Medium | Medium |
| F10 | Photos stored as base64 in Firestore with prefix-only validation | Medium | Medium |
| F11 | API keys (Firebase, Maps, Gemini) need restrictions and server-side handling | Medium | Low |
| F12 | No security headers or CSP on hosting | Medium | Low |
| F13 | Offline cache can leave PII on shared or lost phones | Medium | Low |
| F14 | Rules may be deployed to the wrong (default) database | Medium | Low |
| F15 | No audit trail for admin actions | Low–Medium | Medium |
| F16 | No automated rules tests; spec not enforced | Medium | Medium |
| F17 | Dependency and supply-chain hygiene | Medium | Low |
| F18 | No backups, quotas, or alerts | Medium | Low |
| F19 | DRAFT rules file in the repo | Low | Low |
| F20 | Data privacy compliance (RA 10173) | Medium | Medium |

## 3. Findings and Fixes

### F1 – Spoofed identity on activity logs (High)

**Problem:** On `field_activities` create, `workerName` and `employeeId` are only length-checked. A worker can submit a log under another person's name or employee ID. Because these logs are your accountability record, this undermines them.

**Fix:** bind both fields to the worker's own profile.

```
function myWorker() {
  return get(/databases/$(database)/documents/workers/$(request.auth.uid)).data;
}
function identityMatches(data) {
  return isAdmin() || (
    data.workerName == myWorker().fullName &&
    data.employeeId == myWorker().employeeId
  );
}
```

Add `identityMatches(incoming())` to the create rules of `field_activities` and `field_work_plans`.

### F2 – Suspended workers keep write access (High)

**Problem:** only `create` calls `isApprovedWorker()`. The owner branches of `update` and `delete` on `field_activities` and `field_work_plans` check only ownership, so a suspended worker can still change or delete records.

**Fix:** add `&& isApprovedWorker()` to every non-admin write branch, including delete on plans. Suspension should mean read-only for the worker.

### F3 – Photos not bound to activities (Medium–High)

**Problem:** `activity_photos.activityId` is never checked against a real activity, and `field_activities.photoId` is never checked against a real photo. A worker could attach a photo to someone else's activity ID or reference a photo that does not exist.

**Fix:** write the activity and its photo together in one batched write or transaction, and use `getAfter()` in the photo rule:

```
function photoMatchesActivity(data, photoId) {
  let act = getAfter(/databases/$(database)/documents/field_activities/$(data.activityId)).data;
  return act.workerId == request.auth.uid && act.photoId == photoId;
}
```

Require `photoMatchesActivity(incoming(), photoId)` on photo create. Also add `exists`/`getAfter` checks in the activity rule when `hasPhoto == true`.

### F4 – Hardcoded admin email (Medium–High)

**Problem:** the rules grant admin to one email address. This works only while that account stays secure and verified, it cannot be rotated without redeploying rules, and the address is now visible in the rules, spec, and any copy of the repo.

**Fix (recommended):** use Firebase custom claims.

1. Set the claim once with a small Firebase Admin SDK script run locally: `setCustomUserClaims(uid, { admin: true })`.
2. In the rules: `request.auth.token.admin == true`.
3. Remove the email check and keep `/admins/{uid}` only for the display list, or drop it.

Claims reduce the extra database lookups the rules make on each request, and rotating admins no longer needs a rules deploy. Users must sign out and in (or refresh their token) after a claim change.

### F5 – No App Check; open registration (Medium–High)

**Problem:** any verified Google or email account can create a pending `/workers` document, and anyone can call your Firebase endpoints directly with the public config. `recaptchaSiteKey` in the config is empty, so App Check is not set up.

**Fix:**

- Enable **Firebase App Check** with reCAPTCHA Enterprise (web) and turn on **enforcement** for Firestore and Authentication.
- Set Firebase budget alerts and Firestore usage alerts to catch abuse early (see F18).
- Optionally restrict sign-up to an allowed email domain or an invite code checked by a Cloud Function.

### F6 – Admin account hardening (Medium–High)

The admin can approve workers, read all PII, and delete data, so that account is the main target.

- Turn on **multi-factor authentication** for admin accounts (requires upgrading to Identity Platform).
- Use a strong, unique password; keep recovery options current.
- Keep the number of admins small and review the list quarterly.
- Do not use the admin account for daily field testing.
- Enable Authentication email enumeration protection.

### F7 – Workers can edit their own role fields (Medium)

**Problem:** the worker self-update branch allows changes to `designation`, `department`, and `assignedZone`. These look administrative. A worker could change their zone or title after approval.

**Fix:** remove those three fields from the self-update `hasOnly([...])` list so workers may change only `fullName`, `contactNumber`, `profilePhotoData`, and `updatedAt`. Admins keep full control. Note that changing `fullName` will break F1 matching for new records, so decide whether name changes should also be admin-only.

### F8 – Admin plan creation (Medium, functional)

The blueprint says plans can be created by an approved worker or an admin, but the rule forces `workerId == request.auth.uid`. Use:

```
(isAdmin() || (incoming().workerId == request.auth.uid && isApprovedWorker()))
```

and apply the identity check from F1 only when the creator is not an admin.

### F9 – Unverifiable GPS, date, and time (Medium)

**Problem:** `latitude`, `longitude`, `gpsSource`, `activityDate`, and `timeLogged` come from the client. Rules cannot check that a phone was really at the location, and a worker can backdate `activityDate`.

**Mitigations:**

- Treat these as claims, not proof. Your admin `verified` / `flagged` review is the real control.
- Add a rule that rejects `gpsAccuracy` worse than a threshold unless `gpsSource == 'approximate'`.
- Add a Cloud Function that compares `activityDate` to the server `createdAt` (for example, reject more than 3 days apart) and sets a `flagged` status automatically.
- Use the photo watermark time and the server timestamp as cross-checks during review.
- Add an in-app geofence check (the barangay polygon) that flags, rather than blocks, out-of-area logs.

### F10 – Base64 photos in Firestore (Medium)

**Problem:** the rule checks only the `data:image/jpeg;base64,` prefix. Any text after the prefix is accepted, and large reads cost money and slow phones.

**Options:**

- Short term: keep the size cap (300,000 characters), keep photos in a separate collection, and never load them in list views (already designed that way).
- Better: move photos to **Cloud Storage for Firebase** with Storage rules (content type `image/jpeg`, size limit, path under the worker's UID), and store only the path in Firestore.

### F11 – API keys and secrets (Medium)

- **Firebase `apiKey`:** public by design. Still restrict it in Google Cloud Console to your hosting domains (HTTP referrers) and to the Firebase APIs only.
- **`VITE_GOOGLE_MAPS_API_KEY`:** ships in the browser bundle. Restrict by HTTP referrer and to the Maps JavaScript API; set a daily quota.
- **`GEMINI_API_KEY`:** must live only on a server. Never prefix with `VITE_`. The project lists `express` and `@google/genai`, but no server file was provided. If you do not use Gemini, remove the packages and the `MAJOR_CAPABILITY_SERVER_SIDE_GEMINI_API` entry. If you do, put it behind authentication and rate limiting.
- Never commit service-account JSON files. If any secret was ever committed, rotate it.
- Confirm `.gitignore` is named `.gitignore` (the upload showed `_gitignore`) so `.env*` really is ignored.

### F12 – Security headers and CSP (Medium)

Add headers at your host (Firebase Hosting example in Section 5). Cover: `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (allow camera and geolocation for self only), and `frame-ancestors 'none'` (or `X-Frame-Options: DENY`). Start the CSP in **report-only** mode, test every screen (maps, fonts, Firebase, camera), then enforce.

In code: do not use `dangerouslySetInnerHTML` for user text such as descriptions, names, or notes. React escapes by default, so keep it that way. Only render `profilePhotoData` and `imageData` if they start with `data:image/jpeg;base64,`.

### F13 – Offline cache and shared devices (Medium)

Firestore offline persistence stores worker data on the phone. If a phone is lost or shared:

- Require a device screen lock for field staff.
- On logout, clear local data (`terminate()` then `clearIndexedDbPersistence()`), and avoid caching admin-wide data on phones.
- Keep the service worker caching to static assets only (the current Workbox config already does this; do not add runtime caching for Firestore or API responses).
- Set a session policy so admins are signed out after inactivity.

### F14 – Named database deployment (Medium)

The config uses `firestoreDatabaseId: ai-studio-...`, not `(default)`. Rules deployed the normal way go to the default database and leave your real database on whatever rules it already has. Verify in the Firebase Console (Firestore → select that database → Rules) that the final rules are live there. A `firebase.json` example is in Section 5.

### F15 – Audit trail (Low–Medium)

Admin approvals, suspensions, verification, and deletions leave no history other than the current state and `adminNotes`. Add an append-only `audit_log` collection (create allowed for admins, update and delete denied), or write it from a Cloud Function. Log who, what, which document, and the server time.

### F16 – No automated rules tests (Medium)

`security_spec.md` lists twelve attack payloads, but nothing runs them. Implement them with `@firebase/rules-unit-testing` and the Firestore emulator, and run them in CI before every deploy. See Section 6 for the full test list.

### F17 – Dependencies and supply chain (Medium)

- Run `npm audit` (or `bun audit`) and fix high and critical items.
- A few versions (Vite 8, TypeScript 7, ESLint 10, vite-plugin-pwa 2, firebase 13) are newer than I can verify. Run a clean install and check for peer-dependency warnings.
- Commit the lockfile, enable Dependabot or Renovate, and review updates weekly.
- Remove unused packages (`express`, `dotenv`, `@google/genai`, `autoprefixer`, and one of the two map libraries if you use only one) to shrink the attack surface.
- Move build tools to `devDependencies`.
- Turn on `"strict": true` in `tsconfig.json`.

### F18 – Backups, quotas, and alerts (Medium)

- Enable Firestore **point-in-time recovery** and scheduled backups; enable delete protection on the database.
- Set a Google Cloud **budget with alerts** to catch a spike from abuse or a bug.
- Set per-API quotas on the Maps key.
- Turn on Firebase Authentication and Firestore usage dashboards and check them weekly.

### F19 – DRAFT rules file (Low)

`DRAFT_firestore.rules` is older and weaker (no plans, no photo field, admin delete is unprotected). Delete it from the repo so nobody deploys it by mistake.

### F20 – Data privacy (Medium)

The app collects employee names, contact numbers, photos, and GPS locations. Under the Data Privacy Act of 2012 (RA 10173), confirm with your LGU's Data Protection Officer that you have:

- a privacy notice shown at registration and consent where needed,
- a stated purpose and retention period for photos and location data,
- access limited to those who need it (the rules already do this),
- a process for correction and deletion requests, and a breach response plan.

## 4. Patched Rules Checklist

When you update `firestore.rules`, make these changes together:

1. Replace the email admin check with the custom claim (F4).
2. Add `identityMatches()` to activity and plan creates (F1, F8).
3. Add `isApprovedWorker()` to every non-admin write, including updates and deletes (F2).
4. Add the `getAfter()` photo-activity binding (F3).
5. Remove `designation`, `department`, and `assignedZone` from the worker self-update list (F7).
6. Allow admins to create plans for any worker (F8).
7. Keep `allow update: if false` on photos (even admins cannot alter evidence).
8. Lint the file with the Firebase rules ESLint plugin and run the emulator tests before deploying.

## 5. Configuration Examples

**firebase.json** (named database, rules, and hosting headers):

```
{
  "firestore": [
    {
      "database": "ai-studio-cbc77495-f91d-4257-a459-e4411114b0b3",
      "rules": "firestore.rules"
    }
  ],
  "hosting": {
    "public": "dist",
    "rewrites": [{ "source": "**", "destination": "/index.html" }],
    "headers": [
      {
        "source": "**",
        "headers": [
          { "key": "Strict-Transport-Security", "value": "max-age=31536000; includeSubDomains" },
          { "key": "X-Content-Type-Options", "value": "nosniff" },
          { "key": "Referrer-Policy", "value": "strict-origin-when-cross-origin" },
          { "key": "X-Frame-Options", "value": "DENY" },
          { "key": "Permissions-Policy", "value": "camera=(self), geolocation=(self), microphone=()" }
        ]
      }
    ]
  }
}
```

Add a `Content-Security-Policy-Report-Only` header first, listing only the origins you really use (your site, Firebase and Google APIs, Google Maps, Google Fonts, and any map tile servers), then switch to enforcing once no violations appear.

**Granting the admin claim** (run locally with a service account, never in the browser):

```
import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
initializeApp({ credential: applicationDefault() });
await getAuth().setCustomUserClaims('<ADMIN_UID>', { admin: true });
```

## 6. Testing Plan (Emulator)

Run with the Firebase Local Emulator Suite and `@firebase/rules-unit-testing`. Every case below must be **denied** unless noted.

**From security\_spec.md (the Dirty Dozen):** self-approval on registration; status or employee ID escalation; ghost fields; cross-user PII read; unscoped worker list; pending or suspended worker writing activities; workerId spoofing; pre-verified activity; editing a verified activity; oversized or malformed IDs; backdated timestamps; unverified email.

**New cases to add:**

- Worker submits an activity with someone else's `workerName` or `employeeId`.
- Suspended worker updates or deletes their own activity or plan.
- Worker creates a photo whose `activityId` belongs to another worker.
- Activity with `hasPhoto: true` and a `photoId` that has no photo.
- Worker changes own `designation`, `department`, or `assignedZone`.
- Non-admin sets or changes the admin claim or writes to `/admins`.
- Admin deletes or edits a photo (must be denied).
- Any user reads or writes an undefined collection.
- Unauthenticated read of every collection.
- Worker lists `field_activities` without a `workerId` filter.
- Payloads with extra fields, wrong types, strings at the size limit plus one, and latitude 91 or longitude 181.
- **Allowed cases** (to catch over-tight rules): approved worker creates their own activity, photo, and plan; admin verifies an activity; admin creates a plan for a worker; owner updates their own pending activity description.

Wire the tests to `npm test` and require them to pass in CI before `firebase deploy`.

## 7. Pre-Launch Checklist

- [ ] Patched rules deployed to the **named** database and verified in the Console
- [ ] Emulator tests passing in CI
- [ ] Admin custom claim set; hardcoded email removed from rules and spec
- [ ] MFA enabled for all admins
- [ ] App Check enforced on Firestore and Auth (and Storage if used)
- [ ] Firebase, Maps, and Gemini keys restricted; Gemini key server-side only
- [ ] Authorized domains list in Firebase Auth contains only your real domains; unused sign-in providers disabled
- [ ] Security headers live; CSP tested in report-only, then enforced
- [ ] All PWA icons, favicon, and logo files present in `public/`
- [ ] Logout clears local data; admin session timeout set
- [ ] `npm audit` clean of high and critical issues; lockfile committed
- [ ] `.gitignore` and `.env.example` correctly named; no secrets in git history
- [ ] Backups, PITR, delete protection, and budget alerts enabled
- [ ] DRAFT rules file removed
- [ ] Privacy notice and DPO review completed
- [ ] README rewritten with setup, deploy, and first-admin steps

## 8. Items Not Reviewed (Check Yourself)

Because the source code and console were not provided, verify these directly:

- **Source code (`src/`):** no `dangerouslySetInnerHTML` with user data; no secrets or admin logic trusted on the client; photo and profile images validated before rendering; Firestore queries for workers always filter by the user's UID; timestamps written with `serverTimestamp()`; offline persistence configured intentionally; the activity and photo are written in one batch.
- **Firebase Authentication:** enabled providers, authorized domains, email verification flow, password policy, and email enumeration protection.
- **Firebase Console rules:** confirm the live rules text matches the repo for the named database.
- **Hosting:** HTTPS only, custom domain certificate, and no preview channels left open to the public.
- **Google Cloud IAM:** who has Owner or Editor on the project; remove people who no longer need it.

## 9. Ongoing Security Operations

- **Weekly:** check Firebase usage, auth sign-ups, and flagged activities; review Dependabot updates.
- **Monthly:** review the admin list and the approved worker list (suspend leavers promptly); run `npm audit`; review budget and quota alerts.
- **Quarterly:** re-run the emulator tests against any rule changes, test a backup restore, review IAM members, and rotate keys if staff changed.
- **After any incident:** rotate affected keys, sign out all sessions (revoke refresh tokens), review the audit log, and notify your DPO if personal data was exposed.
- **Change control:** no rules change goes live without passing the tests and a second person reading the diff.

## 10. Recommended Order of Work

1. **This week:** fix F1, F2, F7, F8 in the rules; delete the DRAFT file; restrict API keys; enable MFA for admins; verify the named-database deployment.
2. **Next:** write the emulator tests (F16), add F3 photo binding, move to custom-claim admins (F4), enable App Check (F5), add security headers (F12).
3. **Then:** logout cache clearing (F13), audit log (F15), backups and alerts (F18), dependency cleanup (F17), GPS and date plausibility checks (F9), privacy review (F20).
4. **Later:** consider moving photos to Cloud Storage (F10).

*This report is a technical review of the files provided and is not a penetration test or a legal opinion. Re-test after every significant change.*
