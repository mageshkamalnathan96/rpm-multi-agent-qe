# RPM-201: Escalate low oxygen readings

**As a** remote monitoring nurse
**I want** low SpO2 readings to raise alerts at the right severity
**So that** patients with dropping oxygen get attention quickly

## Acceptance criteria

- **AC1:** A reading of 92% or more raises no alert.
- **AC2:** A reading from 88% to 91% opens a HIGH alert.
- **AC3:** A reading below 88% opens a CRITICAL alert.
- **AC4:** A second low reading while the alert is still open updates the same alert (count 2) and raises its severity if worse.
