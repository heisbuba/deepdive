// A chart date is the market day of the chart, as "YYYY-MM-DD"
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// The day as written, or "" when it is not a real calendar day
export const normalizeChartDate = (value) => {
  const day = typeof value === "string" ? value.trim() : "";
  const time = DAY_PATTERN.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  return Number.isFinite(time) && new Date(time).toISOString().startsWith(day) ? day : "";
};

// Timeframes are stored as normalized style labels: 15m, 4h, 1D, 1W, 1M
// Lowercase m is a minute, uppercase M a month (30 days)
const SECONDS_PER_UNIT = { s: 1, m: 60, h: 3600, d: 86400, w: 604800, M: 2592000 };
const LABEL_UNITS = [
  ["M", 2592000],
  ["W", 604800],
  ["D", 86400],
  ["h", 3600],
  ["m", 60],
  ["s", 1],
];

// "4h" gives 14400; null when the label cannot be read
export const parseTimeframe = (label) => {
  const text = typeof label === "string" ? label.trim() : "";
  // TradingView interval codes: a bare number is minutes ("240"), a bare D, W or M is one unit
  if (/^\d+$/.test(text)) {
    const seconds = Number(text) * 60;
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
  }
  if (/^[dDwWM]$/.test(text)) return SECONDS_PER_UNIT[text] ?? SECONDS_PER_UNIT[text.toLowerCase()];
  const match = typeof label === "string" && /^(\d+(?:\.\d+)?)\s*([a-zA-Z])$/.exec(label.trim());
  if (!match) return null;
  const [, amount, unit] = match;
  const unitSeconds = SECONDS_PER_UNIT[unit] ?? SECONDS_PER_UNIT[unit.toLowerCase()];
  const seconds = Math.round(Number(amount) * (unitSeconds ?? 0));
  return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null;
};

// 14400 gives "4h", using the largest unit that divides the seconds evenly; "" for no timeframe
export const formatTimeframe = (seconds) => {
  if (!Number.isInteger(seconds) || seconds <= 0) return "";
  const [unit, unitSeconds] = LABEL_UNITS.find(([, size]) => seconds % size === 0);
  return `${seconds / unitSeconds}${unit}`;
};

// "4H" and "240m" both give "4h"; "" when the label cannot be read
export const normalizeTimeframe = (label) => formatTimeframe(parseTimeframe(label));
