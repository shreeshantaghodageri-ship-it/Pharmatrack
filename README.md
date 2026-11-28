# Pharma Treck — Intelligent Pharmaceutical Logistics and Security

Pharma Treck is a full-stack industrial IoT cold-chain monitoring, GPS tracking, and shipment security platform built for pharmaceutical manufacturers, cold-chain logistics providers, and retail pharmacies.

---

## 1. Hardware Architecture (Preserved)

- **ESP32-C3 Super Mini (Sensor Transmitter)**
  - DS18B20 temperature sensor on `GPIO 4`
  - Hall effect lid/door sensor on `GPIO 3`
  - MPU6500 6-axis accelerometer + gyroscope (`SDA -> GPIO 6`, `SCL -> GPIO 7`)
  - Transmits `SensorPacket` structs over **ESP-NOW on Wi-Fi Channel 1**
- **ESP32-S3 (Central Gateway)**
  - Receives `SensorPacket` payloads from ESP32-C3 via ESP-NOW
  - NEO-6M GPS UART on `GPIO 18` at `9600` baud
  - Streams combined telemetry over USB Serial at `115200` baud (newline-delimited JSON recommended; legacy human-readable serial also supported)

Updated gateway firmware is located at:
`firmware/esp32_s3_gateway/esp32_s3_gateway.ino`

---

## 2. Technology Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Lucide React, Recharts, Leaflet + OpenStreetMap
- **Backend:** Node.js, Express, Socket.IO, Node SerialPort, built-in SQLite (`node:sqlite`), Zod
- **Notifications:** Twilio SMS (or configurable HTTP SMS webhook) + optional SMTP Email
- **Anomaly Detection:** Hybrid TypeScript statistical + rule engine (debounce, hysteresis, cooldown, multi-indicator theft correlation) with optional Python Isolation Forest scorer (`backend/src/anomaly/isolation_forest.py`)

---

## 3. Prerequisites & Installation

- **Node.js 22.5+ / 24+ / 26 LTS** (uses built-in `node:sqlite` and `--experimental-strip-types`)
- **Python 3.10+** (optional, only required if enabling `ENABLE_PYTHON_ISOLATION_FOREST=true`)

Install all dependencies from the project root:

```bash
npm install
npm run install:all
```

---

## 4. Environment & SMS Credentials Setup

1. Copy `.env.example` to `.env` in the repository root (`c:\3rd sem\ec\pharma\.env`):
   ```bash
   copy .env.example .env
   ```
2. Update operator authentication defaults:
   - `JWT_SECRET` — long random string
   - `ADMIN_EMAIL` / `ADMIN_PASSWORD` — console sign-in credentials
3. Configure server-side Twilio SMS & SMTP Email credentials (never stored in frontend code):
   ```env
   SMS_PROVIDER=twilio
   TWILIO_ACCOUNT_SID=ACxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
   TWILIO_AUTH_TOKEN=your_twilio_auth_token
   TWILIO_FROM_NUMBER=+1XXXXXXXXXX

   EMAIL_PROVIDER=smtp
   SMTP_HOST=smtp.example.com
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=alerts@example.com
   SMTP_PASS=your_smtp_app_password
   SMTP_FROM=alerts@pharmatreck.local

   # Automatic Notification Policies
   AUTO_NOTIFICATIONS_ENABLED=true
   SMS_NOTIFICATIONS_ENABLED=true
   EMAIL_NOTIFICATIONS_ENABLED=true
   HARDWARE_DEBUG_DISABLE_NOTIFICATIONS=false
   ```
   To enable real automatic notifications in production:
   1. Set `SMS_PROVIDER=twilio` (and/or `EMAIL_PROVIDER=smtp`) with valid credentials in [.env](file:///c:/3rd%20sem/ec/pharma/.env).
   2. Set `HARDWARE_DEBUG_DISABLE_NOTIFICATIONS=false` and `AUTO_NOTIFICATIONS_ENABLED=true` (or toggle **Global Automatic Notifications** ON and **Hardware Debugging Mode** OFF in **Settings**).
   3. Ensure stakeholder contacts have valid E.164 phone numbers (`+91...`), **Recipient Consent Obtained** checked, and are not placeholder contacts.
   4. Keep `SMS_PROVIDER=disabled` / `HARDWARE_DEBUG_DISABLE_NOTIFICATIONS=true` during offline testing. Real external SMS/Email delivery is **always suppressed** when Simulation Mode is active.

4. Role-Based Portal Accounts (configured in `.env` or Admin **Settings → User Accounts**):
   - **Administrator**: `ADMIN_EMAIL` / `ADMIN_PASSWORD`
   - **Manufacturer**: `MANUFACTURER_EMAIL` (`mfg@pharmatreck.local`) / `MANUFACTURER_PASSWORD` (`PharmaMfg@2026`)
   - **Retailer**: `RETAILER_EMAIL` (`retailer@pharmatreck.local`) / `RETAILER_PASSWORD` (`PharmaRet@2026`)

---

## 5. Running the Complete System

### Development Mode (Frontend + Backend with hot reload)
```bash
npm run dev
```
- Frontend UI: `http://localhost:5173`
- Backend API & WebSocket: `http://localhost:4000`

### Production Build & Start
```bash
npm run build
npm start
```
In production, the Express server serves the compiled React app from `frontend/dist` at `http://localhost:4000`.

### Automated Tests
```bash
npm test
```
Tests cover:
- Sensor packet parsing (JSON + legacy human-readable format, `(0,0)` GPS filtering, `null` preservation, Hall sensor polarity)
- Hybrid anomaly detection (debounce, hysteresis, authorized opening suppression, multi-indicator suspected theft rule)
- Notification cooldown, duplicate suppression, demo-mode SMS suppression, and IST + Google Maps emergency SMS formatting

---

## 6. Connecting ESP32-S3 on Windows

1. Flash `firmware/esp32_s3_gateway/esp32_s3_gateway.ino` to your ESP32-S3 board using Arduino IDE (`TinyGPSPlus` library installed, USB CDC On Boot enabled if using native USB).
2. Connect the ESP32-S3 to your Windows PC via USB data cable.
3. Open **Device Manager → Ports (COM & LPT)** and note the assigned port (e.g., `COM3` or `COM6`, Silicon Labs CP210x / USB JTAG/serial).
4. Close Arduino IDE Serial Monitor (only one application can hold the COM port at a time).
5. In Pharma Treck, navigate to **Device Connection**, click **Refresh COM Ports**, select the port at **115200 baud**, and click **Connect to ESP32-S3**.
6. Incoming packets appear immediately in the **Incoming Raw Serial Stream** and drive live dashboard cards, graphs, GPS tracking, and anomaly detection.

---

## 7. Demonstration Mode

Click **Launch Demo Simulation** on the Dashboard or open **Security Monitoring** to trigger realistic real-time scenarios without physical hardware:
- Normal Transport
- Temperature Excursion
- Container Opening
- Sudden Impact
- Excessive Vibration
- GPS Signal Loss
- Sensor Disconnection
- Suspected Theft

Simulation telemetry is stored separately from hardware records (`source_mode='simulation'`) and never triggers real external SMS messages.

