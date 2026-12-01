import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { runManualTemperatureTest } from "../src/services/temperatureTestApi.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("posts the four timestamped readings and returns the model response", async () => {
  const readings = [
    { timestamp: "2026-12-01T10:00:00.000Z", water_temp: 26.0 },
    { timestamp: "2026-12-01T10:05:00.000Z", water_temp: 26.1 },
    { timestamp: "2026-12-01T10:10:00.000Z", water_temp: 26.2 },
    { timestamp: "2026-12-01T10:15:00.000Z", water_temp: 26.3 },
  ];
  const prediction = {
    current_temperature_c: 26.3,
    predicted_temperature_c: 27.1,
    forecast_horizon_minutes: 30,
    model_version: "test-model",
  };
  let requestUrl;
  let requestOptions;
  globalThis.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return {
      ok: true,
      status: 200,
      json: async () => ({ prediction }),
    };
  };

  const result = await runManualTemperatureTest(readings);

  assert.equal(
    requestUrl,
    "http://127.0.0.1:8000/api/test/predict/temperature",
  );
  assert.equal(requestOptions.method, "POST");
  assert.deepEqual(JSON.parse(requestOptions.body), { readings });
  assert.equal(result.prediction, prediction);
});

test("surfaces backend errors from failed manual predictions", async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 422,
    statusText: "Unprocessable Entity",
    json: async () => ({ detail: "Missing temperature history." }),
  });

  await assert.rejects(
    runManualTemperatureTest([]),
    /Missing temperature history/,
  );
});
