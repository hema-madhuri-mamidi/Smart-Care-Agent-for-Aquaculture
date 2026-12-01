
# Minimal FastAPI layer for the Smart Care Agent for Aquaculture.
# Supports Decision Support, temperature prediction, ESP32 sensor readings,
# isolated testing, and Telegram notifications.

import sys
from pathlib import Path
from datetime import datetime, timedelta

from dotenv import load_dotenv
from fastapi import BackgroundTasks, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, model_validator


# --------------------------------------------------
# PROJECT PATHS AND ENVIRONMENT
# --------------------------------------------------

ROOT_DIR = Path(__file__).resolve().parents[2]

load_dotenv(ROOT_DIR / ".env")

DECISION_SUPPORT_DIR = ROOT_DIR / "03-decision-support"

if str(DECISION_SUPPORT_DIR) not in sys.path:
    sys.path.insert(0, str(DECISION_SUPPORT_DIR))


# --------------------------------------------------
# PROJECT IMPORTS
# --------------------------------------------------

from decision_engine.decision_engine import (
    evaluate_aquarium,
    evaluate_temperature,
    save_decision,
)

from alert_generation.alert_generator import generate_alert
from alert_generation.alert_history import save_alert
from feeding_schedule.feeding_reminder import check_feeding_time

from backend.predictive_models.temperature_predictor import (
    TemperaturePredictor,
    MissingHistoryError,
)

from backend.notifications.telegram_notifier import (
    send_telegram_notification,
)


# --------------------------------------------------
# TEMPERATURE PREDICTION MODEL
# --------------------------------------------------

TEMPERATURE_MODEL_PATH = (
    ROOT_DIR
    / "backend"
    / "predictive_models"
    / "models"
    / "linear_temperature_model.joblib"
)

temperature_predictor = TemperaturePredictor(TEMPERATURE_MODEL_PATH)


# --------------------------------------------------
# ESP32 SENSOR DATA STORAGE
# --------------------------------------------------

last_sensor_received_at: datetime | None = None

temperature_history = []

latest_temperature = None

SENSOR_TIMEOUT_SECONDS = 600


# --------------------------------------------------
# FASTAPI APPLICATION
# --------------------------------------------------

app = FastAPI(
    title="Smart Care Agent for Aquaculture API",
    version="0.1.0",
    description=(
        "API for aquarium decisions, alerts, temperature predictions, "
        "and ESP32 sensor readings."
    ),
)


# --------------------------------------------------
# CORS CONFIGURATION
# --------------------------------------------------

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://192.168.1.51:5173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------
# REQUEST MODELS
# --------------------------------------------------

class DecisionRequest(BaseModel):
    """Request body for aquarium decision evaluation."""

    ph: float = Field(
        ...,
        ge=0,
        le=14,
        allow_inf_nan=False,
        description="pH reading",
    )

    temperature: float = Field(
        ...,
        ge=-5,
        le=60,
        allow_inf_nan=False,
        description="Current water temperature in Celsius",
    )

    dissolved_oxygen: float = Field(
        ...,
        ge=0,
        allow_inf_nan=False,
        description="Dissolved oxygen reading in mg/L",
    )

    ammonia: float = Field(
        ...,
        ge=0,
        allow_inf_nan=False,
        description="Ammonia reading in mg/L",
    )

    water_level: float = Field(
        ...,
        ge=0,
        le=100,
        allow_inf_nan=False,
        description="Water level percentage",
    )

    predicted_temperature: float | None = Field(
        default=None,
        description="Optional predicted temperature value",
    )

    predicted_risk: str | None = Field(
        default=None,
        description="Optional model prediction: Low, Medium, or High",
    )


class IntegratedAquariumRequest(DecisionRequest):
    """Combined request for prediction and decision evaluation."""

    timestamp: datetime = Field(
        ...,
        description="Timestamp of the temperature reading",
    )


class FeedingReminderRequest(BaseModel):
    """Request body for aquarium feeding reminders."""

    feeding_times: list[str] = Field(
        ...,
        min_length=1,
        description="Scheduled feeding times in HH:MM format",
    )

    current_time: str | None = Field(
        default=None,
        description="Optional current time for testing in HH:MM format",
    )


class TemperatureReadingRequest(BaseModel):
    """Request body for temperature prediction."""

    timestamp: datetime = Field(
        ...,
        description="Timestamp of the sensor reading",
    )

    water_temp: float = Field(
        ...,
        ge=0,
        le=50,
        allow_inf_nan=False,
        description="Current aquarium water temperature in Celsius",
    )


