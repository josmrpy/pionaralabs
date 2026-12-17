/* ==========================================================
   Control del Sumobot por BLE · PionaraLABS
   Protocolo: se envía "<comando>,<velocidad>" por Nordic UART (TX)
   Comandos: F adelante · B atrás · L izquierda · R derecha · S alto
   ========================================================== */

const UART_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const UART_TX = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";

const COMMANDS = {
    F: { state: "forward", label: "Adelante", icon: "arrow-up" },
    B: { state: "back", label: "Atrás", icon: "arrow-down" },
    L: { state: "turn", label: "Izquierda", icon: "arrow-left" },
    R: { state: "turn", label: "Derecha", icon: "arrow-right" },
    S: { state: "stop", label: "Alto", icon: null },
};
const PARTICLE_COLORS = {
    forward: "#2EC27E",
    back: "#E5484D",
    turn: "#38B6FF",
};

let bleDevice = null;
let bleTx = null;

const $ = (id) => document.getElementById(id);
const bleBtn = $("ble-btn");
const bleStatus = $("ble-status");
const lastCmd = $("last-cmd");
const logDiv = $("log");
const speedSlider = $("speed");
const velLabel = $("vel-label");
const ledVirtual = $("led-virtual");
const particles = $("particles");
const holdMode = $("hold-mode");

// ==========================================================
// Interfaz
// ==========================================================

function renderIcons() {
    if (window.lucide) lucide.createIcons();
}

function setStatus(connected, deviceName = "") {
    bleStatus.className = `status ${connected ? "status--on" : "status--off"}`;
    bleStatus.innerHTML = `<i data-lucide="${connected ? "bluetooth-connected" : "bluetooth-off"}"></i><span id="ble-status-text"></span>`;
    $("ble-status-text").textContent = connected
        ? `Conectado a ${deviceName}`
        : "BLE desconectado";
    const bleLabel = connected ? "Cambiar dispositivo" : "Conectar BLE";
    bleBtn.setAttribute("aria-label", bleLabel);
    bleBtn.title = bleLabel;
    bleBtn.innerHTML = `<i data-lucide="bluetooth"></i><span>${bleLabel}</span>`;
    renderIcons();
}

function setLED(state) {
    ledVirtual.dataset.state = state;
}

function updateSpeedLabel() {
    velLabel.textContent = `${Math.round(speedSlider.value * 100)}%`;
    const min = Number(speedSlider.min);
    const max = Number(speedSlider.max);
    speedSlider.style.setProperty(
        "--pct",
        `${((speedSlider.value - min) / (max - min)) * 100}%`,
    );
}

function logMsg(msg, kind = "info") {
    const p = document.createElement("p");
    p.className = `log__line--${kind}`;
    p.textContent = `> ${msg}`;
    logDiv.appendChild(p);
    while (logDiv.children.length > 60) logDiv.removeChild(logDiv.firstChild);
    logDiv.scrollTop = logDiv.scrollHeight;
}

function clearLog() {
    logDiv.innerHTML = "";
    logMsg("Registro limpiado", "ok");
}

function showParticles(cmd) {
    const info = COMMANDS[cmd];
    if (!info || !info.icon) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const ledRect = ledVirtual.getBoundingClientRect();
    const boxRect = particles.getBoundingClientRect();

    for (let i = 0; i < 3; i++) {
        const span = document.createElement("span");
        span.className = "particle";
        span.style.color = PARTICLE_COLORS[info.state];
        span.innerHTML = `<i data-lucide="${info.icon}"></i>`;
        span.style.left = `${ledRect.left - boxRect.left + ledRect.width / 2 - 17 + (Math.random() * 30 - 15)}px`;
        span.style.top = `${ledRect.top - boxRect.top + ledRect.height / 2 - 17}px`;
        particles.appendChild(span);
        renderIcons();

        const rise = 50 + Math.random() * 40;
        const spin = (Math.random() - 0.5) * 90;
        span.animate(
            [
                { transform: "translateY(0) rotate(0deg) scale(1)", opacity: 1 },
                {
                    transform: `translateY(${-rise}px) rotate(${spin}deg) scale(1.4)`,
                    opacity: 0,
                },
            ],
            { duration: 700 + Math.random() * 300, easing: "ease-out" },
        ).onfinish = () => span.remove();
    }
}

