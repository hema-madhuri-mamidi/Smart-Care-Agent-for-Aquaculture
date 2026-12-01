import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

ROOT_DIR = Path(__file__).resolve().parents[2]
DECISION_SUPPORT_DIR = ROOT_DIR / "03-decision-support"
for import_path in (DECISION_SUPPORT_DIR, ROOT_DIR):
    if str(import_path) not in sys.path:
        sys.path.insert(0, str(import_path))

from alert_generation import alert_history
from backend.api import main
from decision_engine import decision_engine


class StubTemperaturePredictor:
    def __init__(self):
        self.added_readings = []

    def add_reading(self, timestamp, temperature):
        self.added_readings.append((timestamp, temperature))

    def predict(self):
        return {
            "status": "success",
            "current_temperature_c": 27.5,
            "predicted_temperature_c": 28.0,
            "forecast_horizon_minutes": 30,
            "latest_reading_timestamp": "2026-12-01T10:15:00+00:00",
            "forecast_timestamp": "2026-12-01T10:45:00+00:00",
            "model_version": "test-model",
        }


class TestManualTemperaturePrediction(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_manual_prediction_uses_fresh_predictor_without_persisting(self):
        current_time = datetime.now(timezone.utc).replace(
            second=0,
            microsecond=0,
        )
        readings = [
            {
                "timestamp": (
                    current_time - timedelta(minutes=15 - 5 * index)
                ).isoformat(),
                "water_temp": 26.0 + index * 0.1,
            }
            for index in range(4)
        ]
        live_predictor = StubTemperaturePredictor()
        isolated_predictor = StubTemperaturePredictor()

        with tempfile.TemporaryDirectory() as temp_dir:
            decision_file = Path(temp_dir) / "decision_history.csv"
            alert_file = Path(temp_dir) / "alert_history.csv"
            with (
                patch.object(main, "temperature_predictor", live_predictor),
                patch.object(
                    main,
                    "TemperaturePredictor",
                    return_value=isolated_predictor,
                ) as predictor_factory,
                patch.object(decision_engine, "HISTORY_FILE", decision_file),
                patch.object(alert_history, "HISTORY_FILE", alert_file),
            ):
                response = self.client.post(
                    "/api/test/predict/temperature",
                    json={"readings": readings},
                )

            self.assertEqual(response.status_code, 200, response.text)
            predictor_factory.assert_called_once_with(main.TEMPERATURE_MODEL_PATH)
            self.assertEqual(len(isolated_predictor.added_readings), 4)
            self.assertEqual(live_predictor.added_readings, [])
            self.assertFalse(decision_file.exists())
            self.assertFalse(alert_file.exists())
            self.assertEqual(
                response.json()["prediction"]["predicted_temperature_c"],
                28.0,
            )

    def test_live_temperature_prediction_route_still_uses_global_predictor(self):
        live_predictor = StubTemperaturePredictor()
        timestamp = datetime.now(timezone.utc).replace(
            second=0,
            microsecond=0,
        )

        with patch.object(main, "temperature_predictor", live_predictor):
            response = self.client.post(
                "/api/predict/temperature",
                json={
                    "timestamp": timestamp.isoformat(),
                    "water_temp": 27.5,
                },
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(live_predictor.added_readings), 1)
        self.assertEqual(
            response.json()["prediction"]["predicted_temperature_c"],
            28.0,
        )


if __name__ == "__main__":
    unittest.main()
