// MARHAV IA - ESP32 DevKit : Bluetooth + Wi-Fi + Internet (MQTT)
// Bibliotheque a installer : PubSubClient (Nick O'Leary)
// Arduino IDE > Outils > Partition Scheme : "Huge APP (3MB No OTA)"
// Rien a modifier : Wi-Fi, PIN et code maison se reglent depuis le site, en Bluetooth.
#include <WiFi.h>
#include <WebServer.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLE2902.h>

#define SVC_UUID "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
#define CMD_UUID "6e400002-b5a3-f393-e0a9-e50e24dcca9e"
#define STA_UUID "6e400003-b5a3-f393-e0a9-e50e24dcca9e"

// ---- SORTIES : ajoutez une ligne pour chaque nouvel appareil ----
struct Output { const char* name; uint8_t pin; bool activeLow; bool on; };
Output outs[] = {
  {"led1", 25, false, false},
  {"led2", 26, false, false},
  {"led3", 27, false, false},
  {"fan",  33, false, false},   // module relais (mettre true s'il s'active a l'envers)
};
const int NOUT = sizeof(outs) / sizeof(outs[0]);
const int BUZZER = 32;

// ---- CAPTEURS : -1 = pas branche. Mettez le numero apres branchement ----
const int PIN_PIR   = -1;   // mouvement, ex. 14
const int PIN_SOUND = -1;   // son (sortie D0), ex. 13
const int PIN_GAS   = -1;   // gaz/fumee (A0 via diviseur, 3,3 V max), ex. 34
const int GAS_LIMIT = 1800; // seuil a regler apres essais

Preferences prefs;
WebServer server(80);
WiFiClientSecure tls;
PubSubClient mqtt(tls);
BLECharacteristic* staChar;
String pin, ssid, pass, code, host, user, mpass;
String pending; volatile bool hasPending = false;
bool alarmOn = false, bleClient = false, restartAdv = false;
unsigned long tWifi = 0, tMqtt = 0, tSense = 0;

String field(const String& s, int n) {           // n-ieme champ separe par |
  int start = 0;
  for (int i = 0; i < n; i++) { start = s.indexOf('|', start); if (start < 0) return ""; start++; }
  int end = s.indexOf('|', start);
  return end < 0 ? s.substring(start) : s.substring(start, end);
}

String statusJson(bool ok = true) {
  String j = String("{\"ok\":") + (ok ? "true" : "false") + ",\"out\":{";
  for (int i = 0; i < NOUT; i++) j += String(i ? "," : "") + "\"" + outs[i].name + "\":" + (outs[i].on ? "1" : "0");
  j += "},\"wifi\":" + String(WiFi.status() == WL_CONNECTED ? 1 : 0);
  j += ",\"ip\":\"" + (WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString() : String("")) + "\"";
  j += ",\"net\":" + String(mqtt.connected() ? 1 : 0);
  if (PIN_PIR >= 0)   j += ",\"movement\":\"" + String(digitalRead(PIN_PIR) ? "Détecté" : "Calme") + "\"";
  if (PIN_SOUND >= 0) j += ",\"sound\":\"" + String(digitalRead(PIN_SOUND) ? "Bruit" : "Calme") + "\"";
  if (PIN_GAS >= 0)   j += ",\"gas\":" + String(analogRead(PIN_GAS));
  j += ",\"alarm\":" + String(alarmOn ? 1 : 0) + "}";
  return j;
}

void publish() {
  String j = statusJson();
  if (staChar) { staChar->setValue(j.c_str()); if (bleClient) { staChar->notify(); staChar->setValue(j.c_str()); } }
  if (mqtt.connected()) mqtt.publish(("marhav/" + code + "/status").c_str(), j.c_str(), false);
}

void setOut(int i, bool on) { outs[i].on = on; digitalWrite(outs[i].pin, (on != outs[i].activeLow) ? HIGH : LOW); }

// Message recu : "PIN;commande"
bool execute(const String& msg) {
  int sep = msg.indexOf(';');
  if (sep < 0 || msg.substring(0, sep) != pin) return false;
  String c = msg.substring(sep + 1);
  if (c == "status") return true;
  if (c == "light_on" || c == "light_off") { for (int i = 0; i < NOUT; i++) if (String(outs[i].name).startsWith("led")) setOut(i, c == "light_on"); return true; }
  for (int i = 0; i < NOUT; i++) {
    if (c == String(outs[i].name) + "_on")  { setOut(i, true);  return true; }
    if (c == String(outs[i].name) + "_off") { setOut(i, false); return true; }
  }
  if (c.startsWith("wifi|")) {
    ssid = field(c, 1); pass = field(c, 2);
    prefs.putString("ssid", ssid); prefs.putString("pass", pass);
    WiFi.disconnect(); WiFi.begin(ssid.c_str(), pass.c_str()); tWifi = millis(); return true;
  }
  if (c.startsWith("cloud|")) {                    // cloud|code|hote|utilisateur|motdepasse
    code = field(c, 1); host = field(c, 2); user = field(c, 3); mpass = field(c, 4);
    prefs.putString("code", code); prefs.putString("host", host); prefs.putString("user", user); prefs.putString("mpass", mpass);
    mqtt.disconnect(); tMqtt = 0; return true;
  }
  if (c.startsWith("pin|")) { String n = field(c, 1); if (n.length() < 4) return false; pin = n; prefs.putString("pin", pin); return true; }
  return false;
}

