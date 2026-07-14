const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);

// Inizializzazione pulita di Socket.io
const io = new Server(server, {
    cors: {
        origin: "*",
    }
});

const PORT = process.env.PORT || 3000;

// Serviamo i file statici della cartella corrente
app.use(express.static(path.join(__dirname)));

// --- CONFIGURAZIONE DI GIOCO SUL SERVER ---
const MAP_WIDTH = 3200;
const MAP_HEIGHT = 3200;
const CORE_ZONE = { x: MAP_WIDTH / 2, y: MAP_HEIGHT / 2, radius: 380 };

// Stato globale centralizzato
let players = {};
let serverBots = [];
let serverFoods = [];
let serverPowerups = [];

const MAX_FOOD = 45;
const MAX_POWERUPS = 4;
const MAX_BOTS = 6;

const FOOD_VALUES = [1, 2, 4]; // Corrispondono a acqua, pillola, pozione
const POWERUP_TYPES = ['shield', 'magnet', 'free_boost'];
const BOT_NAMES = ["Stick_Cavia", "Bot_Fito", "Mollo_99", "Long_Spine", "Acid_Snake", "Helix_X"];
const BOT_COLORS = ['#2274a5', '#b23a48', '#3a7d44', '#7b4f9e', '#c77700'];

// Inizializzazione entità
for (let i = 0; i < MAX_FOOD; i++) spawnFood();
for (let i = 0; i < MAX_POWERUPS; i++) spawnPowerUp();
for (let i = 0; i < MAX_BOTS; i++) spawnBot(i);

function spawnFood() {
    const valueIndex = Math.floor(Math.random() * FOOD_VALUES.length);
    serverFoods.push({
        id: 'food_' + Math.random().toString(36).substr(2, 9),
        x: Math.random() * (MAP_WIDTH - 100) + 50,
        y: Math.random() * (MAP_HEIGHT - 100) + 50,
        value: FOOD_VALUES[valueIndex],
        lifespan: 1000 + Math.random() * 500
    });
}

function spawnPowerUp() {
    const type = POWERUP_TYPES[Math.floor(Math.random() * POWERUP_TYPES.length)];
    serverPowerups.push({
        id: 'p_up_' + Math.random().toString(36).substr(2, 9),
        x: Math.random() * (MAP_WIDTH - 200) + 100,
        y: Math.random() * (MAP_HEIGHT - 200) + 100,
        type: type
    });
}

function spawnBot(index) {
    const rx = Math.random() * (MAP_WIDTH - 400) + 200;
    const ry = Math.random() * (MAP_HEIGHT - 400) + 200;
    const name = BOT_NAMES[index] || "Cavia_" + index;
    const color = BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)];
    
    let segments = [];
    for (let s = 0; s < 24; s++) {
        segments.push({ x: rx, y: ry });
    }

    serverBots.push({
        id: 'bot_' + Math.random().toString(36).substr(2, 9),
        name: name,
        x: rx,
        y: ry,
        angle: Math.random() * Math.PI * 2,
        trackerColor: color,
        targetLength: 24,
        segments: segments,
        isBot: true,
        botTimer: 0,
        botTargetX: Math.random() * MAP_WIDTH,
        botTargetY: Math.random() * MAP_HEIGHT,
        botIsBoosting: false,
        activePowerups: {},
        currentSpacing: 8
    });
}

