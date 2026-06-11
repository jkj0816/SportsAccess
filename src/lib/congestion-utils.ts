
export const TEMPORAL_BUCKETS = 6;
export const TEMPORAL_INTERVAL_MINUTES = 10;

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function getTemporalDistribution(
  facilityId: number,
  targetDate: Date,
): [number, number, number] {
  const hour = targetDate.getHours();
  const isWeekend = targetDate.getDay() === 0 || targetDate.getDay() === 6;
  let weights: [number, number, number];

  if (hour < 6) weights = [6, 3, 1];
  else if (hour < 9) weights = [4, 5, 1];
  else if (hour < 12) weights = [2, 6, 2];
  else if (hour < 17) weights = isWeekend ? [1, 4, 5] : [1, 5, 4];
  else if (hour < 21) weights = isWeekend ? [1, 3, 6] : [1, 3, 5];
  else weights = [3, 5, 2];

  if (isWeekend) {
    weights = [weights[0] * 0.9, weights[1] * 1.05, weights[2] * 1.1];
  }

  const shift = (facilityId % 3) - 1; // -1, 0, 1
  if (shift === -1) {
    weights = [weights[0] * 1.1, weights[1], weights[2] * 0.9];
  } else if (shift === 1) {
    weights = [weights[0] * 0.9, weights[1], weights[2] * 1.1];
  }

  const sum = weights.reduce((acc, value) => acc + value, 0);
  return weights.map((w) => w / sum) as [number, number, number];
}

export function getAccessibleTemporalDistribution(
  facilityId: number,
  targetDate: Date,
): [number, number, number] {
  const base = getTemporalDistribution(facilityId, targetDate);
  const uniform: [number, number, number] = [1 / 3, 1 / 3, 1 / 3];
  const hour = targetDate.getHours();
  const isWeekend = targetDate.getDay() === 0 || targetDate.getDay() === 6;

  let bias: [number, number, number];
  if (hour < 9) bias = [1.3, 1.0, 0.75];
  else if (hour < 15) bias = [1.0, 1.15, 0.9];
  else if (hour < 19) bias = [0.9, 1.1, 1.15];
  else bias = [0.95, 1.0, 1.2];

  if (isWeekend) {
    bias = [bias[0] * 0.95, bias[1], bias[2] * 1.08];
  }

  const facilityShift = ((facilityId % 4) - 1.5) * 0.04;
  bias = [bias[0] + facilityShift, bias[1], bias[2] - facilityShift];

  const biased = base.map((value, idx) => Math.max(value * bias[idx], 0));
  const sumBiased = biased.reduce((acc, value) => acc + value, 0) || 1;
  const normalized = biased.map((value) => value / sumBiased) as [
    number,
    number,
    number,
  ];

  const mixed = normalized.map(
    (value, idx) => value * 0.6 + uniform[idx] * 0.4,
  );
  const sumMixed = mixed.reduce((acc, value) => acc + value, 0) || 1;
  return mixed.map((value) => value / sumMixed) as [number, number, number];
}

export function generateSyntheticSeries(facilityId: number, targetDate: Date) {
  const synthetic: number[] = [];
  const hour = targetDate.getHours();
  const day = targetDate.getDay();
  const weekendBoost = day === 0 || day === 6 ? 1 : 0;
  const basePhase = ((facilityId * 17) % 10) / 10;

  for (let idx = TEMPORAL_BUCKETS - 1; idx >= 0; idx--) {
    const relativeHour =
      hour - (TEMPORAL_BUCKETS - 1 - idx) * (TEMPORAL_INTERVAL_MINUTES / 60);
    const wave =
      Math.sin((relativeHour + basePhase) * Math.PI) +
      Math.cos((day + idx) * 0.6);
    const level =
      (relativeHour >= 7 && relativeHour <= 18 ? 2 : 0) +
      (relativeHour >= 17 && relativeHour <= 22 ? 2 : 0) +
      weekendBoost;

    const delta = Math.round((wave + level) / 2);
    synthetic.unshift(Math.max(-5, Math.min(5, delta)));
  }
  return synthetic;
}

export function calculateCongestion(
  att: number,
  cap: number,
  facilityId: number,
  targetDate: Date,
  options?: { distribution?: [number, number, number] },
) {
  const safeCap = cap > 0 ? cap : 1;
  const actualPercent = clamp(Math.round((att / safeCap) * 100), 0, 100);
  const weights =
    options?.distribution ?? getTemporalDistribution(facilityId, targetDate);

  const syntheticBase =
    weights[0] * 30 + weights[1] * 60 + weights[2] * 90;

  const temporalOffset =
    (Math.sin(
      facilityId * 11 +
        targetDate.getHours() * 0.9 +
        targetDate.getDate() * 0.4 +
        targetDate.getMonth() * 0.65,
    ) -
      0.5) *
      16 +
    (Math.cos(
      targetDate.getMinutes() * 0.35 +
        facilityId * 0.2 +
        targetDate.getDay() * 0.6,
    ) -
      0.5) *
      12;

  const syntheticPercent = clamp(
    Math.round(syntheticBase + temporalOffset),
    5,
    95,
  );

  const activityWeight =
    att > 0 ? clamp(att / Math.max(1, safeCap * 0.35), 0.25, 1) : 0;

  const percent = Math.round(
    actualPercent * activityWeight + syntheticPercent * (1 - activityWeight),
  );

  const lowThreshold = clamp(
    28 + Math.round(weights[0] * 20 - weights[2] * 6),
    18,
    45,
  );
  const highThreshold = clamp(
    65 + Math.round(weights[2] * 18 - weights[0] * 5),
    55,
    90,
  );

  let level: "여유" | "보통" | "혼잡";
  if (percent <= lowThreshold) level = "여유";
  else if (percent <= highThreshold) level = "보통";
  else level = "혼잡";

  return { real_time_percent: percent, real_time_level: level };
}
