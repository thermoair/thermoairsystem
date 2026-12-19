// thermoia_server.js
function crearRouterThermoIA({ supabase, ruta, limpio, ok, fallo, consultarGemini, siigoEditar = null }) {
  const express = require("express");
  const router = express.Router();

  const cache = new Map();
  const CACHE_TTL_MS = 90 * 1000;

  const NO_SON_PRODUCTO = new Set([
    "hola", "buenas", "buenos", "muestrame", "muestra", "dame", "ver", "lista", "listado",
    "tabla", "catalogo", "todos", "todas", "todo", "toda", "los", "las", "del", "donde",
    "cuanto", "cuantos", "caunto", "cuesta", "cuestan", "vale", "valen", "precio", "precios",
    "compra", "compran", "venta", "venden", "vende", "costo", "costos", "margen", "margenes",
    "ganancia", "ganancias", "stock", "hay", "tienen", "tenemos", "disponible", "disponibles",
    "que", "cual", "cuales", "como", "para", "con", "sin", "por", "una", "uno", "unos", "unas",
    "ese", "esa", "esto", "este", "esta", "eso", "esos", "esas", "mismo", "misma", "favor",
    "quien", "proveedor", "proveedores", "tambien", "ademas", "aqui", "ahora", "codigo", "codigos"
  ]);

  const aNumero = (v) => {
    if (v === null || v === undefined || v === "") return 0;
    const s = String(v).trim();
    if (!s) return 0;
    if (/^\$?\s*\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/[^\d]/g, "")) || 0;
    const n = parseFloat(s.replace(/[^\d,-]/g, "").replace(/\./g, "").replace(",", "."));
    return Number.isFinite(n) ? n : 0;
  };

  const aMoneda = (n) => "$" + Math.round(aNumero(n)).toLocaleString("es-CO");
  const tieneValor = (v) => aNumero(v) > 0;

  const primerNombre = (req, body) =>
    limpio(String(req?.yo?.nombre || body?.usuario_nombre || "").trim().split(/\s+/)[0], 30);

  const sinAcentos = (v) =>
    String(v || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

  const raiz = (t) => {
    if (t.length > 4 && t.endsWith("es")) return t.slice(0, -2);
    if (t.length > 3 && t.endsWith("s")) return t.slice(0, -1);
    return t;
  };

  function humanizar(desc) {
    const raw = String(desc || "").trim();
    if (!raw) return "Sin descripción";
    return raw
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/^./, (c) => c.toUpperCase())
      .replace(/\b([a-z]{1,3}\d+[a-z0-9-]*)\b/gi, (m) => m.toUpperCase());
  }

  function enriquecer(f) {
    const compraOk = tieneValor(f.precio_compra);
    const ventaOk = tieneValor(f.precio_venta);
    const compra = aNumero(f.precio_compra);
    const venta = aNumero(f.precio_venta);
    const ingresoNeto = venta * 0.9;
    return {
      codigo: f.codigo || "",
      categoria: f.categoria || "",
      descripcion: humanizar(f.descripcion),
      stock: aNumero(f.stock),
      precio_venta: ventaOk ? aMoneda(venta) : "Sin precio",
      precio_compra: compraOk ? aMoneda(compra) : "N/A",
      margen_neto: compraOk && ventaOk ? (((ingresoNeto - compra) / compra) * 100).toFixed(1) + "%" : "N/A",
      proveedor: f.proveedor || "N/A",
      siigo_id: f.siigo_id || null
    };
  }

  const ETIQUETAS_COL = {
    codigo: "Código",
    descripcion: "Descripción",
    precio_compra: "Compra",
    precio_venta: "Venta",
    margen_neto: "Margen",
    stock: "Stock",
    proveedor: "Proveedor"
  };

  function construirTabla(items, cols) {
    if (!items.length) return null;
    const base = cols.filter((k) => ETIQUETAS_COL[k]);
    if (!base.includes("codigo")) base.unshift("codigo");
    if (!base.includes("descripcion")) base.splice(1, 0, "descripcion");
    return {
      columnas: base.map((k) => ({ key: k, label: ETIQUETAS_COL[k], defaultSelected: true })),
      filas: items.map((x) => {
        const fila = {};
        for (const k of base) fila[k] = x[k] ?? "";
        return fila;
      })
    };
  }

  function extraerTerminosProducto(texto) {
    const tokens = sinAcentos(texto)
      .split(/[^a-z0-9/.-]+/)
      .filter((t) => t.length >= 3 && !NO_SON_PRODUCTO.has(t));
    return [...new Set(tokens.map(raiz))].filter((r) => r.length >= 3);
  }

  function detectarCamposRelevantes(qNorm) {
    const cols = ["codigo", "descripcion"];
    const pideCompra = /\b(compra|compran|costo|costos|donde|quien|proveedor)\b/.test(qNorm);
    const pideMargen = /\b(margen|margenes|ganancia|ganancias|utilidad|rentabilidad)\b/.test(qNorm);
    const pideVenta = /\b(venta|venden|cuesta|cuestan|vale|valen|precio|precios)\b/.test(qNorm);
    const pideProv = /\b(donde|quien|proveedor|proveedores|trae|pide)\b/.test(qNorm);

    if (pideCompra || pideMargen) cols.push("precio_compra");
    if (pideVenta || pideMargen || (!pideCompra && !pideProv)) cols.push("precio_venta");
    if (pideMargen) cols.push("margen_neto");
    cols.push("stock");
    if (pideProv) cols.push("proveedor");
    return [...new Set(cols)];
  }

  function compactarParaIA(items, cols) {
    const header = cols.join("|");
    const rows = items.map((x) => cols.map((k) => String(x[k] ?? "")).join("|"));
    return [header, ...rows].join("\n");
  }

  async function buscarEnBD(terminos, limit = 25) {
    const raices = Array.isArray(terminos) ? terminos : extraerTerminosProducto(terminos);
    if (!raices.length) return [];
    const cap = Math.min(Math.max(Number(limit) || 25, 1), 40);
    const ancla = raices[0];
    const rows =
      ok(
        await supabase
          .from("productos")
          .select("*")
          .or(
            [
              `codigo.ilike.%${ancla}%`,
              `descripcion.ilike.%${ancla}%`,
              `categoria.ilike.%${ancla}%`,
              `subcategoria.ilike.%${ancla}%`
            ].join(",")
          )
          .limit(120)
      ) || [];

    return rows
      .map((f) => {
        const hay = sinAcentos(`${f.codigo} ${f.categoria} ${f.subcategoria} ${f.descripcion} ${f.proveedor} ${f.codigo_prov}`);
        const score = raices.reduce((acc, r) => acc + (hay.includes(r) ? 1 : 0), 0);
        return { f, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, cap)
      .map((x) => enriquecer(x.f));
  }

  async function buscarPorCodigos(codigos) {
    const limpios = (Array.isArray(codigos) ? codigos : []).map((c) => limpio(c, 30).toUpperCase()).filter(Boolean).slice(0, 25);
    if (!limpios.length) return [];
    return (ok(await supabase.from("productos").select("*").in("codigo", limpios)) || []).map(enriquecer);
  }

  async function sincronizarSiigo(prod, precio) {
    if (typeof siigoEditar !== "function") return { ok: false, aviso: "" };
    try {
      await siigoEditar({ siigo_id: prod.siigo_id, code: prod.codigo, name: prod.descripcion, price: precio });
      return { ok: true, aviso: "" };
    } catch (e) {
      return { ok: false, aviso: `Supabase OK; Siigo pendiente: ${e.message}` };
    }
  }

  async function confirmarEdicionSiAplica(texto, ctxPrevio, nombre) {
    const pend = ctxPrevio?.pendiente_edicion;
    if (!pend || !/^(si|sí|dale|confirmo|hazlo|listo|de una|aplica)\b/i.test(texto.trim())) return null;
    const { codigo, campo, valor, descripcion } = pend;
    const actual = ok(await supabase.from("productos").select("*").eq("codigo", codigo).maybeSingle());
    ok(await supabase.from("productos").update({ [campo]: valor }).eq("codigo", codigo));
    const siigo = campo === "precio_venta" ? await sincronizarSiigo(actual || { codigo, descripcion }, valor) : { ok: false, aviso: "" };
    cache.clear();

    const valFmt = campo === "stock" ? `${valor} unidades` : aMoneda(valor);
    return {
      respuesta: `Listo${nombre ? `, ${nombre}` : ""}. Actualicé ${campo.replace("_", " ")} de ${humanizar(descripcion)} a ${valFmt}${siigo.ok ? " y quedó sincronizado con Siigo" : siigo.aviso ? `. ${siigo.aviso}` : ""}.`,
      contexto_actualizado: { codigos: [codigo], pendiente_edicion: null },
      herramientas: ["confirmacion_0_tokens"],
      consultas_sql: 2,
      tokens_usados: 0
    };
  }

  router.post("/asistente", ruta(async (req) => {
    const texto = limpio(req.body?.texto, 1200);
    if (!texto) throw fallo(400, "Escribe una consulta.");

    const qNorm = sinAcentos(texto);
    const nombre = primerNombre(req, req.body);
    const ctxPrevio = req.body?.contexto || {};
    const codigosPrevios = Array.isArray(ctxPrevio.codigos) ? ctxPrevio.codigos : [];
    const limite = Math.min(Math.max(Number(req.body?.ajustes?.limite) || 15, 1), 30);

    const conf = await confirmarEdicionSiAplica(texto, ctxPrevio, nombre);
    if (conf) return conf;

    const terminos = extraerTerminosProducto(texto);
    const colsRelevantes = detectarCamposRelevantes(qNorm);

    const cacheKey = JSON.stringify({ q: qNorm, ctx: codigosPrevios.slice(0, 6) });
    const hit = cache.get(cacheKey);
    if (hit && Date.now() - hit.ts < CACHE_TTL_MS && !ctxPrevio.pendiente_edicion) {
      return { ...hit.data, tokens_usados: 0, consultas_sql: 0, herramientas: ["cache_0_tokens"] };
    }

    let tokens = 0;
    let sqlCount = 0;
    let items = [];
    let ctxItems = [];

    // 1. Cargar contexto previo si existe
    if (codigosPrevios.length) {
      ctxItems = await buscarPorCodigos(codigosPrevios);
      sqlCount += 1;
      if (!terminos.length) {
        items = ctxItems;
      } else {
        const filtradosCtx = ctxItems.filter((x) => {
          const hay = sinAcentos(`${x.codigo} ${x.descripcion}`);
          return terminos.every((t) => hay.includes(t));
        });
        if (filtradosCtx.length) items = filtradosCtx;
      }
    }

    // 2. Si el contexto no acotó, buscamos en toda la tabla
    if (!items.length && terminos.length) {
      items = await buscarEnBD(terminos, limite);
      sqlCount += 1;
    }

    // 3. Fallback seguro: si había contexto previo y la búsqueda nueva no encontró nada,
    //    NO borramos el contexto; respondemos sobre lo que ya estábamos viendo.
    if (!items.length && ctxItems.length) {
      items = ctxItems;
    }

    // 4. Solo si sigue vacío (no había contexto ni resultados), 1 llamada mínima para corregir typo/sinónimo
    if (!items.length && typeof consultarGemini === "function") {
      const rePrompt = `1 palabra singular de producto (sin typos) para: "${texto}". JSON:{"q":""}`;
      const rawRe = await consultarGemini(rePrompt);
      tokens += Math.ceil((rePrompt.length + String(rawRe || "").length) / 4);
      try {
        const q = JSON.parse(rawRe).q;
        if (q) {
          items = await buscarEnBD(q, limite);
          sqlCount += 1;
        }
      } catch {}
    }

    if (!items.length) {
      return {
        respuesta: `No encontré eso en bodega${nombre ? `, ${nombre}` : ""}.`,
        contexto_actualizado: { codigos: codigosPrevios, pendiente_edicion: null },
        herramientas: ["sin_resultado"],
        consultas_sql: sqlCount,
        tokens_usados: tokens
      };
    }

    let respuesta = "";
    let mostrarTabla = items.length > 1;
    const compacto = compactarParaIA(items.slice(0, 12), colsRelevantes);

    if (typeof consultarGemini === "function") {
      const prompt = `Asistente ThermoAir (natural, breve, sin inventar N/A ni decir "puedes marcar filas"). Usuario:${nombre || "equipo"}.
Pregunta:"${texto}"
Datos:
${compacto}
JSON:{"r":"respuesta corta","t":${items.length > 1}}`;

      const raw = await consultarGemini(prompt);
      tokens += Math.ceil((prompt.length + String(raw || "").length) / 4);
      try {
        const p = JSON.parse(raw);
        if (p.r) respuesta = limpio(p.r, 500);
        if (typeof p.t === "boolean") mostrarTabla = p.t;
      } catch {}
    }

    if (!respuesta) {
      respuesta = items.length === 1
        ? `${items[0].descripcion}: venta ${items[0].precio_venta}, compra ${items[0].precio_compra}, margen ${items[0].margen_neto}, stock ${items[0].stock}.`
        : `Aquí tienes los datos actualizados de las ${items.length} referencias.`;
    }

    const salida = {
      respuesta,
      tabla: mostrarTabla && items.length > 1 ? construirTabla(items, colsRelevantes) : null,
      contexto_actualizado: {
        codigos: items.map((x) => x.codigo).filter(Boolean).slice(0, 20),
        pendiente_edicion: null
      },
      herramientas: ["asistente_compacto"],
      consultas_sql: sqlCount,
      tokens_usados: tokens
    };

    cache.set(cacheKey, { ts: Date.now(), data: salida });
    return salida;
  }));

  return router;
}

module.exports = { crearRouterThermoIA };