// Gestione connessioni socket
io.on('connection', (socket) => {
    console.log(`[+] Nuovo ricercatore connesso. ID: ${socket.id}`);

    socket.on('join', (name) => {
        players[socket.id] = {
            id: socket.id,
            name: name || "Sfidante",
            x: MAP_WIDTH / 2 + (Math.random() - 0.5) * 400,
            y: MAP_HEIGHT / 2 + (Math.random() - 0.5) * 400,
            angle: 0,
            trackerColor: '#ff6b6b',
            segments: [],
            targetLength: 20,
            dead: false,
            activePowerups: {}
        };
        console.log(`[JOIN] ${name} è entrato nell'arena.`);
    });

    socket.on('updatePosition', (data) => {
        const p = players[socket.id];
        if (p && !p.dead) {
            p.x = data.x;
            p.y = data.y;
            p.angle = data.angle;
            p.segments = data.segments || [];
            p.trackerColor = data.trackerColor || '#ff6b6b';
            p.targetLength = data.targetLength || p.targetLength;
            p.activePowerups = data.activePowerups || {};
        }
    });

    // Raccolta cibo validata lato server
    socket.on('collectFood', (foodId) => {
        const foodIdx = serverFoods.findIndex(f => f.id === foodId);
        if (foodIdx !== -1) {
            const food = serverFoods[foodIdx];
            serverFoods.splice(foodIdx, 1);
            spawnFood();
            io.emit('foodCollected', { id: foodId, playerId: socket.id, value: food.value });
        }
    });

    // Raccolta powerup validata lato server
    socket.on('collectPowerup', (powerupId) => {
        const pUpIdx = serverPowerups.findIndex(p => p.id === powerupId);
        if (pUpIdx !== -1) {
            const pUp = serverPowerups[pUpIdx];
            serverPowerups.splice(pUpIdx, 1);
            
            io.emit('powerupCollected', { id: powerupId, playerId: socket.id, type: pUp.type });
            
            setTimeout(() => {
                spawnPowerUp();
                io.emit('stateUpdate', { players, bots: serverBots, foods: serverFoods, powerups: serverPowerups });
            }, 7000);
        }
    });

    // Gestione della morte inviata dal client o rilevata dal server
    socket.on('playerKilled', (data) => {
        const p = players[socket.id];
        if (p && !p.dead) {
            p.dead = true;
            io.emit('playerDied', { id: socket.id, reason: data.reason, segments: p.segments, color: p.trackerColor });
            
            // Drop degli oggetti nel punto in cui è morto il player
            p.segments.forEach((seg, idx) => {
                if (idx % 2 === 0) {
                    serverFoods.push({
                        id: 'drop_' + Math.random().toString(36).substr(2, 9),
                        x: seg.x + (Math.random() - 0.5) * 15,
                        y: seg.y + (Math.random() - 0.5) * 15,
                        value: Math.random() > 0.6 ? 4 : 2,
                        lifespan: 800
                    });
                }
            });
            delete players[socket.id];
        }
    });

    socket.on('disconnect', () => {
        console.log(`[-] Ricercatore disconnesso. ID: ${socket.id}`);
        delete players[socket.id];
    });
});

