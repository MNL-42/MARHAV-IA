# MARHAV IA — Guide de connexion ESP32 et Arduino

## Premier montage : trois LED réelles

Matériel : une carte ESP32 DevKit, trois LED, trois résistances de 220 à 330 Ω, des fils Dupont et une plaque d’essai.

### Câblage
- LED 1 : GPIO 25 → résistance → anode (patte longue).
- LED 2 : GPIO 26 → résistance → anode (patte longue).
- LED 3 : GPIO 27 → résistance → anode (patte longue).
- Reliez les trois cathodes (pattes courtes) au GND de l’ESP32.
- Chaque LED doit avoir sa propre résistance.

### Installer le programme
1. Ouvrez `firmware/esp32_marhav.ino` dans Arduino IDE sur un ordinateur. Depuis Android uniquement, l’envoi du programme dépend de la compatibilité de votre téléphone, du câble OTG, du pilote USB-série et de l’application de téléversement ESP32 utilisée. Si l’application ne reconnaît pas la carte, faites le téléversement une fois sur un ordinateur de l’école ou d’un atelier.
2. Sélectionnez votre carte ESP32 DevKit et le port USB correspondant.
3. Remplacez `VOTRE_WIFI` et `VOTRE_MOT_DE_PASSE` par les identifiants du réseau Wi-Fi de la maison.
4. Téléversez le programme.
5. Ouvrez le moniteur série à 115200 bauds et notez l’adresse IP affichée.
6. Connectez le téléphone au même réseau Wi-Fi.
7. Dans MARHAV IA → Paramètres → Appareils connectés, saisissez l’adresse, par exemple `http://192.168.1.50`, puis enregistrez.
8. Revenez à Maison et testez les commandes Allumer et Éteindre.

## Commandes prises en charge
- `POST /api/command` avec `{"command":"light_on"}` : allume les trois LED.
- `POST /api/command` avec `{"command":"light_off"}` : éteint les trois LED.
- Les commandes `led1_on`, `led1_off`, `led2_on`, `led2_off`, `led3_on`, `led3_off` sont aussi prévues pour une commande individuelle.
- `GET /api/status` renvoie l’état des LED. Les capteurs non branchés sont explicitement indiqués comme non connectés.

## Et si vous utilisez un Arduino Uno ?
L’Uno n’a pas de Wi-Fi intégré. Pour ce projet, le montage le plus simple est de laisser l’ESP32 gérer le Wi-Fi et les LED. Un Uno peut être ajouté plus tard comme carte secondaire pour lire des capteurs, via une liaison série adaptée. Attention : les entrées ESP32 ne tolèrent pas le signal logique 5 V de l’Uno. Il faut un convertisseur de niveau logique et une masse commune. Ne reliez jamais directement une sortie 5 V de l’Uno à une broche ESP32.

## Limite navigateur à connaître
La page GitHub Pages est en HTTPS tandis que le serveur de base de l’ESP32 utilise HTTP sur le réseau local. Selon la version du navigateur Android, les règles de sécurité réseau local peuvent bloquer cette communication ou demander une autorisation. Si Chrome la bloque, il faudra ajouter une passerelle locale HTTPS ou transformer le projet en application Android native avec accès réseau local. Le firmware seul ne peut pas supprimer cette restriction du navigateur.

## Sécurité
- Ce guide concerne uniquement des LED basse tension.
- Ne branchez jamais le secteur, un ventilateur ou un moteur directement sur une broche ESP32 ou Arduino.
- Un relais, son alimentation et tout circuit secteur doivent être choisis et vérifiés par un adulte compétent ou un enseignant.
- Les détecteurs de gaz et de fumée doivent déclencher une alarme locale autonome, même sans Wi-Fi, Internet ou IA.
- La fonction berceau ne remplace jamais la surveillance d’un adulte.