// Lógica de las herramientas: pendientes, almacén, buses/visitas y productos.
// Se carga desde server.js: require("./herramientas")(ctx)

module.exports = function ({ app, supabase, ruta, limpio, num, ok, fallo, ahoraBogota, consultarGemini, contextoFecha, siigoFetch, SIIGO, TRES_DIAS }) {

  const norm = (v) => String(v ?? "").replace(/\u00A0/g, " ").trim().toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
    const prodIdOf = (p) => p?.row_id ?? p?.id ?? null;
  // Cantidades/stock: un Number se respeta tal cual (1.5 = 1.5). Con texto, la coma es el decimal.
  const numDec = (v) => {
    if (typeof v === "number") return v;
    let s = String(v ?? "").trim().replace(/\s+/g, "");
    if (!s) return NaN;
    if (s.includes(",")) s = s.replace(/\./g, "").replace(",", ".");
    return Number(s);
  };
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  /* ======================= PENDIENTES ======================= */
  const COLORES = ["#DBEAFE", "#DCFCE7", "#FEF9C3", "#FFEDD5", "#FFE4E6", "#F3E8FF", "#CFFAFE", "#F1F5F9"];
  const TABLAS = { e: "escritorio", t: "tablon" };
  const DUENO = { e: "usuario_id", t: "creado_por" };

  const aNota = (f, k, yo) => ({
    id: k + f.id, titulo: f.titulo, descripcion: f.descripcion || "", responsable: f.responsable || "",
    categoriaId: f.categoria_id, prioridad: f.prioridad, estado: f.estado,
    fecha: f.fecha_limite || "", hora: f.hora ? f.hora.slice(0, 5) : "",
    eliminada: f.eliminada, publica: k === "t", mia: String(f[DUENO[k]]) === String(yo.id)
  });

  const misCategorias = async (yo) => ok(await supabase.from("tarea_categorias").select("*").eq("usuario_id", yo.id));

  function columnas(d, categorias) {
    const titulo = limpio(d.titulo, 140);
    if (!titulo) throw fallo(400, "El pendiente necesita un título.");
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(d.fecha || "") ? d.fecha : null;
    const cat = categorias.find((c) => c.id === Number(d.categoriaId));
    return {
      titulo, descripcion: limpio(d.descripcion, 1000), responsable: limpio(d.responsable, 80),
      categoria_id: cat ? cat.id : null,
      prioridad: ["baja", "media", "alta", "urgente"].includes(d.prioridad) ? d.prioridad : "media",
      estado: ["pendiente", "en-proceso", "completada"].includes(d.estado) ? d.estado : "pendiente",
      fecha_limite: fecha, hora: fecha && /^([01]\d|2[0-3]):[0-5]\d$/.test(d.hora || "") ? d.hora : null
    };
  }

  async function purgar() {
    const limite = new Date(Date.now() - TRES_DIAS).toISOString();
    for (const tabla of Object.values(TABLAS)) {
      ok(await supabase.from(tabla).delete().not("eliminada", "is", null).lt("eliminada", limite));
    }
  }

  app.get("/api/datos", ruta(async ({ yo }) => {
    await purgar();
    const [propias, publicas, cats] = await Promise.all([
      ok(await supabase.from("escritorio").select("*").eq("usuario_id", yo.id).order("creado_en", { ascending: false })),
      ok(await supabase.from("tablon").select("*").order("creado_en", { ascending: false })),
      ok(await supabase.from("tarea_categorias").select("*"))
    ]);
    return {
      yo: yo.nombre,
      tareas: [...propias.map((f) => aNota(f, "e", yo)), ...publicas.map((f) => aNota(f, "t", yo)).filter((t) => !t.eliminada || t.mia)],
      categorias: cats.map((c) => ({ ...c, mia: String(c.usuario_id) === String(yo.id) }))
    };
  }));

  app.post("/api/chat", ruta(async ({ yo, body }) => {
    const texto = limpio(body.texto, 1200);
    if (!texto) throw fallo(400, "Escribe un mensaje.");
    const cats = await misCategorias(yo);
    const raw = await consultarGemini(`Eres el asistente de pendientes de ThermoAir (climatización y transporte).
${contextoFecha()}
Usuario que escribe: ${yo.nombre}
Categorías disponibles: ${JSON.stringify(cats)}
MENSAJE: ${texto}
Devuelve solo JSON: {"respuesta":"confirmación corta y natural","tareas":[{"titulo":"","descripcion":"","responsable":"","categoriaId":null,"prioridad":"baja|media|alta|urgente","fecha":"YYYY-MM-DD o vacío","hora":"HH:MM o vacío"}]}
Reglas: responsable por defecto ${yo.nombre}; semana lun-dom; usa fechas del CALENDARIO; hora solo si se menciona; prioridad por urgencia/importancia o "media"; categoriaId si encaja o null; no inventes datos; en "respuesta" llámalos siempre "pendientes".`);
    const limpioJson = String(raw || "").replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const salida = JSON.parse(limpioJson);
    const filas = (salida.tareas || []).map((t) => ({ ...columnas(t, cats), usuario_id: yo.id }));
    if (filas.length) ok(await supabase.from("escritorio").insert(filas));
    return { respuesta: limpio(salida.respuesta, 600) || `Listo, creé ${filas.length} pendiente(s).` };
  }));

  app.patch("/api/tareas/:key", ruta(async ({ yo, body, params }) => {
    const k = params.key[0], id = Number(params.key.slice(1));
    if (!TABLAS[k] || !Number.isFinite(id)) throw fallo(404, "No se encontró ese pendiente.");
    const fila = ok(await supabase.from(TABLAS[k]).select("*").eq("id", id).eq(DUENO[k], yo.id).maybeSingle());
    if (!fila) throw fallo(404, "No se encontró ese pendiente o no es tuyo.");
    const destino = "publica" in body ? (body.publica ? "t" : "e") : k;
    const nueva = columnas({ ...aNota(fila, k, yo), ...body }, await misCategorias(yo));
    nueva.eliminada = "papelera" in body ? (body.papelera ? new Date().toISOString() : null) : fila.eliminada;
    if (destino === "t") nueva.actualizado_en = new Date().toISOString();
    if (destino === k) ok(await supabase.from(TABLAS[k]).update(nueva).eq("id", id));
    else {
      ok(await supabase.from(TABLAS[destino]).insert({ ...nueva, [DUENO[destino]]: yo.id, creado_en: fila.creado_en }));
      ok(await supabase.from(TABLAS[k]).delete().eq("id", id));
    }
    return { ok: true };
  }));

  app.delete(["/api/papelera", "/api/papelera/:key"], ruta(async ({ yo, params }) => {
    for (const [k, tabla] of Object.entries(TABLAS)) {
      if (params.key && params.key[0] !== k) continue;
      let q = supabase.from(tabla).delete().eq(DUENO[k], yo.id).not("eliminada", "is", null);
      if (params.key) q = q.eq("id", Number(params.key.slice(1)));
      ok(await q);
    }
    return { ok: true };
  }));

  app.post("/api/categorias", ruta(async ({ yo, body }) => {
    const titulo = limpio(body.titulo, 60);
    if (!titulo) throw fallo(400, "Falta el título.");
    ok(await supabase.from("tarea_categorias").insert({
      usuario_id: yo.id, titulo, descripcion: limpio(body.descripcion, 300), color: COLORES.includes(body.color) ? body.color : COLORES[0]
    }));
    return { ok: true };
  }));

  app.delete("/api/categorias/:id", ruta(async ({ yo, params }) => {
    ok(await supabase.from("tarea_categorias").delete().eq("id", Number(params.id)).eq("usuario_id", yo.id));
    return { ok: true };
  }));

  /* ======================= ALMACÉN ======================= */
  const MAX_DIAS_ALMACEN = 92;
  const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
  const sumarDias = (f, d) => { const t = new Date(`${f}T12:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  const difDias = (a, b) => Math.round((new Date(`${b}T12:00:00Z`) - new Date(`${a}T12:00:00Z`)) / 864e5);

  const TIPOS_SALIDA = ["SALIDA", "RETIRO", "CONSUMO", "BAJA", "DEVOLUCION_PROVEEDOR", "AJUSTE_SALIDA", "BAJA_ELIMINACION"];
  const esTipoSalida = (t) => {
    const x = String(t || "").toLowerCase().trim();
    if (x === "salida") return true;
    if (x === "ingreso") return false;
    const u = x.toUpperCase();
    return TIPOS_SALIDA.includes(u) || ["SALIDA", "RETIRO", "BAJA"].some((k) => u.includes(k));
  };
  const normalizarTipoAlmacen = (tipo) => (esTipoSalida(tipo) ? "salida" : "ingreso");

  const porLotes = async (ids, fn, n = 150) => {
    if (!ids.length) return [];
    const partes = [];
    for (let i = 0; i < ids.length; i += n) partes.push(ids.slice(i, i + n));
    return (await Promise.all(partes.map(fn))).flat();
  };
  const unicos = (arr) => [...new Set(arr.filter((x) => x !== null && x !== undefined && x !== ""))];

  const moverStock = async (pid, delta) => {
    const p = ok(await supabase.from("productos").select("stock").eq("row_id", pid).maybeSingle());
    if (p) ok(await supabase.from("productos").update({ stock: String(r2(Number(p.stock || 0) + delta)) }).eq("row_id", pid));
  };

  async function registrarMovimientoAlmacen({
    tipo_movimiento, producto_id, cantidad, costo_unitario = null, colaborador_id = null,
    registrado_por = null, referencia = null, observacion = null, fecha = null, hora = null, visita_id = null, trabajo_id = null
  }) {
    const actual = ahoraBogota();
    const rawTipo = limpio(tipo_movimiento, 40);
    const tipoDb = normalizarTipoAlmacen(rawTipo);
    const etiquetaExtra = rawTipo && rawTipo.toLowerCase() !== tipoDb ? `[${rawTipo.toUpperCase()}]` : "";
    const obsFinal = [etiquetaExtra, limpio(observacion, 500)].filter(Boolean).join(" ").slice(0, 500) || null;

    const payload = {
      tipo_movimiento: tipoDb,
      producto_id: Number(producto_id),
      colaborador_id: colaborador_id ? Number(colaborador_id) : null,
      registrado_por: registrado_por ? Number(registrado_por) : null,
      cantidad: Number(cantidad),
      costo_unitario: costo_unitario !== null && costo_unitario !== undefined && costo_unitario !== "" ? Number(costo_unitario) : null,
      fecha: FECHA_RE.test(fecha || "") ? fecha : actual.fecha,
      hora: /^\d{2}:\d{2}(:\d{2})?$/.test(hora || "") ? hora : actual.hora,
      referencia: limpio(referencia, 120) || null,
      visita_id: visita_id ? Number(visita_id) : null,
      trabajo_id: trabajo_id || null,
      observacion: obsFinal
    };
    return ok(await supabase.from("almacen").insert([payload]).select("*").single());
  }

const COLS_MOV = "id, tipo_movimiento, producto_id, colaborador_id, registrado_por, cantidad, fecha, hora, referencia, observacion, visita_id";

  const visitaAbierta = async (id) => {
    const v = ok(await supabase.from("visitas").select("id, bus_id, generico, fecha_salida").eq("id", Number(id)).maybeSingle());
    if (!v) throw fallo(404, "Visita no encontrada.");
    if (v.fecha_salida) throw fallo(409, "Esa visita ya está cerrada.");
    return v;
  };
  const etiquetaBus = async (bus_id, generico) => {
    if (!bus_id && generico) return "BUS GENÉRICO " + generico;
    if (!bus_id) return null;
    const b = ok(await supabase.from("buses").select("placa, nombre").eq("id", bus_id).maybeSingle());
    if (!b) return null;
    return b.nombre && b.placa ? `${b.nombre} · ${b.placa}` : (b.placa || b.nombre || null);
  };
  async function movimientosRango(desde, hasta, query) {
    const todo = [];
    for (let ini = 0; ini < 50000; ini += 1000) {
      let q = supabase.from("almacen").select(COLS_MOV)
        .gte("fecha", desde).lte("fecha", hasta)
        .order("fecha", { ascending: false }).order("hora", { ascending: false }).order("id", { ascending: false })
        .range(ini, ini + 999);
      if (query.producto_id) q = q.eq("producto_id", Number(query.producto_id));
      if (query.tipo_movimiento) q = q.eq("tipo_movimiento", normalizarTipoAlmacen(query.tipo_movimiento));
      const lote = ok(await q);
      todo.push(...lote);
      if (lote.length < 1000) break;
    }
    return todo;
  }

  app.get("/api/almacen", ruta(async ({ query }) => {
    const hoy = ahoraBogota().fecha;
    let hasta = FECHA_RE.test(query.hasta || "") ? query.hasta : hoy;
    let desde = FECHA_RE.test(query.desde || "") ? query.desde : hasta;
    if (desde > hasta) [desde, hasta] = [hasta, desde];
    if (difDias(desde, hasta) > MAX_DIAS_ALMACEN) desde = sumarDias(hasta, -MAX_DIAS_ALMACEN);

    const movimientos = await movimientosRango(desde, hasta, query);
    const idsProd = unicos(movimientos.map((m) => m.producto_id));
    const idsCol = unicos(movimientos.flatMap((m) => [m.colaborador_id, m.registrado_por]));

    const [prods, cols] = await Promise.all([
      porLotes(idsProd, async (ids) => ok(await supabase.from("productos").select("row_id, codigo, descripcion").in("row_id", ids))),
      porLotes(idsCol, async (ids) => ok(await supabase.from("colaboradores").select("id, nombre, apellido, usuario").in("id", ids)))
    ]);
    const prodMap = new Map(prods.map((p) => [String(prodIdOf(p)), p]));
    const colMap = new Map(cols.map((c) => [String(c.id), [c.nombre, c.apellido].filter(Boolean).join(" ").trim() || c.usuario]));

    return {
      desde, hasta,
      movimientos: movimientos.map((m) => {
        const p = prodMap.get(String(m.producto_id));
        return {
          ...m,
          codigo: p?.codigo || null,
          descripcion: p?.descripcion || null,
          colaborador_nombre: m.colaborador_id ? (colMap.get(String(m.colaborador_id)) || null) : null,
          registrado_por_nombre: m.registrado_por ? (colMap.get(String(m.registrado_por)) || null) : null
        };
      })
    };
  }));

  async function catalogoProductos() {
    const todo = [];
    for (let a = 0; a < 50000; a += 1000) {
      const lote = ok(
        await supabase
          .from("productos")
          .select("row_id, codigo, descripcion")
          .order("codigo", { ascending: true })
          .order("row_id", { ascending: true })
          .range(a, a + 999)
      );
      const filas = Array.isArray(lote) ? lote : (lote?.data || []);
      todo.push(...filas.map((p) => ({ ...p, id: p.row_id })));
      if (filas.length < 1000) break;
    }
    return todo;
  }

  app.get("/api/almacen/productos", ruta(async () => ({ productos: await catalogoProductos() })));

  app.get("/api/almacen/receptores", ruta(async () => {
    const [cols, visitas] = await Promise.all([
      ok(await supabase.from("colaboradores").select("id, nombre, apellido, usuario, cargo, activo")),
      ok(await supabase.from("visitas").select("id, bus_id, generico").is("fecha_salida", null).order("id", { ascending: false }))
    ]);
    const tecnicos = cols
      .filter((c) => c.activo !== false && c.activo !== "false" && norm(c.cargo) === "TECNICO")
      .map(({ id, nombre, apellido, usuario }) => ({ id, nombre, apellido, usuario }));

    const idsBus = unicos(visitas.map((v) => v.bus_id));
    const buses = await porLotes(idsBus, async (ids) => ok(await supabase.from("buses").select("id, placa, nombre, cliente_id").in("id", ids)));
    const clientes = await porLotes(unicos(buses.map((b) => b.cliente_id)), async (ids) => ok(await supabase.from("clientes").select("id, nombre").in("id", ids)));
    const mCli = new Map(clientes.map((c) => [String(c.id), c.nombre]));
    const mBus = new Map(buses.map((b) => [String(b.id), b]));

    const vehiculos = [];
    for (const v of visitas) {
      const b = v.bus_id ? mBus.get(String(v.bus_id)) : { id: null, nombre: "BUS GENÉRICO " + v.generico }; if (!b) continue;
      const nombre = b.nombre || mCli.get(String(b.cliente_id)) || "", placa = b.placa || "";
      if (!(nombre || placa)) continue;
      vehiculos.push({ visita_id: v.id, bus_id: b.id, nombre, placa });
    }
    return { tecnicos, vehiculos };
  }));

  app.post("/api/almacen", ruta(async ({ yo, body }) => {
    const tipo_movimiento = limpio(body.tipo_movimiento || body.tipo, 40).toUpperCase();
    if (!tipo_movimiento) throw fallo(400, "El tipo de movimiento es obligatorio.");

        const cantidad = r2(numDec(body.cantidad));
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw fallo(400, "La cantidad debe ser mayor a 0.");

    let producto = null;
    if (body.producto_id) {
      producto = ok(await supabase.from("productos").select("*").eq("row_id", Number(body.producto_id)).maybeSingle());
    } else if (body.codigo) {
      producto = ok(await supabase.from("productos").select("*").eq("codigo", limpio(body.codigo, 60)).maybeSingle());
    }
    if (!producto) throw fallo(404, "Producto no encontrado.");

    const prodId = prodIdOf(producto);
    if (!prodId) throw fallo(400, "El producto no tiene identificador válido.");

    const esSalida = esTipoSalida(tipo_movimiento);
    let visita_id = null, referencia = body.referencia || body.bus || null;
    if (esSalida && body.visita_id) {
      const v = await visitaAbierta(body.visita_id);
      visita_id = v.id; referencia = await etiquetaBus(v.bus_id, v.generico);
    }
    const stockActual = Number(producto.stock || 0);
        const stockNuevo = r2(stockActual + (esSalida ? -cantidad : cantidad));

    const costoRaw = body.costo_unitario !== undefined && body.costo_unitario !== null && body.costo_unitario !== ""
      ? num(body.costo_unitario)
      : (producto.precio_compra ?? null);

    const movimiento = await registrarMovimientoAlmacen({
      tipo_movimiento, producto_id: prodId,
      colaborador_id: body.colaborador_id || null, registrado_por: yo.id,
      cantidad, costo_unitario: costoRaw,
      referencia, visita_id,
      visita_id: visita_id || null,
      observacion: body.observacion || body.recibe || null,
      fecha: body.fecha || null, hora: body.hora || null
    });

    const updProd = { stock: String(stockNuevo) };
    if (!esSalida && costoRaw && costoRaw > 0) {
      updProd.precio_compra = String(costoRaw);
      updProd.fecha_precio = movimiento.fecha;
    }
    ok(await supabase.from("productos").update(updProd).eq("row_id", prodId));

    return { ok: true, movimiento, stock: stockNuevo };
  }));

    app.patch("/api/almacen/:id", ruta(async ({ body, params }) => {
    const id = Number(params.id);
    const m = ok(await supabase.from("almacen").select("*").eq("id", id).maybeSingle());
    if (!m) throw fallo(404, "Movimiento no encontrado.");
    if (!esTipoSalida(m.tipo_movimiento)) throw fallo(400, "Solo se pueden editar salidas.");

    const cantidad = r2(numDec(body.cantidad));
    if (!(cantidad > 0)) throw fallo(400, "La cantidad debe ser mayor a 0.");
    const prodNuevo = Number(body.producto_id || m.producto_id);
    const leerProd = async (pid) => ok(await supabase.from("productos").select("row_id, stock").eq("row_id", pid).maybeSingle());
    const nuevo = await leerProd(prodNuevo);
    if (!nuevo) throw fallo(404, "Producto no encontrado.");

    let visita_id = body.visita_id ? Number(body.visita_id) : null;
    let referencia = limpio(body.referencia, 120) || null;
    if (visita_id && visita_id !== Number(m.visita_id)) {
      const v = await visitaAbierta(visita_id);
      referencia = await etiquetaBus(v.bus_id, v.generico);
    }
    const etiqueta = String(m.observacion || "").match(/^\[[A-Z_]+\]/)?.[0] || "";
    const texto = limpio(body.observacion, 500).replace(/^\[[A-Z_]+\]\s*/i, "");

    ok(await supabase.from("almacen").update({
      producto_id: prodNuevo, cantidad, visita_id, referencia,
      colaborador_id: body.colaborador_id ? Number(body.colaborador_id) : null,
      observacion: [etiqueta, texto].filter(Boolean).join(" ") || null
    }).eq("id", id));

    // Devuelve la cantidad anterior al stock y descuenta la nueva
    const ajustar = async (pid, delta) => {
      const p = await leerProd(pid);
      if (p) ok(await supabase.from("productos").update({ stock: String(r2(Number(p.stock || 0) + delta)) }).eq("row_id", pid));
    };
    await ajustar(m.producto_id, Number(m.cantidad));
    await ajustar(prodNuevo, -cantidad);
    return { ok: true };
  }));

  app.delete("/api/almacen/:id", ruta(async ({ params }) => {
    const id = Number(params.id);
    const m = ok(await supabase.from("almacen").select("*").eq("id", id).maybeSingle());
    if (!m) throw fallo(404, "Movimiento no encontrado.");
    const p = ok(await supabase.from("productos").select("row_id, stock").eq("row_id", m.producto_id).maybeSingle());
    if (p) {
      const delta = esTipoSalida(m.tipo_movimiento) ? Number(m.cantidad) : -Number(m.cantidad);
            ok(await supabase.from("productos").update({ stock: String(r2(Number(p.stock || 0) + delta)) }).eq("row_id", m.producto_id));
    }
    ok(await supabase.from("almacen").delete().eq("id", id));
    return { ok: true };
  }));

  /* ======================= BUSES Y VISITAS ======================= */
  const HORA_RE = /^\d{2}:\d{2}(:\d{2})?$/;
  const leer = async (q) => ok(await q);
  const dinero = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const nombreColab = (c) => [c?.nombre, c?.apellido].filter(Boolean).join(" ").trim() || c?.usuario || `ID ${c?.id}`;
  const formatoPlaca = (p) => {
    const s = String(p || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    return /^[A-Z]{3}\d{3}$/.test(s) ? `${s.slice(0, 3)}-${s.slice(3)}` : null;
  };
  const paginar = async (armar) => {
    const t = [];
    for (let a = 0; a < 50000; a += 1000) {
      const l = ok(await armar().range(a, a + 999));
      t.push(...l);
      if (l.length < 1000) break;
    }
    return t;
  };
  const mapaColab = async () => new Map((await leer(supabase.from("colaboradores").select("id, nombre, apellido, usuario"))).map((c) => [String(c.id), nombreColab(c)]));

  async function resumenVisitas(ids, col) {
    const r = new Map(ids.map((id) => [String(id), { n_salidas: 0, total_salidas: 0, n_trabajos: 0, total_trabajos: 0, total: 0, tecnicos: [] }]));
    if (!ids.length) return r;
    const [movs, trabs, tecs] = await Promise.all([
      porLotes(ids, (x) => leer(supabase.from("almacen").select("visita_id, producto_id, cantidad, tipo_movimiento, trabajo_id").in("visita_id", x)), 25),
      porLotes(ids, (x) => leer(supabase.from("visita_trabajos").select("visita_id, valor").in("visita_id", x)), 25),
      porLotes(ids, (x) => leer(supabase.from("visita_tecnicos").select("visita_id, colaborador_id").in("visita_id", x)), 100)
    ]);
    const prods = await porLotes(unicos(movs.map((m) => m.producto_id)), (x) => leer(supabase.from("productos").select("row_id, precio_venta").in("row_id", x)));
    const precio = new Map(prods.map((p) => [String(p.row_id), Number(p.precio_venta) || 0]));
    for (const m of movs) {
      const x = r.get(String(m.visita_id));
      if (!x || !esTipoSalida(m.tipo_movimiento)) continue;
      x.n_salidas++; x.total_salidas += (Number(m.cantidad) || 0) * (m.trabajo_id ? 0 : precio.get(String(m.producto_id)) || 0);
    }
    for (const t of trabs) { const x = r.get(String(t.visita_id)); if (x) { x.n_trabajos++; x.total_trabajos += Number(t.valor) || 0; } }
    for (const t of tecs) { const x = r.get(String(t.visita_id)); if (x) x.tecnicos.push({ id: t.colaborador_id, nombre: col.get(String(t.colaborador_id)) || "—" }); }
    for (const x of r.values()) { x.total_salidas = dinero(x.total_salidas); x.total_trabajos = dinero(x.total_trabajos); x.total = dinero(x.total_salidas + x.total_trabajos); }
    return r;
  }

  async function resolverCliente(body) {
    if (body.cliente_id) return Number(body.cliente_id);
    const n = limpio(body.cliente, 120);
    if (!n) return null;
    const ex = (await leer(supabase.from("clientes").select("id").ilike("nombre", n).limit(1)))[0];
    return ex ? ex.id : (await leer(supabase.from("clientes").insert([{ nombre: n }]).select("id").single())).id;
  }

  app.get("/api/tecnicos", ruta(async () => {
    const cols = await leer(supabase.from("colaboradores").select("id, nombre, apellido, usuario, cargo, activo"));
    return { tecnicos: cols.filter((c) => c.activo !== false && c.activo !== "false" && norm(c.cargo) === "TECNICO").map((c) => ({ id: c.id, nombre: nombreColab(c).toUpperCase() })) };
  }));

  app.get("/api/buses-taller", ruta(async () => {
    const [buses, clientes, visitas, fotos, col] = await Promise.all([
      paginar(() => supabase.from("buses").select("id, placa, nombre, cliente_id").order("id", { ascending: false })),
      paginar(() => supabase.from("clientes").select("id, nombre").order("nombre")),
      paginar(() => supabase.from("visitas").select("id, bus_id, generico, fecha_entrada, hora_entrada, fecha_salida, hora_salida, observaciones")
        .order("fecha_entrada", { ascending: false }).order("hora_entrada", { ascending: false }).order("id", { ascending: false })),
      paginar(() => supabase.from("visitas").select("id").not("foto", "is", null).order("id")),
      mapaColab()
    ]);
    const conFoto = new Set(fotos.map((f) => String(f.id)));
    const res = await resumenVisitas(visitas.map((v) => v.id), col);
    const mCli = new Map(clientes.map((c) => [String(c.id), c.nombre]));
    const visitasOut = visitas.map((v) => ({ ...v, con_foto: conFoto.has(String(v.id)), ...res.get(String(v.id)) }));
    const porBus = new Map();
    for (const v of visitasOut) {
      const k = String(v.bus_id);
      const a = porBus.get(k) || { n: 0, total: 0, ultima: "", activa: null };
      a.n++; a.total += v.total;
      if (!a.ultima) a.ultima = v.fecha_entrada;
      if (!v.fecha_salida && !a.activa) a.activa = v.id;
      porBus.set(k, a);
    }
    return {
      clientes,
      visitas: visitasOut,
      buses: buses.map((b) => {
        const a = porBus.get(String(b.id)) || { n: 0, total: 0, ultima: null, activa: null };
        return { ...b, cliente: mCli.get(String(b.cliente_id)) || "Sin cliente", n_visitas: a.n, ultima_visita: a.ultima, visita_activa_id: a.activa, total_acumulado: dinero(a.total) };
      })
    };
  }));

  app.get("/api/visitas/:id/foto", ruta(async ({ params }) => {
    const v = ok(await supabase.from("visitas").select("foto").eq("id", Number(params.id)).maybeSingle());
    return { foto: v?.foto || null };
  }));

  app.get("/api/visitas/:id", ruta(async ({ params }) => {
    const id = Number(params.id);
    const v = ok(await supabase.from("visitas").select("*").eq("id", id).maybeSingle());
    if (!v) throw fallo(404, "Visita no encontrada.");
    const [bus, movs, trabs, tecs, col] = await Promise.all([
      v.bus_id ? leer(supabase.from("buses").select("id, placa, nombre, cliente_id").eq("id", v.bus_id).maybeSingle()) : null,
      leer(supabase.from("almacen").select("*").eq("visita_id", id).order("fecha").order("hora").order("id")),
      leer(supabase.from("visita_trabajos").select("*").eq("visita_id", id).order("id")),
      leer(supabase.from("visita_tecnicos").select("colaborador_id").eq("visita_id", id)),
      mapaColab()
    ]);
    const cli = bus?.cliente_id ? ok(await supabase.from("clientes").select("nombre").eq("id", bus.cliente_id).maybeSingle()) : null;
    const sal = movs.filter((m) => esTipoSalida(m.tipo_movimiento));
    const prods = await porLotes(unicos(sal.map((m) => m.producto_id)), (x) => leer(supabase.from("productos").select("row_id, codigo, descripcion, precio_venta").in("row_id", x)));
    const mp = new Map(prods.map((p) => [String(p.row_id), p]));
    const salidas = sal.map((m) => {
      const p = mp.get(String(m.producto_id)), pu = m.trabajo_id ? 0 : Number(p?.precio_venta) || 0;
      return { id: m.id, codigo: p?.codigo || "", descripcion: p?.descripcion || "", cantidad: Number(m.cantidad), precio_unitario: pu,
        subtotal: dinero(Number(m.cantidad) * pu), fecha: m.fecha, hora: m.hora,
        receptor: m.colaborador_id ? col.get(String(m.colaborador_id)) : (m.observacion || "") };
    });
    const trabajos = trabs.map((t) => ({ id: t.id, descripcion: t.descripcion, valor: Number(t.valor) || 0, fecha: t.fecha, hora: t.hora, tecnico: t.colaborador_id ? col.get(String(t.colaborador_id)) : "" }));
    const tS = dinero(salidas.reduce((a, s) => a + s.subtotal, 0)), tT = dinero(trabajos.reduce((a, t) => a + t.valor, 0));
    return {
      visita: v,
      bus: bus ? { ...bus, cliente: cli?.nombre || "Sin cliente" } : { id: null, placa: "", nombre: "BUS GENÉRICO " + v.generico, cliente: "Sin asignar" },
      tecnicos: tecs.map((t) => ({ id: t.colaborador_id, nombre: col.get(String(t.colaborador_id)) || "—" })),
      salidas, trabajos, totales: { salidas: tS, trabajos: tT, total: dinero(tS + tT) }
    };
  }));

  app.post("/api/buses", ruta(async ({ body }) => {
    const placa = formatoPlaca(body.placa);
    if (!placa) throw fallo(400, "La placa debe tener el formato ABC-123.");
    if ((await leer(supabase.from("buses").select("id").eq("placa", placa).limit(1))).length) throw fallo(409, `Ya existe un bus con la placa ${placa}.`);
    const nombre = limpio(body.nombre, 100).toUpperCase() || null;
    const cliente_id = await resolverCliente(body);
    const bus = ok(await supabase.from("buses").insert([{ placa, nombre, cliente_id }]).select("*").single());
    return { ok: true, bus };
  }));

  app.patch("/api/buses/:id", ruta(async ({ body, params }) => {
    const id = Number(params.id);
    const placa = formatoPlaca(body.placa);
    if (!placa) throw fallo(400, "La placa debe tener el formato ABC-123.");
    const dup = await leer(supabase.from("buses").select("id").eq("placa", placa).neq("id", id).limit(1));
    if (dup.length) throw fallo(409, `Ya existe otro bus con la placa ${placa}.`);
    const cliente_id = await resolverCliente(body);
    ok(await supabase.from("buses").update({ placa, nombre: limpio(body.nombre, 100).toUpperCase() || null, cliente_id }).eq("id", id));
    return { ok: true };
  }));

  async function guardarTecnicos(visita_id, ids) {
    const lista = unicos((Array.isArray(ids) ? ids : []).map(Number).filter(Number.isFinite));
    ok(await supabase.from("visita_tecnicos").delete().eq("visita_id", visita_id));
    if (lista.length) ok(await supabase.from("visita_tecnicos").insert(lista.map((c) => ({ visita_id, colaborador_id: c }))));
  }

  app.post("/api/visitas", ruta(async ({ body }) => {
    const bus_id = Number(body.bus_id);
    let generico = null;
    if (!bus_id) {
      if (!body.generico) throw fallo(400, "Elige un bus.");
      const usados = new Set((await leer(supabase.from("visitas").select("generico").is("bus_id", null).is("fecha_salida", null))).map((x) => x.generico));
      for (generico = 1; usados.has(generico); generico++);
    }
    if (bus_id && !ok(await supabase.from("buses").select("id").eq("id", bus_id).maybeSingle())) throw fallo(404, "Bus no encontrado.");
    if (bus_id && (await leer(supabase.from("visitas").select("id").eq("bus_id", bus_id).is("fecha_salida", null).limit(1))).length) throw fallo(409, "Ese bus ya está en el taller.");
    const actual = ahoraBogota();
    const { data, error } = await supabase.from("visitas").insert([{
      bus_id,
      bus_id: bus_id || null, generico,
      fecha_entrada: FECHA_RE.test(body.fecha_entrada || "") ? body.fecha_entrada : actual.fecha,
      hora_entrada: HORA_RE.test(body.hora_entrada || "") ? body.hora_entrada : actual.hora,
      observaciones: limpio(body.observaciones, 500).toUpperCase() || null,
      foto: typeof body.foto === "string" && body.foto.startsWith("data:image/") ? body.foto : null
    }]).select("*").single();
    if (error) throw error.code === "23505" ? fallo(409, "Ese bus ya está en el taller.") : new Error(error.message);
    await guardarTecnicos(data.id, body.tecnicos);
    return { ok: true, visita: { ...data, foto: undefined } };
  }));

  app.patch("/api/visitas/:id", ruta(async ({ body, params }) => {
    const id = Number(params.id);
    const v = ok(await supabase.from("visitas").select("id").eq("id", id).maybeSingle());
    if (!v) throw fallo(404, "Visita no encontrada.");
    const upd = { observaciones: limpio(body.observaciones, 500).toUpperCase() || null };
    if (FECHA_RE.test(body.fecha_entrada || "")) upd.fecha_entrada = body.fecha_entrada;
    if (HORA_RE.test(body.hora_entrada || "")) upd.hora_entrada = body.hora_entrada;
    if ("foto" in body) upd.foto = typeof body.foto === "string" && body.foto.startsWith("data:image/") ? body.foto : null;
    ok(await supabase.from("visitas").update(upd).eq("id", id));
    if ("tecnicos" in body) await guardarTecnicos(id, body.tecnicos);
    return { ok: true };
  }));

  app.post("/api/visitas/:id/cerrar", ruta(async ({ body, params }) => {
    const id = Number(params.id);
    const v = ok(await supabase.from("visitas").select("id, bus_id, fecha_entrada, fecha_salida").eq("id", id).maybeSingle());
    if (!v) throw fallo(404, "Visita no encontrada.");
    if (v.fecha_salida) throw fallo(409, "La visita ya está finalizada.");
    if (!v.bus_id) throw fallo(409, "Asigna un bus antes de finalizar la visita.");
    const actual = ahoraBogota();
    const fecha_salida = FECHA_RE.test(body.fecha_salida || "") ? body.fecha_salida : actual.fecha;
    if (fecha_salida < v.fecha_entrada) throw fallo(400, "La salida no puede ser anterior a la entrada.");
    ok(await supabase.from("visitas").update({ fecha_salida, hora_salida: HORA_RE.test(body.hora_salida || "") ? body.hora_salida : actual.hora }).eq("id", id));
    return { ok: true };
  }));

  app.post("/api/visitas/:id/reabrir", ruta(async ({ params }) => {
    const id = Number(params.id);
    const v = ok(await supabase.from("visitas").select("id, bus_id").eq("id", id).maybeSingle());
    if (!v) throw fallo(404, "Visita no encontrada.");
    const otra = await leer(supabase.from("visitas").select("id").eq("bus_id", v.bus_id).is("fecha_salida", null).neq("id", id).limit(1));
    if (otra.length) throw fallo(409, "Ese bus ya tiene otra visita abierta.");
    ok(await supabase.from("visitas").update({ fecha_salida: null, hora_salida: null }).eq("id", id));
    return { ok: true };
  }));

  app.delete("/api/visitas/:id", ruta(async ({ params }) => {
    const id = Number(params.id);
    const [a, t] = await Promise.all([
      leer(supabase.from("almacen").select("id").eq("visita_id", id).limit(1)),
      leer(supabase.from("visita_trabajos").select("id").eq("visita_id", id).limit(1))
    ]);
    if (a.length || t.length) throw fallo(409, "La visita tiene salidas o trabajos; no se puede eliminar.");
    ok(await supabase.from("visita_tecnicos").delete().eq("visita_id", id));
    ok(await supabase.from("visitas").delete().eq("id", id));
    return { ok: true };
  }));

  app.post("/api/visitas/:id/cambiar-bus", ruta(async ({ body, params }) => {
    const id = Number(params.id), bus_id = Number(body.bus_id);
    const v = await visitaAbierta(id);
    if (!bus_id || !(await leer(supabase.from("buses").select("id").eq("id", bus_id).maybeSingle()))) throw fallo(404, "Bus no encontrado.");
    if (bus_id === Number(v.bus_id)) throw fallo(400, "La visita ya es de ese bus.");
    const referencia = await etiquetaBus(bus_id);
    const d = (await leer(supabase.from("visitas").select("*").eq("bus_id", bus_id).is("fecha_salida", null).limit(1)))[0];
    if (!d) {
      await leer(supabase.from("visitas").update({ bus_id, generico: null }).eq("id", id));
      await leer(supabase.from("almacen").update({ referencia }).eq("visita_id", id));
      return { visita_id: id };
    }
    if (!body.unificar) return { requiereUnificar: true };
    const o = await leer(supabase.from("visitas").select("*").eq("id", id).single());
    await leer(supabase.from("almacen").update({ visita_id: d.id, referencia }).eq("visita_id", id));
    await leer(supabase.from("visita_trabajos").update({ visita_id: d.id }).eq("visita_id", id));
    const tecs = await leer(supabase.from("visita_tecnicos").select("colaborador_id").in("visita_id", [id, d.id]));
    await guardarTecnicos(d.id, tecs.map((t) => t.colaborador_id));
    const primera = `${o.fecha_entrada} ${o.hora_entrada}` < `${d.fecha_entrada} ${d.hora_entrada}` ? o : d;
    await leer(supabase.from("visitas").update({
      fecha_entrada: primera.fecha_entrada, hora_entrada: primera.hora_entrada, foto: d.foto || o.foto,
      observaciones: [d.observaciones, o.observaciones].filter(Boolean).join(" / ").slice(0, 500) || null
    }).eq("id", d.id));
    await leer(supabase.from("visita_tecnicos").delete().eq("visita_id", id));
    await leer(supabase.from("visitas").delete().eq("id", id));
    return { visita_id: d.id };
  }));

  app.delete("/api/buses/:id", ruta(async ({ params }) => {
    const id = Number(params.id);
    if ((await leer(supabase.from("visitas").select("id").eq("bus_id", id).limit(1))).length) throw fallo(409, "El bus tiene visitas; no se puede eliminar.");
    await leer(supabase.from("buses").delete().eq("id", id));
    return { ok: true };
  }));

  const visitaEditable = async (id) => {
    const v = ok(await supabase.from("visitas").select("id, fecha_salida").eq("id", Number(id)).maybeSingle());
    if (!v) throw fallo(404, "Visita no encontrada.");
    if (v.fecha_salida) throw fallo(409, "La visita está finalizada. Reábrela para modificar trabajos.");
    return v;
  };

  app.post("/api/visitas/:id/trabajos", ruta(async ({ yo, body, params }) => {
    await visitaEditable(params.id);
    const descripcion = limpio(body.descripcion, 200).toUpperCase();
    if (!descripcion) throw fallo(400, "Describe el trabajo.");
    const valor = num(body.valor || 0);
    if (!Number.isFinite(valor) || valor < 0) throw fallo(400, "El valor no es válido.");
    const actual = ahoraBogota();
    ok(await supabase.from("visita_trabajos").insert([{
      visita_id: Number(params.id), descripcion, valor,
      colaborador_id: body.colaborador_id ? Number(body.colaborador_id) : null,
      registrado_por: yo.id, fecha: actual.fecha, hora: actual.hora
    }]));
    return { ok: true };
  }));


  /* ======================= TRABAJOS Y SERVICIOS ======================= */
  async function quitarSalidas(trabajoId) {
    const movs = await leer(supabase.from("almacen").select("id, producto_id, cantidad").eq("trabajo_id", trabajoId));
    for (const m of movs) {
      ok(await supabase.from("almacen").delete().eq("id", m.id));
      await moverStock(m.producto_id, Number(m.cantidad));
    }
  }

  // Valida todo ANTES de escribir
  async function preparar(it) {
    const cantidad = r2(numDec(it.cantidad ?? 1)), precio = r2(it.precio);
    if (!(cantidad > 0)) throw fallo(400, "La cantidad debe ser mayor a 0.");
    if (precio < 0) throw fallo(400, "El precio no es válido.");
    const codigo = limpio(it.codigo, 20).toUpperCase() || null;
    let descripcion = limpio(it.descripcion, 200).toUpperCase();
    const productos = [];
    if (codigo) {
      const sv = await leer(supabase.from("servicios").select("*").eq("codigo", codigo).maybeSingle());
      if (!sv) throw fallo(404, "El servicio " + codigo + " no existe.");
      descripcion = String(sv.descripcion || descripcion).toUpperCase();
      const links = await leer(supabase.from("servicios_productos").select("codigo_producto").eq("codigo_servicio", codigo));
      for (const l of links) {
        const p = (await leer(supabase.from("productos").select("row_id, precio_compra").eq("codigo", l.codigo_producto).limit(1)))[0];
        if (!p) throw fallo(409, "El producto " + l.codigo_producto + " del servicio " + codigo + " no existe.");
        productos.push(p);
      }
    }
    if (!descripcion) throw fallo(400, "Describe el trabajo.");
    return { codigo, descripcion, cantidad, precio, productos };
  }

  async function contextoTrabajo(body) {
    if (!Number(body.visita_id)) throw fallo(400, "Elige un bus que esté en el taller.");
    const colaborador_id = Number(body.colaborador_id);
    if (!colaborador_id) throw fallo(400, "El técnico es obligatorio.");
    const v = await visitaAbierta(body.visita_id);
    return { visita_id: v.id, colaborador_id, referencia: await etiquetaBus(v.bus_id, v.generico) };
  }

  async function crearSalidas(trabajo, item, ctx, yo) {
    for (const p of item.productos) {
      await registrarMovimientoAlmacen({
        ...ctx, tipo_movimiento: "salida", producto_id: p.row_id, cantidad: item.cantidad,
        costo_unitario: p.precio_compra || null, registrado_por: yo.id,
        fecha: trabajo.fecha, hora: trabajo.hora, trabajo_id: trabajo.id,
        observacion: "INCLUIDO EN " + item.codigo
      });
      await moverStock(p.row_id, -item.cantidad);
    }
  }

  const filaTrabajo = (item, ctx) => ({
    visita_id: ctx.visita_id, colaborador_id: ctx.colaborador_id, codigo_servicio: item.codigo,
    descripcion: item.descripcion, cantidad: item.cantidad, valor: r2(item.cantidad * item.precio)
  });

  const trabajoAbierto = async (id) => {
    const t = await leer(supabase.from("visita_trabajos").select("*").eq("id", Number(id)).maybeSingle());
    if (!t) throw fallo(404, "Trabajo no encontrado.");
    await visitaEditable(t.visita_id);
    return t;
  };

  app.get("/api/trabajos", ruta(async ({ query }) => {
    const hoy = ahoraBogota().fecha;
    const f = (x) => (FECHA_RE.test(x || "") ? x : hoy);
    const trabajos = await paginar(() => supabase.from("visita_trabajos").select("*")
      .gte("fecha", f(query.desde)).lte("fecha", f(query.hasta))
      .order("fecha", { ascending: false }).order("hora", { ascending: false }).order("id", { ascending: false }));
    const porId = async (tabla, cols, ids) => new Map((await porLotes(unicos(ids),
      (x) => leer(supabase.from(tabla).select(cols).in("id", x)))).map((r) => [String(r.id), r]));
    const vis = await porId("visitas", "id, bus_id, generico, fecha_salida", trabajos.map((t) => t.visita_id));
    const [buses, col] = await Promise.all([
      porId("buses", "id, placa, nombre", [...vis.values()].map((v) => v.bus_id)),
      mapaColab()
    ]);
    return { trabajos: trabajos.map((t) => {
      const v = vis.get(String(t.visita_id)), b = buses.get(String(v?.bus_id));
      return { ...t, tecnico: col.get(String(t.colaborador_id)) || "", bus: v && !v.bus_id ? "BUS GENÉRICO " + v.generico : [b?.nombre, b?.placa].filter(Boolean).join(" · "), abierta: !v?.fecha_salida };
    }) };
  }));

  app.post("/api/trabajos", ruta(async ({ yo, body }) => {
    const ctx = await contextoTrabajo(body);
    if (!Array.isArray(body.items) || !body.items.length) throw fallo(400, "Agrega al menos un trabajo.");
    const items = [];
    for (const it of body.items) items.push(await preparar(it));
    const hechos = [], { fecha, hora } = ahoraBogota();
    try {
      for (const item of items) {
        const t = await leer(supabase.from("visita_trabajos").insert([{ ...filaTrabajo(item, ctx), registrado_por: yo.id, fecha, hora }]).select("*").single());
        hechos.push(t.id);
        await crearSalidas(t, item, ctx, yo);
      }
    } catch (e) {
      for (const id of hechos) { await quitarSalidas(id); ok(await supabase.from("visita_trabajos").delete().eq("id", id)); }
      throw e;
    }
    return { ok: true };
  }));

  app.patch("/api/trabajos/:id", ruta(async ({ yo, body, params }) => {
    const t = await trabajoAbierto(params.id);
    const ctx = await contextoTrabajo(body), item = await preparar(body);
    await quitarSalidas(t.id);
    ok(await supabase.from("visita_trabajos").update(filaTrabajo(item, ctx)).eq("id", t.id));
    await crearSalidas(t, item, ctx, yo);
    return { ok: true };
  }));

  app.delete("/api/trabajos/:id", ruta(async ({ params }) => {
    const t = await trabajoAbierto(params.id);
    await quitarSalidas(t.id);
    ok(await supabase.from("visita_trabajos").delete().eq("id", t.id));
    return { ok: true };
  }));

  app.get("/api/servicios", ruta(async () => {
    const sv = await leer(supabase.from("servicios").select("*").order("codigo"));
    const l = await leer(supabase.from("servicios_productos").select("*"));
    return { servicios: sv.map((x) => ({ ...x, productos: l.filter((y) => y.codigo_servicio === x.codigo).map((y) => y.codigo_producto) })) };
  }));

  async function guardarServicio(codigo, body, nuevo) {
    const descripcion = limpio(body.descripcion, 150).toUpperCase();
    if (!descripcion) throw fallo(400, "Falta la descripción.");
    const precio = String(body.precio ?? "").trim() ? String(r2(num(body.precio))) : null;
    if (nuevo) ok(await supabase.from("servicios").insert([{ codigo, descripcion, precio }]));
    else ok(await supabase.from("servicios").update({ descripcion, precio }).eq("codigo", codigo));
    ok(await supabase.from("servicios_productos").delete().eq("codigo_servicio", codigo));
    const prods = unicos([...new Set(Array.isArray(body.productos) ? body.productos : [])]);
    if (prods.length) ok(await supabase.from("servicios_productos").insert(prods.map((p) => ({ codigo_servicio: codigo, codigo_producto: p }))));
    return { ok: true, codigo };
  }

  app.post("/api/servicios", ruta(async ({ body }) => {
    const sv = await leer(supabase.from("servicios").select("codigo"));
    const max = Math.max(0, ...sv.map((x) => Number(String(x.codigo).match(/^SR(\d+)$/)?.[1] || 0)));
    return guardarServicio("SR" + String(max + 1).padStart(2, "0"), body, true);
  }));
  app.patch("/api/servicios/:codigo", ruta(async ({ body, params }) => guardarServicio(params.codigo, body, false)));
  app.delete("/api/servicios/:codigo", ruta(async ({ params }) => {
    ok(await supabase.from("servicios").delete().eq("codigo", params.codigo));
    return { ok: true };
  }));

  /* ======================= PRODUCTOS (Siigo + códigos) ======================= */
  const siigoBuscarPorCodigo = async (code) => ((await siigoFetch(`/v1/products?code=${encodeURIComponent(code)}`)).results || [])[0] || null;

  const cuerpoActivo = (id, code, name, price, grupo) => JSON.stringify({
    id, code, name: String(name).slice(0, 100), account_group: grupo, active: true,
    tax_classification: "Taxed", tax_included: true,
    prices: [{ currency_code: "COP", price_list: [{ position: 1, value: price }] }], taxes: [{ id: SIIGO.impuesto }]
  });

  async function siigoCrear({ code, name, price }) {
    const ex = await siigoBuscarPorCodigo(code);
    const target = ex || ((await siigoFetch("/v1/products?active=false&type=Product&page_size=100")).results || [])[0];
    if (!target) throw new Error("No quedan productos inactivos disponibles en Siigo para reciclar.");
    await siigoFetch(`/v1/products/${target.id}`, { method: "PUT", body: cuerpoActivo(target.id, code, name, price, target.account_group?.id || SIIGO.grupo) });
    return target.id;
  }

  async function siigoEditar({ siigo_id, code, name, price }) {
    const p = await siigoBuscarPorCodigo(code);
    const id = p?.id || siigo_id;
    if (!id) return siigoCrear({ code, name, price });
    await siigoFetch(`/v1/products/${id}`, { method: "PUT", body: cuerpoActivo(id, code, name, price, p?.account_group?.id || SIIGO.grupo) });
    return id;
  }

  async function siigoInactivar({ siigo_id, code }) {
    const p = (siigo_id ? await siigoFetch(`/v1/products/${siigo_id}`).catch(() => null) : null) || await siigoBuscarPorCodigo(code);
    if (!p) return null;
    await siigoFetch(`/v1/products/${p.id}`, {
      method: "PUT",
      body: JSON.stringify({ id: p.id, code: `INACT_${p.code || code}`.slice(0, 30), name: `[INACTIVO] ${p.name || code}`.slice(0, 100), account_group: p.account_group?.id || SIIGO.grupo, active: false })
    });
    return p.id;
  }

  const esEspecial = (c) => ["ACOPLE", "FITTING"].includes(norm(c));
  const pideMedida = (s) => norm(s).includes("MANULI") || norm(s).includes("TIPO PESADO");

  function armarCodigo(d, cats, subs, item) {
    const cat = cats.find((c) => norm(c.categoria) === norm(d.categoria));
    if (!cat) return null;
    const codCat = String(cat.codigo).trim();
    const sub = subs.find((s) => norm(s.categorias) === norm(d.categoria) && norm(s.subcategoria) === norm(d.subcategoria));
    const codSub = sub ? String(sub.codigo).trim() : "";

    if (esEspecial(d.categoria)) {
      const tam = limpio(d.tamano, 2);
      if (!codSub || !tam) return null;
      const con = ["C", "R", "S"].includes(d.conexion) ? d.conexion : "C";
      if (pideMedida(d.subcategoria)) {
        const m = limpio(d.medida, 6);
        return m ? `${codCat}${tam.padStart(2, "0")}${codSub}-${m}${con}` : null;
      }
      return `${codCat}${tam.padStart(2, "0")}${codSub}-${con}`;
    }

    const it = String(item).padStart(2, "0");
    if (norm(d.categoria) === norm(d.subcategoria)) return `${codCat}${it}`;
    return codSub ? `${codCat}${it}${codSub}` : null;
  }

  const codigoExiste = async (codigo) => (ok(await supabase.from("productos").select("codigo").eq("codigo", codigo).limit(1))).length > 0;

  async function generarCodigo(d) {
    const [cats, subs] = await Promise.all([
      ok(await supabase.from("categorias").select("categoria, codigo")),
      ok(await supabase.from("subcategorias").select("categorias, subcategoria, codigo"))
    ]);
    if (esEspecial(d.categoria)) {
      const c = armarCodigo(d, cats, subs, 0);
      if (!c) throw fallo(400, "Faltan datos para generar el código (tamaño, subcategoría, medida o conexión).");
      if (await codigoExiste(c)) throw fallo(409, `El código ${c} ya existe. Verifica tamaño/medida/conexión.`);
      return c;
    }
    for (let i = 1; i <= 99; i++) {
      const c = armarCodigo(d, cats, subs, i);
      if (!c) throw fallo(400, "Faltan datos para generar el código (revisa categoría/subcategoría).");
      if (!(await codigoExiste(c))) return c;
    }
    throw fallo(409, "No hay números disponibles (01-99) para esta categoría/subcategoría.");
  }

  async function todosProductos() {
    let desde = 0;
    const todo = [];
    while (true) {
      const lote = ok(await supabase.from("productos").select("*").order("categoria").order("subcategoria").order("codigo").range(desde, desde + 999));
      const filas = Array.isArray(lote) ? lote : (lote?.data || []);
      todo.push(...filas.map((p) => ({ ...p, id: p.row_id })));
      if (filas.length < 1000) break;
      desde += 1000;
    }
    return todo;
  }

  app.get("/api/productos", ruta(async () => ({ productos: await todosProductos() })));

  app.get("/api/catalogos", ruta(async () => ({
    categorias: ok(await supabase.from("categorias").select("categoria, codigo")),
    subcategorias: ok(await supabase.from("subcategorias").select("categorias, subcategoria, codigo"))
  })));

  const codigoCatalogo = (v) => norm(v).replace(/[^A-Z]/g, "");

  app.post("/api/catalogos/categorias", ruta(async ({ body }) => {
    const categoria = limpio(body.categoria, 80).toUpperCase();
    const codigo = codigoCatalogo(body.codigo);
    if (!categoria || codigo.length !== 2) throw fallo(400, "Ingresa el nombre y un código de 2 letras.");

    const cats = ok(await supabase.from("categorias").select("categoria, codigo"));
    if (cats.some((c) => norm(c.categoria) === norm(categoria))) throw fallo(409, `La categoría ${categoria} ya existe.`);
    if (cats.some((c) => norm(c.codigo) === codigo)) throw fallo(409, `El código ${codigo} ya está ocupado.`);

    ok(await supabase.from("categorias").insert([{ categoria, codigo }]));
    return { ok: true };
  }));

  app.post("/api/catalogos/subcategorias", ruta(async ({ body }) => {
    const categoria = limpio(body.categoria, 80).toUpperCase();
    const subcategoria = limpio(body.subcategoria, 80).toUpperCase();
    const codigo = codigoCatalogo(body.codigo);
    if (!categoria || !subcategoria || codigo.length !== 2) throw fallo(400, "Selecciona categoría, nombre y código de 2 letras.");

    const cats = ok(await supabase.from("categorias").select("categoria"));
    const padre = cats.find((c) => norm(c.categoria) === norm(categoria));
    if (!padre) throw fallo(404, "La categoría padre no existe.");

    const subs = ok(await supabase.from("subcategorias").select("categorias, subcategoria, codigo"));
    const hermanas = subs.filter((s) => norm(s.categorias) === norm(categoria));
    if (hermanas.some((s) => norm(s.subcategoria) === norm(subcategoria))) throw fallo(409, `La subcategoría ${subcategoria} ya existe en ${categoria}.`);
    if (hermanas.some((s) => norm(s.codigo) === codigo)) throw fallo(409, `El código ${codigo} ya está ocupado en ${categoria}.`);

    ok(await supabase.from("subcategorias").insert([{ categorias: padre.categoria, subcategoria, codigo }]));
    return { ok: true };
  }));

  app.post("/api/productos/codigo", ruta(async ({ body }) => {
    try { return { codigo: await generarCodigo(body) }; } catch (e) { return { codigo: null, aviso: e.message }; }
  }));

  app.post("/api/productos", ruta(async ({ yo, body }) => {
    const d = {
      categoria: limpio(body.categoria, 80), subcategoria: limpio(body.subcategoria, 80),
      descripcion: limpio(body.descripcion, 100), proveedor: limpio(body.proveedor, 120),
      codigo_prov: limpio(body.codigo_prov, 60), tamano: body.tamano, medida: body.medida, conexion: body.conexion
    };
        const precioVenta = num(body.precio_venta), precioCompra = num(body.precio_compra), stock = r2(numDec(body.stock));
    if (!d.categoria || !d.subcategoria) throw fallo(400, "Falta categoría o subcategoría.");
    if (!d.descripcion) throw fallo(400, "Falta la descripción.");
    if (precioVenta <= 0) throw fallo(400, "El precio de venta es obligatorio y debe ser mayor a $0 (lo exige Siigo).");

    const codigo = await generarCodigo(d);
    const siigoId = await siigoCrear({ code: codigo, name: d.descripcion, price: precioVenta });
    const { error } = await supabase.from("productos").insert([{
      codigo, categoria: d.categoria, subcategoria: d.subcategoria, descripcion: d.descripcion,
      proveedor: d.proveedor, codigo_prov: d.codigo_prov, precio_compra: String(precioCompra),
      precio_venta: String(precioVenta), stock: String(stock), fecha_precio: precioCompra > 0 ? ahoraBogota().fecha : null, siigo_id: String(siigoId)
    }]);
    if (error) throw new Error(`Creado en Siigo (ID ${siigoId}) pero falló en la base de datos: ${error.message}`);
    return { ok: true, codigo, descripcion: d.descripcion };
  }));

  app.patch("/api/productos/:codigo", ruta(async ({ yo, body, params }) => {
    const codigo = params.codigo;
    const p = ok(await supabase.from("productos").select("*").eq("codigo", codigo).maybeSingle());
    if (!p) throw fallo(404, "Producto no encontrado.");

    const descripcion = limpio(body.descripcion, 100);
    if (!descripcion) throw fallo(400, "Falta la descripción.");
        const precioVenta = num(body.precio_venta), precioCompra = num(body.precio_compra), stockNuevo = r2(numDec(body.stock));
    const { fecha, hora } = ahoraBogota();

    const upd = {
      descripcion, proveedor: limpio(body.proveedor, 120), codigo_prov: limpio(body.codigo_prov, 60),
      precio_venta: String(precioVenta), stock: String(stockNuevo)
    };
    if (precioCompra !== Number(p.precio_compra || 0)) { upd.precio_compra = String(precioCompra); upd.fecha_precio = fecha; }
    if (descripcion !== (p.descripcion || "") || precioVenta !== Number(p.precio_venta || 0)) {
      if (precioVenta <= 0) throw fallo(400, "El precio de venta debe ser mayor a $0.");
      upd.siigo_id = String(await siigoEditar({ siigo_id: p.siigo_id, code: codigo, name: descripcion, price: precioVenta }));
    }

    ok(await supabase.from("productos").update(upd).eq("codigo", codigo));
        const dif = r2(stockNuevo - Number(p.stock || 0));
    const prodId = prodIdOf(p);
    if (dif !== 0 && prodId) {
      await registrarMovimientoAlmacen({
        tipo_movimiento: dif > 0 ? "AJUSTE_ENTRADA" : "AJUSTE_SALIDA",
        producto_id: prodId, registrado_por: yo.id, cantidad: Math.abs(dif),
        costo_unitario: precioCompra || p.precio_compra || null, fecha, hora,
        referencia: "AJUSTE_PRODUCTO", observacion: "Ajuste manual desde edición de producto"
      });
    }
    if ("precio_compra" in upd) {
      ok(await supabase.from("productos_compras").insert([{
        fecha, codigo, descripcion, precio_compra: precioCompra, proveedor: upd.proveedor, codigo_proveedor: upd.codigo_prov, estado: "MANUAL"
      }]));
    }
    return { ok: true };
  }));

  app.delete("/api/productos/:codigo", ruta(async ({ yo, params }) => {
    const codigo = params.codigo;
    const p = ok(await supabase.from("productos").select("*").eq("codigo", codigo).maybeSingle());
    if (!p) throw fallo(404, "Producto no encontrado.");
    const { fecha, hora } = ahoraBogota();

    await siigoInactivar({ siigo_id: p.siigo_id, code: codigo });
    const prodId = prodIdOf(p);
    if (Number(p.stock || 0) > 0 && prodId) {
      await registrarMovimientoAlmacen({
        tipo_movimiento: "BAJA_ELIMINACION", producto_id: prodId, registrado_por: yo.id,
        cantidad: Number(p.stock), costo_unitario: p.precio_compra ?? null, fecha, hora,
        referencia: codigo, observacion: "ELIMINACIÓN DE PRODUCTO"
      });
    }
    ok(await supabase.from("productos").delete().eq("codigo", codigo));
    return { ok: true };
  }));
};