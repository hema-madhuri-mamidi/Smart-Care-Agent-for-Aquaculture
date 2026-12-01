import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  ManualTemperatureDecisionError,
  runManualTemperatureDecisionWorkflow,
} from "../src/services/temperatureDecisionTestApi.js";

const originalFetch = globalThis.fetch;
const readings = [
  { timestamp: "2026-12-01T10:00:00.000Z", water_temp: 26.0 },
  { timestamp: "2026-12-01T10:05:00.000Z", water_temp: 26.1 },
  { timestamp: "2026-12-01T10:10:00.000Z", water_temp: 26.2 },
  { timestamp: "2026-12-01T10:15:00.000Z", water_temp: 26.3 },
];
const prediction = {
  current_temperature_c: 26.3,
  predicted_temperature_c: 31.2,
  forecast_horizon_minutes: 30,
  model_version: "test-model",
};
const decisionResult = {
  decision: {
    risk_level: "Medium",
    status: "Warning",
    reasons: ["Forecast temperature is outside the configured range."],
    recommendations: ["Inspect temperature-control equipment."],
  },
  alert: {
    priority: "WARNING",
    message: "Forecast temperature is outside the configured range.",
    recommended_actions: ["Inspect temperature-control equipment."],
  },
};

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("runs prediction before sending the model-produced forecast for evaluation", async () => {
  const events = [];
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, options });
    if (url.endsWith("/api/test/predict/temperature")) {
      events.push("prediction request");
      return {
        ok: true,
        status: 200,
        json: async () => ({ prediction }),
      };
    }

    events.push("decision request");
    return {
      ok: true,
      status: 200,
      json: async () => decisionResult,
    };
  };

  const result = await runManualTemperatureDecisionWorkflow(
    readings,
    26.3,
    () => events.push("prediction received"),
  );

  assert.deepEqual(events, [
    "prediction request",
    "prediction received",
    "decision request",
  ]);
  assert.equal(requests.length, 2);
  assert.equal(
    requests[0].url,
    "http://127.0.0.1:8000/api/test/predict/temperature",
  );
  assert.equal(
    requests[1].url,
    "http://127.0.0.1:8000/api/test/evaluate-temperature",
  );
  assert.deepEqual(JSON.parse(requests[1].options.body), {
    temperature: 26.3,
    predicted_temperature: 31.2,
  });
  assert.equal(result.prediction, prediction);
  assert.equal(result.decisionResult, decisionResult);
});

test("does not evaluate a decision when prediction fails", async () => {
  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return {
      ok: false,
      status: 503,
      statusText: "Service Unavailable",
      json: async () => ({ detail: "Model unavailable." }),
    };
  };

  await assert.rejects(
    runManualTemperatureDecisionWorkflow(readings, 26.3, () => {
      assert.fail("Prediction callback must not run after prediction failure.");
    }),
    /Model unavailable/,
  );
  assert.equal(requestCount, 1);
});

test("preserves prediction when temporary decision evaluation fails", async () => {
  let requestCount = 0;
  globalThis.fetch = async (url) => {
    requestCount += 1;
    if (url.endsWith("/api/test/predict/temperature")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ prediction }),
      };
    }
    return {
      ok: false,
      status: 422,
      statusText: "Unprocessable Entity",
      json: async () => ({ detail: "Invalid temperature." }),
    };
  };

  await assert.rejects(
    runManualTemperatureDecisionWorkflow(readings, 26.3, () => {}),
    (error) => {
      assert.ok(error instanceof ManualTemperatureDecisionError);
      assert.equal(error.prediction, prediction);
      assert.match(error.message, /Invalid temperature/);
      return true;
    },
  );
  assert.equal(requestCount, 2);
});