class CmdCB : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* ch) override { if (!hasPending) { pending = String(ch->getValue().c_str()); hasPending = true; } }
};
class SrvCB : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { bleClient = true; }
  void onDisconnect(BLEServer*) override { bleClient = false; restartAdv = true; }
};

const char PAGE[] PROGMEM = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><title>MARHAV local</title>
<style>body{font:16px system-ui;background:linear-gradient(160deg,#07172b,#1d5481);color:#fff;margin:0;padding:20px;min-height:100vh}div{background:#ffffff18;border:1px solid #fff4;border-radius:18px;padding:14px;margin:10px 0}button,input{font:inherit;border-radius:12px;border:0;padding:11px 16px;margin:4px}button{background:#f4b72d}</style>
<h2>MARHAV IA - mode local</h2><input id=p type=password placeholder=PIN><div id=b></div><pre id=s></pre>
<script>for(const [n,l] of [['light','Lumieres'],['led1','LED 1'],['led2','LED 2'],['led3','LED 3'],['fan','Ventilateur']])b.innerHTML+=`<p>${l} <button onclick="c('${n}_on')">ON</button><button onclick="c('${n}_off')">OFF</button>`
async function c(x){const r=await fetch('/api/command',{method:'POST',body:p.value+';'+x});s.textContent=r.ok?await r.text():'PIN incorrect'}</script>)HTML";

void cors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
  server.sendHeader("Access-Control-Allow-Private-Network", "true");
}

void setup() {
  Serial.begin(115200);
  for (int i = 0; i < NOUT; i++) { pinMode(outs[i].pin, OUTPUT); setOut(i, false); }
  pinMode(BUZZER, OUTPUT);
  if (PIN_PIR >= 0) pinMode(PIN_PIR, INPUT);
  if (PIN_SOUND >= 0) pinMode(PIN_SOUND, INPUT);
  prefs.begin("marhav");
  pin = prefs.getString("pin", "1234");
  ssid = prefs.getString("ssid", ""); pass = prefs.getString("pass", "");
  code = prefs.getString("code", ""); host = prefs.getString("host", "broker.hivemq.com");
  user = prefs.getString("user", ""); mpass = prefs.getString("mpass", "");

  WiFi.mode(WIFI_AP_STA);
  WiFi.softAP("MARHAV-Maison", "marhav2026");       // secours : http://192.168.4.1
  if (ssid.length()) WiFi.begin(ssid.c_str(), pass.c_str());

  server.on("/", HTTP_GET, [] { server.send_P(200, "text/html", PAGE); });
  server.on("/api/command", HTTP_OPTIONS, [] { cors(); server.send(204); });
  server.on("/api/command", HTTP_POST, [] {
    bool ok = execute(server.arg("plain")); cors();
    server.send(ok ? 200 : 403, "application/json", statusJson(ok)); if (ok) publish();
  });
  server.on("/api/status", HTTP_GET, [] { cors(); server.send(200, "application/json", statusJson()); });
  server.begin();

  BLEDevice::init("MARHAV-ESP32");
  BLEDevice::setMTU(517);
  BLEServer* s = BLEDevice::createServer(); s->setCallbacks(new SrvCB());
  BLEService* svc = s->createService(SVC_UUID);
  BLECharacteristic* cmd = svc->createCharacteristic(CMD_UUID, BLECharacteristic::PROPERTY_WRITE);
  cmd->setCallbacks(new CmdCB());
  staChar = svc->createCharacteristic(STA_UUID, BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  staChar->addDescriptor(new BLE2902());
  staChar->setValue(statusJson().c_str());
  svc->start();
  BLEDevice::getAdvertising()->addServiceUUID(SVC_UUID);
  BLEDevice::getAdvertising()->setScanResponse(true);
  BLEDevice::startAdvertising();

  tls.setInsecure();   // chiffre la liaison, sans verifier le certificat (maquette)
  mqtt.setBufferSize(768);
  mqtt.setCallback([](char*, byte* d, unsigned int n) {
    String m; for (unsigned int i = 0; i < n; i++) m += (char)d[i];
    if (execute(m)) publish();
  });
  Serial.println("MARHAV pret. Bluetooth : MARHAV-ESP32 | PIN par defaut : 1234");
}

void loop() {
  server.handleClient();
  if (hasPending) {
    bool ok = execute(pending); hasPending = false;
    if (ok) publish(); else staChar->setValue(statusJson(false).c_str());
  }
  if (restartAdv) { restartAdv = false; delay(100); BLEDevice::startAdvertising(); }
  unsigned long now = millis();
  if (WiFi.status() != WL_CONNECTED) {
    if (ssid.length() && now - tWifi > 20000) { tWifi = now; WiFi.disconnect(); WiFi.begin(ssid.c_str(), pass.c_str()); }
  } else if (code.length()) {
    if (!mqtt.connected() && (tMqtt == 0 || now - tMqtt > 10000)) {
      tMqtt = now; mqtt.setServer(host.c_str(), 8883);
      String id = "marhav-" + String((uint32_t)ESP.getEfuseMac(), HEX);
      bool ok = user.length() ? mqtt.connect(id.c_str(), user.c_str(), mpass.c_str()) : mqtt.connect(id.c_str());
      if (ok) { mqtt.subscribe(("marhav/" + code + "/cmd").c_str()); publish(); Serial.println(WiFi.localIP()); }
    }
    mqtt.loop();
  }
  if (now - tSense > 3000) {
    tSense = now;
    alarmOn = PIN_GAS >= 0 && analogRead(PIN_GAS) > GAS_LIMIT;  // alarme locale, meme sans reseau
    digitalWrite(BUZZER, alarmOn);
    publish();
  }
}
