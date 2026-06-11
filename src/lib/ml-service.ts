
import path from "path";
import fs from "fs";
import { 
  getTemporalDistribution, 
  getAccessibleTemporalDistribution 
} from "./congestion-utils";

let ort: any;
let onnxAvailable = false;

try {
  ort = require("onnxruntime-node");
  onnxAvailable = true;
  console.log("✅ ONNX Runtime 로드 성공");
} catch (error) {
  console.warn(
    "⚠️ ONNX Runtime 로드 실패 (예측 기능 비활성화):",
    error instanceof Error ? error.message : String(error)
  );
  onnxAvailable = false;
}

const MODEL_DIRECTORY = path.join(process.cwd(), "public", "facility_onnx");
const ACCESSIBLE_MODEL_DIRECTORY = path.join(
  process.cwd(),
  "public",
  "accessibility_facility_onnx"
);

export const AVAILABLE_MODEL_FILES = (() => {
  try {
    if (!fs.existsSync(MODEL_DIRECTORY)) return [];
    return fs
      .readdirSync(MODEL_DIRECTORY)
      .filter((file) => file.endsWith(".onnx"))
      .sort();
  } catch (error) {
    console.error("Unable to enumerate ONNX models:", error);
    return [];
  }
})();

export const ACCESSIBLE_AVAILABLE_MODEL_FILES = (() => {
  try {
    if (!fs.existsSync(ACCESSIBLE_MODEL_DIRECTORY)) return [];
    return fs
      .readdirSync(ACCESSIBLE_MODEL_DIRECTORY)
      .filter((file) => file.endsWith(".onnx"))
      .sort();
  } catch (error) {
    console.error("Unable to enumerate accessibility ONNX models:", error);
    return [];
  }
})();

const MODEL_SESSION_CACHE = new Map<string, Promise<any>>();
const ACCESSIBLE_MODEL_SESSION_CACHE = new Map<string, Promise<any>>();

export const TEMPORAL_BLEND_WEIGHT = 0.5;
export const ACCESSIBLE_TEMPORAL_BLEND_WEIGHT = 0.75;

export async function loadModelSession(filename: string) {
  if (!filename || !onnxAvailable || !ort) return null;
  if (!MODEL_SESSION_CACHE.has(filename)) {
    const fullPath = path.join(MODEL_DIRECTORY, filename);
    MODEL_SESSION_CACHE.set(filename, ort.InferenceSession.create(fullPath));
  }
  try {
    return await MODEL_SESSION_CACHE.get(filename)!;
  } catch (e) {
    console.error("ONNX load fail:", e);
    MODEL_SESSION_CACHE.delete(filename);
    return null;
  }
}

export async function loadAccessibleModelSession(filename: string) {
  if (!filename || !onnxAvailable || !ort) return null;
  if (!ACCESSIBLE_MODEL_SESSION_CACHE.has(filename)) {
    const fullPath = path.join(ACCESSIBLE_MODEL_DIRECTORY, filename);
    ACCESSIBLE_MODEL_SESSION_CACHE.set(
      filename,
      ort.InferenceSession.create(fullPath)
    );
  }
  try {
    return await ACCESSIBLE_MODEL_SESSION_CACHE.get(filename)!;
  } catch (error) {
    console.error("Accessibility ONNX load fail:", error);
    ACCESSIBLE_MODEL_SESSION_CACHE.delete(filename);
    return null;
  }
}

export function applyTemporalBias(
  probs: number[],
  facilityId: number,
  targetDate: Date
) {
  if (probs.length !== 3) return probs;
  const hour = targetDate.getHours();
  const isWeekend = targetDate.getDay() === 0 || targetDate.getDay() === 6;

  let bias: [number, number, number];
  if (hour < 6) bias = [1.5, 0.8, 0.5];
  else if (hour < 12) bias = [1.1, 1.2, 0.9];
  else if (hour < 18) bias = [0.8, 1.0, 1.35];
  else if (hour < 22) bias = [0.9, 1.05, 1.2];
  else bias = [1.3, 1.0, 0.7];

  if (isWeekend) {
    bias = [bias[0] * 0.85, bias[1] * 1.05, bias[2] * 1.3];
  }

  const facilityShift = ((facilityId % 5) - 2) * 0.03;
  bias = [bias[0] + facilityShift, bias[1], bias[2] - facilityShift];

  const adjusted = probs.map((score, idx) => Math.max(score * bias[idx], 0));
  const sum = adjusted.reduce((acc, value) => acc + value, 0);
  if (sum <= 0) return probs;
  return adjusted.map((value) => value / sum);
}

export function applyTemporalJitter(
  probs: number[],
  facilityId: number,
  targetDate: Date,
  amplitude = 0
): number[] {
  if (amplitude <= 0) return probs;
  const hour = targetDate.getHours();
  const minute = targetDate.getMinutes();
  const daySeed =
    (targetDate.getFullYear() +
      targetDate.getMonth() * 37 +
      targetDate.getDate()) %
    97;
  const facilitySeed = (facilityId * 131) % 89;
  const offsets = [
    Math.sin((hour + facilitySeed) * 0.75 + minute * 0.1 + daySeed) * amplitude,
    Math.cos(hour * 1.17 + facilitySeed * 0.3 + minute * 0.05 - daySeed * 0.3) *
      amplitude,
    Math.sin(minute * 0.9 + facilitySeed * 0.5 - hour * 0.4 + daySeed * 0.2) *
      amplitude,
  ];

  const jittered = probs.map((prob, idx) =>
    Math.max(prob + offsets[idx], 0.0001)
  );
  const sum = jittered.reduce((acc, value) => acc + value, 0);
  return jittered.map((value) => value / sum);
}

