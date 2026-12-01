import sys
import tempfile
import unittest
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


class TestTemporaryTemperatureDecision(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)

    def test_forecast_warnings_generate_alert_without_live_state_or_persistence(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            decision_file = Path(temp_dir) / "decision_history.csv"
            alert_file = Path(temp_dir) / "alert_history.csv"
            with (
                patch.object(main, "temperature_predictor", None),
                patch.object(main, "save_decision") as save_decision,
                patch.object(main, "save_alert") as save_alert,
                patch.object(decision_engine, "HISTORY_FILE", decision_file),
                patch.object(alert_history, "HISTORY_FILE", alert_file),
            ):
                responses = [
                    self.client.post(
                        "/api/test/evaluate-temperature",
                        json={
                            "temperature": 27.0,
                            "predicted_temperature": predicted_temperature,
                        },
                    )
                    for predicted_temperature in (23.9, 30.1)
                ]

            for response in responses:
                self.assertEqual(response.status_code, 200, response.text)
                payload = response.json()
                self.assertEqual(
                    payload["decision"]["risk_level"],
                    "Medium",
                )
                self.assertEqual(payload["alert"]["priority"], "WARNING")
                self.assertEqual(
                    payload["alert"]["recommended_actions"],
                    payload["decision"]["recommendations"],
                )
                self.assertIn(
                    "Forecast temperature is outside the configured range",
                    payload["alert"]["message"],
                )

            save_decision.assert_not_called()
            save_alert.assert_not_called()
            self.assertFalse(decision_file.exists())
            self.assertFalse(alert_file.exists())


if __name__ == "__main__":
    unittest.main(verbosity=2)