// ==========================================================
// BLE
// ==========================================================

async function openConnection(device) {
    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(UART_SERVICE);
    bleTx = await service.getCharacteristic(UART_TX);
    setStatus(true, device.name || "dispositivo");
}

function onDisconnected() {
    bleTx = null;
    setStatus(false);
    setLED("off");
    logMsg("BLE desconectado", "warn");
    setTimeout(reconnectBLE, 2000);
}

async function reconnectBLE() {
    if (!bleDevice || bleTx) return;
    try {
        await openConnection(bleDevice);
        logMsg("BLE reconectado", "ok");
    } catch (e) {
        logMsg('No se pudo reconectar. Usa "Conectar BLE".', "error");
    }
}

async function connectBLE() {
    if (!navigator.bluetooth) {
        logMsg(
            "Este navegador no tiene Web Bluetooth. Usa Chrome o Edge.",
            "error",
        );
        return;
    }
    try {
        const device = await navigator.bluetooth.requestDevice({
            filters: [{ services: [UART_SERVICE] }],
        });
        // Solo si se eligió un dispositivo nuevo se suelta el anterior (sin reconexión automática)
        if (bleDevice) {
            bleDevice.removeEventListener("gattserverdisconnected", onDisconnected);
            if (bleDevice.gatt.connected) bleDevice.gatt.disconnect();
        }
        bleDevice = device;
        bleTx = null;
        bleDevice.addEventListener("gattserverdisconnected", onDisconnected);
        await openConnection(bleDevice);
        logMsg("BLE conectado", "ok");
    } catch (e) {
        logMsg(`Error BLE: ${e.message}`, "error");
    }
}

// Escribe en el robot sin tocar la interfaz
async function sendRaw(cmd, vel) {
    if (!bleTx) return false;
    try {
        await bleTx.writeValueWithoutResponse(
            new TextEncoder().encode(`${cmd},${vel}`),
        );
        return true;
    } catch (e) {
        return false;
    }
}

// Envía una orden y actualiza luz, texto, registro y partículas
async function send(cmd, btn = null, vel = speedSlider.value, quiet = false) {
    if (!bleTx) {
        logMsg("BLE no conectado", "error");
        return;
    }
    if (!(await sendRaw(cmd, vel))) {
        logMsg("Error enviando", "error");
        return;
    }
    if (cmd !== "S") stopTimers.forEach(clearTimeout);
    const info = COMMANDS[cmd];
    setLED(info.state);
    lastCmd.textContent = `${info.label} · ${Math.round(vel * 100)}%`;
    if (!quiet) {
        logMsg(`Enviado: ${cmd} (${Math.round(vel * 100)}%)`, info.state);
        showParticles(cmd);
    }
    if (btn) {
        btn.classList.add("is-pressed");
        setTimeout(() => btn.classList.remove("is-pressed"), 120);
    }
}

// Parada de seguridad: envía STOP tres veces por si se pierde un paquete.
// Si el usuario manda otra orden de movimiento, los STOP pendientes se cancelan.
let stopTimers = [];
async function stopAll() {
    if (!bleTx) return;
    await send("S");
    stopTimers = [60, 120].map((ms) =>
        setTimeout(() => sendRaw("S", speedSlider.value), ms),
    );
}

// ==========================================================
// Cruceta (mantener presionado o un toque por orden)
// ==========================================================

