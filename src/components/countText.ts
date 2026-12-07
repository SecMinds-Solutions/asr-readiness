/** A number as the UI shows it, with thousands separators. */
export const count = (value: number) => value.toLocaleString('en');

/** A number with the singular or plural noun that goes with it: "1 Audit event", "2 Audit events". */
export const plural = (value: number, one: string, many: string) => `${count(value)} ${value === 1 ? one : many}`;
