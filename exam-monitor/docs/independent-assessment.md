# Examio • Independent security assessment brief

**Status — commissioning required.** The implementer cannot certify independence. No external party has been contacted or granted access.

Commission an independent reviewer with no involvement in the build. Require a conflict declaration, confidentiality terms, scope approval, fixed price, reporting date and retest. Use a disposable environment, synthetic accounts and artificial exam records. Exclude Gradebooks, public services, real student information and third-party systems. Prohibit disruptive tests, real email delivery and copying secrets. Stop and notify the owner immediately on unintended access, service degradation or personal data.

Use [OWASP ASVS 5.0](https://asvs.owasp.org/) Level 2 as a proposed baseline. Require a control-by-control applicability and evidence matrix. Review only approved materials and agreed defensive controls.

| Area | Evidence required |
|---|---|
| Identity and roles | Professor, student, display and administrator permissions, account removal, revocation and isolation decisions |
| Exam integrity | Authoritative timing, draft recovery, duplicate handling, consistent receipts, grading changes and human appeal |
| Privacy | Data map, provider contracts, notice versions, exports, browser storage, deletion outcomes and minimum data in logs |
| Operations | Deployment controls, service separation, access reviews, component inventory, backup history, recovery and incident drills |
| Accountability | Event coverage, actor attribution, retention, restricted review, independent log preservation and alert routing |

Provide a signed report naming reviewer, date, exact build, tested environment, exclusions, limitations, severity, evidence references, owner and due date per finding. Use redacted evidence. Return or destroy all test materials and revoke temporary access. The release owner must verify no unresolved critical or high findings, document decisions on remaining items, obtain an independent retest and Korean privacy review, and verify hosted recovery before approval.