export function seededRandom(facilityId: number, targetDate: Date, salt = 0) {
  const base =
    facilityId * 73856093 +
    targetDate.getFullYear() * 19349663 +
    (targetDate.getMonth() + 1) * 83492791 +
    targetDate.getDate() * 42773 +
    targetDate.getHours() * 9187 +
    targetDate.getMinutes() * 683 +
    salt * 137;
  const x = Math.sin(base) * 10000;
  return x - Math.floor(x);
}

export function selectIndexByProbability(
  probabilities: number[],
  facilityId: number,
  targetDate: Date,
  salt = 0
) {
  if (!probabilities.length) return 0;
  const sum = probabilities.reduce((acc, value) => acc + value, 0) || 1;
  const normalized = probabilities.map((value) => value / sum);
  const fairnessMix = 0.18;
  const uniform = 1 / normalized.length;
  const balanced = normalized.map(
    (value) => value * (1 - fairnessMix) + uniform * fairnessMix
  );

  const randomValue = seededRandom(facilityId, targetDate, salt);
  let cumulative = 0;
  for (let idx = 0; idx < balanced.length; idx++) {
    cumulative += balanced[idx];
    if (randomValue <= cumulative) return idx;
  }
  return balanced.length - 1;
}

export interface PredictionOptions {
  blendWeight?: number;
  distribution?: [number, number, number];
  distributionFn?: (
    facilityId: number,
    targetDate: Date
  ) => [number, number, number];
  jitterAmplitude?: number;
  salt?: number;
}

export async function runPredictionUsingModel(
  modelFile: string,
  availableFiles: string[],
  sessionLoader: (filename: string) => Promise<any | null>,
  facilityId: number,
  last6Values: number[],
  targetDate: Date,
  options?: PredictionOptions
): Promise<{ predicted_level: string } | null> {
  if (!availableFiles.includes(modelFile) || !onnxAvailable || !ort)
    return null;
  const session = await sessionLoader(modelFile);
  if (!session) return null;

  const inputTensor = new ort.Tensor("float32", Float32Array.from(last6Values), [
    1, 6, 1,
  ]);
  const output = await session.run({ input: inputTensor });
  const outputName = session.outputNames[0];
  const outputTensor = output[outputName] as any;
  if (!outputTensor) return null;

  const logits = Array.from(outputTensor.data as Float32Array | number[]);
  const maxLogit = Math.max(...logits);
  const exp = logits.map((v) => Math.exp(v - maxLogit));
  const sumExp = exp.reduce((a, b) => a + b, 0);
  const probs = exp.map((v) => v / sumExp);

  const adjustedProbs = applyTemporalBias(probs, facilityId, targetDate);

  const distribution =
    options?.distribution ||
    (options?.distributionFn &&
      options.distributionFn(facilityId, targetDate)) ||
    [0.33, 0.33, 0.34];

  const blendWeight = options?.blendWeight ?? TEMPORAL_BLEND_WEIGHT;
  const blendedProbs = adjustedProbs.map(
    (prob, idx) => prob * (1 - blendWeight) + distribution[idx] * blendWeight
  );

  const jittered = applyTemporalJitter(
    blendedProbs,
    facilityId,
    targetDate,
    options?.jitterAmplitude ?? 0
  );

  const fairnessAdjusted = jittered.map(
    (prob, idx) =>
      prob * 0.82 + distribution[idx] * 0.1 + (1 / jittered.length) * 0.08
  );

  const sampleSalt = Math.floor(targetDate.getHours() / 6);
  const labels = ["leisure", "moderate", "crowded"];
  const bestIdx = selectIndexByProbability(
    fairnessAdjusted,
    facilityId,
    targetDate,
    sampleSalt
  );

  return {
    predicted_level: labels[bestIdx],
  };
}

export function idxSeed(value: number) {
  return ((value * 31) % 7) - 3;
}

export function fallbackPredictedLevel(
  facilityId: number,
  targetDate: Date,
  options?: PredictionOptions
) {
  const distribution =
    options?.distribution ??
    options?.distributionFn?.(facilityId, targetDate) ??
    [0.33, 0.33, 0.34];

  const jittered = applyTemporalJitter(
    distribution,
    facilityId,
    targetDate,
    options?.jitterAmplitude ?? 0.08
  );

  const labels = ["leisure", "moderate", "crowded"];
  const salt = (options?.salt ?? 0) + idxSeed(facilityId);
  const idx = selectIndexByProbability(jittered, facilityId, targetDate, salt);
  return labels[idx];
}

export async function predictFacility(
  facilityId: number,
  last6Values: number[],
  targetDate: Date
): Promise<{ predicted_level: string } | null> {
  const modelFile = `facility_${facilityId}.onnx`;
  return runPredictionUsingModel(
    modelFile,
    AVAILABLE_MODEL_FILES,
    loadModelSession,
    facilityId,
    last6Values,
    targetDate,
    {
      blendWeight: TEMPORAL_BLEND_WEIGHT,
      distributionFn: getTemporalDistribution,
      jitterAmplitude: 0.12,
    }
  );
}

export async function predictAccessibleFacility(
  facilityId: number,
  last6Values: number[],
  targetDate: Date
): Promise<{ predicted_level: string } | null> {
  const modelFile = `accessibility_facility${facilityId}.onnx`;
  return runPredictionUsingModel(
    modelFile,
    ACCESSIBLE_AVAILABLE_MODEL_FILES,
    loadAccessibleModelSession,
    facilityId,
    last6Values,
    targetDate,
    {
      blendWeight: ACCESSIBLE_TEMPORAL_BLEND_WEIGHT,
      distributionFn: getAccessibleTemporalDistribution,
      jitterAmplitude: 0.15,
    }
  );
}
