# MARHAV IA — ESP32 : installation depuis Android

## A. Obtenir le programme compilé (gratuit, avec GitHub)
1. Envoyez tous les fichiers sur le dépôt, y compris `.github/workflows/firmware.yml` (sur Android : Add file > Create new file, tapez ce chemin et collez le contenu).
2. Onglet **Actions** > « Firmware ESP32 » > Run workflow.
3. Quand la coche est verte, téléchargez l'artefact `marhav-esp32` et décompressez-le.

## B. Mettre le programme dans l'ESP32
Matériel : câble USB **de données** + adaptateur OTG. Dans une application Android de flash ESP32 (ex. « ESP32_Flash »), choisissez `esp32_marhav.ino.merged.bin`, adresse **0x0**. Si la connexion échoue, maintenez le bouton BOOT. La compatibilité dépend du téléphone ; sinon, flashez une seule fois sur un ordinateur (école, cybercafé).
Sur ordinateur avec Arduino IDE : carte « ESP32 Dev Module », bibliothèque PubSubClient, Partition Scheme « Huge APP », Téléverser.
Cette version suppose un ESP32 classique (pas S2, S3 ou C3).

## C. Connecter (Chrome Android, site en https)
1. Onglet Connexion > PIN `1234` > Connecter en Bluetooth > changez le PIN.
2. Envoyez le nom et le mot de passe du Wi-Fi (2,4 GHz).
3. « Activer Internet » (Bluetooth encore connecté) : vous commandez alors de partout. Sur un autre téléphone, saisissez le même code et le même PIN.
4. Sans Internet : Bluetooth, ou réseau `MARHAV-Maison` puis http://192.168.4.1.

## D. Câblage
| Élément | Broche |
|---|---|
| LED 1, 2, 3 (+ résistance 220–330 Ω chacune, patte courte au GND) | GPIO 25, 26, 27 |
| Buzzer actif 3,3 V (petit courant) | GPIO 32 |
| Module relais (ventilateur) | GPIO 33 |
| Plus tard : mouvement / son / gaz | GPIO 14 / 13 / 34 |

Après branchement d'un capteur, changez son `-1` dans le programme. Un capteur de gaz MQ alimenté en 5 V exige un pont diviseur : jamais plus de 3,3 V sur une broche. Température : pas encore prise en charge.
Nouvel appareil : ajoutez une ligne dans `outs[]`, recompilez, puis ajoutez le même identifiant sur le site.

## E. Sécurité
- Jamais de secteur (220 V) sans un adulte compétent. Jamais de moteur directement sur une broche.
- Le serveur Internet public n'est pas privé : le code et le PIN peuvent être lus par un tiers. LED de démonstration seulement.
- Changez le mot de passe `marhav2026` dans le programme.
- L'alarme gaz et la surveillance du bébé par un adulte ne doivent jamais dépendre d'Internet ou de l'IA.
