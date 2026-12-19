const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function fullDate(day) {
  if (!ISO_DAY.test(day ?? "")) return day ?? "";
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