// LOOP SERVER: Muove i bot globali sul server in modo sincrono per tutti
setInterval(() => {
    // Gestione del ciclo di vita dei cibi naturali
    for (let i = serverFoods.length - 1; i >= 0; i--) {
        serverFoods[i].lifespan--;
        if (serverFoods[i].lifespan <= 0) {
            serverFoods.splice(i, 1);
            spawnFood();
        }
    }

    // Forza la rigenerazione di cibo nell'arena centrale se scarseggia
    let foodInCore = serverFoods.filter(f => Math.hypot(f.x - CORE_ZONE.x, f.y - CORE_ZONE.y) < CORE_ZONE.radius).length;
    if (foodInCore < 18) {
        let ang = Math.random() * Math.PI * 2;
        let rad = Math.random() * CORE_ZONE.radius;
        serverFoods.push({
            id: 'core_food_' + Math.random().toString(36).substr(2, 9),
            x: CORE_ZONE.x + Math.cos(ang) * rad,
            y: CORE_ZONE.y + Math.sin(ang) * rad,
            value: FOOD_VALUES[Math.floor(Math.random() * FOOD_VALUES.length)],
            lifespan: 1200
        });
    }

    // Aggiornamento Logica dei BOT sul Server
    serverBots.forEach(bot => {
        // Gestione powerup temporanei sui bot
        Object.keys(bot.activePowerups).forEach(key => {
            if (bot.activePowerups[key] > 0) {
                bot.activePowerups[key]--;
            } else {
                delete bot.activePowerups[key];
            }
        });

        let distFromCenter = Math.hypot(bot.x - CORE_ZONE.x, bot.y - CORE_ZONE.y);
        let insideCore = distFromCenter < CORE_ZONE.radius;
        let baseSpeed = insideCore ? 3.55 * 0.7 : 3.55;

        bot.botTimer--;
        if (bot.botTimer <= 0 || Math.hypot(bot.x - bot.botTargetX, bot.y - bot.botTargetY) < 80) {
            let nearestPUp = serverPowerups.find(p => Math.hypot(bot.x - p.x, bot.y - p.y) < 400);
            if (nearestPUp) {
                bot.botTargetX = nearestPUp.x;
                bot.botTargetY = nearestPUp.y;
            } else {
                // Trova il player umano più vicino
                let targets = Object.values(players).filter(p => !p.dead);
                let target = targets.length > 0 ? targets[0] : null;
                if (target && Math.hypot(bot.x - target.x, bot.y - target.y) < 700 && Math.random() < 0.48) {
                    bot.botTargetX = target.x + Math.cos(target.angle) * 90;
                    bot.botTargetY = target.y + Math.sin(target.angle) * 90;
                } else {
                    bot.botTargetX = Math.random() * MAP_WIDTH;
                    bot.botTargetY = Math.random() * MAP_HEIGHT;
                }
            }
            bot.botTimer = Math.floor(Math.random() * 90) + 65;
            bot.botIsBoosting = Math.random() > 0.82 && bot.targetLength > 15;
        }

        let targetAngle = Math.atan2(bot.botTargetY - bot.y, bot.botTargetX - bot.x);
        let angleDiff = targetAngle - bot.angle;
        while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
        while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;

        let turnSpeed = bot.botIsBoosting ? 0.08 : 0.065;
        if (Math.abs(angleDiff) > turnSpeed) {
            bot.angle += Math.sign(angleDiff) * turnSpeed;
        } else {
            bot.angle = targetAngle;
        }

        let desiredSpacing = bot.botIsBoosting ? 11.5 : 8;
        if (bot.botIsBoosting) {
            bot.speed = baseSpeed * 1.8;
            if (!bot.activePowerups['free_boost']) {
                bot.targetLength -= 0.02; // Consumo segmenti per il boost del bot
            }
        } else {
            bot.speed = baseSpeed;
        }
        bot.currentSpacing += (desiredSpacing - bot.currentSpacing) * 0.1;

        bot.x += Math.cos(bot.angle) * bot.speed;
        bot.y += Math.sin(bot.angle) * bot.speed;
        bot.x = Math.max(15, Math.min(MAP_WIDTH - 15, bot.x));
        bot.y = Math.max(15, Math.min(MAP_HEIGHT - 15, bot.y));

        // Spostamento dei segmenti
        let head = { x: bot.x, y: bot.y };
        let prev = head;
        for (let i = 0; i < bot.segments.length; i++) {
            let seg = bot.segments[i];
            let dx = seg.x - prev.x;
            let dy = seg.y - prev.y;
            let dist = Math.hypot(dx, dy);
            if (dist > bot.currentSpacing) {
                let angle = Math.atan2(dy, dx);
                seg.x = prev.x + Math.cos(angle) * bot.currentSpacing;
                seg.y = prev.y + Math.sin(angle) * bot.currentSpacing;
            }
            prev = seg;
        }

        let roundedTarget = Math.floor(bot.targetLength);
        if (bot.segments.length > roundedTarget) {
            bot.segments.pop();
        } else if (bot.segments.length < roundedTarget) {
            let last = bot.segments[bot.segments.length - 1] || head;
            bot.segments.push({ x: last.x, y: last.y });
        }

        // Collisioni del bot con il cibo
        serverFoods.forEach((f, fIdx) => {
            let magnetActive = bot.activePowerups['magnet'];
            let dist = Math.hypot(bot.x - f.x, bot.y - f.y);
            if (dist < (magnetActive ? 120 : 22)) {
                bot.targetLength += f.value * 0.2;
                serverFoods.splice(fIdx, 1);
                spawnFood();
            }
        });

        // Collisioni del bot con i powerup
        serverPowerups.forEach((p, pIdx) => {
            if (Math.hypot(bot.x - p.x, bot.y - p.y) < 30) {
                bot.activePowerups[p.type] = 360; 
                serverPowerups.splice(pIdx, 1);
                setTimeout(spawnPowerUp, 7000);
            }
        });
    });

    // =========================================================================
    // NUOVO SISTEMA COLLISIONI: BOT CONTRO ALTRI BOT E CONTRO GIOCATORI REALI
    // =========================================================================
    serverBots.forEach((attacker, idx) => {
        let botDied = false;

        // 1. Il bot sbatte contro un ALTRO BOT?
        serverBots.forEach((defender, dIdx) => {
            if (idx === dIdx || botDied) return;
            if (!defender.segments) return;

            for (let k = 3; k < defender.segments.length; k++) {
                let seg = defender.segments[k];
                if (Math.hypot(attacker.x - seg.x, attacker.y - seg.y) < 24) {
                    botDied = true;
                }
            }
        });

        // 2. Il bot sbatte contro il corpo di un GIOCATORE REALE? (FIX FANTASMA)
        Object.values(players).forEach((humanPlayer) => {
            if (humanPlayer.dead || botDied || !humanPlayer.segments) return;

            // Controlla la testa del bot contro ogni segmento del giocatore umano
            for (let k = 3; k < humanPlayer.segments.length; k++) {
                let seg = humanPlayer.segments[k];
                // Calcola la distanza di impatto
                if (Math.hypot(attacker.x - seg.x, attacker.y - seg.y) < 24) {
                    botDied = true;
                }
            }
        });

        // Se il bot è morto in uno dei due controlli, si dissolve in cibo e rinasce
        if (botDied) {
            attacker.segments.forEach((s, sIdx) => {
                if (sIdx % 2 === 0) {
                    serverFoods.push({
                        id: 'drop_' + Math.random().toString(36).substr(2, 9),
                        x: s.x,
                        y: s.y,
                        value: 2,
                        lifespan: 800
                    });
                }
            });
            serverBots[idx] = createReplacementBot(idx);
        }
    });

    // Invia i dati a tutti
    io.emit('stateUpdate', {
        players: players,
        bots: serverBots,
        foods: serverFoods,
        powerups: serverPowerups
    });
}, 1000 / 60);

function createReplacementBot(index) {
    const rx = Math.random() * MAP_WIDTH;
    const ry = Math.random() * MAP_HEIGHT;
    const name = BOT_NAMES[index] || "Bot_" + index;
    const color = BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)];
    let segments = [];
    for (let s = 0; s < 24; s++) segments.push({ x: rx, y: ry });
    return {
        id: 'bot_' + Math.random().toString(36).substr(2, 9),
        name: name,
        x: rx,
        y: ry,
        angle: Math.random() * Math.PI * 2,
        trackerColor: color,
        targetLength: 24,
        segments: segments,
        isBot: true,
        botTimer: 0,
        botTargetX: Math.random() * MAP_WIDTH,
        botTargetY: Math.random() * MAP_HEIGHT,
        botIsBoosting: false,
        activePowerups: {},
        currentSpacing: 8
    };
}

server.listen(PORT, () => {
    console.log(`===================================================`);
    console.log(`  MUTAGEN STAGE SERVER ATTIVO SULLA PORTA: ${PORT}`);
    console.log(`===================================================`);
});