// A chart date is the market day of the chart, as "YYYY-MM-DD"
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// The day as written, or "" when it is not a real calendar day
export const normalizeChartDate = (value) => {
  const day = typeof value === "string" ? value.trim() : "";
  const time = DAY_PATTERN.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day) ? day : "";
};
