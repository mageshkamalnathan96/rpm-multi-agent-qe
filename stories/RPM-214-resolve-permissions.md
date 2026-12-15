# RPM-214: Only clinicians close alerts

**As a** clinical lead
**I want** only clinicians to resolve alerts, with a note
**So that** every closed alert has a documented clinical decision

## Acceptance criteria

- **AC1:** A nurse can acknowledge an open alert.
- **AC2:** A nurse cannot resolve an alert (HTTP 403).
- **AC3:** A clinician cannot resolve without a note of at least 10 characters (HTTP 422).
- **AC4:** A clinician resolves with a note; the alert history shows OPEN, ACKNOWLEDGED, RESOLVED.
