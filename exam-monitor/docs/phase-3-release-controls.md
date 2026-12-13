# Examio Phase 3 • Release controls
13 December 2026 • Development • Owner review required

**Release decision — hold commercial rollout.** These are internal engineering checks. No independent attestation or legal opinion has been issued. Public infrastructure changes were excluded by the owner. Gradebooks are outside scope.

## What is retained

| Data | Decision and enforcement | Remaining decision |
|---|---|---|
| Quiz and result Trash | Existing hourly job permanently removes items at 30 days. Manual purge can occur earlier. A restore before expiry returns the item to service. | University must approve the destruction timetable and any records hold before use. |
| Session recovery | New sessions carry accessRetentionDays=30. At startup and hourly, up to 100 eligible ended sessions lose their display token, resume hashes and connection IDs. Archived, pending grading, trashed, active and legacy sessions are excluded. | Verify backlog each week. Review historical records and archived links separately. |
| Submissions, grades, activity history and archived reports | Professor-controlled deletion and institutional retention apply. No blanket deletion of active records. Browser copies and exported files require separate handling. | Before onboarding, the school records a purpose, owner, disposal date, appeal period and any legal hold for each category. Review at term end. |
| Exam accountability | New exam.* entries in the administrator audit stream expire at 730 days. Actor, session ID, action and time only. The period is an engineering default requiring approval. | Establish applicable access-log requirements and a separate external tamper-resistant archive before launch. Existing account/moderation/support logs are distinct and need an approved schedule. |
| Authentication, support, provider logs, AI and backups | Separate systems with separate deletion paths. Do not promise immediate removal from backup copies. | Confirm processors, contractual retention, deletion evidence, transfer locations and support ticket schedule. |

Run node --test test/exam-governance.test.js in exam-monitor. Verify exact boundary, older records, active sessions, grading, archive, audit rollback and repeated cleanup. Review aggregate database counts before any policy change. Never use live students for a drill.

## Security operations

The administrator activity screen shows the actor ID for existing administrative actions and new exam events. Download preparation and email requests describe intent, not delivery. Exam changes and audit insertion share a transaction. The new log excludes names, answers, grade values, free text and tokens. Identifiers are still sensitive. No automatic actor attribution is claimed for timer closures. Access denials are counted in one-minute application log summaries. A failed watch or join can also be an ordinary error.

During exams, investigate repeated authorization failures, unusual exports, unexpected overrides, cleanup failures or missing receipts. Preserve a restricted timeline, release ID, actor IDs and counts. Escalate to the operator, suspend affected access, preserve evidence, assess affected records, involve the institution and privacy counsel, and document notification decisions and deadlines immediately. Never email student lists or secrets in incident reports. Reconcile submitted receipts before resuming. Monthly, review administrator assignments, export records, backups and data disposal evidence. Live alert routing and independent log storage still require an operational owner.

## Recovery runbook

Railway inventory at initial review — Development Postgres-KnuT had a manual backup. Public Postgres-jzKw had no listed volume backups. Both reported point-in-time recovery disabled. The separate environment named production is not the public Examio application. Verify live state before relying on a schedule.

Local drill — Windows PostgreSQL 17.12, generated temporary database, no remote connection. Close PostgreSQL cleanly, copy the cluster, restore that copy into another directory and start the restored server. Verify all session JSON, 25 unique receipts, five recoverable drafts, an audit entry and a subsequent write. Observed copy to ready time was 3.349 seconds. Excludes original snapshot time, network transfer, provider provisioning and operator response. This is not a hosted recovery time commitment.

Reproduce with Node 24 on Windows from exam-monitor. Install the test-only dependency with npm install --prefix output/phase2/pgtools --ignore-scripts --no-audit --no-fund @embedded-postgres/windows-x64@17.12.0-beta.19 and run node scripts/verify-disaster-recovery.cjs.

Hosted drill before launch
1. Record source environment, database service, volume, backup time, expiry and release. Confirm two successful scheduled runs. Alert if the newest daily backup exceeds 26 hours or a weekly backup exceeds eight days.
2. Use a dedicated disposable service with synthetic data. Verify a restore target independent from active services. If the provider can only replace the active volume, stop and arrange an approved isolated maintenance drill. Never restore over an active class.
3. Disable outbound email, AI, background sends and public routing. Restore using the provider procedure. Compare counts, receipt uniqueness, scores, owner boundaries, ongoing drafts, audit entries and application compatibility. Apply any post-snapshot erasure requests before access.
4. Record actual recovery time and missing-write interval. Quarantine the restore on any mismatch. Keep the last known good volume until sign-off. Document incident ownership and retest quarterly.
5. Daily snapshots alone can lose roughly a day of work or more on failure. Proposed launch targets are ≤5 minutes of recoverable data loss and ≤60 minutes to restore service. Obtain approved continuous recovery or an equivalent, exercise it and reconcile receipts. Do not advertise these targets until demonstrated.

## Korean privacy review

The English notice and Korean student summary are review drafts. Before live use determine who controls each workflow and record the institution's instructions. Map PIPA articles 15, 16, 21, 26, 28-8, 29–31, 34–37 and 37-2 with Korean counsel. Recheck current law on the release date.

- Document purposes, required versus optional fields, legal basis, refusal consequences, alternatives, retention and destruction methods, privacy officer and complaint routes. Keep the monitoring acknowledgement separate from any required consents. Confirm guardian procedures before allowing minors.
- Confirm countries, recipient contacts, transfer basis, timing, methods, fields and retention for Railway, Supabase, Google, OpenAI, email routing and any university exports. Verify the actual data paths and contracts before publishing a Korean transfer schedule. Do not infer data location from a single deployment region.
- Review automatic lockouts, zeros and AI marking for human review rights. Offer an alternative and a documented appeal. Device or network signals alone cannot determine misconduct.
- Rights requests go to support@examio.io and the responsible school. Verify identity proportionately, route to the accountable owner, log receipt and the applicable legal deadline, locate all copies, document any hold, complete or explain the decision, and record appeal and erasure evidence. Never request a password or full answer sheet by email.
- Run an incident tabletop with counsel covering reporting deadlines, contact paths, affected population, containment, assistance and record preservation. Obtain signed institutional approval, a Korean notice, processing terms and a transfer register.

References — [Korean statute](https://www.law.go.kr/LSW/lsInfoP.do?efYd=20260911&lsiSeq=283839), [overseas transfers](https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029334869), [automated decisions](https://www.law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029335633), [Railway backup procedures](https://docs.railway.com/volumes/backups).
