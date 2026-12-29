// Turn the recorded handover state and dates into a customer-facing status.
export function rentalStatus(record: object, start: number, now: number, language: string): {
  tone: 'waiting' | 'scheduled' | 'active' | 'returning' | 'closed' | 'alert';
  title: string;
  note: string;
  step: number;
  stages: string[];
  color: string;
  darkColor: string;
};
