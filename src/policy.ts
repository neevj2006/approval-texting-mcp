export const SEND_WINDOW_MS = 60 * 60 * 1000;
export const SEND_LIMIT = 2;

export const contacts = [
  { id: "casey", label: "Casey (synthetic)", zone: "America/New_York" },
  { id: "jules", label: "Jules (synthetic)", zone: "America/Los_Angeles" },
] as const;

export function inQuietHours(time: number, zone: string) {
  const hour = Number(new Intl.DateTimeFormat("en", {
    timeZone: zone, hour: "numeric", hourCycle: "h23",
  }).format(time));
  return hour >= 20 || hour < 8;
}
