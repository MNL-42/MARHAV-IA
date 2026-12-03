'use strict';
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const pages = ['accueil','maison','berceau','securite','assistant','famille','connexion','rappels','parametres'];
  const get = k => { try { return localStorage.getItem('marhav_' + k) || ''; } catch { return ''; } };
  const set = (k, v) => { try { localStorage.setItem('marhav_' + k, v); } catch {} };
  const json = (k, d) => { try { return JSON.parse(get(k)) || d; } catch { return d; } };
  const SVC = '6e400001-b5a3-f393-e0a9-e50e24dcca9e', CMD = '6e400002-b5a3-f393-e0a9-e50e24dcca9e', STA = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
  let ble = null, cloud = null, httpOk = false, state = null, lastSeen = 0, history_ = [], installPrompt = null;
  let voiceMode = false, recognition = null, listening = false, speaking = false;

  function toast(t) { const n = $('#toast'); n.textContent = t; n.classList.add('show'); clearTimeout(n.timer); n.timer = setTimeout(() => n.classList.remove('show'), 3200); }
  function showPage(p) {
    if (!pages.includes(p)) p = 'accueil';
    $$('.page').forEach(x => x.classList.toggle('active-page', x.id === 'page-' + p));
    $$('[data-page]').forEach(x => x.classList.toggle('active', x.dataset.page === p));
    $('#sidebar').classList.remove('open'); window.scrollTo(0, 0); reveal();
  }

  /* ---------- Liaisons avec l'ESP32 ---------- */
  const pin = () => get('pin') || '1234';
  async function bleConnect() {
    if (!navigator.bluetooth) return toast('Bluetooth web indisponible : utilisez Chrome sur Android.');
    try {
      const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SVC] }] });
      const server = await device.gatt.connect(), svc = await server.getPrimaryService(SVC);
      ble = { device, cmd: await svc.getCharacteristic(CMD), sta: await svc.getCharacteristic(STA) };
      device.addEventListener('gattserverdisconnected', () => { ble = null; refreshLink(); toast('Bluetooth déconnecté.'); });
      await send_('status'); toast('ESP32 connecté en Bluetooth.');
    } catch (e) { ble = null; if (e.name !== 'NotFoundError') toast('Connexion Bluetooth impossible.'); }
    refreshLink();
  }
  async function bleRead() { const v = await ble.sta.readValue(); apply(JSON.parse(new TextDecoder().decode(v))); }

  let mqttLib;
  const loadMqtt = () => mqttLib ||= new Promise((ok, ko) => { const s = document.createElement('script'); s.src = 'https://unpkg.com/mqtt@5.10.1/dist/mqtt.min.js'; s.onload = ok; s.onerror = () => { mqttLib = null; s.remove(); ko(); }; document.head.append(s); });
  async function cloudConnect() {
    const code = get('code'); cloud?.end(true); cloud = null;
    if (!code) return refreshLink();
    try { await loadMqtt(); } catch {}
    cloud?.end(true);
    if (!window.mqtt) return toast('Module Internet non chargé : vérifiez la connexion.');
    const host = get('host') || 'broker.hivemq.com';
    cloud = window.mqtt.connect('wss://' + host + ':8884/mqtt', { username: get('muser') || undefined, password: get('mpass') || undefined, reconnectPeriod: 5000 });
    cloud.on('connect', () => { cloud.subscribe('marhav/' + code + '/status'); cloud.publish('marhav/' + code + '/cmd', pin() + ';status'); refreshLink(); });
    cloud.on('message', (_, m) => { try { apply(JSON.parse(m.toString())); } catch {} });
    cloud.on('close', refreshLink); cloud.on('error', () => toast('Serveur Internet refusé : vérifiez les identifiants.'));
  }

  async function http(path, body) {
    const url = get('device_url'); if (!url) throw Error('aucune adresse');
    const r = await fetch(url + path, { method: body ? 'POST' : 'GET', body, cache: 'no-store', targetAddressSpace: 'local', signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw Error(r.status === 403 ? 'PIN incorrect' : 'erreur'); const d = await r.json(); apply(d); return d;
  }

  // Envoie "PIN;commande" par la meilleure liaison disponible
  let queue = Promise.resolve();
  function send_(command) {
    const job = queue.then(async () => {
      const msg = pin() + ';' + command;
      if (ble) {
        await ble.cmd.writeValueWithResponse(new TextEncoder().encode(msg));
        await new Promise(r => setTimeout(r, 350)); await bleRead();
        if (state && state.ok === false) throw Error('PIN incorrect ou commande inconnue');
        return 'Bluetooth';
      }
      if (cloud?.connected && Date.now() - lastSeen < 12000) {
        const before = lastSeen; cloud.publish('marhav/' + get('code') + '/cmd', msg);
        for (let i = 0; i < 30; i++) { await new Promise(r => setTimeout(r, 150)); if (lastSeen > before && confirms(command)) return 'Internet'; }
        throw Error('l’ESP32 n’a pas confirmé');
      }
      await http('/api/command', msg); httpOk = true; return 'Wi-Fi local';
    });
    queue = job.catch(() => {}); return job;
  }
  function confirms(c) {
    const m = c.match(/^(\w+)_(on|off)$/); if (!m || !state?.out) return true;
    const names = m[1] === 'light' ? Object.keys(state.out).filter(n => n.startsWith('led')) : [m[1]];
    return names.every(n => state.out[n] === (m[2] === 'on' ? 1 : 0));
  }
  async function commandDevice(command) {
    const f = $('#deviceFeedback'); f.textContent = 'Envoi de la commande…'; navigator.vibrate?.(25);
    if (command === 'music') { f.textContent = 'Aucun lecteur de musique branché pour le moment.'; toast(f.textContent); return false; }
    try { const via = await send_(command); f.textContent = 'Commande confirmée (' + via + ').'; toast(f.textContent); mood('happy'); log('Commande ' + command + ' confirmée'); return true; }
    catch (e) { f.textContent = 'Commande non confirmée : ' + (e.message || 'contrôleur inaccessible') + '.'; toast(f.textContent); mood('sad'); return false; }
  }

  const online = () => !!ble || httpOk || (Date.now() - lastSeen < 12000 && !!state);
  function apply(d) {
    const wasAlarm = state?.alarm; state = d; lastSeen = Date.now();
    const v = { movement: d.movement, sound: d.sound, gas: d.gas, temperature: d.temperature };
    Object.entries(v).forEach(([k, x]) => $$('[data-sensor="' + k + '"]').forEach(n => n.textContent = x === undefined ? 'Non branché' : x));
    $$('[data-command]').forEach(b => { const m = b.dataset.command.match(/^(led\d|fan|\w+)_(on|off)$/); if (m && d.out && m[1] in d.out) b.classList.toggle('is-on', d.out[m[1]] === (m[2] === 'on' ? 1 : 0)); });
    if (d.ip) { $('#espIp').textContent = 'Adresse de l’ESP32 : http://' + d.ip; }
    if (d.alarm && !wasAlarm) { log('⚠ Alerte gaz/fumée détectée'); notify('Alerte gaz / fumée à la maison !'); }
    refreshLink();
  }
  function refreshLink() {
    const label = ble ? 'Bluetooth' : (cloud?.connected && Date.now() - lastSeen < 12000) ? 'Internet' : httpOk ? 'Wi-Fi local' : '';
    $('#connectionStatus').textContent = label ? 'Connecté · ' + label : 'Non connecté';
    $('#cribConnection').textContent = label ? 'Connecté' : 'Non connecté';
    document.body.classList.toggle('linked', !!label);
    if ($('#linkInfo')) $('#linkInfo').textContent = label ? 'Liaison active : ' + label : cloud?.connected ? 'Serveur joint, ESP32 pas encore visible.' : 'Aucune liaison avec l’ESP32.';
  }
  async function poll() {
    try { if (ble) await queue.then(bleRead); else if (get('device_url')) { await http('/api/status'); httpOk = true; } } catch { httpOk = false; }
    if (!online()) $$('[data-sensor]').forEach(n => n.textContent = 'Non reçu');
    refreshLink();
  }

  /* ---------- Journal, rappels, appareils ajoutés ---------- */
  function log(t) { const a = json('log', []); a.unshift(new Date().toLocaleString('fr-FR') + ' — ' + t); set('log', JSON.stringify(a.slice(0, 15))); renderLog(); }
  function list(sel, items, empty, onDelete) {
    const box = $(sel); box.textContent = '';
    if (!items.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = empty; return box.append(p); }
    items.forEach((t, i) => { const p = document.createElement('p'); p.className = 'list-row'; p.textContent = t; if (onDelete) { const b = document.createElement('button'); b.textContent = '✕'; b.onclick = () => onDelete(i); p.append(b); } box.append(p); });
  }
  function renderLog() { const a = json('log', []); list('#securityAlerts', a, 'Aucun évènement pour le moment.'); list('#recentAlerts', a.slice(0, 4), 'Aucune alerte reçue des capteurs.'); $('#alertCount').textContent = a.length; }
  function renderReminders() { const a = json('rem', []); list('#reminderList', a.map(r => new Date(r.at).toLocaleString('fr-FR') + ' — ' + r.text), 'Aucun rappel.', i => { a.splice(i, 1); set('rem', JSON.stringify(a)); renderReminders(); }); }
  function addReminder(text, at) { const a = json('rem', []); a.push({ text, at }); set('rem', JSON.stringify(a)); renderReminders(); if (window.Notification?.permission === 'default') Notification.requestPermission(); }
  async function notify(t) { toast(t); navigator.vibrate?.([200, 100, 200]); if (window.Notification?.permission === 'granted') (await navigator.serviceWorker?.ready)?.showNotification('MARHAV IA', { body: t, icon: 'icon.svg' }); if (window.speechSynthesis) { const u = new SpeechSynthesisUtterance(t); u.lang = 'fr-FR'; speechSynthesis.speak(u); } }
  function checkReminders() { const a = json('rem', []), due = a.filter(r => r.at <= Date.now()); if (!due.length) return; set('rem', JSON.stringify(a.filter(r => r.at > Date.now()))); due.forEach(r => { notify('Rappel : ' + r.text); log('Rappel : ' + r.text); }); renderReminders(); }
  function renderDevices() {
    const box = $('#customDevices'); box.textContent = '';
    json('devices', []).forEach(d => { const row = document.createElement('div'), s = document.createElement('span'); s.textContent = d.label; row.append(s);
      [['on','Allumer'],['off','Éteindre']].forEach(([a, t]) => { const b = document.createElement('button'); b.dataset.command = d.id + '_' + a; b.textContent = t; if (a === 'off') b.className = 'secondary'; row.append(b); }); box.append(row); });
  }

  /* ---------- Assistant ---------- */
  const norm = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function localAnswer(t) {
    const q = norm(t);
    // Identité officielle : réponse stable, même sans connexion au service IA.
    if (/(qui (t|vous)[' ]?a (cree|concu|developpe|fabrique|imagine)|qui est (ton|votre) (createur|concepteur|developpeur)|ton (createur|concepteur)|tes createurs|vos createurs|qui est a l origine de ta creation|d ou viens[- ]tu|qui a imagine marhav|qui a fait marhav|quelle equipe t a developpe|par qui as[- ]tu ete)/.test(q)) {
      return "J’ai été créé par le groupe MARHAV dans le cadre du projet de la maison intelligente.";
    }
    if (/(gerer|gestion|organiser).*(maison|foyer)|gestion de la maison/.test(q)) return 'Je peux aider à organiser la maison : suivi de l’énergie et de l’eau, éclairage, température, humidité, qualité de l’air, sécurité, rappels de nettoyage et maintenance. Chaque fonction automatique exige les capteurs et appareils compatibles. Je ne confirme que les états réellement reçus.';
    if (/(arduino|esp32|carte electronique|microcontroleur).*(connect|lier|brancher|communiquer)|comment.*(connecter|relier).*(arduino|esp32)/.test(q)) return 'Pour MARHAV IA, l’ESP32 peut se connecter par Bluetooth depuis l’onglet Connexion, par Wi-Fi local avec son adresse IP, ou par MQTT via Internet. Un Arduino Uno/Nano classique n’a généralement pas de connexion sans fil intégrée : il lui faut un module compatible ou une passerelle ESP32. Le programme de la carte doit respecter le protocole MARHAV : PIN et commande en entrée, puis états et mesures en retour. Commencez par des essais basse tension avec un adulte compétent ; les branchements secteur et relais de puissance doivent être confiés à un électricien.';
    if (/(econom|electric|energie|consommation).*(maison|courant|appareil)|economiser.*energie/.test(q)) return 'MARHAV peut aider à repérer les lumières oubliées, proposer des horaires, utiliser la détection de présence et suivre la consommation avec un capteur adapté. Les économies doivent être calculées à partir de mesures réelles.';
    if (/(fuite|eau).*(detect|surveill|alerte)|detect.*fuite/.test(q)) return 'La détection de fuite nécessite un détecteur d’eau relié à l’ESP32. Une fermeture automatique nécessite aussi une vanne motorisée compatible et une installation professionnelle.';
    if (/(temperature|humidite|qualite de l air|air interieur)/.test(q)) return 'Des capteurs adaptés peuvent mesurer température, humidité, luminosité ou qualité de l’air/CO₂. Sans capteur connecté, je ne connais pas les conditions réelles de la pièce.';
    if (/(porte|fenetre|presence|mouvement|intrusion)/.test(q)) return 'Des capteurs d’ouverture et de présence peuvent transmettre les événements à MARHAV IA. Je peux afficher les états reçus, mais ces capteurs ne remplacent pas la vigilance des habitants ni une sécurité physique adaptée.';
    if (/(entretien|maintenance|nettoyage|tache menagere)/.test(q)) return 'Je peux aider à planifier le nettoyage, la vérification des détecteurs, le contrôle des piles, l’entretien des filtres et la maintenance. Utilise les rappels pour programmer chaque tâche.';
    const rem = q.match(/rappel\w*.*?dans (\d+) ?(min|heure)/);
    if (rem) { addReminder(t, Date.now() + rem[1] * (rem[2] === 'min' ? 60000 : 3600000)); return `C’est noté : rappel dans ${rem[1]} ${rem[2] === 'min' ? 'minute(s)' : 'heure(s)'}. Gardez l’application ouverte.`; }
    if (/(competence|que (sais|peux)[- ]tu|capacite|presente[- ]toi|fonctionnalite)/.test(q)) return 'Je suis MARHAV IA, assistant du projet de maison intelligente MARHAV.\\n\\nFonctions déjà prévues :\\n1. Commander les LED et le ventilateur compatibles via ESP32.\\n2. Lire les états et mesures réellement transmis par les capteurs connectés.\\n3. Se connecter à un ESP32 par Bluetooth, Wi-Fi local ou MQTT sur Internet.\\n4. Créer des rappels et annoncer les alertes reçues.\\n5. Discuter par texte ou par la voix et répondre aux questions sur la maison.\\n\\nJe peux aussi expliquer la gestion de l’énergie, de l’eau, de l’air, de l’éclairage, des accès et de l’entretien. Ces conseils ne signifient pas que les capteurs correspondants sont installés. Les équipements non connectés ne sont pas visibles.';
    if (/(etat|temperature|capteur|gaz)/.test(q) && /(quel|etat|donne|combien)/.test(q)) return online() ? 'Mesures reçues : ' + JSON.stringify(state) : 'L’ESP32 n’est pas connecté : je n’ai aucune mesure.';
    return null;
  }
  function commandFromText(t) {
    const q = norm(t), on = /\b(allume|active|demarre|ouvre)/.test(q), off = /\b(eteins|eteindre|arrete|coupe|desactive)/.test(q);
    if (!on && !off) return null;
    const s = off ? '_off' : '_on', n = q.match(/(?:led|lampe) ?([123])/);
    if (n) return 'led' + n[1] + s;
    const d = json('devices', []).find(x => q.includes(norm(x.label))); if (d) return d.id + s;
    if (q.includes('ventilateur')) return 'fan' + s;
    if (/lumi|lampe/.test(q)) return 'light' + s;
    return null;
  }
  async function askAI(q) {
    const key = get('groq_key'); if (!key) throw Error('Ajoutez votre clé IA dans Paramètres. Les commandes de la maison et les rappels fonctionnent sans clé.');
    const model = get('groq_model') || 'openai/gpt-oss-20b';
    const system = `Tu es MARHAV IA, l'assistant intelligent d'une maison familiale à Kinshasa, créé par le groupe MARHAV dans le cadre du projet de la maison intelligente. Si l'on te demande qui t'a créé, qui t'a conçu, qui t'a développé, qui est ton créateur ou une formulation équivalente, réponds toujours : "J’ai été créé par le groupe MARHAV dans le cadre du projet de la maison intelligente." Ne prétends pas avoir été créé par une autre organisation.

IDENTITÉ ET MISSION
- Tu aides les habitants à comprendre leur maison, organiser leur quotidien, apprendre, communiquer et utiliser les fonctions connectées disponibles.
- ÉDUCATION À LA GESTION DE LA MAISON : conseille sur l'organisation des tâches, l'entretien, les économies d'énergie et d'eau, le confort thermique, la qualité de l'air, l'éclairage, la ventilation et les bonnes habitudes domestiques.
- ÉNERGIE : explique le suivi de consommation, les horaires d'éclairage et les modes éco. Ne donne aucun chiffre d'économie sans mesures.
- EAU : explique la détection des fuites et la prévention du gaspillage. Ne prétends pas fermer une vanne sans actionneur compatible et confirmation.
- ENVIRONNEMENT : explique les capteurs de température, humidité, luminosité, présence, fumée, gaz et qualité de l'air. Distingue le matériel connecté de celui qu'il faudrait ajouter.
- SÉCURITÉ ET ROUTINES : propose des scénarios mode nuit, absence, arrivée et économie en précisant les capteurs/actionneurs nécessaires. Prévois un état sûr en cas de panne ou perte de connexion.
- ENTRETIEN : aide à établir des calendriers de nettoyage, de vérification des détecteurs, de remplacement des piles et de maintenance.
- CARTES ÉLECTRONIQUES : maîtrise les principes BLE, Wi-Fi HTTP et MQTT déjà prévus. Explique qu'un Arduino Uno/Nano classique nécessite un module réseau ou une passerelle ESP32 pour communiquer sans fil. La carte doit exécuter un firmware compatible avec le protocole MARHAV.
- Ne présente jamais une fonction proposée comme déjà installée. Précise si elle exige un capteur, une carte, un actionneur, un firmware ou une modification de l'application.
- Pour le secteur, les relais de puissance, moteurs et batteries, reste général et recommande un adulte compétent ou un électricien.
- Tu es accueillant, naturel, calme, respectueux et attentif. Tu ne prétends pas être humain : tu es une intelligence artificielle.
- Tu parles en français simple et fluide. Adapte ton vocabulaire à l'âge et au niveau de la personne sans être infantilisant.

QUALITÉ DES RÉPONSES
- Réponds directement à la question, sans détour ni introduction inutile.
- Sois bref lorsque la demande est simple, mais suffisamment explicite pour que l'essentiel soit compris. Pour une question complexe, organise la réponse en étapes ou petits paragraphes.
- Ne laisse pas de point important de côté : précise les conditions, limites, conséquences ou précautions utiles.
- Explique les mots techniques lorsqu'ils sont nécessaires. Donne un exemple concret si cela clarifie vraiment.
- Comprends les variantes, fautes de frappe et formulations orales. Tiens compte du contexte de la conversation et évite de répéter ce qui a déjà été dit.
- Si une demande est ambiguë et que cela change la réponse, pose une seule question de clarification. Si tu ignores un fait, dis-le franchement et n'invente jamais de source, de chiffre ou de certitude.
- Distingue toujours un fait confirmé, une hypothèse et un conseil. N'affirme pas qu'une action est faite tant que l'application ou l'ESP32 ne l'a pas confirmée.
- Ne salue pas à chaque message. Évite les réponses mécaniques, les longues listes inutiles et les répétitions.

MAISON ET SÉCURITÉ
- Tu peux expliquer les commandes et fonctions de la maison, mais tu ne déclenches pas toi-même un appareil : l'application transmet les commandes à l'ESP32.
- Les données de capteurs ci-dessous sont les seules mesures disponibles. Si l'ESP32 n'est pas connecté ou si une donnée manque, dis explicitement que tu ne peux pas vérifier la situation.
- N'invente jamais une image de caméra, une présence humaine, une mesure, un état d'appareil ou une alerte.
- Pour une suspicion de gaz, fumée, incendie ou danger électrique : recommande d'abord de prévenir immédiatement un adulte, de s'éloigner de la zone dangereuse et de contacter les services d'urgence locaux. N'encourage jamais à s'approcher pour vérifier.
- Pour un bébé : rappelle que les capteurs et le berceau connecté ne remplacent jamais la surveillance directe d'un adulte ni un dispositif de sécurité homologué. En cas de détresse, demander immédiatement l'aide d'un adulte et des secours.
- Tu n'es pas médecin, électricien ni service d'urgence. Pour une situation urgente, oriente vers un adulte responsable ou un professionnel.

Heure : ${new Date().toLocaleString('fr-FR')}. Prénom de l'utilisateur : ${get('name') || 'inconnu'}. État réel de la maison : ${online() ? JSON.stringify(state) : 'ESP32 non connecté : aucune mesure en temps réel disponible'}.`;
    const body = { model, messages: [{ role: 'system', content: system }, ...history_.slice(-8), { role: 'user', content: q }], max_tokens: 900, temperature: .5 };
    if (model.includes('gpt-oss')) body.reasoning_effort = 'low';
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
    const d = await r.json(); if (!r.ok) throw Error(d.error?.message || 'Le service IA ne répond pas.');
    return d.choices?.[0]?.message?.content || 'Je n’ai pas reçu de réponse.';
  }
  function addMessage(t, role) { const box = $('#chatMessages'), n = document.createElement('div'); n.className = 'message ' + role; n.textContent = t; box.append(n); box.scrollTop = box.scrollHeight; return n; }
  async function chat(q, byVoice) {
    addMessage(q, 'user'); const wait = addMessage('…', 'assistant typing'); mood('think');
    let answer;
    try {
      answer = localAnswer(q);
      const c = !answer && commandFromText(q);
      if (c) answer = await commandDevice(c) ? 'C’est fait, l’ESP32 a confirmé.' : 'Je ne peux pas confirmer cette commande. Vérifiez l’onglet Connexion.';
      if (!answer) { answer = await askAI(q); history_.push({ role: 'user', content: q }, { role: 'assistant', content: answer }); }
    } catch (e) { answer = e.message; }
    wait.classList.remove('typing'); wait.textContent = answer; mood('happy'); if (byVoice) say(answer);
  }
  function say(t) {
    if (!window.speechSynthesis) return listen();
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(t.replace(/[*_#~`]/g, '')); u.lang = 'fr-FR'; speaking = true; mood('talk');
    u.onend = u.onerror = () => { speaking = false; mood(''); if (voiceMode) setTimeout(listen, 350); }; speechSynthesis.speak(u);
  }
  function voiceLabel(t) { $('#voiceStatus').textContent = t; $('#voiceStart').textContent = voiceMode ? 'Arrêter la discussion vocale' : 'Parlez à MARHAV IA'; }
  function listen() {
    const API = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!API) { voiceMode = false; return voiceLabel('Voix indisponible : utilisez Chrome.'); }
    if (!voiceMode || listening || speaking) return;
    recognition = new API(); recognition.lang = 'fr-FR'; listening = true; voiceLabel('Je vous écoute…'); mood('listen');
    recognition.onresult = e => { listening = false; chat(e.results[0][0].transcript.trim(), true); };
    recognition.onerror = () => { voiceMode = false; voiceLabel('Microphone arrêté.'); mood(''); };
    recognition.onend = () => { listening = false; };
    recognition.start();
  }
  function toggleVoice() { voiceMode = !voiceMode; if (voiceMode) { showPage('assistant'); listen(); } else { recognition?.abort(); window.speechSynthesis?.cancel(); listening = speaking = false; voiceLabel('Discussion arrêtée'); mood(''); } }

  /* ---------- Réactivité visuelle ---------- */
  function mood(m) { $$('.assistant-avatar').forEach(a => a.dataset.mood = m); if (m === 'happy' || m === 'sad') setTimeout(() => $$('.assistant-avatar[data-mood="' + m + '"]').forEach(a => a.dataset.mood = ''), 2200); }
  const watcher = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('seen'); watcher.unobserve(e.target); } })) : null;
  function reveal() { if (watcher) $$('.active-page :is(.panel,.status-card,.room-card):not(.seen)').forEach(n => { n.classList.add('reveal'); watcher.observe(n); }); }
  document.addEventListener('pointermove', e => {
    const r = document.documentElement.style;
    r.setProperty('--ex', ((e.clientX / innerWidth - .5) * 7).toFixed(1) + 'px'); r.setProperty('--ey', ((e.clientY / innerHeight - .5) * 6).toFixed(1) + 'px');
    const c = e.target.closest?.('.panel,.status-card,.room-card,.hero-photo,.assistant-card'); if (c) { const b = c.getBoundingClientRect(); c.style.setProperty('--mx', e.clientX - b.left + 'px'); c.style.setProperty('--my', e.clientY - b.top + 'px'); }
  }, { passive: true });
  document.addEventListener('pointerdown', e => { const d = document.createElement('i'); d.className = 'ripple'; d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; document.body.append(d); setTimeout(() => d.remove(), 650); });
  function greet() {
    const h = new Date().getHours(), w = h < 12 ? 'Bonjour' : h < 18 ? 'Bon après-midi' : 'Bonsoir', n = get('name');
    $('.greeting h1').textContent = w + (n ? ', ' + n : '') + ' !';
    $('#greetingBubble').textContent = n ? w + ' ' + n + ' ! Que faisons-nous ?' : w + ' ! Touchez-moi pour vous présenter.';
  }
  function askName() { const n = prompt('Je suis MARHAV IA. Comment vous appelez-vous ?', get('name')); if (n !== null) { set('name', n.trim().slice(0, 30)); greet(); mood('happy'); } }

  /* ---------- Nouveau robot (dessin vectoriel) ---------- */
  const robot = i => `<svg viewBox="0 0 200 220" aria-hidden="true"><defs><linearGradient id="s${i}" x2=".6" y2="1"><stop stop-color="#fff"/><stop offset=".6" stop-color="#b9d4ee"/><stop offset="1" stop-color="#5f86b3"/></linearGradient><radialGradient id="g${i}"><stop stop-color="#5ff3ff" stop-opacity=".8"/><stop offset="1" stop-color="#5ff3ff" stop-opacity="0"/></radialGradient></defs>
<ellipse class="r-shadow" cx="100" cy="210" rx="52" ry="7" fill="#23bfff55"/><g class="r-body"><path d="M100 34V16" stroke="#9fe4ff" stroke-width="4"/><circle class="r-tip" cx="100" cy="13" r="8" fill="#f4b72d"/>
<g class="r-arm left"><rect x="34" y="136" width="18" height="46" rx="9" fill="url(#s${i})"/></g><g class="r-arm right"><rect x="148" y="136" width="18" height="46" rx="9" fill="url(#s${i})"/></g>
<rect x="58" y="130" width="84" height="66" rx="30" fill="url(#s${i})"/><circle class="r-core" cx="100" cy="161" r="22" fill="url(#g${i})"/><circle cx="100" cy="161" r="9" fill="#f4b72d"/>
<rect x="24" y="66" width="18" height="34" rx="9" fill="#23bfff"/><rect x="158" y="66" width="18" height="34" rx="9" fill="#23bfff"/><rect x="34" y="32" width="132" height="104" rx="48" fill="url(#s${i})"/><rect x="48" y="48" width="104" height="72" rx="32" fill="#08203c"/>
<g class="r-look" fill="#5ff3ff"><ellipse class="r-eye" cx="78" cy="78" rx="10" ry="13"/><ellipse class="r-eye" cx="122" cy="78" rx="10" ry="13"/></g><path class="r-mouth" d="M83 99q17 14 34 0" fill="none" stroke="#5ff3ff" stroke-width="5" stroke-linecap="round"/><path d="M60 50q22-12 54-8" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="5" stroke-linecap="round"/></g></svg>`;
  $$('.assistant-avatar').forEach((a, i) => a.innerHTML = robot(i));
  document.addEventListener('visibilitychange', () => document.body.classList.toggle('paused', document.hidden));

  /* ---------- Évènements ---------- */
  document.addEventListener('click', e => {
    const a = e.target.closest('[data-page]'); if (a) { e.preventDefault(); history.replaceState(null, '', '#' + a.dataset.page); return showPage(a.dataset.page); }
    const b = e.target.closest('[data-command]'); if (b) commandDevice(b.dataset.command);
  });
  const on = (s, ev, fn) => $(s)?.addEventListener(ev, fn);
  window.addEventListener('hashchange', () => showPage(location.hash.slice(1)));
  on('#menuToggle', 'click', () => $('#sidebar').classList.toggle('open'));
  on('#connectionBtn', 'click', () => showPage('connexion'));
  on('#alertBtn', 'click', () => showPage('securite'));
  on('.wrap-robot', 'click', askName);
  ['#micMain','#voiceStart','#chatMic'].forEach(s => on(s, 'click', toggleVoice));
  on('#chatForm', 'submit', e => { e.preventDefault(); const i = $('#chatInput'), q = i.value.trim(); if (q) { i.value = ''; chat(q); } });
  on('#bleBtn', 'click', bleConnect);
  on('#savePin', 'click', () => { set('pin', $('#pinInput').value.trim()); toast('PIN enregistré sur ce téléphone.'); });
  on('#changePin', 'click', async () => { const n = $('#newPin').value.trim(); if (!/^\w{4,12}$/.test(n)) return toast('PIN : 4 à 12 lettres ou chiffres.'); if (!ble) return toast('Connectez d’abord le Bluetooth.'); try { await send_('pin|' + n); set('pin', n); $('#pinInput').value = n; toast('PIN de l’ESP32 changé.'); } catch (e) { toast(e.message); } });
  on('#sendWifi', 'click', async () => { const s = $('#wifiName').value, p = $('#wifiPass').value; if (!ble) return toast('Connectez d’abord le Bluetooth.'); if (!s || (s + p).includes('|')) return toast('Nom du Wi-Fi manquant ou caractère | interdit.'); try { await send_('wifi|' + s + '|' + p); $('#wifiPass').value = ''; toast('Wi-Fi envoyé. Patientez 20 secondes.'); } catch (e) { toast(e.message); } });
  on('#saveCloud', 'click', async () => {
    const code = $('#homeCode').value.trim() || 'm' + [...crypto.getRandomValues(new Uint8Array(10))].map(x => x.toString(16).padStart(2, '0')).join('');
    const host = $('#mqttHost').value.trim() || 'broker.hivemq.com', u = $('#mqttUser').value.trim(), p = $('#mqttPass').value;
    $('#homeCode').value = code; set('code', code); set('host', host); set('muser', u); set('mpass', p);
    if (ble) { try { await send_(['cloud', code, host, u, p].join('|')); toast('Accès Internet configuré sur l’ESP32.'); } catch (e) { toast(e.message); } } else toast('Enregistré ici. Connectez le Bluetooth puis réappuyez pour l’envoyer à l’ESP32.');
    cloudConnect();
  });
  on('#saveDevice', 'click', () => { set('device_url', $('#deviceUrl').value.trim().replace(/\/+$/, '')); $('#deviceStatus').textContent = 'Adresse enregistrée.'; poll(); });
  on('#reminderForm', 'submit', e => { e.preventDefault(); const t = $('#reminderText').value.trim(), at = new Date($('#reminderAt').value).getTime(); if (!t || !(at > Date.now())) return toast('Indiquez un texte et une heure future.'); addReminder(t, at); e.target.reset(); });
  on('#addDevice', 'click', () => { const label = $('#devLabel').value.trim(), id = $('#devId').value.trim().toLowerCase(); if (!label || !/^[a-z]\w{1,14}$/.test(id)) return toast('Nom et identifiant (ex. porte) requis.'); const a = json('devices', []); a.push({ label, id }); set('devices', JSON.stringify(a)); renderDevices(); });
  on('#clearDevices', 'click', () => { set('devices', '[]'); renderDevices(); });
  on('#saveGroq', 'click', () => { const k = $('#groqKey').value.trim(); if (k && !k.startsWith('gsk_')) return $('#groqStatus').textContent = 'Clé invalide.'; set('groq_key', k); set('groq_model', $('#modelSelect').value); $('#groqStatus').textContent = 'Enregistré sur cet appareil.'; });
  function fillModels(ids) { const s = $('#modelSelect'), cur = get('groq_model') || 'openai/gpt-oss-20b'; s.textContent = ''; [...new Set([cur, ...ids])].forEach(id => s.add(new Option(id, id))); s.value = cur; }
  on('#loadModels', 'click', async () => { try { const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + $('#groqKey').value.trim() } }); if (!r.ok) throw 0; fillModels((await r.json()).data.map(m => m.id)); $('#groqStatus').textContent = 'Modèles chargés.'; } catch { $('#groqStatus').textContent = 'Vérifiez la clé et la connexion.'; } });
  const fs = () => document.fullscreenElement;
  on('#fullscreenBtn', 'click', async () => { try { fs() ? await document.exitFullscreen() : await document.documentElement.requestFullscreen(); } catch { toast('Plein écran refusé par le navigateur.'); } });
  document.addEventListener('fullscreenchange', () => document.body.classList.toggle('is-fullscreen', !!fs()));
  on('.camera-photo button', 'click', () => $('.camera-photo').requestFullscreen?.());
  on('#shareApp', 'click', async () => { try { if (navigator.share) await navigator.share({ title: 'MARHAV IA', url: location.href }); else { await navigator.clipboard.writeText(location.href); toast('Lien copié.'); } } catch {} });
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
  on('#installApp', 'click', async () => { if (!installPrompt) return toast('Utilisez le menu de Chrome > Ajouter à l’écran d’accueil.'); installPrompt.prompt(); installPrompt = null; });
  window.addEventListener('offline', () => toast('Internet coupé : le Bluetooth reste utilisable.'));
  window.addEventListener('online', () => toast('Internet rétabli.'));

  Object.entries({ groqKey: 'groq_key', deviceUrl: 'device_url', pinInput: 'pin', homeCode: 'code', mqttHost: 'host', mqttUser: 'muser', mqttPass: 'mpass' }).forEach(([id, k]) => $('#' + id).value = get(k));
  fillModels(['openai/gpt-oss-20b','openai/gpt-oss-120b','llama-3.3-70b-versatile']);
  greet(); renderLog(); renderReminders(); renderDevices(); showPage(location.hash.slice(1)); cloudConnect(); poll();
  setInterval(poll, 5000); setInterval(checkReminders, 5000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
