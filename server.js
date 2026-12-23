require("dotenv").config();

const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const { createClient } = require("@supabase/supabase-js");

const app = express();
const PORT = process.env.PORT || 3000;
const TRES_DIAS = 3 * 24 * 60 * 60 * 1000;

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
const SESSION_SECRET = process.env.SESSION_SECRET || "cambiar_este_secreto_en_render";

if (!SUPABASE_URL || !SUPABASE_KEY) console.error("Faltan SUPABASE_URL o SUPABASE_SECRET_KEY.");

const supabase = SUPABASE_URL && SUPABASE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } })
  : null;

app.disable("x-powered-by");
app.use(express.json({ limit: "6mb" }));

// CSP base para tu app (no afecta extensiones, pero evita bloqueos en tus vistas)
app.use((req, res, next) => {
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "img-src 'self' data: blob: https:",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "script-src 'self' 'unsafe-inline'",
      "connect-src 'self' https:",
      "manifest-src 'self'"
    ].join("; ")
  );
  next();
});

app.get("/ping", (req, res) => res.status(200).send("OK"));

// Manifest en la raíz (junto a server.js) con MIME type correcto
app.get("/manifest.webmanifest", (req, res) => {
  const manifestPath = path.join(__dirname, "manifest.webmanifest");
  if (!fs.existsSync(manifestPath)) {
    return res.status(404).type("application/manifest+json").send("{}");
  }
  res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.sendFile(manifestPath);
});

// Rutas de respaldo para iconos estándar si el navegador los solicita en la raíz
app.get("/favicon.ico", (req, res) => {
  const svgPath = path.join(__dirname, "recursos", "logo", "Isologo_ThermoAir.svg");
  const icoPath = path.join(__dirname, "public", "favicon.ico");
  if (fs.existsSync(icoPath)) {
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.sendFile(icoPath);
  }
  if (fs.existsSync(svgPath)) {
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.sendFile(svgPath);
  }
  return res.status(204).end();
});

app.get("/apple-touch-icon.png", (req, res) => {
  const pngPath = path.join(__dirname, "recursos", "logo", "icon-192.png");
  if (fs.existsSync(pngPath)) {
    res.setHeader("Cache-Control", "public, max-age=3600");
    return res.sendFile(pngPath);
  }
  return res.status(204).end();
});

app.use(express.static(path.join(__dirname, "public")));
app.use(
  "/recursos",
  express.static(path.join(__dirname, "recursos"), {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith(".svg")) {
        res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      }
      res.setHeader("Cache-Control", "public, max-age=3600");
    }
  })
);

/* ---------- Utilidades ---------- */
const limpio = (v, max) => String(v || "").trim().slice(0, max);
const sha256 = (v) => crypto.createHash("sha256").update(String(v)).digest("hex");
const num = (v) => parseFloat(String(v ?? "").replace(/\./g, "").replace(",", ".")) || 0;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const fallo = (status, msg) => Object.assign(new Error(msg), { status });

const ahoraBogota = () => {
  const d = new Date();
  return {
    fecha: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(d),
    hora: new Intl.DateTimeFormat("en-GB", { timeZone: "America/Bogota", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(d)
  };
};

/* ---------- Sesión ---------- */
const firmar = (payload) => crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("base64url");

function crearTokenSesion(u) {
  const payload = Buffer.from(JSON.stringify({
    id: u.id, usuario: u.usuario,
    nombre: [u.nombre, u.apellido].filter(Boolean).join(" ").trim() || u.usuario,
    cargo: u.cargo || "", exp: Date.now() + TRES_DIAS
  })).toString("base64url");
  return `${payload}.${firmar(payload)}`;
}

function leerCookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map((p) => p.trim()).filter(Boolean).map((p) => {
    const i = p.indexOf("=");
    return i === -1 ? [p, ""] : [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
  }));
}

function obtenerSesion(req) {
  const token = leerCookies(req).ta_session;
  if (!token || !token.includes(".")) return null;
  const [payload, firma] = token.split(".");
  const esperada = firmar(payload);
  if (!payload || !firma || firma.length !== esperada.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(firma), Buffer.from(esperada))) return null;
  try {
    const datos = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return datos.exp && Date.now() <= datos.exp ? datos : null;
  } catch { return null; }
}

// Envoltorio de rutas protegidas: exige sesión, captura errores y responde JSON
const ruta = (fn) => async (req, res) => {
  req.yo = obtenerSesion(req);
  if (!req.yo) return res.status(401).json({ error: "Inicia sesión." });
  try { res.json((await fn(req)) || { correcto: true }); }
  catch (e) { console.error(e.message); res.status(e.status || 500).json({ error: e.message }); }
};

