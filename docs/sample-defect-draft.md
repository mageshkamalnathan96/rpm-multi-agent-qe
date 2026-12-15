# SpO2 alerting: expected "HIGH" but got "NONE"

DRAFT-C01-mxowso0e · Critical · SpO2 alerting · DRAFT
Drafted by reporter-agent (mock): an AI draft that a person must review before filing.

4 automated test(s) show SpO2 alerting not following the requirement. The app returned a different value from the requirement. First error: Error: expect(received).toBe(expected) // Object.is equality

## Steps
1. Start the app in test mode with a new synthetic patient.
2. Run: npx playwright test tests/api/ai-generated-data.spec.ts:11 --project=api
3. Compare the response with the expected value.

**Expected:** "HIGH"

**Actual:** "NONE"

## Failing tests
- [api] AI-generated vital-sign data @api @ai-data › AI-02 SpO2 91 is just below normal @regression (api/ai-generated-data.spec.ts:11)
- [api] Device readings API @api › TH-02 SpO2 91% is HIGH @regression (api/readings.spec.ts:18)
- [generated] RPM-201 Escalate low oxygen readings @generated @api › AC2: SpO2 of 91% opens a HIGH alert @regression (generated/approved/RPM-201.spec.ts:13)
- [generated] RPM-201 Escalate low oxygen readings @generated @api › AC4: a second low reading updates the same alert and escalates it @regression (generated/approved/RPM-201.spec.ts:25)

## Evidence
- The app returned a different value from the requirement. First error: Error: expect(received).toBe(expected) // Object.is equality
- trace: test-results/api-ai-generated-data-AI-g-977b9-ust-below-normal-regression-api-retry1/trace.zip
- trace: test-results/api-readings-Device-readin-fe208--SpO2-91-is-HIGH-regression-api-retry1/trace.zip
- trace: test-results/generated-approved-RPM-201-e35be-ens-a-HIGH-alert-regression-generated-retry1/trace.zip
- trace: test-results/generated-approved-RPM-201-b1fa5-and-escalates-it-regression-generated-retry1/trace.zip
