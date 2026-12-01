const MANUAL_TEMPERATURE_TEST_ENDPOINT =
  "http://127.0.0.1:8000/api/test/predict/temperature";

export async function runManualTemperatureTest(readings) {
  const response = await fetch(MANUAL_TEMPERATURE_TEST_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ readings }),
  });

  let result;
  try {
    result = await response.json();
  } catch {
    throw new Error(
      `Temperature test API returned an invalid response (HTTP ${response.status}).`,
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
      `Temperature test API error (HTTP ${response.status}): ${detail}`,
    );
  }

  if (!result?.prediction) {
    throw new Error("Temperature test API response is missing the prediction.");
  }

  return result;
}
