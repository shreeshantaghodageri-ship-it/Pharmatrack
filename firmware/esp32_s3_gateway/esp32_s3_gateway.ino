/*
 * Pharma Treck — ESP32-S3 Central Gateway Firmware (JSON Output Edition)
 *
 * Preserves existing hardware & ESP-NOW architecture:
 *  - Receives SensorPacket from ESP32-C3 Super Mini over ESP-NOW on Wi-Fi Channel 1
 *  - Reads NEO-6M GPS on GPIO 18 (UART RX) at 9600 baud
 *  - Outputs one validated JSON object per line over USB Serial at 115200 baud
 *  - Uses JSON `null` for unavailable readings (never fabricates 0 or 0,0 GPS)
 *
 * Required Arduino Libraries:
 *  - TinyGPSPlus (by Mikal Hart)
 *  - Espressif ESP32 Board Package (v2.x or v3.x)
 */

#include <WiFi.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <TinyGPSPlus.h>

// ---------------- Configuration ----------------
#define DEVICE_ID           "PT-001"
#define WIFI_CHANNEL        1
#define GPS_RX_PIN          18
#define GPS_TX_PIN          -1
#define GPS_BAUD            9600
#define USB_SERIAL_BAUD     115200
#define C3_TIMEOUT_MS       6000
#define SERIAL_OUTPUT_MS    1000

// ---------------- Existing ESP-NOW SensorPacket ----------------
// Must remain byte-compatible with the ESP32-C3 transmitter struct.
typedef struct __attribute__((packed)) SensorPacket {
  uint32_t counter;
  float temperature;
  bool tempOK;
  float ax;
  float ay;
  float az;
  float gx;
  float gy;
  float gz;
  bool mpuOK;
  uint8_t hall;
} SensorPacket;

// ---------------- Globals ----------------
HardwareSerial gpsSerial(1);
TinyGPSPlus gps;

volatile bool newPacketFlag = false;
SensorPacket latestPacket;
unsigned long lastC3PacketMs = 0;
unsigned long lastSerialEmitMs = 0;

portMUX_TYPE packetMux = portMUX_INITIALIZER_UNLOCKED;

