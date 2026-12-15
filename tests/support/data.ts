// Test data builders. Synthetic data only: no real patient information anywhere in this repo.
export const USERS = {
  nurse: { email: "nurse@demo.test", password: "Demo#Nurse1" },
  clinician: { email: "clinician@demo.test", password: "Demo#Clinician1" },
} as const;
export type Role = keyof typeof USERS;

export type VitalType = "heart_rate" | "spo2" | "blood_pressure" | "glucose";
export interface Reading { type: VitalType; value: number | { systolic: number; diastolic: number }; takenAt: string }

export const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
export const reading = (type: VitalType, value: Reading["value"], takenAt = minutesAgo(5)): Reading => ({ type, value, takenAt });
export const bp = (systolic: number, diastolic: number) => reading("blood_pressure", { systolic, diastolic });
