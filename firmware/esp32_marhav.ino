#include <WiFi.h>
#include <WebServer.h>

// MARHAV IA — ESP32 DevKit : trois LED basse tension.
// LED 1 -> GPIO 25, LED 2 -> GPIO 26, LED 3 -> GPIO 27.
// Chaque LED doit avoir sa propre résistance 220 à 330 ohms.
const char* WIFI_SSID = "VOTRE_WIFI";
const char* WIFI_PASSWORD = "VOTRE_MOT_DE_PASSE";
const uint8_t LED_PINS[3] = {25, 26, 27};
bool ledState[3] = {false, false, false};
WebServer server(80);

void cors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
}
void optionsRoute() { cors(); server.send(204); }

void statusRoute() {
  String json = "{\"connected\":true,\"leds\":[";
  for (int i = 0; i < 3; i++) {
    if (i) json += ",";
    json += ledState[i] ? "true" : "false";
  }
  json += "],\"movement\":\"Non connecté\",\"gas\":\"Non connecté\",\"smoke\":\"Non connecté\",\"temperature\":\"Non connecté\"}";
  cors(); server.send(200, "application/json", json);
}

void commandRoute() {
  const String body = server.arg("plain");
  const bool allOn = body.indexOf("light_on") >= 0;
  const bool allOff = body.indexOf("light_off") >= 0;
  int index = -1;
  bool turnOn = false;
  if (allOn || allOff) {
    turnOn = allOn;
  } else if (body.indexOf("led1_on") >= 0) { index = 0; turnOn = true;
  } else if (body.indexOf("led1_off") >= 0) { index = 0;
  } else if (body.indexOf("led2_on") >= 0) { index = 1; turnOn = true;
  } else if (body.indexOf("led2_off") >= 0) { index = 1;
  } else if (body.indexOf("led3_on") >= 0) { index = 2; turnOn = true;
  } else if (body.indexOf("led3_off") >= 0) { index = 2;
  } else { cors(); server.send(400, "application/json", "{\"ok\":false,\"error\":\"Commande inconnue\"}"); return; }

  if (index < 0) {
    for (int i = 0; i < 3; i++) { ledState[i] = turnOn; digitalWrite(LED_PINS[i], turnOn ? HIGH : LOW); }
  } else { ledState[index] = turnOn; digitalWrite(LED_PINS[index], turnOn ? HIGH : LOW); }
  cors(); server.send(200, "application/json", "{\"ok\":true}");
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < 3; i++) { pinMode(LED_PINS[i], OUTPUT); digitalWrite(LED_PINS[i], LOW); }
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("Connexion au Wi-Fi");
  while (WiFi.status() != WL_CONNECTED) { delay(500); Serial.print("."); }
  Serial.println();
  Serial.print("Adresse IP MARHAV : http://");
  Serial.println(WiFi.localIP());
  server.on("/api/status", HTTP_GET, statusRoute);
  server.on("/api/status", HTTP_OPTIONS, optionsRoute);
  server.on("/api/command", HTTP_OPTIONS, optionsRoute);
  server.on("/api/command", HTTP_POST, commandRoute);
  server.begin();
  Serial.println("Contrôleur MARHAV prêt.");
}
void loop() { server.handleClient(); }

// Ce firmware ne pilote que des LED basse tension.
// Ne reliez jamais une charge secteur directement aux broches ESP32.