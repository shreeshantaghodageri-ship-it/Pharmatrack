"""Optional Isolation Forest anomaly scorer for Pharma Treck.

Reads JSON from stdin:
{
  "features": [[temp, accel_mag, gyro_mag, speed], ...],
  "current": [temp, accel_mag, gyro_mag, speed]
}
Outputs JSON:
{
  "engine": "sklearn_isolation_forest" | "statistical_fallback",
  "anomaly_score": 0.0..1.0,
  "is_outlier": bool
}
"""
import json
import math
import sys


def main() -> None:
    try:
        payload = json.loads(sys.stdin.read() or "{}")
        history = payload.get("features") or []
        current = payload.get("current")
        if not current or len(history) < 12:
            print(json.dumps({"engine": "insufficient_samples", "anomaly_score": 0.0, "is_outlier": False}))
            return

        try:
            from sklearn.ensemble import IsolationForest  # type: ignore
            import numpy as np  # type: ignore

            X = np.array(history, dtype=float)
            model = IsolationForest(contamination=0.08, random_state=42, n_estimators=60)
            model.fit(X)
            cur_arr = np.array([current], dtype=float)
            pred = int(model.predict(cur_arr)[0])  # -1 = outlier, 1 = inlier
            raw_score = float(model.decision_function(cur_arr)[0])
            # Convert decision_function (around [-0.3, 0.3]) to [0, 1] risk score
            normalized = max(0.0, min(1.0, 0.5 - raw_score * 1.6))
            print(
                json.dumps(
                    {
                        "engine": "sklearn_isolation_forest",
                        "anomaly_score": round(normalized, 4),
                        "is_outlier": pred == -1,
                    }
                )
            )
            return
        except ImportError:
            # Statistical robust z-score fallback when scikit-learn is not installed
            z_scores = []
            for idx, val in enumerate(current):
                col = [row[idx] for row in history if len(row) > idx and row[idx] is not None]
                if len(col) < 5 or val is None:
                    continue
                mean = sum(col) / len(col)
                var = sum((x - mean) ** 2 for x in col) / len(col)
                std = math.sqrt(var) if var > 1e-6 else 0.01
                z_scores.append(abs(val - mean) / std)
            max_z = max(z_scores) if z_scores else 0.0
            score = max(0.0, min(1.0, max_z / 5.0))
            print(
                json.dumps(
                    {
                        "engine": "statistical_fallback",
                        "anomaly_score": round(score, 4),
                        "is_outlier": max_z >= 3.2,
                    }
                )
            )
    except Exception as exc:
        print(json.dumps({"engine": "error", "error": str(exc), "anomaly_score": 0.0, "is_outlier": False}))


if __name__ == "__main__":
    main()

