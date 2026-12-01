import { useState } from "react";
import DashboardLayout from "../layouts/DashboardLayout.jsx";
import PageHeader from "../components/PageHeader.jsx";
import PredictionCard from "../components/PredictionCard.jsx";
import { predictions } from "../data/mockData.js";
import {
  ManualTemperatureDecisionError,
  runManualTemperatureDecisionWorkflow,
} from "../services/temperatureDecisionTestApi.js";

const temperatureInputFields = [
  {
    name: "fifteenMinutesAgo",
    label: "Temperature 15 minutes ago",
    min: 0,
    max: 50,
  },
  {
    name: "tenMinutesAgo",
    label: "Temperature 10 minutes ago",
    min: 0,
    max: 50,
  },
  {
    name: "fiveMinutesAgo",
    label: "Temperature 5 minutes ago",
    min: 0,
    max: 50,
  },
  { name: "current", label: "Current temperature", min: 0, max: 50 },
];

const initialTemperatureValues = {
  fifteenMinutesAgo: "",
  tenMinutesAgo: "",
  fiveMinutesAgo: "",
  current: "",
};

export default function Predictions() {
  const [currentPredictions, setCurrentPredictions] = useState(predictions);
  const [temperatureValues, setTemperatureValues] = useState(
    initialTemperatureValues,
  );
  const [isLoading, setIsLoading] = useState(false);
  const [predictionError, setPredictionError] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const [testPrediction, setTestPrediction] = useState(null);
  const [decisionTestResult, setDecisionTestResult] = useState(null);

  function updateTemperaturePredictionCard(prediction) {
    setCurrentPredictions((current) =>
      current.map((item) =>
        item.id === "temp"
          ? {
              ...item,
              current: `${prediction.current_temperature_c}°C`,
              predicted: `${prediction.predicted_temperature_c}°C`,
              window: `${prediction.forecast_horizon_minutes} minutes`,
            }
          : item,
      ),
    );
  }

  function resetTemperaturePredictionCard() {
    setCurrentPredictions((current) =>
      current.map((item) =>
        item.id === "temp"
          ? { ...item, current: "—", predicted: "—", window: "—" }
          : item,
      ),
    );
  }

  function clearManualTestResult() {
    setPredictionError("");
    setDecisionError("");
    setTestPrediction(null);
    setDecisionTestResult(null);
    resetTemperaturePredictionCard();
  }

  async function handleTemperatureTest(event) {
    event.preventDefault();
    clearManualTestResult();

    const enteredValues = temperatureInputFields.map(
      ({ name }) => temperatureValues[name].trim(),
    );
    if (enteredValues.some((value) => value === "")) {
      setPredictionError("Enter all four temperature readings.");
      return;
    }

    const temperatures = enteredValues.map(Number);
    if (
      temperatures.some(
        (temperature) =>
          !Number.isFinite(temperature) || temperature < 0 || temperature > 50,
      )
    ) {
      setPredictionError(
        "Enter four numeric temperatures between 0°C and 50°C.",
      );
      return;
    }

    const now = Date.now();
    const readings = temperatures.map((water_temp, index) => ({
      timestamp: new Date(now - (15 - index * 5) * 60 * 1000).toISOString(),
      water_temp,
    }));

    setIsLoading(true);
    try {
      const result = await runManualTemperatureDecisionWorkflow(
        readings,
        temperatures[3],
        (prediction) => {
          setTestPrediction(prediction);
          updateTemperaturePredictionCard(prediction);
        },
      );
      setDecisionTestResult(result.decisionResult);
    } catch (testError) {
      if (testError instanceof ManualTemperatureDecisionError) {
        setTestPrediction(testError.prediction);
        updateTemperaturePredictionCard(testError.prediction);
        setDecisionError(
          `Decision evaluation failed: ${testError.message}`,
        );
      } else {
        setPredictionError(`Temperature prediction failed: ${testError.message}`);
      }
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <DashboardLayout>
      <PageHeader title="AI Predictions" subtitle="Forecasts generated from recent sensor trends" />
      <details className="panel mb-5 p-5">
        <summary className="cursor-pointer text-sm font-medium text-white">
          Temperature Model Testing
        </summary>
        <p className="mt-3 text-xs text-slate-400">
          These temporary results use the trained model and configured
          temperature rules. They are separate from live sensor decisions and
          are not saved to history.
        </p>
        <form
          className="mt-5 flex flex-col gap-4"
          noValidate
          onSubmit={handleTemperatureTest}
        >
          <fieldset disabled={isLoading} className="flex flex-col gap-4">
            <legend className="text-sm font-medium text-slate-300">
              Temperature history
            </legend>
            <div className="grid gap-4 sm:grid-cols-2">
              {temperatureInputFields.map(({ name, label, min, max }) => (
                <label
                  key={name}
                  className="flex flex-col gap-2 text-sm text-slate-300"
                >
                  {label}
                  <input
                    className="rounded-lg border border-border bg-slate-900 px-3 py-2 text-white disabled:opacity-60"
                    type="number"
                    min={min}
                    max={max}
                    step="any"
                    value={temperatureValues[name]}
                    onChange={(event) => {
                      clearManualTestResult();
                      setTemperatureValues((current) => ({
                        ...current,
                        [name]: event.target.value,
                      }));
                    }}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <button
            className="self-start rounded-lg bg-aqua-600 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
            type="submit"
            disabled={isLoading}
          >
            {isLoading ? "Testing prediction and decision..." : "Test Temperature Prediction"}
          </button>
          {predictionError && (
            <p className="text-sm text-red-400" role="alert">
              {predictionError}
            </p>
          )}
          {testPrediction && (
            <div className="rounded-lg border border-border p-4 text-sm text-slate-300">
              <p className="mb-2 font-medium text-white">
                Temporary manual temperature prediction
              </p>
              <p>
                Current temperature:{" "}
                <span className="text-white">
                  {testPrediction.current_temperature_c}°C
                </span>
              </p>
              <p>
                Predicted temperature:{" "}
                <span className="text-aqua-300">
                  {testPrediction.predicted_temperature_c}°C
                </span>
              </p>
              <p>
                Forecast horizon:{" "}
                {testPrediction.forecast_horizon_minutes} minutes
              </p>
              {testPrediction.model_version && (
                <p>Model version: {testPrediction.model_version}</p>
              )}
            </div>
          )}
          {decisionError && (
            <p className="text-sm text-red-400" role="alert">
              {decisionError}
            </p>
          )}
          {decisionTestResult && (
            <div className="rounded-lg border border-aqua-700 bg-slate-900/60 p-4 text-sm text-slate-300">
              <p className="mb-3 font-medium text-white">
                Temporary temperature-based Decision Support
              </p>
              <p>
                Risk level:{" "}
                <span className="text-white">
                  {decisionTestResult.decision.risk_level}
                </span>
              </p>
              <p>
                Status:{" "}
                <span className="text-white">
                  {decisionTestResult.decision.status}
                </span>
              </p>
              <p className="mt-3 font-medium text-white">Explanation</p>
              <ul className="list-disc pl-5">
                {decisionTestResult.decision.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <p className="mt-3 font-medium text-white">Recommendations</p>
              <ul className="list-disc pl-5">
                {decisionTestResult.decision.recommendations.map(
                  (recommendation) => (
                    <li key={recommendation}>{recommendation}</li>
                  ),
                )}
              </ul>
              <p className="mt-3">
                Alert priority:{" "}
                <span className="text-white">
                  {decisionTestResult.alert.priority}
                </span>
              </p>
              <p>Alert: {decisionTestResult.alert.message}</p>
              <p className="mt-2 font-medium text-white">
                Recommended alert actions
              </p>
              <ul className="list-disc pl-5">
                {decisionTestResult.alert.recommended_actions.map((action) => (
                  <li key={action}>{action}</li>
                ))}
              </ul>
            </div>
          )}
        </form>
      </details>
      <div className="grid lg:grid-cols-2 gap-5">
        {currentPredictions.map((p) => (
          <PredictionCard key={p.id} prediction={p} />
        ))}
      </div>
    </DashboardLayout>
  );
}