// Compatible with both ESP32 Arduino Core v3.x and v2.x callback signatures
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
void onEspNowRecv(const esp_now_recv_info_t *recv_info, const uint8_t *incomingData, int len) {
#else
void onEspNowRecv(const uint8_t *mac_addr, const uint8_t *incomingData, int len) {
#endif
  if (len != sizeof(SensorPacket)) {
    return;
  }
  portENTER_CRITICAL_ISR(&packetMux);
  memcpy((void *)&latestPacket, incomingData, sizeof(SensorPacket));
  lastC3PacketMs = millis();
  newPacketFlag = true;
  portEXIT_CRITICAL_ISR(&packetMux);
}

void printJsonNullableFloat(float val, bool valid, uint8_t decimals) {
  if (!valid || isnan(val) || isinf(val)) {
    Serial.print("null");
  } else {
    Serial.print(val, decimals);
  }
}

void setup() {
  Serial.begin(USB_SERIAL_BAUD);
  delay(300);

  // Initialize NEO-6M GPS UART on GPIO 18 at 9600 baud
  gpsSerial.begin(GPS_BAUD, SERIAL_8N1, GPS_RX_PIN, GPS_TX_PIN);

  // Initialize Wi-Fi in STA mode pinned to Channel 1 for ESP-NOW
  WiFi.mode(WIFI_STA);
  WiFi.disconnect();
  esp_wifi_set_promiscuous(true);
  esp_wifi_set_channel(WIFI_CHANNEL, WIFI_SECOND_CHAN_NONE);
  esp_wifi_set_promiscuous(false);

  if (esp_now_init() != ESP_OK) {
    Serial.println("{\"error\":\"esp_now_init_failed\"}");
    return;
  }
  esp_now_register_recv_cb(onEspNowRecv);
}

void loop() {
  // Continuously feed TinyGPSPlus from NEO-6M UART
  while (gpsSerial.available() > 0) {
    gps.encode(gpsSerial.read());
  }

  unsigned long now = millis();
  if (now - lastSerialEmitMs < SERIAL_OUTPUT_MS) {
    return;
  }
  lastSerialEmitMs = now;

  SensorPacket pkt;
  unsigned long pktAgeMs = 0;
  bool c3Connected = false;

  portENTER_CRITICAL(&packetMux);
  memcpy(&pkt, (const void *)&latestPacket, sizeof(SensorPacket));
  if (lastC3PacketMs > 0) {
    pktAgeMs = now - lastC3PacketMs;
    c3Connected = (pktAgeMs <= C3_TIMEOUT_MS);
  }
  portEXIT_CRITICAL(&packetMux);

  // Evaluate GPS validity and reject (0, 0) placeholder coordinates
  bool gpsCoordValid = gps.location.isValid() &&
                       !(fabs(gps.location.lat()) < 0.0001 && fabs(gps.location.lng()) < 0.0001) &&
                       gps.location.age() < 10000;

  bool tempValid = c3Connected && pkt.tempOK && pkt.temperature > -55.0f && pkt.temperature < 125.0f;
  bool mpuValid  = c3Connected && pkt.mpuOK;
  bool hallValid = c3Connected && (pkt.hall == 0 || pkt.hall == 1);

  // Emit single-line newline-delimited JSON packet
  Serial.print("{");
  Serial.print("\"device_id\":\""); Serial.print(DEVICE_ID); Serial.print("\",");

  Serial.print("\"counter\":");
  if (c3Connected) Serial.print(pkt.counter); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"temperature\":"); printJsonNullableFloat(pkt.temperature, tempValid, 2); Serial.print(",");
  Serial.print("\"tempOK\":"); Serial.print(tempValid ? "true" : "false"); Serial.print(",");

  Serial.print("\"ax\":"); printJsonNullableFloat(pkt.ax, mpuValid, 3); Serial.print(",");
  Serial.print("\"ay\":"); printJsonNullableFloat(pkt.ay, mpuValid, 3); Serial.print(",");
  Serial.print("\"az\":"); printJsonNullableFloat(pkt.az, mpuValid, 3); Serial.print(",");
  Serial.print("\"gx\":"); printJsonNullableFloat(pkt.gx, mpuValid, 2); Serial.print(",");
  Serial.print("\"gy\":"); printJsonNullableFloat(pkt.gy, mpuValid, 2); Serial.print(",");
  Serial.print("\"gz\":"); printJsonNullableFloat(pkt.gz, mpuValid, 2); Serial.print(",");
  Serial.print("\"mpuOK\":"); Serial.print(mpuValid ? "true" : "false"); Serial.print(",");

  Serial.print("\"hall\":");
  if (hallValid) Serial.print(pkt.hall); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"c3_connected\":"); Serial.print(c3Connected ? "true" : "false"); Serial.print(",");

  Serial.print("\"latitude\":");
  if (gpsCoordValid) Serial.print(gps.location.lat(), 6); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"longitude\":");
  if (gpsCoordValid) Serial.print(gps.location.lng(), 6); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"gps_valid\":"); Serial.print(gpsCoordValid ? "true" : "false"); Serial.print(",");

  Serial.print("\"satellites\":");
  if (gps.satellites.isValid()) Serial.print(gps.satellites.value()); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"altitude\":");
  if (gpsCoordValid && gps.altitude.isValid()) Serial.print(gps.altitude.meters(), 1); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"speed\":");
  if (gpsCoordValid && gps.speed.isValid()) Serial.print(gps.speed.kmph(), 1); else Serial.print("null");
  Serial.print(",");

  Serial.print("\"gps_age_ms\":");
  if (gps.location.isUpdated() || gps.location.isValid()) Serial.print(gps.location.age()); else Serial.print("null");

  Serial.println("}");
}

