type Clock = { hour: number; minute: number };

/** Today in India, as YYYY-MM-DD. Log windows are read on that calendar day. */
function istDate(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

function to24(hour: number, ampm: string) {
  const afternoon = ampm.toLowerCase().startsWith("p");
  if (afternoon) return hour === 12 ? 12 : hour + 12;
  return hour === 12 ? 0 : hour;
}

function stamp(day: string, clock: Clock) {
  const hour = String(clock.hour).padStart(2, "0");
  const minute = String(clock.minute).padStart(2, "0");
  return Date.parse(`${day}T${hour}:${minute}:00+05:30`);
}

function label(clock: Clock) {
  const hour12 = clock.hour % 12 || 12;
  const minute = String(clock.minute).padStart(2, "0");
  const suffix = clock.hour >= 12 ? "PM" : "AM";
  return `${hour12}:${minute} ${suffix}`;
}

/** Two clock times in the question, such as 11:42am to 12:20pm. One time is not a window. */
export function clockRange(text: string, now = new Date()) {
  const found: Clock[] = [];
  const pattern = /\b(\d{1,2})(?:[:.](\d{2})|[ \t]+(\d{2}))\s*(a\.?m\.?|p\.?m\.?)\b/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) && found.length < 2) {
    const hour12 = Number(match[1]);
    const minute = Number(match[2] || match[3] || 0);
    if (hour12 < 1 || hour12 > 12 || minute > 59) continue;
    found.push({ hour: to24(hour12, match[4]), minute });
  }
  if (found.length < 2) return null;
  const day = istDate(now);
  const start = stamp(day, found[0]);
  let end = stamp(day, found[1]);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  // 11:42pm to 12:20am is the next morning.
  if (end <= start) end += 24 * 60 * 60 * 1000;
  return { start, end, label: `${label(found[0])} to ${label(found[1])} IST` };
}