/* ---------- Registro / Login ---------- */
const passwordCoincide = (ingresada, guardada) =>
  Boolean(guardada) && (ingresada === guardada || sha256(ingresada) === String(guardada).toLowerCase());

const limpiarNombre = (v) => String(v ?? "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/[^a-zA-Z\s]/g, " ").replace(/\s+/g, " ").trim();

function generarUsuarioBase(nombreRaw, apellidoRaw, ccLimpia, fechaNac) {
  const pNom = limpiarNombre(nombreRaw).toLowerCase().split(" ").filter(Boolean);
  const pApe = limpiarNombre(apellidoRaw).toLowerCase().split(" ").filter(Boolean);
  const pFec = String(fechaNac || "").split("-");
  if (!pNom.length || !pApe.length || ccLimpia.length < 2 || pFec.length !== 3) return "";
  return `${pNom[0][0].toUpperCase()}${pNom.length > 1 ? pNom[1][0].toLowerCase() : ""}${pApe[0]}${pFec[2].padStart(2, "0")}${ccLimpia.slice(-2)}`;
}

async function usuarioUnico(base) {
  let candidato = base;
  for (let i = 1; i <= 50; i++) {
    if (!ok(await supabase.from("colaboradores").select("id").ilike("usuario", candidato).maybeSingle())) return candidato;
    candidato = `${base}${i + 1}`;
  }
  throw fallo(409, "No se pudo asignar un usuario único.");
}

app.post("/api/usuarios/registro", async (req, res) => {
  try {
    if (!supabase) return res.status(500).json({ error: "Falta conexión a Supabase." });
    const nombre = limpio(req.body.nombre, 80), apellido = limpio(req.body.apellido, 80);
    const cc = String(req.body.cc || "").replace(/\D/g, "");
    const fecha_nacimiento = /^\d{4}-\d{2}-\d{2}$/.test(req.body.fecha_nacimiento || "") ? req.body.fecha_nacimiento : null;
    if (!nombre || !apellido || cc.length < 4 || !fecha_nacimiento) return res.status(400).json({ error: "Completa nombre, apellido, documento y fecha de nacimiento." });
    const base = generarUsuarioBase(nombre, apellido, cc, fecha_nacimiento);
    if (!base) return res.status(400).json({ error: "Datos inválidos para generar usuario." });
    const usuario = await usuarioUnico(base);
    const data = ok(await supabase.from("colaboradores").insert([{
      nombre, apellido, cc, telefono: limpio(req.body.telefono, 30) || null, correo: limpio(req.body.correo, 120) || null,
      fecha_nacimiento, direccion: null, ciudad: null, cargo: null, activo: true, usuario, password_hash: sha256(cc)
    }]).select("id, usuario").single());
    res.status(201).json({ ok: true, id: data.id, usuario: data.usuario });
  } catch (err) { res.status(err.status || 500).json({ error: err.message || "Error al registrar usuario." }); }
});

app.post("/api/login", async (req, res) => {
  try {
    if (!supabase) return res.status(500).json({ error: "Falta conexión a Supabase." });
    const usuario = String(req.body.usuario || "").trim(), password = String(req.body.password || "");
    if (!usuario || !password) return res.status(400).json({ error: "Ingresa tu usuario y contraseña." });
    const col = ok(await supabase.from("colaboradores").select("id, nombre, apellido, usuario, password_hash, cargo, activo").ilike("usuario", usuario).maybeSingle());
    if (!col || col.activo === false) return res.status(401).json({ error: "Usuario inactivo o no encontrado." });
    if (!passwordCoincide(password, col.password_hash)) return res.status(401).json({ error: "Credenciales incorrectas." });
    res.cookie("ta_session", crearTokenSesion(col), {
      httpOnly: true, sameSite: "lax", secure: req.secure || req.headers["x-forwarded-proto"] === "https", maxAge: TRES_DIAS, path: "/"
    });
    res.json({ autenticado: true, id: col.id, usuario: col.usuario, nombre: [col.nombre, col.apellido].filter(Boolean).join(" ").trim() || col.usuario, cargo: col.cargo || "" });
  } catch (err) { res.status(500).json({ error: "Error interno al iniciar sesión." }); }
});

app.get("/api/sesion", (req, res) => {
  const s = obtenerSesion(req);
  if (!s) return res.status(401).json({ autenticado: false });
  res.json({ autenticado: true, id: s.id, usuario: s.usuario, nombre: s.nombre, cargo: s.cargo });
});

app.post("/api/logout", (req, res) => { res.clearCookie("ta_session", { path: "/" }); res.json({ correcto: true }); });

/* ---------- Estado ---------- */
function tipoClave(k = "") {
  if (k.startsWith("sb_")) return k.split("_").slice(0, 2).join("_");
  try { return JSON.parse(Buffer.from(k.split(".")[1], "base64url")).role; } catch { return "clave no reconocida"; }
}
console.log("Tipo de clave Supabase:", tipoClave(SUPABASE_KEY));

app.get("/api/estado", (req, res) => res.json({
  tipoClave: tipoClave(SUPABASE_KEY), geminiConfigurado: Boolean(process.env.GEMINI_API_KEY), supabaseConfigurado: Boolean(supabase)
}));

/* ---------- Gemini ---------- */
const MODELOS = (process.env.GEMINI_MODELS || "gemini-3.8-flash,gemini-3.5-flash-lite,gemini-3.1-pro-preview").split(",").map((m) => m.trim()).filter(Boolean);

async function consultarGemini(prompt) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("Falta GEMINI_API_KEY.");
  let ultimoError = "No se pudo consultar Gemini.";
  for (const modelo of MODELOS) {
    for (let intento = 1; intento <= 2; intento++) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent?key=${apiKey}`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, responseMimeType: "application/json" } })
        });
        const datos = await r.json();
        if (r.ok) {
          const texto = datos.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("");
          if (!texto) throw new Error("Gemini devolvió una respuesta vacía.");
          return texto;
        }
        ultimoError = datos.error?.message || `Error HTTP ${r.status}`;
        if (r.status !== 429 && r.status !== 503) break;
        await esperar(1800);
      } catch (e) { ultimoError = e.message; await esperar(1000); }
    }
  }
  throw new Error(ultimoError);
}

function contextoFecha() {
  const zona = "America/Bogota", ahora = new Date();
  const iso = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: zona }).format(d);
  const dia = (d) => new Intl.DateTimeFormat("es-CO", { timeZone: zona, weekday: "long" }).format(d);
  const hora = (d) => new Intl.DateTimeFormat("es-CO", { timeZone: zona, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ahora);
  const calendario = Array.from({ length: 35 }, (_, i) => { const d = new Date(ahora.getTime() + i * 86400000); return `${dia(d)} ${iso(d)}`; }).join("\n");
  return `Hoy es ${dia(ahora)} ${iso(ahora)}, son las ${hora} en Colombia.\nCALENDARIO:\n${calendario}`;
}

/* ---------- Siigo (conexión) ---------- */
const SIIGO = {
  url: "https://api.siigo.com", user: process.env.SIIGO_USERNAME, key: process.env.SIIGO_ACCESS_KEY,
  partner: process.env.SIIGO_PARTNER_ID || "ThermoAirApp",
  grupo: Number(process.env.SIIGO_ACCOUNT_GROUP || 119), impuesto: Number(process.env.SIIGO_TAX_ID || 1249)
};
let siigoToken = null, siigoTokenExp = 0;

async function siigoLogin() {
  if (!SIIGO.user || !SIIGO.key) throw new Error("Faltan SIIGO_USERNAME o SIIGO_ACCESS_KEY.");
  const r = await fetch(`${SIIGO.url}/auth/v1/login`, {
    method: "POST", headers: { "Content-Type": "application/json", "Partner-Id": SIIGO.partner },
    body: JSON.stringify({ username: SIIGO.user, access_key: SIIGO.key })
  });
  if (!r.ok) throw new Error(`Autenticación Siigo falló: ${await r.text()}`);
  const d = await r.json();
  siigoToken = d.access_token;
  siigoTokenExp = Date.now() + 12 * 60 * 60 * 1000;
}

async function siigoFetch(rRuta, opts = {}, reintento = true) {
  if (!siigoToken || Date.now() > siigoTokenExp) await siigoLogin();
  const r = await fetch(SIIGO.url + rRuta, {
    ...opts, headers: { "Content-Type": "application/json", Authorization: `Bearer ${siigoToken}`, "Partner-Id": SIIGO.partner, ...(opts.headers || {}) }
  });
  if (r.status === 401 && reintento) { siigoToken = null; return siigoFetch(rRuta, opts, false); }
  if (r.status === 429 && reintento) { await esperar(3000); return siigoFetch(rRuta, opts, false); }
  const texto = await r.text();
  let datos; try { datos = JSON.parse(texto); } catch { datos = texto; }
  if (!r.ok) throw new Error(`Siigo ${r.status}: ${typeof datos === "string" ? datos : JSON.stringify(datos)}`);
  return datos;
}

/* ---------- Módulos ---------- */
const ctx = { app, supabase, ruta, limpio, num, ok, fallo, esperar, ahoraBogota, consultarGemini, contextoFecha, siigoFetch, SIIGO, TRES_DIAS };

const { crearRouterThermoIA } = require("./thermoia_server");
app.use("/api", crearRouterThermoIA(ctx));

require("./herramientas")(ctx);

app.listen(PORT, () => console.log(`ThermoAir Tasks: http://localhost:${PORT}`));