document.querySelectorAll(".key[data-cmd]").forEach((btn) => {
    let held = false;

    btn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        held = true;
        send(btn.dataset.cmd, btn);
    });

    const release = () => {
        if (!held) return;
        held = false;
        if (holdMode.checked) stopAll();
    };
    ["pointerup", "pointerleave", "pointercancel"].forEach((t) =>
        btn.addEventListener(t, release),
    );

    // Activación con teclado sobre el botón (Enter o espacio)
    btn.addEventListener("click", (e) => {
        if (e.detail === 0) send(btn.dataset.cmd, btn);
    });
});

// ==========================================================
// Joystick virtual
// El firmware ejecuta cada orden completa (F/B hasta 5 s, L/R giro de 90°)
// y solo atiende STOP mientras avanza. Por eso se manda UNA orden por gesto:
// la dirección elige la orden y la distancia al entrar elige la velocidad.
// Volver al centro o soltar manda STOP y permite elegir otra dirección.
// ==========================================================

const joy = $("joystick");
const knob = $("joy-knob");
let joyActive = false;
let joySent = null;

function joyMove(e) {
    const r = joy.getBoundingClientRect();
    const radius = r.width / 2;
    let dx = e.clientX - (r.left + radius);
    let dy = e.clientY - (r.top + radius);
    const dist = Math.hypot(dx, dy);
    const k = dist > radius ? radius / dist : 1;
    dx *= k;
    dy *= k;
    knob.style.transform = `translate(-50%, -50%) translate(${dx}px, ${dy}px)`;

    const power = Math.min(dist / radius, 1);
    if (power < 0.25) {
        // Zona central: alto
        if (joySent && joySent !== "S") stopAll();
        joySent = "S";
        return;
    }
    if (joySent && joySent !== "S") return; // ya hay una orden en marcha

    const cmd =
        Math.abs(dy) >= Math.abs(dx) ? (dy < 0 ? "F" : "B") : dx < 0 ? "L" : "R";
    const vel = (Math.max(1, Math.round(power * 10)) / 10).toFixed(1);
    joySent = cmd;
    send(cmd, null, vel);
}

joy.addEventListener("pointerdown", (e) => {
    joyActive = true;
    joy.setPointerCapture(e.pointerId);
    joyMove(e);
});
joy.addEventListener("pointermove", (e) => {
    if (joyActive) joyMove(e);
});
["pointerup", "pointercancel"].forEach((t) =>
    joy.addEventListener(t, () => {
        if (!joyActive) return;
        joyActive = false;
        knob.style.transform = "translate(-50%, -50%)";
        if (joySent && joySent !== "S") stopAll();
        joySent = null;
    }),
);

// ==========================================================
// Teclado: flechas o WASD mueven, espacio / X / Esc paran
// ==========================================================

const KEY_MAP = {
    ArrowUp: "F",
    w: "F",
    W: "F",
    ArrowDown: "B",
    s: "B",
    S: "B",
    ArrowLeft: "L",
    a: "L",
    A: "L",
    ArrowRight: "R",
    d: "R",
    D: "R",
};
const STOP_KEYS = [" ", "x", "X", "Escape"];

document.addEventListener("keydown", (e) => {
    if (
        e.repeat ||
        e.target === speedSlider ||
        e.target.tagName === "INPUT" ||
        e.target.tagName === "SELECT"
    )
        return;
    if (STOP_KEYS.includes(e.key)) {
        if (e.key === " " && e.target.tagName === "BUTTON") return;
        e.preventDefault();
        stopAll();
        return;
    }
    const cmd = KEY_MAP[e.key];
    if (!cmd) return;
    e.preventDefault();
    send(cmd, document.querySelector(`.key[data-cmd="${cmd}"]`));
});

document.addEventListener("keyup", (e) => {
    if (holdMode.checked && KEY_MAP[e.key] && e.target.tagName !== "INPUT")
        stopAll();
});

// ==========================================================
// Velocidad, modos y pestañas
// ==========================================================

speedSlider.addEventListener("input", updateSpeedLabel);