class ManualTemperatureTestRequest(BaseModel):
    """Request body for an isolated test using four timestamped readings."""

    readings: list[TemperatureReadingRequest] = Field(
        ...,
        min_length=4,
        max_length=4,
        description="Four readings taken five minutes apart",
    )

    @model_validator(mode="after")
    def validate_reading_intervals(self):
        timestamps = [reading.timestamp for reading in self.readings]

        for earlier, later in zip(timestamps, timestamps[1:]):
            if (earlier.tzinfo is None) != (later.tzinfo is None):
                raise ValueError(
                    "All reading timestamps must use consistent timezone information."
                )

            if later <= earlier:
                raise ValueError(
                    "Reading timestamps must be in chronological order."
                )

            if later - earlier != timedelta(minutes=5):
                raise ValueError(
                    "Reading timestamps must be exactly five minutes apart."
                )

        return self


class TemperatureDecisionTestRequest(BaseModel):
    """Request body for temporary temperature decision testing."""

    temperature: float = Field(
        ...,
        ge=-5,
        le=60,
        allow_inf_nan=False,
        description="Current water temperature in Celsius",
    )

    predicted_temperature: float = Field(
        ...,
        ge=-5,
        le=60,
        allow_inf_nan=False,
        description="Predicted water temperature in Celsius",
    )


class SensorTemperatureRequest(BaseModel):
    """Request body for ESP32 temperature readings."""

    temperature: float = Field(
        ...,
        ge=0,
        le=50,
        allow_inf_nan=False,
        description="Water temperature in Celsius",
    )


# --------------------------------------------------
# HEALTH CHECK
# --------------------------------------------------

@app.get("/api/health")
def health_check():
    """Verify that the backend is running."""

    return {
        "status": "ok",
        "message": "Decision Support backend is running.",
    }


# --------------------------------------------------
# ESP32 SENSOR STATUS
# --------------------------------------------------

@app.get("/api/sensor-status")
def sensor_status():
    """Report whether recent sensor readings are being received."""

    if last_sensor_received_at is None:
        return {
            "status": "waiting",
            "message": "No sensor readings received yet.",
            "last_received_at": None,
        }

    elapsed_seconds = (
        datetime.now().astimezone() - last_sensor_received_at
    ).total_seconds()

    if elapsed_seconds <= SENSOR_TIMEOUT_SECONDS:
        return {
            "status": "connected",
            "message": "Sensor readings are being received.",
            "last_received_at": last_sensor_received_at.isoformat(),
        }

    return {
        "status": "stale",
        "message": "No recent sensor readings received.",
        "last_received_at": last_sensor_received_at.isoformat(),
    }


# --------------------------------------------------
# RECEIVE TEMPERATURE FROM ESP32
# --------------------------------------------------

@app.post("/api/sensor/temperature")
def receive_sensor_temperature(request: SensorTemperatureRequest):
    """Receive and store temperature readings sent by ESP32."""

    global last_sensor_received_at, latest_temperature

    received_at = datetime.now().astimezone()

    latest_temperature = {
        "temperature": request.temperature,
        "unit": "°C",
        "timestamp": received_at.isoformat(),
    }

    temperature_history.append(latest_temperature)

    last_sensor_received_at = received_at

    # Keep only the latest 100 readings.
    if len(temperature_history) > 100:
        temperature_history.pop(0)

    print("ESP32 Temperature:", latest_temperature)

    return {
        "status": "success",
        "message": "Temperature received successfully.",
        "data": latest_temperature,
    }


# --------------------------------------------------
# GET LATEST TEMPERATURE AND HISTORY
# --------------------------------------------------

@app.get("/api/sensor/temperature")
def get_sensor_temperature():
    """Return the latest temperature and previous readings."""

    return {
        "latest": latest_temperature,
        "history": temperature_history,
    }


# --------------------------------------------------
# TEMPERATURE PREDICTION
# --------------------------------------------------

@app.post("/api/predict/temperature")
def predict_temperature(request: TemperatureReadingRequest):
    """Predict aquarium water temperature 30 minutes ahead."""

    try:
        temperature_predictor.add_reading(
            timestamp=request.timestamp,
            temperature=request.water_temp,
        )

        prediction = temperature_predictor.predict()

        return {
            "prediction": prediction,
        }

    except MissingHistoryError as exc:
        return {
            "status": "waiting_for_history",
            "message": str(exc),
        }

    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc


# --------------------------------------------------
# ISOLATED TEMPERATURE PREDICTION TEST
# --------------------------------------------------

@app.post("/api/test/predict/temperature")
def test_temperature_prediction(
    request: ManualTemperatureTestRequest,
):
    """Run a manual test without changing live predictor history."""

    predictor = TemperaturePredictor(TEMPERATURE_MODEL_PATH)

    try:
        for reading in request.readings:
            predictor.add_reading(
                timestamp=reading.timestamp,
                temperature=reading.water_temp,
            )

        return {
            "prediction": predictor.predict(),
        }

    except MissingHistoryError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc

    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc


# --------------------------------------------------
# ISOLATED TEMPERATURE DECISION TEST
# --------------------------------------------------

@app.post("/api/test/evaluate-temperature")
def evaluate_test_temperature(
    request: TemperatureDecisionTestRequest,
):
    """Evaluate temperature rules without changing live state or history."""

    try:
        decision = evaluate_temperature(
            request.temperature,
            request.predicted_temperature,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc

    alert = generate_alert(decision)

    return {
        "decision": decision,
        "alert": alert,
    }


# --------------------------------------------------
# INTEGRATED AQUARIUM EVALUATION
# --------------------------------------------------

@app.post("/api/evaluate")
def evaluate_integrated_aquarium(
    request: IntegratedAquariumRequest,
):
    """Run temperature prediction and aquarium decision together."""

    global last_sensor_received_at

    try:
        temperature_predictor.add_reading(
            timestamp=request.timestamp,
            temperature=request.temperature,
        )

        last_sensor_received_at = datetime.now().astimezone()

        prediction = temperature_predictor.predict()

        predicted_temperature = prediction["predicted_temperature_c"]
        prediction_status = "success"

    except MissingHistoryError as exc:
        prediction = None
        predicted_temperature = None
        prediction_status = "waiting_for_history"
        prediction_message = str(exc)

    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc

    readings = {
        "ph": request.ph,
        "temperature": request.temperature,
        "dissolved_oxygen": request.dissolved_oxygen,
        "ammonia": request.ammonia,
        "water_level": request.water_level,
    }

    try:
        decision = evaluate_aquarium(
            readings,
            predicted_temperature=predicted_temperature,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc

    alert = generate_alert(decision)

    save_decision(decision)
    save_alert(alert)

    return {
        "prediction_status": prediction_status,
        "prediction": prediction,
        "prediction_message": (
            prediction_message
            if prediction_status == "waiting_for_history"
            else None
        ),
        "decision": decision,
        "alert": alert,
    }


# --------------------------------------------------
# FEEDING REMINDER
# --------------------------------------------------

@app.post("/api/feeding-reminder")
def feeding_reminder(request: FeedingReminderRequest):
    """Check whether an aquarium feeding reminder is due."""

    try:
        reminder = check_feeding_time(
            feeding_times=request.feeding_times,
            current_time=request.current_time,
        )

        return {
            "feeding_reminder": reminder,
        }

    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=422,
            detail=str(exc),
        ) from exc


# --------------------------------------------------
# AQUARIUM DECISION AND TELEGRAM NOTIFICATION
# --------------------------------------------------

@app.post("/api/decision")
def evaluate_decision(
    request: DecisionRequest,
    background_tasks: BackgroundTasks,
):
    """
    Evaluate aquarium readings, generate alerts, save results,
    and schedule Telegram notifications for critical conditions.
    """

    readings = {
        "ph": request.ph,
        "temperature": request.temperature,
        "dissolved_oxygen": request.dissolved_oxygen,
        "ammonia": request.ammonia,
        "water_level": request.water_level,
    }

    try:
        decision = evaluate_aquarium(
            readings,
            predicted_temperature=request.predicted_temperature,
            predicted_risk=request.predicted_risk,
        )

    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        ) from exc

    alert = generate_alert(decision)

    save_decision(decision)
    save_alert(alert)

    # Send Telegram notification only for high-risk or critical conditions.
    if (
        decision.get("risk_level") == "High"
        or decision.get("status") == "Critical"
        or alert.get("priority") == "CRITICAL"
    ):
        background_tasks.add_task(
            send_telegram_notification,
            decision,
            alert,
        )

    return {
        "decision": decision,
        "alert": alert,
    }


# --------------------------------------------------
# RUN SERVER
# --------------------------------------------------

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "backend.api.main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
    )
