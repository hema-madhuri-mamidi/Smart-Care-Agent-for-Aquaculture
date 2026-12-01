
import { useEffect, useState } from "react";
import DashboardLayout from "../layouts/DashboardLayout.jsx";
import PageHeader from "../components/PageHeader.jsx";
import SensorCard from "../components/SensorCard.jsx";
import {
  aquarium,
  parameters,
  aiAgent,
  automationHistory,
} from "../data/mockData.js";
import { HeartPulse, Sparkles } from "lucide-react";
import StatusBadge from "../components/StatusBadge.jsx";
import {
  evaluateDecision,
  evaluateDecisionWithPrediction,
  getSensorStatus,
  getSensorTemperature,
} from "../services/aquariumApi.js";

const mockReadings = {
  ph: parameters.ph.current,
  temperature: parameters.temperature.current,
  dissolved_oxygen: parameters.oxygen.current,
  ammonia: parameters.ammonia.current,
  water_level: parameters.waterLevel.current,
};

const apiFieldByParameter = {
  temperature: "temperature",
  ph: "ph",
  oxygen: "dissolved_oxygen",
  ammonia: "ammonia",
  waterLevel: "water_level",
};

export default function Dashboard() {
  const [apiResult, setApiResult] = useState(null);
  const [apiError, setApiError] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [sensorStatus, setSensorStatus] = useState(null);
  const [sensorStatusError, setSensorStatusError] = useState("");

  // Simulation mode states
  const [simulationReadings, setSimulationReadings] = useState({
    ph: String(mockReadings.ph),
    temperature: String(mockReadings.temperature),
    dissolved_oxygen: String(mockReadings.dissolved_oxygen),
    ammonia: String(mockReadings.ammonia),
    water_level: String(mockReadings.water_level),
  });
  const [simulationResult, setSimulationResult] = useState(null);
  const [simulationError, setSimulationError] = useState("");
  const [isSimulationLoading, setIsSimulationLoading] = useState(false);

  // ESP32 live sensor states
  const [sensorTemperature, setSensorTemperature] = useState(null);
  const [sensorTemperatureHistory, setSensorTemperatureHistory] = useState([]);
  const [sensorTemperatureError, setSensorTemperatureError] = useState("");

  // Fetch initial decision from backend
  useEffect(() => {
    let isCurrentRequest = true;

    setIsLoading(true);
    setApiError("");
    setApiResult(null);

    evaluateDecisionWithPrediction(mockReadings, null)
      .then((result) => {
        if (isCurrentRequest) setApiResult(result);
      })
      .catch((error) => {
        if (isCurrentRequest) {
          setApiError(
            error instanceof Error
              ? error.message
              : "An unexpected API error occurred."
          );
        }
      })
      .finally(() => {
        if (isCurrentRequest) setIsLoading(false);
      });

    return () => {
      isCurrentRequest = false;
    };
  }, [retryCount]);

  // Check ESP32 sensor connection status
  useEffect(() => {
    let isActive = true;

    const fetchSensorStatus = async () => {
      try {
        const result = await getSensorStatus();

        if (isActive) {
          setSensorStatus(result);
          setSensorStatusError("");
        }
      } catch (error) {
        if (isActive) {
          setSensorStatus(null);
          setSensorStatusError(
            error instanceof Error
              ? error.message
              : "Unable to fetch sensor status."
          );
        }
      }
    };

    fetchSensorStatus();

    const intervalId = window.setInterval(fetchSensorStatus, 30000);

    return () => {
      isActive = false;
      window.clearInterval(intervalId);
    };
  }, []);

  // Simulation reading input handler
  function handleSimulationReadingChange(event) {
    const { name, value } = event.target;

    setSimulationReadings((currentReadings) => ({
      ...currentReadings,
      [name]: value,
    }));
  }

  // Evaluate manually entered simulation readings
  async function handleSimulationEvaluate(event) {
    event.preventDefault();
    setSimulationError("");
    setSimulationResult(null);

    const fields = [
      "ph",
      "temperature",
      "dissolved_oxygen",
      "ammonia",
      "water_level",
    ];

    const readings = {};

    for (const field of fields) {
      const value = simulationReadings[field];

      if (value.trim() === "" || !Number.isFinite(Number(value))) {
        setSimulationError(
          "Enter a numeric value for every simulated reading."
        );
        return;
      }

      readings[field] = Number(value);
    }

    if (readings.ph < 0 || readings.ph > 14) {
      setSimulationError("pH must be between 0 and 14.");
      return;
    }

    if (readings.temperature < -5 || readings.temperature > 60) {
      setSimulationError("Temperature must be between -5 and 60 °C.");
      return;
    }

    if (readings.dissolved_oxygen < 0) {
      setSimulationError("Dissolved oxygen cannot be negative.");
      return;
    }

    if (readings.ammonia < 0) {
      setSimulationError("Ammonia cannot be negative.");
      return;
    }

    if (readings.water_level < 0 || readings.water_level > 100) {
      setSimulationError("Water level must be between 0 and 100%.");
      return;
    }

    setIsSimulationLoading(true);

    try {
      const result = await evaluateDecision(readings);
      setSimulationResult({ readings, ...result });
    } catch (error) {
      setSimulationError(
        error instanceof Error
          ? error.message
          : "Unable to evaluate simulated readings."
      );
    } finally {
      setIsSimulationLoading(false);
    }
  }

  // Fetch live ESP32 temperature and history every 5 seconds
  useEffect(() => {
    let isActive = true;

    const fetchSensorTemperature = async () => {
      try {
        const result = await getSensorTemperature();

        if (!isActive) return;

        if (result?.latest) {
          setSensorTemperature(result.latest);
        }

        const history = Array.isArray(result?.history)
          ? result.history
          : [];

        const chartData = history
          .filter((item) => Number.isFinite(Number(item.temperature)))
          .slice(-30)
          .map((item) => ({
            time: new Date(item.timestamp).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
            value: Number(item.temperature),
          }));

        setSensorTemperatureHistory(chartData);
        setSensorTemperatureError("");
      } catch (error) {
        if (isActive) {
          setSensorTemperatureError(
            error instanceof Error
              ? error.message
              : "Unable to fetch ESP32 temperature."
          );
        }
      }
    };

    fetchSensorTemperature();

    const intervalId = window.setInterval(fetchSensorTemperature, 5000);

    return () => {
      isActive = false;
      window.clearInterval(intervalId);
    };
  }, []);

  const decision = apiResult?.decision;
  const temperaturePrediction = apiResult?.temperature_prediction;

  const decisionBorderClass =
    decision?.risk_level === "High"
      ? "border-status-bad"
      : decision?.risk_level === "Medium"
        ? "border-status-warn"
        : "border-status-good";

  const decisionMutedBorderClass =
    decision?.risk_level === "High"
      ? "border-status-bad/30"
      : decision?.risk_level === "Medium"
        ? "border-status-warn/30"
        : "border-status-good/30";

  const paramList = Object.values(parameters)
    .filter((param) => apiFieldByParameter[param.key])
    .map((param) => {
      const isTemperature = param.key === "temperature";

      const currentValue =
        isTemperature && sensorTemperature
          ? sensorTemperature.temperature
          : decision
            ? decision.readings[apiFieldByParameter[param.key]]
            : param.current;

      const history =
        isTemperature && sensorTemperatureHistory.length > 0
          ? sensorTemperatureHistory
          : param.history;

      return {
        ...param,
        current: currentValue,
        history,
      };
    });

  return (
    <DashboardLayout>
      <PageHeader
        title={aquarium.name}
        subtitle={
          decision
            ? "Backend evaluation · demo mock inputs"
            : `Mock aquarium data · last updated ${aquarium.lastUpdated}`
        }
      />

      <div
        className={`mb-5 rounded-xl border p-4 text-sm ${
          apiError
            ? "border-status-warn/30 bg-status-warn/10 text-status-warn"
            : "border-aqua-300/20 bg-aqua-300/5 text-slate-300"
        }`}
        role={apiError ? "alert" : "status"}
      >
        {isLoading ? (
          <p>
            Connecting to the decision API. Values shown below are demo mock
            data, not live hardware readings.
          </p>
        ) : apiError ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>
              Decision API unavailable: {apiError} Showing clearly labeled
              mock data, not live hardware readings.
            </p>
            <button
              type="button"
              onClick={() => setRetryCount((count) => count + 1)}
              className="rounded-lg border border-current px-3 py-1.5 font-medium hover:bg-white/5"
            >
              Retry
            </button>
          </div>
        ) : (
          <p>
            Backend decision loaded from demo mock inputs. These values are not
            live hardware readings.
          </p>
        )}

        {/* Sensor Connection */}
        <div className="mb-5 rounded-xl border border-white/10 bg-white/5 p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Sensor Connection
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                {sensorStatusError
                  ? sensorStatusError
                  : sensorStatus?.message || "Checking sensor connection..."}
              </p>
            </div>

            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                sensorStatusError
                  ? "bg-slate-500/20 text-slate-300"
                  : sensorStatus?.status === "connected"
                    ? "bg-green-500/20 text-green-400"
                    : sensorStatus?.status === "stale"
                      ? "bg-red-500/20 text-red-400"
                      : "bg-yellow-500/20 text-yellow-400"
              }`}
            >
              {sensorStatusError
                ? "Unavailable"
                : sensorStatus?.status === "connected"
                  ? "Connected"
                  : sensorStatus?.status === "stale"
                    ? "Stale"
                    : sensorStatus?.status === "waiting"
                      ? "Waiting"
                      : "Checking..."}
            </span>
          </div>

          {sensorStatus?.last_received_at && (
            <p className="mt-2 text-xs text-slate-400">
              Last reading received:{" "}
              {new Date(sensorStatus.last_received_at).toLocaleString()}
            </p>
          )}
        </div>
      </div>

      {/* Simulation / Test Mode */}
      <section className="panel mb-6 border-status-warn/50 p-5">
        <div className="mb-4 rounded-lg border border-status-warn/50 bg-status-warn/10 p-4">
          <h2 className="text-sm font-bold uppercase tracking-wide text-status-warn">
            SIMULATION / TEST MODE — NOT LIVE SENSOR DATA
          </h2>
          <p className="mt-1 text-xs text-slate-300">
            Edit these demo values and evaluate them with the decision API.
            This mode does not represent or control sensor hardware.
          </p>
        </div>

        <form onSubmit={handleSimulationEvaluate}>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            {[
              { key: "ph", label: "pH", min: 0, max: 14, step: "any" },
              {
                key: "temperature",
                label: "Temperature (°C)",
                min: -5,
                max: 60,
                step: "any",
              },
              {
                key: "dissolved_oxygen",
                label: "Dissolved Oxygen (mg/L)",
                min: 0,
                step: "any",
              },
              {
                key: "ammonia",
                label: "Ammonia (mg/L)",
                min: 0,
                step: "any",
              },
              {
                key: "water_level",
                label: "Water Level (%)",
                min: 0,
                max: 100,
                step: "any",
              },
            ].map((field) => (
              <label
                key={field.key}
                htmlFor={`simulation-${field.key}`}
                className="text-xs text-slate-300"
              >
                {field.label}
                <input
                  id={`simulation-${field.key}`}
                  name={field.key}
                  type="number"
                  min={field.min}
                  max={field.max}
                  step={field.step}
                  value={simulationReadings[field.key]}
                  onChange={handleSimulationReadingChange}
                  className="mt-1.5 w-full rounded-lg border border-border bg-card px-3 py-2 text-sm text-white outline-none focus:border-aqua-500"
                />
              </label>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={isSimulationLoading}
              className="rounded-lg bg-aqua-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-aqua-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isSimulationLoading ? "Evaluating..." : "Evaluate"}
            </button>

            {simulationError && (
              <p className="text-sm text-status-warn" role="alert">
                {simulationError}
              </p>
            )}
          </div>
        </form>

        {simulationResult && (
          <div
            className="mt-5 rounded-xl border border-aqua-300/30 bg-aqua-300/5 p-4"
            role="status"
          >
            <h3 className="text-sm font-semibold text-white">
              Simulation/Test Output — Not Live Sensor Data
            </h3>

            <div className="mt-3 grid gap-2 text-sm text-slate-300 sm:grid-cols-2 xl:grid-cols-5">
              <p>pH: {simulationResult.readings.ph}</p>
              <p>
                Temperature: {simulationResult.readings.temperature} °C
              </p>
              <p>
                Dissolved Oxygen:{" "}
                {simulationResult.readings.dissolved_oxygen} mg/L
              </p>
              <p>Ammonia: {simulationResult.readings.ammonia} mg/L</p>
              <p>Water Level: {simulationResult.readings.water_level}%</p>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <StatusBadge
                label={`Risk: ${simulationResult.decision.risk_level}`}
              />
              <StatusBadge label={simulationResult.alert.priority} />
              <span className="text-sm text-slate-300">
                {simulationResult.alert.message}
              </span>
            </div>

            {Array.isArray(simulationResult.decision.reasons) && (
              <div className="mt-4">
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Reasons
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-300">
                  {simulationResult.decision.reasons.map((reason, index) => (
                    <li key={`${index}-${reason}`}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-4">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Recommendations
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-300">
                {simulationResult.decision.recommendations.map(
                  (recommendation, index) => (
                    <li key={`${index}-${recommendation}`}>
                      {recommendation}
                    </li>
                  )
                )}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* Dashboard Summary */}
      <div className="grid lg:grid-cols-[280px_1fr] gap-5 mb-6">
        {/* Decision status */}
        <div className="panel p-6 flex flex-col items-center justify-center text-center gap-3">
          <div
            className={`relative h-28 w-28 rounded-full border-4 ${
              decision ? decisionMutedBorderClass : "border-status-good/30"
            } flex items-center justify-center`}
          >
            <div
              className={`absolute inset-0 rounded-full border-4 ${
                decision ? decisionBorderClass : "border-status-good"
              } border-t-transparent rotate-45`}
            />

            <div>
              <p className="text-xl font-display font-semibold text-white">
                {decision
                  ? decision.status
                  : isLoading
                    ? "Loading"
                    : aquarium.healthScore}
              </p>
              <p className="text-[10px] text-slate-500">
                {decision ? "Backend status" : "Mock score / 100"}
              </p>
            </div>
          </div>

          {decision ? (
            <div className="flex items-center gap-2">
              <StatusBadge label={`Risk: ${decision.risk_level}`} />
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-status-good text-sm font-medium">
              <HeartPulse size={15} />
              {aquarium.healthLabel} (mock)
            </div>
          )}

          <p className="text-xs text-slate-500">
            {decision ? "Decision status" : "Aquarium health (mock)"}
          </p>
        </div>

        {/* Water Parameters */}
        <div className="panel p-5">
          <div className="mb-4">
            <p className="text-sm font-medium text-white">Water Parameters</p>
            <p className="mt-1 text-xs text-slate-500">
              {sensorTemperature
                ? "Live ESP32 temperature + other demo values"
                : "Waiting for live sensor data"}
            </p>
          </div>

          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {paramList.map((p) => (
              <SensorCard
                key={p.key}
                param={p}
                showHistory={!decision}
                showStatus={!decision}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Recent Activity and Recommendations */}
      <div className="grid lg:grid-cols-2 gap-5">
        {/* Recent activity */}
        <div className="panel p-5">
          <p className="text-sm font-medium text-white mb-1">
            Recent Activity (mock)
          </p>
          <p className="text-xs text-slate-500 mb-3">
            Example activity only; not reported by the backend.
          </p>

          <ul className="space-y-3">
            {automationHistory.slice(0, 5).map((row, i) => (
              <li
                key={i}
                className="flex items-center justify-between text-sm border-b border-border last:border-0 pb-2 last:pb-0"
              >
                <span className="text-slate-400">{row.time}</span>
                <span className="text-white">{row.parameter}</span>
                <span className="text-aqua-300">{row.action}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Backend recommendation */}
        <div className="panel p-5">
          <div className="flex items-center gap-2 mb-3">
            <Sparkles size={16} className="text-aqua-300" />
            <p className="text-sm font-medium text-white">
              {apiResult
                ? "Backend Alert & Recommendations"
                : "AI Recommendation (mock)"}
            </p>
          </div>

          {apiResult ? (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <StatusBadge label={apiResult.alert.priority} />
                <span className="text-sm text-slate-400">
                  {apiResult.alert.message}
                </span>
              </div>

              {/* Temperature prediction status */}
              <div className="mb-4 rounded-lg border border-aqua-300/20 bg-aqua-300/5 p-3">
                <p className="text-sm font-medium text-white">
                  Temperature Forecast
                </p>

                {temperaturePrediction?.prediction?.status === "success" ? (
                  <div className="mt-2 text-sm text-slate-300">
                    <p>
                      Predicted temperature:{" "}
                      <span className="font-semibold text-aqua-300">
                        {temperaturePrediction.prediction.predicted_temperature_c}
                        °C
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Forecast horizon:{" "}
                      {temperaturePrediction.prediction.forecast_horizon_minutes}{" "}
                      minutes
                    </p>
                  </div>
                ) : (
                  <p className="mt-1 text-xs text-slate-400">
                    Waiting for timestamped sensor readings. Temperature
                    forecasting will become available when the sensor history
                    is connected.
                  </p>
                )}
              </div>

              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Recommendations
              </p>

              <ul className="mt-2 list-disc space-y-2 pl-5 text-sm text-slate-400">
                {decision.recommendations.map((recommendation, index) => (
                  <li key={`${index}-${recommendation}`}>
                    {recommendation}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <>
              <p className="text-sm text-slate-400">
                {aiAgent.decision.summary}
              </p>

              <ul className="mt-4 space-y-2 text-sm">
                {aiAgent.observations.map((o) => (
                  <li
                    key={o.label}
                    className="flex items-center justify-between text-slate-400"
                  >
                    <span>{o.label}</span>
                    <span className="text-white">{o.status}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