document.querySelectorAll("[data-speed]").forEach((btn) =>
    btn.addEventListener("click", () => {
        speedSlider.value = btn.dataset.speed;
        updateSpeedLabel();
    }),
);

document.querySelectorAll("[data-mode]").forEach((btn) =>
    btn.addEventListener("click", () => {
        const mode = btn.dataset.mode;
        $("pad").hidden = mode !== "pad";
        joy.hidden = mode !== "joy";
        // El joystick siempre se mueve mientras se mantiene presionado
        document.querySelector(".hold").hidden = mode === "joy";
        document.querySelectorAll("[data-mode]").forEach((b) => {
            const on = b === btn;
            b.classList.toggle("is-active", on);
            b.setAttribute("aria-pressed", on);
        });
        stopAll();
    }),
);

document.querySelectorAll("[data-tab]").forEach((btn) =>
    btn.addEventListener("click", () => {
        document.querySelectorAll("[data-tab]").forEach((b) => {
            const on = b === btn;
            b.classList.toggle("is-active", on);
            b.setAttribute("aria-selected", on);
            $(`tab-${b.dataset.tab}`).hidden = !on;
        });
    }),
);

$("present-btn").addEventListener("click", (e) => {
    const on = document.body.classList.toggle("present");
    e.currentTarget.setAttribute("aria-pressed", on);
});

$("panic-btn").addEventListener("click", stopAll);
bleBtn.addEventListener("click", connectBLE);
$("clear-log-btn").addEventListener("click", clearLog);

// ==========================================================
// Marcador y cronómetro
// ==========================================================

let timerTotal = 60;
let timerLeft = 60;
let timerId = null;
const timerEl = $("timer");

function renderTimer() {
    const m = String(Math.floor(timerLeft / 60)).padStart(2, "0");
    const s = String(timerLeft % 60).padStart(2, "0");
    timerEl.textContent = `${m}:${s}`;
    timerEl.classList.toggle("is-done", timerLeft === 0);
    $("timer-toggle").innerHTML = timerId
        ? '<i data-lucide="pause"></i><span>Pausar</span>'
        : `<i data-lucide="play"></i><span>${timerLeft === timerTotal || timerLeft === 0 ? "Iniciar" : "Seguir"}</span>`;
    renderIcons();
}

function beep() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        osc.frequency.value = 880;
        osc.connect(ctx.destination);
        osc.start();
        setTimeout(() => {
            osc.stop();
            ctx.close();
        }, 500);
    } catch (e) {
        /* sin audio disponible */
    }
}

function stopTimer() {
    clearInterval(timerId);
    timerId = null;
}

function resetTimer() {
    stopTimer();
    timerLeft = timerTotal;
    renderTimer();
}

$("timer-toggle").addEventListener("click", () => {
    if (timerId) {
        stopTimer();
    } else {
        if (timerLeft === 0) timerLeft = timerTotal;
        timerId = setInterval(() => {
            timerLeft--;
            if (timerLeft <= 0) {
                timerLeft = 0;
                stopTimer();
                beep();
                stopAll();
                logMsg("¡Tiempo! STOP enviado al sumobot", "warn");
            }
            renderTimer();
        }, 1000);
    }
    renderTimer();
});

$("timer-reset").addEventListener("click", resetTimer);
$("timer-preset").addEventListener("change", (e) => {
    timerTotal = Number(e.target.value);
    resetTimer();
});

const scores = [0, 0];
document.querySelectorAll("[data-team]").forEach((btn) =>
    btn.addEventListener("click", () => {
        const i = Number(btn.dataset.team);
        scores[i] = Math.max(0, scores[i] + Number(btn.dataset.delta));
        $(`score-${i}`).textContent = scores[i];
    }),
);

// ==========================================================
// Inicio
// ==========================================================

updateSpeedLabel();
renderTimer();
renderIcons();
logMsg("Listo. Conecta el sumobot para empezar.", "info");
