import { runManualTemperatureTest } from "./temperatureTestApi.js";

const TEMPERATURE_DECISION_TEST_ENDPOINT =
  "http://127.0.0.1:8000/api/test/evaluate-temperature";

export class ManualTemperatureDecisionError extends Error {
  constructor(error, prediction) {
    super(
      error instanceof Error
        ? error.message
        : "Temperature decision evaluation failed.",
    );
    this.name = "ManualTemperatureDecisionError";
    this.prediction = prediction;
  }
}

export async function evaluateManualTemperatureDecision(
  temperature,
  predictedTemperature,
) {
  const response = await fetch(TEMPERATURE_DECISION_TEST_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      temperature,
      predicted_temperature: predictedTemperature,
    }),
  });

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      `Temperature decision API returned an invalid response (HTTP ${response.status}).`,
    );
  }

  if (!response.ok) {
    const detail = Array.isArray(result?.detail)
      ? result.detail
          .map((item) => item?.msg)
          .filter((message) => typeof message === "string")
          .join("; ")
      : typeof result?.detail === "string"
        ? result.detail
        : typeof result?.message === "string"
          ? result.message
          : response.statusText;
    throw new Error(
      `Temperature decision API error (HTTP ${response.status}): ${detail}`,
    );
  }

  if (!result?.decision || !result?.alert) {
    throw new Error(
      "Temperature decision API response is missing the decision or alert.",
    );
  }

  return result;
}

export async function runManualTemperatureDecisionWorkflow(
  readings,
  currentTemperature,
  onPrediction,
) {
  const predictionResult = await runManualTemperatureTest(readings);
  const prediction = predictionResult?.prediction;

  if (!Number.isFinite(prediction?.predicted_temperature_c)) {
    throw new Error(
      "Temperature test response is missing a valid predicted temperature.",
    );
  }

  onPrediction(prediction);

  try {
    const decisionResult = await evaluateManualTemperatureDecision(
      currentTemperature,
      prediction.predicted_temperature_c,
    );
    return { prediction, decisionResult };
  } catch (error) {
    throw new ManualTemperatureDecisionError(error, prediction);
  }
}
