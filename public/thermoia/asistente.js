// /public/thermoia/asistente.js
(() => {
  const CACHE_KEY = "thermoia_cache_v2";
  const PREFS_KEY = "thermoia_prefs_v1";
  const CTX_KEY = "thermoia_ctx_v3";
  const TTL_MS = 3 * 60 * 1000;

  const $ = (id) => document.getElementById(id);

  const RUIDO_SET =
    window.THERMOIA_RUIDO?.RUIDO ||
    new Set([
      "hola", "buenas", "el", "la", "los", "las", "de", "y", "o", "si",
      "mano", "bro", "cuanto", "cuesta", "vale", "hay", "stock", "precio"
    ]);

  function normalizarConsulta(texto) {
    return String(texto || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function limpiarRuidoCliente(norm) {
    return norm.split(/\s+/).filter((tok) => tok && !RUIDO_SET.has(tok)).join(" ").trim();
  }

  function esOrdenOConfirmacion(norm) {
    return (
      /^(si|sí|dale|confirmo|hazlo|listo|de una|aplica|cambialo|actualizalo)\b/.test(norm) ||
      /\b(cambia|cambiale|cambiar|actualiza|actualizale|modifica|pon|ponle|deja|dejalo|sube|subele|baja|bajale|ajusta|ajustale)\b/.test(norm)
    );
  }

  function primerNombre(nombreCompleto) {
    const limpioNombre = String(nombreCompleto || "").trim();
    return limpioNombre ? limpioNombre.split(/\s+/)[0].slice(0, 40) : "";
  }

  function leerStorage(key, fallback) {
    try {
      const raw = sessionStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function guardarStorage(key, val) {
    try {
      sessionStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  const cache = leerStorage(CACHE_KEY, {});
  const prefsGuardadas = leerStorage(PREFS_KEY, null);
  let ctx = leerStorage(CTX_KEY, {
    entidad: "productos",
    codigos: [],
    ids: [],
    tema: "",
    intencion: "",
    pendiente_edicion: null
  });

  if (prefsGuardadas && window.estadoAsistente?.ajustes) {
    Object.assign(window.estadoAsistente.ajustes, prefsGuardadas);
  }

  function limpiarCacheCompleta() {
    Object.keys(cache).forEach((k) => delete cache[k]);
    guardarStorage(CACHE_KEY, cache);
  }

  const ATAJOS_LOCOS = [
    {
      match: /^(limpiar cache|borrar cache)$/,
      resolver: () => {
        limpiarCacheCompleta();
        ctx = { entidad: "productos", codigos: [], ids: [], tema: "", intencion: "", pendiente_edicion: null };
        guardarStorage(CTX_KEY, ctx);
        return {
          respuesta: "Memoria limpia.",
          tokens_usados: 0,
          consultas_sql: 0,
          herramientas: ["cache_local"],
          meta: "0 tokens"
        };
      }
    }
  ];

  function obtenerAjustesActuales() {
    const base = window.estadoAsistente?.ajustes || { detalle: "corto", limite: "10" };
    return {
      detalle: ["corto", "normal", "tecnico"].includes(base.detalle) ? base.detalle : "corto",
      limite: Math.min(Math.max(Number(base.limite) || 10, 1), 25)
    };
  }

  const formAjustes = $("formAjustes");
  if (formAjustes) {
    formAjustes.addEventListener("submit", () => guardarStorage(PREFS_KEY, obtenerAjustesActuales()));
  }

  window.ThermoAirAsistente = {
    async enviarConsulta(texto) {
      const limpioTexto = String(texto || "").trim().slice(0, 1200);
      const norm = normalizarConsulta(limpioTexto);
      const nucleo = limpiarRuidoCliente(norm) || norm;
      const ajustes = obtenerAjustesActuales();
      const nombreUsuario = primerNombre(window.estadoAsistente?.usuario);

      for (const atajo of ATAJOS_LOCOS) {
        if (atajo.match.test(norm)) return atajo.resolver();
      }

      const omitirCache = Boolean(ctx.pendiente_edicion) || esOrdenOConfirmacion(norm);
      const ctxFirma = `${ctx.entidad || "productos"}|${ctx.tema || ""}|${ctx.intencion || ""}|${(ctx.codigos || []).join(",")}|${(ctx.ids || []).join(",")}`;
      const claveCache = `${ajustes.detalle}|${ajustes.limite}|${ctxFirma}|${nucleo}`;

      if (!omitirCache) {
        const hit = cache[claveCache];
        if (hit && Date.now() - hit.ts < TTL_MS) {
          return { ...hit.data, tokens_usados: 0, consultas_sql: 0, meta: "0 tokens" };
        }
      }

      const res = await fetch("/api/asistente", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          texto: limpioTexto,
          usuario_nombre: nombreUsuario,
          contexto: ctx,
          ajustes
        })
      });

      const rawText = await res.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }

      if (res.status === 401) {
        location.href = "/index.html";
        throw new Error("Sesión expirada.");
      }
      if (!res.ok) {
        throw new Error(data.error || `Error al consultar el asistente (${res.status}).`);
      }

      if (data.contexto_actualizado) {
        ctx = {
          entidad: data.contexto_actualizado.entidad || ctx.entidad || "productos",
          codigos: Array.isArray(data.contexto_actualizado.codigos)
            ? data.contexto_actualizado.codigos.slice(0, 25)
            : ctx.codigos,
          ids: Array.isArray(data.contexto_actualizado.ids)
            ? data.contexto_actualizado.ids.slice(0, 25)
            : ctx.ids || [],
          tema: data.contexto_actualizado.tema ?? ctx.tema,
          intencion: data.contexto_actualizado.intencion ?? ctx.intencion,
          pendiente_edicion: "pendiente_edicion" in data.contexto_actualizado
            ? data.contexto_actualizado.pendiente_edicion
            : null
        };
        guardarStorage(CTX_KEY, ctx);
      }

      const herramientas = Array.isArray(data.herramientas) ? data.herramientas : [];
      if (
        herramientas.includes("edicion_directa_0_tokens") ||
        herramientas.includes("edicion_confirmada_0_tokens") ||
        herramientas.includes("confirmacion_0_tokens")
      ) {
        limpiarCacheCompleta();
      }

      const tokensUsados = Number(data.tokens_usados ?? 0) || 0;
      const salida = {
        ...data,
        tokens_usados: tokensUsados,
        consultas_sql: Number(data.consultas_sql ?? 1) || 1,
        meta: tokensUsados > 0 ? `${tokensUsados} tokens` : "0 tokens"
      };

      if (!omitirCache && !ctx.pendiente_edicion && !data.tabla) {
        cache[claveCache] = { ts: Date.now(), data: salida };
        guardarStorage(CACHE_KEY, cache);
      }

      return salida;
    }
  };
})();