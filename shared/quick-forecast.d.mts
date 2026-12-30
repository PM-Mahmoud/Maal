export function ageAt(dob: string | null | undefined, asOf: string): number | null;
export function birthDateFor(age: number, saved: string | null | undefined, asOf: string): string;
export function quickErrors(answers: { age: number | null; retirementAge: number | null }): { age?: string; retirementAge?: string };
export function quickExpenses(saved: number | null, average: number | null, typical: number | null): number;
