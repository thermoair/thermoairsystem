(() => {
  "use strict";

  if (window.ThermoShell) return;

  const MODULOS = [
    { id: "inicio", label: "Inicio", href: "/inicio.html", icon: "home" },
    { id: "productos", label: "Productos", href: "/herramientas/productos.html", icon: "box" },
    { id: "almacen", label: "Almacén", href: "/herramientas/almacen.html", icon: "warehouse" },
    { id: "buses", label: "Buses", href: "/herramientas/buses.html", icon: "bus" },
    { id: "trabajos", label: "Trabajos", href: "/herramientas/trabajos.html", icon: "wrench" },
    { id: "facturacion", label: "Facturación", href: "/herramientas/facturacion.html", icon: "invoice" },
    { id: "pendientes", label: "Pendientes", href: "/herramientas/pendientes.html", icon: "tasks" }
  ];

  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    warehouse: '<path d="M22 8.35V20a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8.35A2 2 0 0 1 3.26 6.5l8-3.2a2 2 0 0 1 1.48 0l8 3.2A2 2 0 0 1 22 8.35Z"/><path d="M6 18h12"/><path d="M6 14h12"/><rect x="6" y="10" width="12" height="12"/>',
    bus: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
    wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
    invoice: '<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1Z"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8"/><path d="M12 17.5v-11"/>',
    tasks: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v10"/>',
    robot: '<rect x="4" y="7" width="16" height="13" rx="3"/><path d="M12 3v4"/><circle cx="12" cy="2.5" r=".5" fill="currentColor"/><circle cx="9" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/><path d="M9 16h6"/><path d="M2 11v4"/><path d="M22 11v4"/>'
  };

  const SVG = (name, cls = "") =>
    `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;

  const CSS = `
    .ta-nav-back{position:fixed;inset:0;z-index:1200;background:rgba(4,12,25,.62);backdrop-filter:blur(3px);opacity:0;visibility:hidden;transition:opacity .22s ease,visibility .22s ease}
    .ta-sidebar{position:fixed;top:0;bottom:0;left:0;z-index:1201;width:min(86vw,304px);display:flex;flex-direction:column;color:#fff;background:linear-gradient(170deg,#0b162a 0%,#172b4d 62%,#1e355e 100%);border-right:1px solid rgba(255,255,255,.12);box-shadow:20px 0 50px -10px rgba(0,0,0,.55);transform:translateX(-102%);visibility:hidden;transition:transform .28s cubic-bezier(.22,1,.36,1),visibility .28s;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);font-family:'Inter',sans-serif}
    body.ta-nav-open .ta-nav-back{opacity:1;visibility:visible}
    body.ta-nav-open .ta-sidebar{transform:none;visibility:visible}
    .ta-sb-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:18px 16px 16px 20px;border-bottom:1px solid rgba(255,255,255,.12)}
    .ta-sb-brand{display:flex;flex-direction:column;gap:3px}
    .ta-sb-logo{height:38px;width:auto;display:block}
    .ta-sb-sub{font-size:11.5px;color:rgba(255,255,255,.72)}
    .ta-sb-x{width:36px;height:36px;border:0;border-radius:7px;background:rgba(255,255,255,.1);color:#fff;font-size:22px;line-height:1;cursor:pointer}
    .ta-sb-x:hover{background:rgba(255,255,255,.2)}
    .ta-sb-lbl{padding:16px 22px 8px;font:700 10.5px 'Plus Jakarta Sans',sans-serif;letter-spacing:1.4px;text-transform:uppercase;color:#93c5fd}
    .ta-sb-nav{flex:1;overflow-y:auto;padding:0 12px 12px;display:flex;flex-direction:column;gap:3px}
    .ta-nl{display:flex;align-items:center;gap:12px;padding:9px 12px;border:0;border-radius:9px;background:none;color:rgba(255,255,255,.84);text-decoration:none;font:600 13.5px 'Plus Jakarta Sans',sans-serif;cursor:pointer;width:100%;text-align:left}
    .ta-nl:hover{background:rgba(255,255,255,.08);color:#fff}
    .ta-nl[aria-current="page"]{background:rgba(59,130,246,.22);color:#fff;box-shadow:inset 3px 0 0 #60a5fa}
    .ta-nl-ico{width:34px;height:34px;border-radius:8px;background:rgba(255,255,255,.08);display:flex;align-items:center;justify-content:center;flex-shrink:0}
    .ta-nl[aria-current="page"] .ta-nl-ico{background:#3b82f6}
    .ta-nl-ico svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    .ta-sb-sep{height:1px;background:rgba(255,255,255,.12);margin:8px 8px}
    .ta-sb-foot{padding:14px 16px 16px;border-top:1px solid rgba(255,255,255,.12);display:flex;flex-direction:column;gap:12px}
    .ta-sb-session{display:flex;align-items:center;gap:10px}
    .ta-sb-dot{width:9px;height:9px;border-radius:50%;background:#34d399;box-shadow:0 0 10px rgba(52,211,153,.75);flex-shrink:0}
    .ta-sb-session span{font:700 12.5px 'Plus Jakarta Sans',sans-serif;color:rgba(255,255,255,.92)}
    .ta-sb-out{width:100%;border:1px solid rgba(255,255,255,.22);border-radius:6px;background:rgba(255,255,255,.08);color:#fff;padding:10px;font:600 12.5px 'Plus Jakarta Sans',sans-serif;cursor:pointer}
    .ta-sb-out:hover{background:rgba(255,255,255,.17)}

    .ta-ia-modal{position:fixed;inset:0;z-index:2000;display:none;align-items:center;justify-content:center;padding:20px;background:rgba(4,12,25,.65);backdrop-filter:blur(5px)}
    .ta-ia-modal.abierto{display:flex}
    .ta-ia-win{width:min(100%,1050px);height:min(90vh,760px);background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 25px 80px rgba(0,0,0,.45);display:flex;flex-direction:column}
    .ta-ia-head{height:55px;flex-shrink:0;padding:0 18px;background:#0f1e38;color:#fff;display:flex;align-items:center;justify-content:space-between}
    .ta-ia-title{display:flex;align-items:center;gap:10px;font:700 13px 'Plus Jakarta Sans',sans-serif}
    .ta-ia-title svg{width:20px;height:20px;stroke:#93c5fd;fill:none;stroke-width:1.8}
    .ta-ia-close{width:34px;height:34px;border:0;border-radius:6px;background:rgba(255,255,255,.1);color:#fff;font-size:23px;cursor:pointer}
    .ta-ia-close:hover{background:rgba(255,255,255,.2)}
    .ta-ia-body{flex:1;min-height:0}
    .ta-ia-body iframe{width:100%;height:100%;border:0;display:block;background:#fff}

    @media (max-width:600px){
      .ta-ia-modal{padding:8px}
      .ta-ia-win{height:94vh;border-radius:9px}
    }
  `;

  const state = { user: "" };

  function detectarModuloActual() {
    const path = window.location.pathname.toLowerCase();
    if (path.endsWith("/") || path.endsWith("/inicio.html")) return "inicio";
    for (const mod of MODULOS) {
      if (path.includes(`/herramientas/${mod.id}.html`)) return mod.id;
    }
    return "";
  }

  function injectStyles() {
    if (document.getElementById("ta-shell-css")) return;
    const style = document.createElement("style");
    style.id = "ta-shell-css";
    style.textContent = CSS;
    document.head.appendChild(style);
  }

  function injectMarkup() {
    if (document.getElementById("taSidebar")) return;

    const current = detectarModuloActual();
    const navItems = MODULOS.map((m) => {
      const ariaCurrent = m.id === current ? ' aria-current="page"' : "";
      return `<a class="ta-nl" href="${m.href}"${ariaCurrent}><span class="ta-nl-ico">${SVG(m.icon)}</span><span>${m.label}</span></a>`;
    }).join("");

    const wrap = document.createElement("div");
    wrap.id = "taShellRoot";
    wrap.innerHTML = `
      <div class="ta-nav-back" id="taNavBack"></div>
      <aside class="ta-sidebar" id="taSidebar" aria-label="Módulos" inert>
        <div class="ta-sb-head">
          <div class="ta-sb-brand">
            <img src="/recursos/logo/Imagotipo_ThermoAir.svg" alt="ThermoAir" class="ta-sb-logo">
            <span class="ta-sb-sub">Plataforma de Operaciones</span>
          </div>
          <button type="button" class="ta-sb-x" id="taNavClose" aria-label="Cerrar menú">×</button>
        </div>
        <div class="ta-sb-lbl">Módulos</div>
        <nav class="ta-sb-nav">
          ${navItems}
          <div class="ta-sb-sep"></div>
          <button type="button" class="ta-nl" id="taSbIA">
            <span class="ta-nl-ico">${SVG("robot")}</span>
            <span>ThermoIA</span>
          </button>
        </nav>
        <div class="ta-sb-foot">
          <div class="ta-sb-session">
            <span class="ta-sb-dot" aria-hidden="true"></span>
            <span id="taSessionLabel">Usuario en sesión</span>
          </div>
          <button type="button" class="ta-sb-out" id="taLogoutBtn">Cerrar sesión</button>
        </div>
      </aside>

      <div class="ta-ia-modal" id="taIaModal" role="dialog" aria-modal="true" aria-label="ThermoIA">
        <div class="ta-ia-win">
          <header class="ta-ia-head">
            <div class="ta-ia-title">${SVG("robot")}<span>ThermoIA · Asistente inteligente</span></div>
            <button type="button" class="ta-ia-close" id="taIaClose" aria-label="Cerrar asistente">×</button>
          </header>
          <div class="ta-ia-body">
            <iframe id="taIaFrame" title="ThermoIA" data-src="/herramientas/asistente.html" allow="clipboard-read; clipboard-write"></iframe>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
  }

  let openerEl = null;

  function openNav(trigger) {
    openerEl = trigger || document.activeElement;
    const sidebar = document.getElementById("taSidebar");
    if (!sidebar) return;
    sidebar.inert = false;
    document.body.classList.add("ta-nav-open");
    document.body.style.overflow = "hidden";
    if (trigger && trigger.hasAttribute("aria-expanded")) {
      trigger.setAttribute("aria-expanded", "true");
    }
    document.getElementById("taNavClose")?.focus();
  }

  function closeNav() {
    const sidebar = document.getElementById("taSidebar");
    if (!sidebar) return;
    document.body.classList.remove("ta-nav-open");
    if (!document.getElementById("taIaModal")?.classList.contains("abierto")) {
      document.body.style.overflow = "";
    }
    sidebar.inert = true;
    document.querySelectorAll('[aria-controls="taSidebar"], [aria-controls="sidebar"], #btnMenu').forEach((el) => {
      el.setAttribute("aria-expanded", "false");
    });
    openerEl?.focus?.();
    openerEl = null;
  }

  function toggleNav(trigger) {
    if (document.body.classList.contains("ta-nav-open")) closeNav();
    else openNav(trigger);
  }

  function openIA() {
    closeNav();
    const modal = document.getElementById("taIaModal");
    const frame = document.getElementById("taIaFrame");
    if (!modal || !frame) return;
    modal.classList.add("abierto");
    document.body.style.overflow = "hidden";
    if (!frame.src || frame.src === window.location.href) {
      frame.src = frame.dataset.src;
    }
  }

  function closeIA() {
    const modal = document.getElementById("taIaModal");
    if (!modal) return;
    modal.classList.remove("abierto");
    if (!document.body.classList.contains("ta-nav-open")) {
      document.body.style.overflow = "";
    }
  }

  async function logout() {
    try {
      await fetch("/api/logout", { method: "POST", credentials: "same-origin" });
    } catch (err) {
      console.error("Error cerrando sesión:", err);
    } finally {
      window.location.href = "/index.html";
    }
  }

  async function syncSessionFromDatos() {
    if (window.location.pathname.toLowerCase().endsWith("/inicio.html")) return;
    try {
      const r = await fetch("/api/datos", { credentials: "same-origin", cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json().catch(() => null);
      const yo = String(d?.yo || "").trim();
      if (yo) state.user = yo;
    } catch {}
  }

  function bindEvents() {
    document.getElementById("taNavBack")?.addEventListener("click", closeNav);
    document.getElementById("taNavClose")?.addEventListener("click", closeNav);
    document.getElementById("taLogoutBtn")?.addEventListener("click", logout);

    document.getElementById("taSbIA")?.addEventListener("click", openIA);
    document.getElementById("taIaClose")?.addEventListener("click", closeIA);
    document.getElementById("taIaModal")?.addEventListener("click", (e) => {
      if (e.target.id === "taIaModal") closeIA();
    });

    document.addEventListener("click", (e) => {
      const trigger = e.target.closest("[data-shell-menu], #btnMenu");
      if (trigger) {
        e.preventDefault();
        toggleNav(trigger);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (document.getElementById("taIaModal")?.classList.contains("abierto")) closeIA();
      else if (document.body.classList.contains("ta-nav-open")) closeNav();
    });
  }

  function init() {
    injectStyles();
    injectMarkup();
    bindEvents();
    syncSessionFromDatos();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  window.ThermoShell = {
    openNav,
    closeNav,
    toggleNav,
    openIA,
    closeIA,
    logout,
    get user() {
      return state.user;
    },
    setSessionLabel(text) {
      const el = document.getElementById("taSessionLabel");
      if (el && text) el.textContent = text;
    }
  };
})();