/*!
 * InverTrack · js/drawings.js
 * Capa de dibujo técnico (IV.Drawings): herramientas (tendencia, rayo,
 * horizontales/verticales, rectángulo, Fibonacci, texto, flecha, medición,
 * posición y comentarios con autor), selección/edición, estilos y
 * persistencia por símbolo.
 * Rol: drawings-dev · 2026-12-03
 * Sin dependencias externas. Script clásico (IIFE). Requiere js/util.js antes.
 *
 * Notas de criterio (decisiones dentro del contrato del SPEC §8):
 * - Los dibujos se pintan sobre `chart.layers.draw` con `chart.geometry()` y
 *   las conversiones `xForTime`/`yForPrice` (y a la inversa para el puntero).
 * - El pan/zoom del chart queda operativo con la herramienta `cursor` salvo
 *   cuando se toca un dibujo o un tirador.
 * - Fibonacci: `0` se sitúa en el segundo punto (fin del impulso) y `1` en el
 *   primero, de modo que los retrocesos se miden desde el final del movimiento
 *   (convención de retroceso). Etiquetas: 0 · 0.236 · 0.382 · 0.5 · 0.618 ·
 *   0.786 · 1 con su precio.
 * - La herramienta `measure` es efímera: no se persiste y se descarta al
 *   cambiar de herramienta o de símbolo. Se colorea según el signo del Δ.
 * - `importData` reemplaza los dibujos del símbolo activo (no mezcla).
 * - Los comentarios (SPEC §18.1) son dibujos normales de un solo punto con
 *   `text`, `author`, `created` y `updated`. El `author` de una alta es
 *   `IV.util.profiles.currentName()` (o 'Invitado' si no hay perfiles); al
 *   importar un comentario sin autor se usa 'Invitado' para no atribuirlo al
 *   perfil activo. Se pintan como pin + chip "Autor · fecha relativa" en
 *   `chart.layers.draw`, son arrastrables y emiten `drawings:changed`.
 * - Anti-solape (SPEC §18.1, pulido visual): los chips de comentarios se
 *   colocan tras el resto de dibujos; sus rectángulos se calculan juntos y los
 *   que colisionan se desplazan en vertical (cascada, máx. `COMMENT_MAX_SHIFT`
 *   px y siempre dentro del plot). El pin no se mueve: si el chip se desplaza,
 *   la línea pin→chip hace de línea guía. Solo afecta a chips de comentarios.
 * - SPEC §21: `updatePoints` reescribe las coordenadas exactas de cualquier
 *   dibujo (normalizando t/price y validando tamaño/finitos), `setNote` guarda
 *   o elimina `d.note = {text, author, createdAt, updatedAt}` en cualquier
 *   dibujo y `getNotes` combina comentarios sueltos + notas asociadas. Los
 *   dibujos con nota muestran un pin pequeño en su ancla (excepto `comment`,
 *   que ya pinta su chip) y, al seleccionarlos, un chip con autor + texto.
 * - SPEC §25: `syncPositionRays` mantiene un rayo horizontal `source:'position'`
 *   por cada posición abierta (etiqueta de entrada), creando/actualizando/
 *   eliminando solo esos auto-rayos del símbolo activo y conservando su `note`.
 *   Los rayos de entrada pintan un chip pequeño con su etiqueta en el origen.
 */
(function (global) {
  'use strict';

  const IV = global.IV;
  const U = IV.util;

  /* ============================================================
   * Constantes y definición de herramientas (SPEC §8)
   * ============================================================ */
  const VERSION = 1;
  const HANDLE = 7;          // tamaño (px) de los tiradores
  const HIT_TOL = 7;         // tolerancia de acierto (px)
  const DRAG_THRESHOLD = 6;  // px para distinguir clic de arrastre

  const PALETTE = ['#2962ff', '#26a69a', '#ef5350', '#f5a623', '#e040fb', '#ffffff'];
  const WIDTHS = [1, 2, 3];
  const LINE_STYLES = ['solid', 'dashed', 'dotted'];
  const DEF_STYLE = { color: '#2962ff', width: 2, style: 'solid' };

  const FIB_LEVELS = [
    { ratio: 0, label: '0' },
    { ratio: 0.236, label: '0.236' },
    { ratio: 0.382, label: '0.382' },
    { ratio: 0.5, label: '0.5' },
    { ratio: 0.618, label: '0.618' },
    { ratio: 0.786, label: '0.786' },
    { ratio: 1, label: '1' }
  ];

  const TOOL_POINTS = {
    cursor: 0, trendline: 2, ray: 2, hline: 1, vline: 1, rect: 2,
    fib: 2, text: 1, arrow: 2, measure: 2, position: 3, comment: 1
  };
  const DRAW_TYPES = {
    trendline: 1, ray: 1, hline: 1, vline: 1, rect: 1, fib: 1, text: 1,
    arrow: 1, measure: 1, position: 1, comment: 1
  };

  /* Comentarios con autor (SPEC §18.1): geometría del pin y del chip. */
  const COMMENT_MAX_W = 240;    // ancho máximo del texto del chip (px)
  const COMMENT_MAX_LINES = 2;  // líneas de texto visibles
  const COMMENT_PAD = 7;        // relleno interno del chip
  const COMMENT_LINE_H = 15;    // alto de línea del texto
  const COMMENT_HEADER_H = 15;  // alto de la cabecera "Autor · fecha"
  const COMMENT_GAP = 12;       // separación pin ↔ chip
  const COMMENT_RADIUS = 9;     // radio del pin
  const AUTHOR_FALLBACK = 'Invitado';

  /* Anti-solape de chips de comentarios (los pines no se mueven). */
  const COMMENT_CHIP_GAP = 3;    // separación vertical mínima entre chips
  const COMMENT_SHIFT_STEP = 6;  // paso de búsqueda del desplazamiento (px)
  const COMMENT_MAX_SHIFT = 84;  // desplazamiento vertical máximo por chip (px)

  /* Notas asociadas a cualquier dibujo (SPEC §21.2). */
  const NOTE_RADIUS = 7;         // radio del pin pequeño de nota

  /* Rayos de entrada de posiciones (SPEC §25). */
  const POS_RAY_SPAN = 7 * 86400;   // 7 días hacia la derecha (s)
  const POS_LABEL_MAX_W = 220;      // ancho máximo del chip de etiqueta (px)
  const POS_LABEL_MAX_LINES = 2;    // líneas visibles de la etiqueta
  const POS_LABEL_PAD = 5;          // relleno interno del chip
  const POS_LABEL_LINE_H = 14;      // alto de línea de la etiqueta
  const POS_LABEL_GAP = 8;          // separación origen ↔ chip

  /* Marca del último toque del precio de compra (SPEC §28). */
  const LAST_TOUCH_RADIUS = 4;            // radio del punto
  const LAST_TOUCH_FONT_PX = 10;          // tamaño de la etiqueta
  const LAST_TOUCH_LABEL_H = 14;          // alto de la etiqueta
  const LAST_TOUCH_LABEL_PAD = 4;         // relleno interno de la etiqueta
  const LAST_TOUCH_LABEL_GAP = 8;         // separación punto ↔ etiqueta
  const LAST_TOUCH_PREFIX = 'Últ. toque'; // texto fijo de la etiqueta
  const LAST_TOUCH_LABEL_MAX = 40;        // longitud máxima de lastTouchLabel

  const UI_FONT = '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif';

  function svg(body) {
    return '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      body + '</svg>';
  }

  const TOOLS = [
    {
      id: 'cursor', name: 'Seleccionar', key: 'V', points: 0,
      hint: 'Seleccionar, arrastrar y editar. Esc cancela; Supr borra.',
      icon: svg('<path d="M5 3l14 8-5.4 1.5L10 19z"/>')
    },
    {
      id: 'trendline', name: 'Línea de tendencia', key: 'T', points: 2,
      hint: 'Clic en el punto inicial y en el final.',
      icon: svg('<path d="M4 19L20 5"/><circle cx="4" cy="19" r="1.6"/><circle cx="20" cy="5" r="1.6"/>')
    },
    {
      id: 'ray', name: 'Rayo', key: 'R', points: 2,
      hint: 'Haz clic en el origen; se extiende a la derecha. Edita sus coordenadas exactas desde la barra de selección.',
      icon: svg('<path d="M3 19L17 7"/><path d="M12 6h6v6"/>')
    },
    {
      id: 'hline', name: 'Línea horizontal', key: 'H', points: 1,
      hint: 'Marca un nivel de precio.',
      icon: svg('<path d="M3 12h18"/>')
    },
    {
      id: 'vline', name: 'Línea vertical', key: 'J', points: 1,
      hint: 'Marca un momento concreto.',
      icon: svg('<path d="M12 3v18"/>')
    },
    {
      id: 'rect', name: 'Rectángulo', key: 'B', points: 2,
      hint: 'Clic en una esquina y en la opuesta.',
      icon: svg('<path d="M4 5h16v14H4z"/>')
    },
    {
      id: 'fib', name: 'Retroceso de Fibonacci', key: 'F', points: 2,
      hint: 'Clic al inicio y al final del impulso: niveles 0 · .236 · .382 · .5 · .618 · .786 · 1.',
      icon: svg('<path d="M3 5h18M3 9.5h18M3 14h18M3 18.5h18"/>')
    },
    {
      id: 'text', name: 'Texto', key: 'X', points: 1,
      hint: 'Clic en la posición y escribe el texto.',
      icon: svg('<path d="M5 6h14M12 6v13M8 19h8"/>')
    },
    {
      id: 'arrow', name: 'Flecha', key: 'A', points: 2,
      hint: 'Clic en el origen y en la punta.',
      icon: svg('<path d="M4 20L20 4M12 4h8v8"/>')
    },
    {
      id: 'measure', name: 'Medir', key: 'M', points: 2,
      hint: 'Mide Δ precio, Δ % y número de barras. Es temporal.',
      icon: svg('<path d="M4 9h16v6H4zM8 9v3M12 9v3M16 9v3M20 9v3"/>')
    },
    {
      id: 'position', name: 'Posición', key: 'P', points: 3,
      hint: 'Clic en entrada, stop y objetivo: cajas de riesgo/beneficio y R:R.',
      icon: svg('<path d="M4 7h16M4 17h16M8 7v10M16 7v10"/>')
    },
    {
      id: 'comment', name: 'Comentario', key: 'C', points: 1,
      hint: 'Haz clic en el gráfico para colocar un comentario',
      icon: svg('<path d="M4 5h16v11h-7l-4 4v-4H4z"/><path d="M8 9h8M8 12h4"/>')
    }
  ];

  const TOOL_BY_ID = {};
  const TOOL_KEYS = {};
  TOOLS.forEach(function (t) {
    TOOL_BY_ID[t.id] = t;
    TOOL_KEYS[t.key.toLowerCase()] = t.id;
  });

  /* ============================================================
   * Utilidades numéricas y geometría pura (testeable en node)
   * ============================================================ */
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function clampNum(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function roundPrice(v) {
    if (!isNum(v)) return 0;
    return Math.round(v * 1e8) / 1e8;
  }
  function roundTime(v) { return isNum(v) ? Math.round(v) : 0; }

  /* ============================================================
   * Comentarios con autor: texto, autor y cabecera (SPEC §18.1)
   * ============================================================ */
  /** Nombre del perfil activo; 'Invitado' si `IV.util.profiles` no existe. */
  function currentAuthor() {
    try {
      if (U && U.profiles && typeof U.profiles.currentName === 'function') {
        const name = U.profiles.currentName();
        if (name !== null && name !== undefined && String(name).trim()) {
          return String(name).replace(/\s+/g, ' ').trim().slice(0, 60);
        }
      }
    } catch (_) { /* sin perfiles: fallback */ }
    return AUTHOR_FALLBACK;
  }

  /** Normaliza un autor (sin fallback): cadena vacía si no es válido. */
  function normalizeAuthor(author) {
    if (author === null || author === undefined) return '';
    return String(author).replace(/\s+/g, ' ').trim().slice(0, 60);
  }

  /** Texto de comentario normalizado: saltos \n y recorte exterior. */
  function cleanCommentText(text) {
    if (text === null || text === undefined) return '';
    return String(text).replace(/\r\n?/g, '\n').trim();
  }

  /** Cabecera del chip: "Autor · fecha relativa" (p. ej. "Ana · hace 5 min"). */
  function commentHeaderText(d) {
    const author = normalizeAuthor(d && d.author) || AUTHOR_FALLBACK;
    const created = d && isNum(d.created) ? d.created : Date.now();
    let when = '';
    try {
      if (U && U.fmt && typeof U.fmt.ago === 'function') when = U.fmt.ago(created);
    } catch (_) { when = ''; }
    if (when && when !== '—') return author + ' · ' + when;
    return author;
  }

  /** Rectángulo normalizado a partir de dos esquinas (en cualquier orden). */
  function normalizeRect(x1, y1, x2, y2) {
    const nx1 = Math.min(x1, x2);
    const ny1 = Math.min(y1, y2);
    const nx2 = Math.max(x1, x2);
    const ny2 = Math.max(y1, y2);
    return { x1: nx1, y1: ny1, x2: nx2, y2: ny2, w: nx2 - nx1, h: ny2 - ny1 };
  }

  /** Distancia (px) de un punto a un segmento. */
  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-9) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / len2;
    t = clampNum(t, 0, 1);
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }

  /** Distancia (px) de un punto a un rayo (origen O, pasa por Q, se prolonga). */
  function distToRay(px, py, ox, oy, qx, qy) {
    const dx = qx - ox;
    const dy = qy - oy;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-9) return Math.hypot(px - ox, py - oy);
    const t = ((px - ox) * dx + (py - oy) * dy) / len2;
    if (t <= 0) return Math.hypot(px - ox, py - oy);
    const cx = ox + dx * t;
    const cy = oy + dy * t;
    return Math.hypot(px - cx, py - cy);
  }

  /** Índice del tirador (punto) más cercano, o -1. */
  function hitHandle(pts, x, y, radius) {
    if (!Array.isArray(pts)) return -1;
    const r = isNum(radius) ? radius : HANDLE + 3;
    for (let i = pts.length - 1; i >= 0; i--) {
      if (Math.hypot(x - pts[i].x, y - pts[i].y) <= r) return i;
    }
    return -1;
  }

  /**
   * Hit-test puro de una figura ya proyectada a píxeles.
   * shape = { type, pts:[{x,y}], plot:{x,y,w,h}, levels:[y], x1, x2, textW, textH }
   */
  function hitTest(shape, x, y, tol) {
    if (!shape || !Array.isArray(shape.pts) || !shape.pts.length) return false;
    const t = isNum(tol) ? tol : HIT_TOL;
    const pts = shape.pts;
    const plot = shape.plot || null;
    const px0 = plot ? plot.x : -1e9;
    const px1 = plot ? plot.x + plot.w : 1e9;
    const py0 = plot ? plot.y : -1e9;
    const py1 = plot ? plot.y + plot.h : 1e9;
    const type = shape.type;

    if (type === 'hline') {
      const yy = pts[0].y;
      return Math.abs(y - yy) <= t && x >= px0 - t && x <= px1 + t;
    }
    if (type === 'vline') {
      const xx = pts[0].x;
      return Math.abs(x - xx) <= t && y >= py0 - t && y <= py1 + t;
    }
    if (type === 'trendline' || type === 'arrow' || type === 'measure') {
      if (pts.length < 2) return false;
      return distToSegment(x, y, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= t;
    }
    if (type === 'ray') {
      if (pts.length < 2) return false;
      return distToRay(x, y, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= t;
    }
    if (type === 'rect') {
      if (pts.length < 2) return false;
      const r = normalizeRect(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
      return x >= r.x1 - t && x <= r.x2 + t && y >= r.y1 - t && y <= r.y2 + t;
    }
    if (type === 'fib') {
      const levels = Array.isArray(shape.levels) ? shape.levels : [];
      const lx1 = isNum(shape.x1) ? shape.x1 : px0;
      const lx2 = isNum(shape.x2) ? shape.x2 : px1;
      for (let i = 0; i < levels.length; i++) {
        const ly = levels[i];
        if (isNum(ly) && Math.abs(y - ly) <= t && x >= lx1 - t && x <= lx2 + t) return true;
      }
      if (pts.length >= 2 && distToSegment(x, y, pts[0].x, pts[0].y, pts[1].x, pts[1].y) <= t) return true;
      return false;
    }
    if (type === 'text') {
      const w = isNum(shape.textW) ? shape.textW : 80;
      const h = isNum(shape.textH) ? shape.textH : 17;
      return x >= pts[0].x - t && x <= pts[0].x + w + t &&
        y >= pts[0].y - t && y <= pts[0].y + h + t;
    }
    if (type === 'position') {
      if (pts.length < 2) return false;
      const xL = pts[0].x;
      const yMin = Math.min(pts[0].y, pts[1].y, pts[2] ? pts[2].y : pts[1].y);
      const yMax = Math.max(pts[0].y, pts[1].y, pts[2] ? pts[2].y : pts[1].y);
      for (let i = 0; i < pts.length; i++) {
        if (Math.abs(y - pts[i].y) <= t && x >= xL - t && x <= px1 + t) return true;
      }
      return x >= xL - t && x <= px1 + t && y >= yMin - t && y <= yMax + t;
    }
    if (type === 'comment') {
      // Pin circular + chip a la derecha: ambos son zona de acierto.
      if (Math.hypot(x - pts[0].x, y - pts[0].y) <= COMMENT_RADIUS + 2 + t) return true;
      const box = shape.commentBox;
      if (box && isNum(box.x) && isNum(box.y) && isNum(box.w) && isNum(box.h)) {
        return x >= box.x - t && x <= box.x + box.w + t &&
          y >= box.y - t && y <= box.y + box.h + t;
      }
      return false;
    }
    return false;
  }

  /* ============================================================
   * Layout del chip de comentario (puro, testeable en node)
   * ============================================================ */
  function measureFallback(text) { return String(text === null || text === undefined ? '' : text).length * 7; }

  /** Recorta una línea añadiendo '…' si supera maxWidth px. */
  function fitEllipsis(line, maxWidth, measure) {
    const meas = typeof measure === 'function' ? measure : measureFallback;
    let s = String(line === null || line === undefined ? '' : line);
    if (meas(s) <= maxWidth) return s;
    const ell = '…';
    while (s.length > 0) {
      s = s.slice(0, -1);
      if (meas(s + ell) <= maxWidth) return s + ell;
    }
    return ell;
  }

  /** Marca con '…' el final de una línea truncada (recortándola si hace falta). */
  function markEllipsis(line, maxWidth, measure) {
    const meas = typeof measure === 'function' ? measure : measureFallback;
    let s = String(line === null || line === undefined ? '' : line).replace(/\s+$/, '');
    if (meas(s + '…') <= maxWidth) return s + '…';
    while (s.length > 0 && meas(s + '…') > maxWidth) s = s.slice(0, -1).replace(/\s+$/, '');
    return s + '…';
  }

  /**
   * Envuelve el texto de un comentario en líneas de <= maxWidth px y como
   * máximo maxLines. `measure(text)` devuelve el ancho en px (ctx.measureText).
   * Devuelve { lines, truncated }.
   */
  function wrapCommentLines(text, maxWidth, maxLines, measure) {
    const maxW = isNum(maxWidth) && maxWidth > 8 ? maxWidth : COMMENT_MAX_W;
    const maxL = isNum(maxLines) && maxLines > 0 ? Math.floor(maxLines) : COMMENT_MAX_LINES;
    const meas = typeof measure === 'function' ? measure : measureFallback;
    const src = cleanCommentText(text);
    const paragraphs = src ? src.split('\n') : [''];
    const wrapped = [];
    for (let p = 0; p < paragraphs.length; p++) {
      const words = paragraphs[p].split(/[ \t]+/).filter(function (w) { return w.length > 0; });
      if (!words.length) { wrapped.push(''); continue; }
      let line = '';
      for (let i = 0; i < words.length; i++) {
        let word = words[i];
        const candidate = line ? line + ' ' + word : word;
        if (meas(candidate) <= maxW) { line = candidate; continue; }
        if (line) { wrapped.push(line); line = ''; }
        // Palabra más ancha que el chip: se parte por caracteres.
        while (word.length > 1 && meas(word) > maxW) {
          let cut = word.length - 1;
          while (cut > 1 && meas(word.slice(0, cut)) > maxW) cut--;
          wrapped.push(word.slice(0, cut));
          word = word.slice(cut);
        }
        line = word;
      }
      if (line) wrapped.push(line);
    }
    if (!wrapped.length) wrapped.push('');
    const truncated = wrapped.length > maxL;
    const lines = wrapped.slice(0, maxL);
    if (truncated) lines[maxL - 1] = markEllipsis(lines[maxL - 1], maxW, meas);
    return { lines: lines, truncated: truncated };
  }

  /**
   * Caja de un chip anclado a un punto, a la derecha (o a la izquierda si no
   * cabe) y recortada al plot. Por defecto usa la métrica del chip de
   * comentario; `options` permite reutilizarla para chips más pequeños
   * (etiqueta de rayo de entrada, SPEC §25): {maxW, pad, lineH, headerH, gap}.
   */
  function commentLayout(anchorX, anchorY, headerW, textW, lineCount, plot, options) {
    const opt = options || {};
    const pads = isNum(opt.pad) ? opt.pad : COMMENT_PAD;
    const lineH = isNum(opt.lineH) ? opt.lineH : COMMENT_LINE_H;
    const headerH = isNum(opt.headerH) ? opt.headerH : COMMENT_HEADER_H;
    const maxW = isNum(opt.maxW) && opt.maxW > 0 ? opt.maxW : COMMENT_MAX_W;
    const gap = isNum(opt.gap) && opt.gap >= 0 ? opt.gap : COMMENT_GAP;
    const lines = isNum(lineCount) && lineCount > 0 ? Math.floor(lineCount) : 1;
    const innerW = Math.min(maxW, Math.max(
      isNum(headerW) ? headerW : 0,
      isNum(textW) ? textW : 0
    ));
    let w = Math.ceil(innerW) + pads * 2;
    let h = Math.ceil(pads * 2 + headerH + lines * lineH);
    let x = anchorX + gap;
    let y = anchorY - h / 2;
    if (plot && isNum(plot.x) && isNum(plot.y) && isNum(plot.w) && isNum(plot.h) && plot.w > 0 && plot.h > 0) {
      const right = plot.x + plot.w - 4;
      if (x + w > right) x = anchorX - gap - w;
      if (x < plot.x + 4) x = plot.x + 4;
      if (x + w > right) w = Math.max(40, right - x);
      if (y < plot.y + 4) y = plot.y + 4;
      if (y + h > plot.y + plot.h - 4) y = plot.y + plot.h - 4 - h;
      if (y < plot.y + 2) y = plot.y + 2;
    }
    return {
      x: x, y: y, w: Math.max(40, w), h: h,
      pad: pads, lineH: lineH, headerH: headerH
    };
  }

  /** ¿Se solapan dos cajas {x,y,w,h}? */
  function boxesOverlap(a, b) {
    return !!a && !!b &&
      a.x < b.x + b.w && a.x + a.w > b.x &&
      a.y < b.y + b.h && a.y + a.h > b.y;
  }

  /**
   * Layout puro de la marca del último toque (SPEC §28): punto en (touchX,
   * touchY), línea sólida hasta el borde derecho del plot y etiqueta encima
   * del punto (debajo si no cabe; clamp al plot y sin tapar `originBox`, el
   * chip de compra). Devuelve {x, y, lineEndX, labelBox}.
   */
  function lastTouchLayout(touchX, touchY, labelW, plot, originBox) {
    const pad = LAST_TOUCH_LABEL_PAD;
    const w = Math.max(24, (isNum(labelW) ? labelW : 0) + pad * 2);
    const h = LAST_TOUCH_LABEL_H;
    const x = isNum(touchX) ? touchX : 0;
    const y = isNum(touchY) ? touchY : 0;
    let bx = x - w / 2;
    let by = y - LAST_TOUCH_LABEL_GAP - h;
    let lineEndX = null;
    if (plot && isNum(plot.x) && isNum(plot.y) && isNum(plot.w) && isNum(plot.h) && plot.w > 0 && plot.h > 0) {
      const left = plot.x + 3;
      const right = plot.x + plot.w - 3;
      const top = plot.y + 3;
      const bottom = plot.y + plot.h - 3;
      lineEndX = plot.x + plot.w;
      if (bx < left) bx = left;
      if (bx + w > right) bx = Math.max(left, right - w);
      // Si la etiqueta pisa el chip de compra, se coloca encima o debajo de él.
      if (originBox && boxesOverlap({ x: bx, y: by, w: w, h: h }, originBox)) {
        const above = originBox.y - 3 - h;
        by = above >= top ? above : (originBox.y + originBox.h + 3);
      }
      // Sin sitio arriba -> debajo del punto; luego clamp dentro del plot.
      if (by < top) by = y + LAST_TOUCH_LABEL_GAP;
      if (by + h > bottom) by = bottom - h;
      if (by < top) by = top;
    }
    return { x: x, y: y, lineEndX: lineEndX, labelBox: { x: bx, y: by, w: w, h: h } };
  }

  /**
   * Anti-solape de chips de comentarios (puro, testeable en node).
   *
   * Recibe los rectángulos de los chips en orden de prioridad (el primero
   * conserva su posición) y devuelve una copia con la `y` ajustada de los que
   * colisionan con alguno ya colocado. Solo desplaza en vertical: se prueban
   * desplazamientos alternando hacia abajo y hacia arriba en pasos de `step`
   * px hasta `maxShift` y se elige el primero que no solapa. Si ninguno lo
   * logra (p. ej. varios chips amontonados), se usa el que menos área solapa.
   * El chip queda siempre dentro del plot y con `|Δy| <= maxShift`.
   *
   * boxes: [{x,y,w,h}]; opts: { plot, gap, step, maxShift }.
   */
  function resolveCommentOverlaps(boxes, opts) {
    opts = opts || {};
    const out = [];
    if (!Array.isArray(boxes)) return out;
    const plot = opts.plot || null;
    const gap = isNum(opts.gap) && opts.gap >= 0 ? opts.gap : COMMENT_CHIP_GAP;
    const step = isNum(opts.step) && opts.step > 0 ? opts.step : COMMENT_SHIFT_STEP;
    const maxShift = isNum(opts.maxShift) && opts.maxShift >= 0 ? opts.maxShift : COMMENT_MAX_SHIFT;
    const minY = plot && isNum(plot.y) ? plot.y + 3 : -Infinity;
    const maxY = plot && isNum(plot.y) && isNum(plot.h) ? plot.y + plot.h - 3 : Infinity;
    const placed = [];

    function clampY(y, height) {
      const hi = maxY - height;
      if (hi < minY) return minY; // plot más bajo que el chip: se prioriza el borde superior
      return clampNum(y, minY, hi);
    }

    for (let i = 0; i < boxes.length; i++) {
      const src = boxes[i] || {};
      const bx = isNum(src.x) ? src.x : 0;
      const baseY = isNum(src.y) ? src.y : 0;
      const bw = isNum(src.w) ? Math.max(0, src.w) : 0;
      const bh = isNum(src.h) ? Math.max(0, src.h) : 0;

      function horizontalOverlap(b) {
        return bx < b.x + b.w && bx + bw > b.x;
      }
      function separated(y) {
        for (let p = 0; p < placed.length; p++) {
          const b = placed[p];
          if (!horizontalOverlap(b)) continue;
          if (y < b.y + b.h + gap && y + bh + gap > b.y) return false;
        }
        return true;
      }
      function overlapArea(y) {
        let area = 0;
        for (let p = 0; p < placed.length; p++) {
          const b = placed[p];
          if (!horizontalOverlap(b)) continue;
          const dy = Math.min(y + bh, b.y + b.h) - Math.max(y, b.y);
          if (dy <= 0) continue;
          const dx = Math.min(bx + bw, b.x + b.w) - Math.max(bx, b.x);
          if (dx > 0) area += dx * dy;
        }
        return area;
      }

      // Candidatos: posición base y luego abajo/arriba en pasos de `step`.
      const cands = [baseY];
      for (let d = step; d <= maxShift + 1e-6; d += step) {
        cands.push(baseY + d);
        cands.push(baseY - d);
      }
      let chosen = null;
      const y0 = clampY(baseY, bh);
      let fallbackY = y0;
      let fallbackArea = overlapArea(y0);
      let fallbackShift = Math.abs(y0 - baseY);
      for (let c = 0; c < cands.length; c++) {
        const y = clampY(cands[c], bh);
        const shift = Math.abs(y - baseY);
        if (shift > maxShift + 1e-6) continue;
        if (c > 0 && shift < 1e-6) continue; // el plot deja el chip en el mismo sitio
        if (separated(y)) { chosen = y; break; }
        const area = overlapArea(y);
        if (area < fallbackArea - 1e-6 ||
          (Math.abs(area - fallbackArea) <= 1e-6 && shift < fallbackShift - 1e-6)) {
          fallbackArea = area;
          fallbackY = y;
          fallbackShift = shift;
        }
      }
      if (chosen === null) chosen = fallbackY;
      placed.push({ x: bx, y: chosen, w: bw, h: bh });
      out.push({ x: bx, y: chosen, w: bw, h: bh });
    }
    return out;
  }

  /** Color de tinta (puntos del pin) legible sobre el relleno del pin. */
  function commentInk(color) {
    const rgb = parseHexColor(color);
    if (!rgb) return '#ffffff';
    return luminance(rgb) > 0.55 ? '#0b0e15' : '#ffffff';
  }

  /**
   * Fibonacci: el nivel 0 queda en el segundo punto (fin del impulso) y el
   * nivel 1 en el primero; el resto interpola linealmente.
   */
  function fibPrice(p0, p1, ratio) {
    if (!isNum(p0) || !isNum(p1) || !isNum(ratio)) return 0;
    return p1 + (p0 - p1) * ratio;
  }

  function fibSeries(p0, p1) {
    return FIB_LEVELS.map(function (lv) {
      return { ratio: lv.ratio, label: lv.label, price: fibPrice(p0, p1, lv.ratio) };
    });
  }

  /** Δ precio, Δ % y barras de una medición. */
  function measureStats(p0, p1, bars) {
    const delta = (p1 - p0);
    const pct = p0 !== 0 && isNum(p0) ? (delta / p0) * 100 : 0;
    const n = isNum(bars) ? Math.abs(bars) : 0;
    return { delta: delta, pct: pct, bars: n, up: delta >= 0 };
  }

  /** Riesgo, beneficio, R:R y porcentajes de una posición (3 puntos). */
  function positionStats(entry, stop, target) {
    const risk = Math.abs(entry - stop);
    const reward = Math.abs(target - entry);
    return {
      side: target >= entry ? 'long' : 'short',
      risk: risk,
      reward: reward,
      rr: risk > 0 ? reward / risk : null,
      stopPct: entry !== 0 ? ((stop - entry) / entry) * 100 : 0,
      targetPct: entry !== 0 ? ((target - entry) / entry) * 100 : 0
    };
  }

  /* ============================================================
   * Modelo y persistencia (puro)
   * ============================================================ */
  function cleanPoint(p) {
    if (!p || typeof p !== 'object') return null;
    if (!isNum(p.t) || !isNum(p.price)) return null;
    return { t: roundTime(p.t), price: roundPrice(p.price) };
  }

  function cleanColor(c) {
    return typeof c === 'string' && c.trim() ? c.trim() : DEF_STYLE.color;
  }
  function cleanWidth(w) {
    return isNum(w) ? clampNum(Math.round(w), 1, 8) : DEF_STYLE.width;
  }
  function cleanStyle(s) {
    return LINE_STYLES.indexOf(s) >= 0 ? s : DEF_STYLE.style;
  }

  /** Texto de nota normalizado (vacío => la nota se elimina). */
  function cleanNoteText(text) { return cleanCommentText(text); }

  /** Normaliza la nota asociada a un dibujo (SPEC §21.2). */
  function cleanNote(raw, fallbackCreated, fallbackUpdated) {
    if (!raw || typeof raw !== 'object') return null;
    const text = cleanNoteText(raw.text);
    if (!text) return null;
    return {
      text: text,
      author: normalizeAuthor(raw.author) || AUTHOR_FALLBACK,
      createdAt: isNum(raw.createdAt) ? raw.createdAt : (isNum(fallbackCreated) ? fallbackCreated : Date.now()),
      updatedAt: isNum(raw.updatedAt) ? raw.updatedAt : (isNum(fallbackUpdated) ? fallbackUpdated : Date.now())
    };
  }

  /** Etiqueta corta del último toque (SPEC §28): una línea de texto limpia. */
  function cleanLastTouchLabel(text) {
    if (typeof text !== 'string') return '';
    return text.replace(/\s+/g, ' ').trim().slice(0, LAST_TOUCH_LABEL_MAX);
  }

  /** `lastTouchT` normalizado (s) o null si no es un tiempo válido > 0. */
  function cleanLastTouchT(value) {
    return isNum(value) && value > 0 ? roundTime(value) : null;
  }

  function cleanDrawing(raw, opts) {
    opts = opts || {};
    if (!raw || typeof raw !== 'object') return null;
    const type = raw.type;
    if (!DRAW_TYPES[type]) return null;
    if (opts.persist && (type === 'measure' || raw.ephemeral)) return null;
    const need = TOOL_POINTS[type] || 0;
    if (!need || !Array.isArray(raw.points) || raw.points.length < need) return null;
    const points = [];
    for (let i = 0; i < need; i++) {
      const p = cleanPoint(raw.points[i]);
      if (!p) return null;
      points.push(p);
    }
    const now = Date.now();
    const out = {
      id: typeof raw.id === 'string' && raw.id ? raw.id : U.uid('drw'),
      type: type,
      points: points,
      color: cleanColor(raw.color),
      width: cleanWidth(raw.width),
      style: cleanStyle(raw.style),
      created: isNum(raw.created) ? raw.created : now,
      updated: isNum(raw.updated) ? raw.updated : now
    };
    if (type === 'text') {
      const txt = raw.text === null || raw.text === undefined ? '' : String(raw.text);
      if (!txt.trim()) return null;
      out.text = txt;
    }
    if (type === 'comment') {
      const txt = cleanCommentText(raw.text);
      if (!txt) return null;
      out.text = txt;
      // Al importar/persistir sin autor no se atribuye al perfil activo.
      out.author = normalizeAuthor(raw.author) || AUTHOR_FALLBACK;
    }
    // Rayo de entrada gestionado por la cartera (SPEC §25/§28).
    if (type === 'ray' && raw.source === 'position') {
      out.source = 'position';
      const pid = raw.positionId === null || raw.positionId === undefined ? '' : String(raw.positionId).trim();
      if (pid) out.positionId = pid.slice(0, 120);
      if (typeof raw.label === 'string' && raw.label.trim()) {
        out.label = raw.label.replace(/\r\n?/g, '\n').trim().slice(0, 300);
      }
      // Marca del último toque (dato derivado, opcional).
      const touchT = cleanLastTouchT(raw.lastTouchT);
      if (touchT !== null) {
        out.lastTouchT = touchT;
        const touchLabel = cleanLastTouchLabel(raw.lastTouchLabel);
        if (touchLabel) out.lastTouchLabel = touchLabel;
      }
    }
    // Nota asociada (SPEC §21.2): se conserva en cualquier tipo de dibujo.
    const note = cleanNote(raw.note, out.created, out.updated);
    if (note) out.note = note;
    return out;
  }

  /** Serializa para almacenamiento: descarta measure/efímeros e inválidos. */
  function serialize(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const d = cleanDrawing(list[i], { persist: true });
      if (d) out.push(d);
    }
    return out;
  }

  /** Acepta array, {drawings:[...]} o {data:{drawings:[...]}}. */
  function deserialize(raw) {
    let list = raw;
    if (raw && !Array.isArray(raw) && typeof raw === 'object') {
      if (Array.isArray(raw.drawings)) list = raw.drawings;
      else if (raw.data && Array.isArray(raw.data.drawings)) list = raw.data.drawings;
      else list = [];
    }
    if (!Array.isArray(list)) return [];
    return serialize(list);
  }

  /* ============================================================
   * Estado del módulo (singleton)
   * ============================================================ */
  const state = {
    chart: null,
    container: null,
    layer: null,
    inited: false,
    tool: 'cursor',
    symbolId: null,
    style: { color: DEF_STYLE.color, width: DEF_STYLE.width, style: DEF_STYLE.style },
    drawings: [],
    draft: null,
    selectedId: null,
    hover: null,
    drag: null,
    press: null,
    pointerCapture: null,
    rafPaint: 0,
    dirty: false,
    bound: [],
    busOffs: [],
    themeCache: { key: '', value: null },
    commentBoxCache: { key: '', items: null }
  };

  const cbTool = [];
  const cbChange = [];
  const cbSelection = [];

  function logErr(err) {
    try { if (U && typeof U.log === 'function') U.log('drawings', err); } catch (_) { /* silencio */ }
  }

  function toastSafe(msg, type) {
    try { if (U && typeof U.toast === 'function') U.toast(msg, type); } catch (_) { /* silencio */ }
  }

  function subscribe(list) {
    return function (cb) {
      if (typeof cb !== 'function') return function () {};
      list.push(cb);
      return function () {
        const i = list.indexOf(cb);
        if (i >= 0) list.splice(i, 1);
      };
    };
  }

  function fire(list, arg) {
    const arr = list.slice();
    for (let i = 0; i < arr.length; i++) {
      try { arr[i](arg); } catch (err) { logErr(err); }
    }
  }

  function getSelectedRaw() {
    if (!state.selectedId) return null;
    for (let i = 0; i < state.drawings.length; i++) {
      if (state.drawings[i].id === state.selectedId) return state.drawings[i];
    }
    return null;
  }

  function getSelected() {
    const d = getSelectedRaw();
    if (!d) return null;
    try { return U.deepClone(d); } catch (_) { return d; }
  }

  /**
   * Evento global para que otros módulos (Notes, etc.) refresquen la lista.
   * Se emite en altas, bajas, ediciones y tras persistir cambios.
   */
  function emitDrawingsChanged() {
    try {
      if (U && U.bus && typeof U.bus.emit === 'function') {
        U.bus.emit('drawings:changed', { symbolId: state.symbolId, count: state.drawings.length });
      }
    } catch (err) { logErr(err); }
  }

  function notifySelection() { fire(cbSelection, getSelected()); }
  function notifyChange() {
    fire(cbChange, {
      symbolId: state.symbolId,
      count: state.drawings.length,
      selected: getSelected()
    });
    emitDrawingsChanged();
  }
  function notifyTool() { fire(cbTool, state.tool); }

  /* ============================================================
   * Conversiones chart <-> pantalla
   * ============================================================ */
  function chartGeometry() {
    if (!state.chart || typeof state.chart.geometry !== 'function') return null;
    let g = null;
    try { g = state.chart.geometry(); } catch (_) { return null; }
    if (!g || !g.plot) return null;
    return g;
  }

  function chartX(t) {
    if (!state.chart || typeof state.chart.xForTime !== 'function') return null;
    try {
      const x = state.chart.xForTime(t);
      return isNum(x) ? x : null;
    } catch (_) { return null; }
  }

  function chartY(price) {
    if (state.chart && typeof state.chart.yForPrice === 'function') {
      try {
        const y = state.chart.yForPrice(price);
        if (isNum(y)) return y;
      } catch (_) { /* fallback */ }
    }
    const g = chartGeometry();
    if (!g || !isNum(g.priceMin) || !isNum(g.priceMax) || g.priceMax === g.priceMin) return null;
    return g.plot.y + ((g.priceMax - price) / (g.priceMax - g.priceMin)) * g.plot.h;
  }

  function screenPts(d) {
    if (!d || !Array.isArray(d.points)) return null;
    const out = [];
    for (let i = 0; i < d.points.length; i++) {
      const x = chartX(d.points[i].t);
      const y = chartY(d.points[i].price);
      if (x === null || y === null) return null;
      out.push({ x: x, y: y });
    }
    return out;
  }

  function dataAt(x, y) {
    const g = chartGeometry();
    if (!g) return null;
    let price = null;
    let t = null;
    if (state.chart && typeof state.chart.priceForY === 'function') {
      try {
        const p = state.chart.priceForY(y);
        if (isNum(p)) price = p;
      } catch (_) { /* fallback */ }
    }
    if (price === null && isNum(g.priceMin) && isNum(g.priceMax) && g.priceMax !== g.priceMin) {
      price = g.priceMax - ((y - g.plot.y) / g.plot.h) * (g.priceMax - g.priceMin);
    }
    if (state.chart && typeof state.chart.timeForX === 'function') {
      try {
        const v = state.chart.timeForX(x);
        if (isNum(v)) t = v;
      } catch (_) { /* sin tiempo */ }
    }
    if (!isNum(price) || !isNum(t)) return null;
    return { t: roundTime(t), price: roundPrice(price) };
  }

  function eventPos(e) {
    const layer = state.layer;
    if (!layer) return { x: 0, y: 0 };
    let rect = null;
    try { rect = layer.getBoundingClientRect(); } catch (_) { rect = null; }
    const left = rect ? rect.left : 0;
    const top = rect ? rect.top : 0;
    return { x: (e.clientX || 0) - left, y: (e.clientY || 0) - top };
  }

  function insidePlot(g, x, y) {
    return !!g && x >= g.plot.x && x <= g.plot.x + g.plot.w &&
      y >= g.plot.y && y <= g.plot.y + g.plot.h;
  }

  function barsBetween(a, b) {
    if (state.chart && typeof state.chart.indexForX === 'function') {
      try {
        const i1 = state.chart.indexForX(a.x);
        const i2 = state.chart.indexForX(b.x);
        if (isNum(i1) && isNum(i2)) return Math.abs(i2 - i1);
      } catch (_) { /* fallback */ }
    }
    const g = chartGeometry();
    if (g && isNum(g.barSpacing) && g.barSpacing > 0) return Math.abs(b.x - a.x) / g.barSpacing;
    return 0;
  }

  /* ============================================================
   * Tema y utilidades de pintado
   * ============================================================ */
  const FALLBACK_THEME = {
    bg: '#131722', text: '#d1d4dc', text2: '#9aa0aa',
    up: '#26a69a', down: '#ef5350', grid: '#1f2633'
  };

  function cssVar(name) {
    try {
      const cs = global.getComputedStyle(document.documentElement);
      return (cs.getPropertyValue(name) || '').trim();
    } catch (_) { return ''; }
  }

  function themeColors() {
    let key = 'dark';
    try {
      if (typeof document !== 'undefined' && document.documentElement) {
        key = document.documentElement.getAttribute('data-theme') || 'dark';
      }
    } catch (_) { key = 'dark'; }
    if (state.themeCache.key === key && state.themeCache.value) return state.themeCache.value;
    const isLight = key === 'light';
    const value = {
      bg: cssVar('--chart-bg') || (isLight ? '#ffffff' : FALLBACK_THEME.bg),
      text: cssVar('--chart-text') || (isLight ? '#1e222d' : FALLBACK_THEME.text),
      text2: cssVar('--chart-text-2') || (isLight ? '#5d606b' : FALLBACK_THEME.text2),
      up: cssVar('--chart-up') || FALLBACK_THEME.up,
      down: cssVar('--chart-down') || FALLBACK_THEME.down,
      grid: cssVar('--chart-grid') || FALLBACK_THEME.grid
    };
    state.themeCache = { key: key, value: value };
    return value;
  }

  function invalidateTheme() { state.themeCache = { key: '', value: null }; }

  function parseHexColor(c) {
    if (typeof c !== 'string') return null;
    const s = c.trim();
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return [
        parseInt(s[1] + s[1], 16),
        parseInt(s[2] + s[2], 16),
        parseInt(s[3] + s[3], 16)
      ];
    }
    if (/^#[0-9a-f]{6}$/i.test(s)) {
      return [
        parseInt(s.slice(1, 3), 16),
        parseInt(s.slice(3, 5), 16),
        parseInt(s.slice(5, 7), 16)
      ];
    }
    return null;
  }

  function luminance(rgb) {
    const a = rgb.map(function (v) {
      const x = v / 255;
      return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
  }

  /** Contraste mínimo (WCAG) para conservar el color elegido por el usuario. */
  const MIN_CONTRAST = 2.5;

  /** Ratio de contraste WCAG 2.x: (Lmax + 0.05) / (Lmin + 0.05). */
  function contrastRatio(rgbA, rgbB) {
    const la = luminance(rgbA);
    const lb = luminance(rgbB);
    const hi = Math.max(la, lb);
    const lo = Math.min(la, lb);
    return (hi + 0.05) / (lo + 0.05);
  }

  /**
   * Conserva el color si tiene contraste suficiente sobre el fondo del tema
   * (ratio WCAG >= MIN_CONTRAST); si no, usa el color de texto del chart.
   * Así se corrige el blanco sobre tema claro sin "blanquear" el azul por
   * defecto sobre el tema oscuro.
   */
  function ensureLegible(color, bg, textColor) {
    const c = parseHexColor(color);
    const b = parseHexColor(bg);
    if (!c || !b) return color;
    if (contrastRatio(c, b) >= MIN_CONTRAST) return color;
    return textColor || (luminance(b) > 0.5 ? '#1e222d' : '#d1d4dc');
  }

  function legibleColor(color) {
    const tc = themeColors();
    return ensureLegible(color, tc.bg, tc.text);
  }

  function lineDash(style, width) {
    const w = Math.max(1, width || 1);
    if (style === 'dashed') return [Math.max(4, w * 3), Math.max(3, w * 2)];
    if (style === 'dotted') return [1, Math.max(3, w * 2)];
    return [];
  }

  function applyStroke(ctx, color, width, style) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, width || 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash(lineDash(style, width));
  }

  function rayEnd(a, b, plot) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { x: a.x, y: a.y };
    let t = Infinity;
    if (dx > 1e-6) t = Math.min(t, (plot.x + plot.w - a.x) / dx);
    else if (dx < -1e-6) t = Math.min(t, (plot.x - a.x) / dx);
    if (dy > 1e-6) t = Math.min(t, (plot.y + plot.h - a.y) / dy);
    else if (dy < -1e-6) t = Math.min(t, (plot.y - a.y) / dy);
    if (!isFinite(t) || t <= 0) return { x: b.x, y: b.y };
    return { x: a.x + dx * t, y: a.y + dy * t };
  }

  function drawArrowHead(ctx, a, b, size) {
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    const s = size || 10;
    ctx.beginPath();
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - s * Math.cos(ang - Math.PI / 6), b.y - s * Math.sin(ang - Math.PI / 6));
    ctx.moveTo(b.x, b.y);
    ctx.lineTo(b.x - s * Math.cos(ang + Math.PI / 6), b.y - s * Math.sin(ang + Math.PI / 6));
    ctx.stroke();
  }

  /** Etiqueta compacta con fondo del tema. */
  function drawChip(ctx, text, x, y, color, align) {
    const label = String(text);
    if (!label) return;
    const tc = themeColors();
    ctx.save();
    ctx.font = '11px ' + UI_FONT;
    const tw = ctx.measureText(label).width;
    const pad = 4;
    const h = 16;
    let bx;
    if (align === 'right') bx = x - tw - pad * 2;
    else if (align === 'center') bx = x - tw / 2 - pad;
    else bx = x;
    ctx.globalAlpha = 0.88;
    ctx.fillStyle = tc.bg;
    ctx.fillRect(bx, y - h / 2, tw + pad * 2, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(bx + 0.5, y - h / 2 + 0.5, tw + pad * 2 - 1, h - 1);
    ctx.fillStyle = color;
    ctx.textAlign = align === 'right' ? 'right' : align === 'center' ? 'center' : 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, align === 'right' ? x - pad : align === 'center' ? x : x + pad, y + 0.5);
    ctx.restore();
  }

  /** Caja informativa multilínea (mediciones). */
  function drawInfoBox(ctx, lines, x, y, color) {
    if (!lines.length) return;
    const tc = themeColors();
    ctx.save();
    ctx.font = '11px ' + UI_FONT;
    const lh = 15;
    const pad = 5;
    let maxW = 0;
    lines.forEach(function (l) { maxW = Math.max(maxW, ctx.measureText(l).width); });
    const w = maxW + pad * 2;
    const h = lines.length * lh + pad * 2 - 2;
    ctx.globalAlpha = 0.9;
    ctx.fillStyle = tc.bg;
    ctx.fillRect(x, y, w, h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach(function (l, i) { ctx.fillText(l, x + pad, y + pad - 1 + i * lh); });
    ctx.restore();
  }

  /** Texto de usuario con halo para que se lea sobre cualquier fondo. */
  function drawHaloText(ctx, text, x, y, color) {
    const tc = themeColors();
    const lines = String(text || '').split('\n');
    ctx.save();
    ctx.font = '13px ' + UI_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    for (let i = 0; i < lines.length; i++) {
      const yy = y + i * 17;
      ctx.strokeStyle = tc.bg;
      ctx.lineWidth = 3;
      ctx.setLineDash([]);
      ctx.strokeText(lines[i], x, yy);
      ctx.fillStyle = color;
      ctx.fillText(lines[i], x, yy);
    }
    ctx.restore();
  }

  function fillBox(ctx, x1, y1, x2, y2, color, alpha) {
    const r = normalizeRect(x1, y1, x2, y2);
    if (r.w < 1 || r.h < 1) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.fillRect(r.x1, r.y1, r.w, r.h);
    ctx.globalAlpha = Math.min(1, alpha + 0.35);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.strokeRect(r.x1 + 0.5, r.y1 + 0.5, r.w - 1, r.h - 1);
    ctx.restore();
  }

  /* ============================================================
   * Pintado de figuras
   * ============================================================ */
  function paintHorizontalLine(ctx, g, y, color, width, style, priceLabel) {
    applyStroke(ctx, color, width, style);
    ctx.beginPath();
    ctx.moveTo(g.plot.x, y);
    ctx.lineTo(g.plot.x + g.plot.w, y);
    ctx.stroke();
    if (priceLabel !== undefined && priceLabel !== null) {
      drawChip(ctx, U.fmt.price(priceLabel), g.plot.x + g.plot.w - 4, y, color, 'right');
    }
  }

  function paintPosition(ctx, d, g, pts, color, width) {
    const xL = pts[0].x;
    const xR = g.plot.x + g.plot.w;
    const tc = themeColors();

    if (pts[0]) {
      applyStroke(ctx, color, width, 'solid');
      ctx.beginPath();
      ctx.moveTo(xL, pts[0].y);
      ctx.lineTo(xR, pts[0].y);
      ctx.stroke();
      drawChip(ctx, 'Entrada ' + U.fmt.price(d.points[0].price), xR - 4, pts[0].y, color, 'right');
    }
    if (pts.length >= 2 && d.points[1]) {
      fillBox(ctx, xL, pts[0].y, xR, pts[1].y, tc.down, 0.12);
      applyStroke(ctx, tc.down, width, 'dashed');
      ctx.beginPath();
      ctx.moveTo(xL, pts[1].y);
      ctx.lineTo(xR, pts[1].y);
      ctx.stroke();
      const st = positionStats(d.points[0].price, d.points[1].price, d.points[2] ? d.points[2].price : d.points[0].price);
      drawChip(ctx, 'Stop ' + U.fmt.price(d.points[1].price) + ' (' + U.fmt.pct(st.stopPct) + ')',
        xR - 4, pts[1].y, tc.down, 'right');
    }
    if (pts.length >= 3 && d.points[2]) {
      fillBox(ctx, xL, pts[0].y, xR, pts[2].y, tc.up, 0.12);
      applyStroke(ctx, tc.up, width, 'dashed');
      ctx.beginPath();
      ctx.moveTo(xL, pts[2].y);
      ctx.lineTo(xR, pts[2].y);
      ctx.stroke();
      const st = positionStats(d.points[0].price, d.points[1].price, d.points[2].price);
      drawChip(ctx, 'Objetivo ' + U.fmt.price(d.points[2].price) + ' (' + U.fmt.pct(st.targetPct) + ')',
        xR - 4, pts[2].y, tc.up, 'right');
      const midY = (pts[0].y + pts[2].y) / 2;
      const midX = (xL + xR) / 2;
      drawChip(ctx, 'R:R 1 : ' + (st.rr === null ? '—' : U.fmt.num(st.rr, 2)),
        midX, midY, tc.text, 'center');
    }
  }

  /* ============================================================
   * Comentarios: caché del texto y pintado del pin + chip
   * ============================================================ */
  const wrapCache = Object.create(null);

  /** Invalida la caché de líneas de un comentario (o toda si no se pasa id). */
  function invalidateWrapCache(id) {
    if (id === null || id === undefined) {
      Object.keys(wrapCache).forEach(function (k) { delete wrapCache[k]; });
      invalidateCommentLayout();
      return;
    }
    delete wrapCache[id];
  }

  function commentWrapFor(d, ctx) {
    const sig = String(isNum(d.updated) ? d.updated : 0) + ':' + String(d.text || '').length;
    const hit = wrapCache[d.id];
    if (hit && hit.sig === sig) return hit.lines;
    const measure = function (s) { return ctx.measureText(s).width; };
    const res = wrapCommentLines(d.text || '', COMMENT_MAX_W, COMMENT_MAX_LINES, measure);
    wrapCache[d.id] = { sig: sig, lines: res };
    return res;
  }

  /** Medidas del chip de un comentario: {header, lines, headerW, textW}. */
  function commentChipMeasure(ctx, d) {
    const header = commentHeaderText(d);
    let headerW = measureFallback(header);
    let lines = [''];
    let textW = 0;
    try {
      if (ctx) {
        ctx.save();
        ctx.font = '600 10.5px ' + UI_FONT;
        headerW = ctx.measureText(header).width;
        ctx.font = '12px ' + UI_FONT;
        lines = commentWrapFor(d, ctx).lines || [''];
        if (!lines.length) lines = [''];
        lines.forEach(function (l) { textW = Math.max(textW, ctx.measureText(l).width); });
        ctx.restore();
      } else {
        const wrap = wrapCommentLines(d.text || '', COMMENT_MAX_W, COMMENT_MAX_LINES, measureFallback);
        lines = wrap.lines.length ? wrap.lines : [''];
        lines.forEach(function (l) { textW = Math.max(textW, measureFallback(l)); });
      }
    } catch (_) {
      lines = [String(d.text || '').slice(0, 40)];
      textW = measureFallback(lines[0]);
      headerW = measureFallback(header);
    }
    return { header: header, lines: lines, headerW: headerW, textW: textW };
  }

  /** Chips de los comentarios con su caja base (antes del anti-solape). */
  function commentChipItems(ctx, g) {
    const items = [];
    for (let i = 0; i < state.drawings.length; i++) {
      const d = state.drawings[i];
      if (!d || d.type !== 'comment') continue;
      let pts = null;
      try { pts = screenPts(d); } catch (_) { pts = null; }
      if (!pts || !pts.length) continue;
      const m = commentChipMeasure(ctx, d);
      const box = commentLayout(pts[0].x, pts[0].y, m.headerW, m.textW, m.lines.length, g.plot);
      items.push({
        d: d, anchor: pts[0], header: m.header, lines: m.lines,
        box: box, baseY: box.y, draft: false
      });
    }
    return items;
  }

  /** Firma (geometría + comentarios) que invalida la caché de anti-solape. */
  function commentLayoutKey(g) {
    const parts = [state.symbolId || ''];
    if (g) {
      if (g.plot) parts.push(g.plot.x, g.plot.y, g.plot.w, g.plot.h);
      if (g.visible) parts.push(g.visible.from, g.visible.to);
      parts.push(g.priceMin, g.priceMax, g.barSpacing);
    }
    for (let i = 0; i < state.drawings.length; i++) {
      const d = state.drawings[i];
      if (d && d.type === 'comment' && d.points && d.points[0]) {
        parts.push(d.id, d.updated, d.points[0].t, d.points[0].price);
      }
    }
    return parts.join('|');
  }

  /** Invalida la caché de cajas de chips (anti-solape). */
  function invalidateCommentLayout() {
    state.commentBoxCache = { key: '', items: null };
  }

  /**
   * Chips de comentarios medidos y con el anti-solape aplicado. Se cachea por
   * la firma de geometría/comentarios; como el chart pinta en cada pan/zoom,
   * la caché se refresca sola al moverse.
   */
  function commentResolvedItems(ctx, g) {
    const key = commentLayoutKey(g);
    if (state.commentBoxCache && state.commentBoxCache.key === key && state.commentBoxCache.items) {
      return state.commentBoxCache.items;
    }
    const items = commentChipItems(ctx, g);
    const boxes = items.map(function (it) { return it.box; });
    const resolved = resolveCommentOverlaps(boxes, { plot: g.plot });
    for (let i = 0; i < items.length; i++) {
      if (resolved[i]) items[i].box = resolved[i];
    }
    state.commentBoxCache = { key: key, items: items };
    return items;
  }

  /** Caja resuelta (anti-solape) del chip de un comentario, o null. */
  function commentBoxFor(ctx, g, id) {
    try {
      const items = commentResolvedItems(ctx, g);
      for (let i = 0; i < items.length; i++) {
        if (items[i].d && items[i].d.id === id) return items[i].box;
      }
    } catch (_) { /* fallback: sin anti-solape */ }
    return null;
  }

  /**
   * Pinta los chips de comentarios al final (encima del resto de dibujos) con
   * los solapes ya resueltos. El borrador de la herramienta se coloca tras los
   * chips existentes sin desplazarlos.
   */
  function paintComments(ctx, g, draft) {
    let items = [];
    try { items = commentResolvedItems(ctx, g).slice(); } catch (_) { items = []; }
    if (draft && draft.type === 'comment') {
      try {
        const pts = screenPts(draft);
        if (pts && pts.length) {
          const m = commentChipMeasure(ctx, draft);
          const box = commentLayout(pts[0].x, pts[0].y, m.headerW, m.textW, m.lines.length, g.plot);
          const boxes = items.map(function (it) { return it.box; }).concat([box]);
          const resolved = resolveCommentOverlaps(boxes, { plot: g.plot });
          items.push({
            d: draft, anchor: pts[0], header: m.header, lines: m.lines,
            box: resolved.length ? resolved[resolved.length - 1] : box,
            baseY: box.y, draft: true
          });
        }
      } catch (err) { logErr(err); }
    }
    for (let i = 0; i < items.length; i++) {
      try { paintComment(ctx, items[i]); } catch (err) { logErr(err); }
    }
  }

  /** Pin circular + chip translúcido "Autor · fecha" + texto (máx. 2 líneas). */
  function paintComment(ctx, item) {
    if (!item || !item.d || !item.anchor || !item.box) return;
    const d = item.d;
    const a = item.anchor;
    const box = item.box;
    const lines = item.lines && item.lines.length ? item.lines : [''];
    const header = item.header || commentHeaderText(d);
    const color = legibleColor(d.color || DEF_STYLE.color);
    const tc = themeColors();
    const selected = state.selectedId === d.id;
    const draft = !!item.draft;
    const shifted = isNum(item.baseY) && Math.abs(box.y - item.baseY) > 0.5;

    ctx.save();
    ctx.setLineDash([]);

    // Conector pin→chip; si el chip se desplazó, hace de línea guía corta.
    ctx.strokeStyle = color;
    ctx.globalAlpha = shifted ? 0.75 : 0.45;
    ctx.lineWidth = 1;
    if (shifted) ctx.setLineDash([2, 3]);
    const cx = box.x > a.x ? box.x : box.x + box.w;
    const cy = Math.max(box.y + 6, Math.min(box.y + box.h - 6, a.y));
    ctx.beginPath();
    ctx.moveTo(a.x + (box.x > a.x ? COMMENT_RADIUS - 1 : -(COMMENT_RADIUS - 1)), a.y);
    ctx.lineTo(cx, cy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Fondo translúcido del chip (usa los colores del tema: legible en claro y oscuro).
    ctx.fillStyle = tc.bg;
    ctx.globalAlpha = selected ? 0.93 : 0.86;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = selected ? tc.text : color;
    ctx.lineWidth = selected ? 2 : 1;
    ctx.globalAlpha = selected ? 0.95 : 0.55;
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, Math.max(1, box.w - 1), Math.max(1, box.h - 1));
    ctx.globalAlpha = 1;

    // Cabecera: autor · fecha relativa. Se usan las constantes del chip (la
    // caja puede venir del anti-solape, que solo conserva x/y/w/h).
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '600 10.5px ' + UI_FONT;
    ctx.fillStyle = tc.text2;
    ctx.fillText(header, box.x + COMMENT_PAD, box.y + COMMENT_PAD - 1,
      Math.max(1, box.w - COMMENT_PAD * 2));

    // Texto truncado (~2 líneas / 240 px por línea).
    ctx.font = '12px ' + UI_FONT;
    ctx.fillStyle = tc.text;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], box.x + COMMENT_PAD,
        box.y + COMMENT_PAD + COMMENT_HEADER_H + i * COMMENT_LINE_H);
    }
    ctx.restore();

    // Pin (encima del chip): círculo relleno, borde del tema e icono de puntos.
    ctx.save();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(a.x, a.y, COMMENT_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = tc.bg;
    ctx.stroke();
    if (selected || draft) {
      ctx.beginPath();
      ctx.arc(a.x, a.y, COMMENT_RADIUS + 4, 0, Math.PI * 2);
      ctx.strokeStyle = tc.text;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.fillStyle = commentInk(color);
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.arc(a.x + i * 3.4, a.y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /* ============================================================
   * Notas asociadas a dibujos (SPEC §21.2): pin + chip al seleccionar
   * ============================================================ */
  function noteAnchorOf(d) {
    if (!d || d.type === 'comment' || !d.note || !cleanNoteText(d.note.text)) return null;
    let pts = null;
    try { pts = screenPts(d); } catch (_) { pts = null; }
    if (!pts || !pts.length) return null;
    return pts[0];
  }

  /** Pin pequeño de nota en el ancla del dibujo (círculo con icono de líneas). */
  function paintNotePin(ctx, a, color) {
    const tc = themeColors();
    ctx.save();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(a.x, a.y, NOTE_RADIUS, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = tc.bg;
    ctx.stroke();
    // Icono de "texto": dos líneas dentro del pin.
    ctx.strokeStyle = commentInk(color);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(a.x - 2.6, a.y - 1.5);
    ctx.lineTo(a.x + 2.6, a.y - 1.5);
    ctx.moveTo(a.x - 2.6, a.y + 1.5);
    ctx.lineTo(a.x + 0.6, a.y + 1.5);
    ctx.stroke();
    ctx.restore();
  }

  /** Chip con autor + texto (2 líneas) de la nota del dibujo seleccionado. */
  function paintNoteChip(ctx, d, a, g) {
    const tc = themeColors();
    const color = legibleColor(d.color || DEF_STYLE.color);
    const measure = function (s) { return ctx.measureText(s).width; };
    const wrap = wrapCommentLines(d.note.text, COMMENT_MAX_W, COMMENT_MAX_LINES, measure);
    const lines = wrap.lines.length ? wrap.lines : [''];
    const author = normalizeAuthor(d.note.author) || AUTHOR_FALLBACK;
    const header = 'Nota · ' + author;

    ctx.save();
    ctx.font = '600 10.5px ' + UI_FONT;
    const headerW = measure(header);
    ctx.font = '12px ' + UI_FONT;
    let textW = 0;
    lines.forEach(function (l) { textW = Math.max(textW, measure(l)); });
    const box = commentLayout(a.x, a.y, headerW, textW, lines.length, g.plot);

    // Conector pin → chip.
    ctx.setLineDash([]);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 1;
    const cx = box.x > a.x ? box.x : box.x + box.w;
    const cy = Math.max(box.y + 6, Math.min(box.y + box.h - 6, a.y));
    ctx.beginPath();
    ctx.moveTo(a.x + (box.x > a.x ? NOTE_RADIUS : -NOTE_RADIUS), a.y);
    ctx.lineTo(cx, cy);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Fondo y borde con colores del tema (legible en claro y oscuro).
    ctx.fillStyle = tc.bg;
    ctx.globalAlpha = 0.93;
    ctx.fillRect(box.x, box.y, box.w, box.h);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.95;
    ctx.strokeRect(box.x + 0.5, box.y + 0.5, Math.max(1, box.w - 1), Math.max(1, box.h - 1));
    ctx.globalAlpha = 1;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.font = '600 10.5px ' + UI_FONT;
    ctx.fillStyle = tc.text2;
    ctx.fillText(header, box.x + COMMENT_PAD, box.y + COMMENT_PAD - 1,
      Math.max(1, box.w - COMMENT_PAD * 2));
    ctx.font = '12px ' + UI_FONT;
    ctx.fillStyle = tc.text;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], box.x + COMMENT_PAD,
        box.y + COMMENT_PAD + COMMENT_HEADER_H + i * COMMENT_LINE_H);
    }
    ctx.restore();
  }

  /** Pins de nota de todos los dibujos + chip del dibujo seleccionado. */
  function paintNotes(ctx, g) {
    for (let i = 0; i < state.drawings.length; i++) {
      const d = state.drawings[i];
      const a = noteAnchorOf(d);
      if (!a) continue;
      try { paintNotePin(ctx, a, legibleColor(d.color || DEF_STYLE.color)); } catch (err) { logErr(err); }
    }
    const sel = getSelectedRaw();
    if (sel && sel.type !== 'comment' && sel.note && cleanNoteText(sel.note.text)) {
      let pts = null;
      try { pts = screenPts(sel); } catch (_) { pts = null; }
      if (pts && pts.length) {
        try { paintNoteChip(ctx, sel, pts[0], g); } catch (err) { logErr(err); }
      }
    }
  }

  /* ============================================================
   * Marcas de los rayos de entrada de posiciones (SPEC §25/§28)
   * ============================================================ */
  /** Caja y líneas del chip de compra (etiqueta del rayo) junto al origen. */
  function positionOriginChipBox(ctx, g, d, a) {
    ctx.save();
    try {
      ctx.font = '11px ' + UI_FONT;
      const measure = function (s) { return ctx.measureText(s).width; };
      const wrapped = wrapCommentLines(d.label, POS_LABEL_MAX_W, POS_LABEL_MAX_LINES, measure);
      const lines = wrapped.lines.length ? wrapped.lines : [''];
      let textW = 0;
      lines.forEach(function (l) { textW = Math.max(textW, measure(l)); });
      const box = commentLayout(a.x, a.y, 0, textW, lines.length, g.plot, {
        maxW: POS_LABEL_MAX_W,
        pad: POS_LABEL_PAD,
        lineH: POS_LABEL_LINE_H,
        headerH: 0,
        gap: POS_LABEL_GAP
      });
      return { box: box, lines: lines };
    } finally {
      try { ctx.restore(); } catch (_) { /* ignore */ }
    }
  }

  /** Pinta el chip de compra y el punto de origen de un rayo de entrada. */
  function paintPositionOriginChip(ctx, g, chip, a, color) {
    const tc = themeColors();
    const box = chip.box;
    const lines = chip.lines;
    ctx.save();
    try {
      ctx.setLineDash([]);
      ctx.fillStyle = tc.bg;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, Math.max(1, box.w - 1), Math.max(1, box.h - 1));
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.font = '11px ' + UI_FONT;
      ctx.fillStyle = tc.text;
      for (let l = 0; l < lines.length; l++) {
        ctx.fillText(lines[l], box.x + box.pad, box.y + box.pad + l * box.lineH);
      }
      // Marcador del origen del rayo.
      ctx.beginPath();
      ctx.arc(a.x, a.y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    } finally {
      try { ctx.restore(); } catch (_) { /* ignore */ }
    }
    return box;
  }

  /**
   * Marca del último toque (SPEC §28): punto + línea sólida hasta el borde
   * derecho + etiqueta «Últ. toque · fecha», solo si está dentro de la vista.
   */
  function paintPositionLastTouch(ctx, g, d, color, originBox) {
    if (!isNum(d.lastTouchT) || d.lastTouchT <= 0) return;
    const t = d.lastTouchT;
    // "Dentro de la vista" se decide por la x proyectada (la geometría del
    // chart expone `visible` en índices de vela, no en tiempo).
    const x = chartX(t);
    if (x === null) return;
    const y = chartY(d.points[0].price);
    if (y === null) return;
    const plot = g.plot;
    if (x < plot.x - 0.5 || x > plot.x + plot.w + 0.5) return;

    const tc = themeColors();
    const label = LAST_TOUCH_PREFIX + (d.lastTouchLabel ? ' · ' + d.lastTouchLabel : '');
    let textW = 0;
    try {
      ctx.save();
      ctx.font = LAST_TOUCH_FONT_PX + 'px ' + UI_FONT;
      textW = ctx.measureText(label).width;
    } finally {
      try { ctx.restore(); } catch (_) { /* ignore */ }
    }
    const lay = lastTouchLayout(x, y, textW, plot, originBox);
    const box = lay.labelBox;

    ctx.save();
    try {
      ctx.setLineDash([]);
      // Línea sólida del toque al borde derecho (más marcada que el rayo base).
      const endX = lay.lineEndX === null ? plot.x + plot.w : lay.lineEndX;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(1.2, isNum(d.width) ? d.width : 1);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(endX, y);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // Punto relleno con borde del tema.
      ctx.beginPath();
      ctx.arc(x, y, LAST_TOUCH_RADIUS, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = tc.bg;
      ctx.stroke();
      // Etiqueta compacta «Últ. toque · fecha».
      ctx.fillStyle = tc.bg;
      ctx.globalAlpha = 0.9;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1;
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, Math.max(1, box.w - 1), Math.max(1, box.h - 1));
      ctx.globalAlpha = 1;
      ctx.font = LAST_TOUCH_FONT_PX + 'px ' + UI_FONT;
      ctx.fillStyle = tc.text;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, box.x + LAST_TOUCH_LABEL_PAD, box.y + box.h / 2 + 0.5);
    } finally {
      try { ctx.restore(); } catch (_) { /* ignore */ }
    }
  }

  /** Chips de compra y marcas de último toque de los rayos de entrada. */
  function paintPositionRayLabels(ctx, g) {
    for (let i = 0; i < state.drawings.length; i++) {
      const d = state.drawings[i];
      if (!d || d.type !== 'ray' || d.source !== 'position') continue;
      const hasLabel = !!(d.label && String(d.label).trim());
      const hasTouch = isNum(d.lastTouchT) && d.lastTouchT > 0;
      if (!hasLabel && !hasTouch) continue;
      let pts = null;
      try { pts = screenPts(d); } catch (_) { pts = null; }
      if (!pts || !pts.length) continue;
      const a = pts[0];
      const color = legibleColor(d.color || DEF_STYLE.color);
      let chip = null;
      if (hasLabel) {
        try { chip = positionOriginChipBox(ctx, g, d, a); } catch (err) { logErr(err); }
      }
      // La marca del toque se pinta antes para que el chip de compra quede encima.
      if (hasTouch) {
        try { paintPositionLastTouch(ctx, g, d, color, chip ? chip.box : null); } catch (err) { logErr(err); }
      }
      if (chip) {
        try { paintPositionOriginChip(ctx, g, chip, a, color); } catch (err) { logErr(err); }
      }
    }
  }

  function paintDrawing(ctx, d, g, isDraft) {
    if (!d || !Array.isArray(d.points) || !d.points.length) return;
    const pts = screenPts(d);
    if (!pts) return;
    const color = legibleColor(d.color || DEF_STYLE.color);
    const width = d.width || DEF_STYLE.width;
    const style = d.style || DEF_STYLE.style;
    const tc = themeColors();
    const type = d.type;

    if (type === 'hline') {
      paintHorizontalLine(ctx, g, pts[0].y, color, width, style, d.points[0].price);
      return;
    }
    if (type === 'vline') {
      applyStroke(ctx, color, width, style);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, g.plot.y);
      ctx.lineTo(pts[0].x, g.plot.y + g.plot.h);
      ctx.stroke();
      drawChip(ctx, U.fmt.time(d.points[0].t), pts[0].x + 4, g.plot.y + g.plot.h - 10, color, 'left');
      return;
    }
    if (type === 'trendline') {
      if (pts.length < 2) return;
      applyStroke(ctx, color, width, style);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
      return;
    }
    if (type === 'ray') {
      if (pts.length < 2) return;
      const end = rayEnd(pts[0], pts[1], g.plot);
      applyStroke(ctx, color, width, style);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      return;
    }
    if (type === 'rect') {
      if (pts.length < 2) return;
      const r = normalizeRect(pts[0].x, pts[0].y, pts[1].x, pts[1].y);
      ctx.save();
      ctx.globalAlpha = 0.12;
      ctx.fillStyle = color;
      ctx.fillRect(r.x1, r.y1, r.w, r.h);
      ctx.restore();
      applyStroke(ctx, color, width, style);
      ctx.strokeRect(r.x1, r.y1, r.w, r.h);
      ctx.setLineDash([]);
      return;
    }
    if (type === 'fib') {
      if (pts.length < 2) return;
      const p0 = d.points[0].price;
      const p1 = d.points[1].price;
      const x1 = Math.min(pts[0].x, pts[1].x);
      const x2 = g.plot.x + g.plot.w;
      ctx.save();
      applyStroke(ctx, color, 1, 'dashed');
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
      ctx.restore();
      for (let i = 0; i < FIB_LEVELS.length; i++) {
        const lv = FIB_LEVELS[i];
        const price = fibPrice(p0, p1, lv.ratio);
        const y = chartY(price);
        if (y === null) continue;
        applyStroke(ctx, color, width, lv.ratio === 0 || lv.ratio === 1 ? 'solid' : style);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();
        drawChip(ctx, lv.label + ' · ' + U.fmt.price(price), x2 - 4, y, color, 'right');
      }
      ctx.save();
      ctx.fillStyle = color;
      [pts[0], pts[1]].forEach(function (p) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2.6, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.restore();
      ctx.setLineDash([]);
      return;
    }
    if (type === 'text') {
      drawHaloText(ctx, d.text || '', pts[0].x, pts[0].y, color);
      return;
    }
    if (type === 'arrow') {
      if (pts.length < 2) return;
      applyStroke(ctx, color, width, style);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
      drawArrowHead(ctx, pts[0], pts[1], 9 + width * 1.5);
      ctx.setLineDash([]);
      return;
    }
    if (type === 'measure') {
      if (pts.length < 2) return;
      const stats = measureStats(d.points[0].price, d.points[1].price, Math.round(barsBetween(pts[0], pts[1])));
      const mColor = stats.up ? tc.up : tc.down;
      applyStroke(ctx, mColor, Math.max(1, width), 'dashed');
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      ctx.lineTo(pts[1].x, pts[1].y);
      ctx.stroke();
      ctx.setLineDash([]);
      [pts[0], pts[1]].forEach(function (p) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = mColor;
        ctx.fill();
      });
      const lines = [
        'Δ ' + U.fmt.price(stats.delta) + '  (' + U.fmt.pct(stats.pct) + ')',
        stats.bars + ' barras'
      ];
      let bx = pts[1].x + 10;
      let by = pts[1].y + 10;
      if (bx > g.plot.x + g.plot.w - 130) bx = pts[1].x - 140;
      if (by > g.plot.y + g.plot.h - 50) by = pts[1].y - 55;
      drawInfoBox(ctx, lines, bx, by, mColor);
      return;
    }
    if (type === 'position') {
      paintPosition(ctx, d, g, pts, color, width);
      return;
    }
  }

  function drawHandles(ctx, d, g, hoverIndex) {
    const pts = screenPts(d);
    if (!pts) return;
    const color = legibleColor(d.color || DEF_STYLE.color);
    const tc = themeColors();
    const max = d.type === 'hline' || d.type === 'vline' ? 1 : pts.length;
    for (let i = 0; i < max; i++) {
      const s = hoverIndex === i ? HANDLE + 3 : HANDLE;
      ctx.save();
      ctx.fillStyle = tc.bg;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.rect(pts[i].x - s / 2, pts[i].y - s / 2, s, s);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawDraftAnchors(ctx, d) {
    const pts = screenPts(d);
    if (!pts) return;
    const color = legibleColor(d.color || DEF_STYLE.color);
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = themeColors().bg;
    ctx.lineWidth = 1.5;
    pts.forEach(function (p) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  /** Dibujo virtual del trazo en curso (puntos confirmados + cursor). */
  function draftVirtual() {
    const d = state.draft;
    if (!d || !Array.isArray(d.points) || !d.points.length) return null;
    const need = TOOL_POINTS[d.type] || 1;
    const pts = d.points.slice();
    if (pts.length < need && d.cursor) pts.push(d.cursor);
    if (!pts.length) return null;
    const out = {
      id: 'draft',
      type: d.type,
      points: pts,
      color: state.style.color,
      width: state.style.width,
      style: 'dashed',
      text: d.type === 'text' ? 'Texto…' : (d.type === 'comment' ? 'Comentario…' : undefined),
      draft: true
    };
    if (d.type === 'comment') {
      out.author = currentAuthor();
      out.created = Date.now();
    }
    return out;
  }

  function paint() {
    if (!state.inited || !state.layer) return;
    const layer = state.layer;
    const g = chartGeometry();
    const dpr = g && isNum(g.dpr) && g.dpr > 0 ? g.dpr : (global.devicePixelRatio || 1);
    const w = g && isNum(g.width) && g.width > 0 ? g.width : (layer.clientWidth || 0);
    const h = g && isNum(g.height) && g.height > 0 ? g.height : (layer.clientHeight || 0);
    if (!w || !h) return;
    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (layer.width !== pw || layer.height !== ph) {
      layer.width = pw;
      layer.height = ph;
      try {
        layer.style.width = w + 'px';
        layer.style.height = h + 'px';
      } catch (_) { /* ignore */ }
    }
    let ctx = null;
    try { ctx = layer.getContext('2d'); } catch (_) { ctx = null; }
    if (!ctx) return;
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
    } catch (_) { return; }
    if (!g || !g.plot || !isNum(g.plot.w) || g.plot.w <= 0) return;
    // Sin velas no hay mapeo tiempo<->x fiable: se deja el overlay limpio.
    if (isNum(g.candles) && g.candles <= 0) return;

    themeColors();
    const plot = g.plot;
    try {
      ctx.save();
      ctx.beginPath();
      ctx.rect(plot.x, plot.y, plot.w, plot.h);
      ctx.clip();
      for (let i = 0; i < state.drawings.length; i++) {
        const d = state.drawings[i];
        if (d && d.type === 'comment') continue; // chips al final, con anti-solape
        try { paintDrawing(ctx, d, g, false); } catch (err) { logErr(err); }
      }
      const vd = draftVirtual();
      if (vd && vd.type !== 'comment') {
        try { paintDrawing(ctx, vd, g, true); } catch (err) { logErr(err); }
      }
      try { paintPositionRayLabels(ctx, g); } catch (err) { logErr(err); }
      try { paintComments(ctx, g, vd); } catch (err) { logErr(err); }
      try { paintNotes(ctx, g); } catch (err) { logErr(err); }
      ctx.restore();
    } catch (err) {
      logErr(err);
      try { ctx.restore(); } catch (_) { /* ignore */ }
    }

    const sel = getSelectedRaw();
    if (sel) {
      try {
        drawHandles(ctx, sel, g, state.hover && state.hover.id === sel.id ? state.hover.index : -1);
      } catch (err) { logErr(err); }
    }
    if (state.draft) {
      try {
        drawDraftAnchors(ctx, draftVirtual());
      } catch (err) { logErr(err); }
    }
  }

  function schedulePaint() {
    if (state.rafPaint) return;
    const run = function () {
      state.rafPaint = 0;
      try { paint(); } catch (err) { logErr(err); }
    };
    if (typeof global.requestAnimationFrame === 'function') {
      state.rafPaint = global.requestAnimationFrame(run);
    } else {
      state.rafPaint = global.setTimeout(run, 16);
    }
  }

  /* ============================================================
   * Persistencia
   * ============================================================ */
  function storageKey() { return 'drawings.' + (state.symbolId || 'default'); }

  function saveNow(feedback) {
    if (!state.symbolId) return false;
    const wasDirty = state.dirty;
    let ok = false;
    try {
      const payload = serialize(state.drawings);
      if (U && U.storage && typeof U.storage.set === 'function') {
        ok = U.storage.set(storageKey(), payload) !== false;
      }
    } catch (_) { ok = false; }
    if (ok) {
      state.dirty = false;
      // Persistencia de cambios pendientes: avisa a los demás módulos.
      if (wasDirty) emitDrawingsChanged();
    }
    if (feedback) toastSafe(ok ? 'Dibujos guardados' : 'No se pudieron guardar los dibujos', ok ? 'success' : 'error');
    return !!ok;
  }

  const saveSoon = U.debounce(function () { saveNow(false); }, 250);

  /** Marca cambios y agenda el guardado diferido (250 ms). */
  function persistSoon() {
    state.dirty = true;
    saveSoon();
  }

  function flushSave() {
    try { saveSoon.cancel(); } catch (_) { /* ignore */ }
    saveNow(false);
  }

  function readStored(id) {
    if (!id) return [];
    let raw = [];
    try { raw = U.storage.get('drawings.' + id, []); } catch (_) { raw = []; }
    return deserialize(raw);
  }

  function setSymbol(symbolId) {
    const id = symbolId === null || symbolId === undefined || symbolId === '' ? null : String(symbolId);
    state.draft = null;
    state.drag = null;
    state.hover = null;
    state.press = null;

    if (state.symbolId === id) {
      // app.js vuelve a llamar setSymbol tras recargar velas y también al
      // "Borrar dibujos" de Ajustes (que vacía el storage): si no hay cambios
      // pendientes se recarga desde storage para reflejarlo; si los hay, se
      // guardan primero para no perder el trazo recién hecho.
      if (state.dirty) {
        try { saveSoon.cancel(); } catch (_) { /* ignore */ }
        saveNow(false);
        return;
      }
      state.selectedId = null;
      state.drawings = readStored(id);
      invalidateWrapCache();
      updateCursor();
      notifySelection();
      notifyChange();
      schedulePaint();
      return;
    }

    try { saveSoon.cancel(); } catch (_) { /* ignore */ }
    saveNow(false); // guarda el símbolo anterior antes de cambiar
    state.symbolId = id;
    state.selectedId = null;
    state.drawings = readStored(id);
    invalidateWrapCache();
    updateCursor();
    notifySelection();
    notifyChange();
    schedulePaint();
  }

  /* ============================================================
   * Selección / edición
   * ============================================================ */
  function select(id) {
    let d = null;
    if (id !== null && id !== undefined) {
      for (let i = 0; i < state.drawings.length; i++) {
        if (state.drawings[i].id === id) { d = state.drawings[i]; break; }
      }
    }
    const next = d ? d.id : null;
    if (state.selectedId === next) return d;
    state.selectedId = next;
    notifySelection();
    schedulePaint();
    return d;
  }

  function deleteById(id) {
    let idx = -1;
    for (let i = 0; i < state.drawings.length; i++) {
      if (state.drawings[i].id === id) { idx = i; break; }
    }
    if (idx < 0) return false;
    state.drawings.splice(idx, 1);
    invalidateWrapCache(id);
    if (state.selectedId === id) {
      state.selectedId = null;
      notifySelection();
    }
    persistSoon();
    notifyChange();
    schedulePaint();
    return true;
  }

  function deleteSelected() {
    const d = getSelectedRaw();
    if (!d) return false;
    return deleteById(d.id);
  }

  function clearAll() {
    return new Promise(function (resolve) {
      if (!state.drawings.length) {
        toastSafe('No hay dibujos que eliminar.', 'info');
        resolve(0);
        return;
      }
      function apply() {
        const n = state.drawings.length;
        state.drawings = [];
        state.selectedId = null;
        state.draft = null;
        invalidateWrapCache();
        saveNow(false);
        notifySelection();
        notifyChange();
        schedulePaint();
        toastSafe('Dibujos eliminados', 'success');
        resolve(n);
      }
      try {
        if (U && typeof U.confirm === 'function') {
          U.confirm('¿Eliminar todos los dibujos de este símbolo? Esta acción no se puede deshacer.', {
            title: 'Eliminar dibujos',
            okLabel: 'Eliminar',
            danger: true
          }).then(function (yes) {
            if (yes) apply();
            else resolve(0);
          });
          return;
        }
      } catch (err) {
        logErr(err);
      }
      toastSafe('No se pudo pedir confirmación; usa Supr para borrar uno a uno.', 'warn');
      resolve(0);
    });
  }

  /* ============================================================
   * Creación de dibujos
   * ============================================================ */
  function removeEphemeral() {
    let changed = false;
    for (let i = state.drawings.length - 1; i >= 0; i--) {
      if (state.drawings[i].ephemeral) {
        if (state.selectedId === state.drawings[i].id) {
          state.selectedId = null;
          notifySelection();
        }
        state.drawings.splice(i, 1);
        changed = true;
      }
    }
    if (changed) notifyChange();
  }

  function addDrawing(spec) {
    const now = Date.now();
    const styles = state.style;
    const d = {
      id: U.uid('drw'),
      type: spec.type,
      points: spec.points.map(function (p) { return { t: roundTime(p.t), price: roundPrice(p.price) }; }),
      color: styles.color,
      width: styles.width,
      style: 'solid',
      created: now,
      updated: now
    };
    if (spec.type === 'measure') d.style = 'dashed';
    else d.style = styles.style;
    if (spec.type === 'text') d.text = spec.text || '';
    if (spec.ephemeral) d.ephemeral = true;
    state.drawings.push(d);
    if (!d.ephemeral) {
      state.selectedId = d.id;
      notifySelection();
    }
    persistSoon();
    notifyChange();
    updateCursor();
    schedulePaint();
    return d;
  }

  function promptText(title, initial, hint) {
    try {
      if (U && typeof U.prompt === 'function') {
        return U.prompt(title, initial, {
          multiline: true,
          hint: hint,
          placeholder: 'Escribe aquí…'
        }).catch(function () { return null; });
      }
    } catch (err) {
      logErr(err);
    }
    return Promise.resolve(null);
  }

  function commitDraft() {
    const d = state.draft;
    if (!d || d.busy) return;
    const need = TOOL_POINTS[d.type] || 0;
    if (!need || d.points.length < need) return;

    if (d.type === 'text') {
      d.busy = true;
      promptText('Texto del dibujo', '', 'Se mostrará fijado a esa posición del gráfico.').then(function (txt) {
        if (state.draft !== d) return;
        state.draft = null;
        if (txt !== null && txt !== undefined && String(txt).trim()) {
          addDrawing({ type: 'text', points: d.points.slice(0, need), text: String(txt).trim() });
        }
        updateCursor();
        schedulePaint();
      });
      return;
    }

    if (d.type === 'comment') {
      d.busy = true;
      promptText('Nuevo comentario', '', 'Escribe el comentario (varias líneas). Se guarda con tu autor de perfil.').then(function (txt) {
        if (state.draft !== d) return;
        state.draft = null;
        const clean = cleanCommentText(txt);
        if (clean) {
          createComment({
            t: d.points[0].t,
            price: d.points[0].price,
            text: clean,
            author: currentAuthor()
          });
        }
        updateCursor();
        schedulePaint();
      });
      return;
    }

    const pts = [];
    for (let i = 0; i < need; i++) {
      const p = cleanPoint(d.points[i]);
      if (!p) { state.draft = null; updateCursor(); schedulePaint(); return; }
      pts.push(p);
    }
    state.draft = null;
    addDrawing({ type: d.type, points: pts, ephemeral: d.type === 'measure' });
    updateCursor();
  }

  function addDraftPoint(data) {
    if (!data) return;
    if (!state.draft) {
      if (state.selectedId) select(null);
      state.draft = { type: state.tool, points: [data], cursor: data, busy: false };
      const need = TOOL_POINTS[state.tool] || 1;
      if (need === 1) commitDraft();
      else schedulePaint();
      return;
    }
    const d = state.draft;
    if (d.busy) return;
    const need = TOOL_POINTS[d.type] || 1;
    if (d.points.length >= need) return;
    d.points.push(data);
    d.cursor = data;
    if (d.points.length >= need) commitDraft();
    else schedulePaint();
  }

  function cancelDraft() {
    if (!state.draft) return false;
    state.draft = null;
    updateCursor();
    schedulePaint();
    return true;
  }

  function editText(d) {
    if (!d) return;
    promptText('Editar texto', d.text || '', 'Puedes usar varias líneas.').then(function (txt) {
      if (txt === null || txt === undefined) return;
      const clean = String(txt).trim();
      if (!clean) return;
      d.text = clean;
      d.updated = Date.now();
      persistSoon();
      notifyChange();
      schedulePaint();
    });
  }

  /** Edita el texto de un comentario conservando su autor (SPEC §18.1). */
  function editComment(d) {
    if (!d || d.type !== 'comment') return;
    promptText('Editar comentario', d.text || '', 'Puedes usar varias líneas; se conserva el autor original.').then(function (txt) {
      if (txt === null || txt === undefined) return;
      updateComment(d.id, { text: txt });
    });
  }

  /* ============================================================
   * API de comentarios con autor (SPEC §18.1)
   * ============================================================ */
  function commentSummary(d) {
    return {
      id: d.id,
      t: d.points[0].t,
      price: d.points[0].price,
      text: d.text,
      author: d.author,
      created: d.created,
      updated: d.updated
    };
  }

  /** Dibujos de comentario de la lista indicada. */
  function commentsFrom(list) {
    const out = [];
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (d && d.type === 'comment' && Array.isArray(d.points) && d.points[0]) out.push(commentSummary(d));
    }
    return out;
  }

  function commentsSource(symbolId) {
    const hasArg = symbolId !== null && symbolId !== undefined && String(symbolId) !== '';
    const activeId = state.symbolId === null || state.symbolId === undefined ? '' : String(state.symbolId);
    if (!hasArg || String(symbolId) === activeId) return state.drawings;
    return readStored(String(symbolId));
  }

  /** Comentarios del símbolo activo (o del `symbolId` indicado). */
  function getComments(symbolId) {
    return commentsFrom(commentsSource(symbolId));
  }

  /* ============================================================
   * Coordenadas exactas y notas asociadas (SPEC §21)
   * ============================================================ */

  /**
   * Reescribe las coordenadas de un dibujo del símbolo activo.
   * - El array debe tener exactamente TOOL_POINTS[type] elementos.
   * - Cada punto acepta {t, price}; `hline` solo exige `price` y `vline` solo
   *   exige `t` (el otro valor se conserva). Un valor presente pero no finito
   *   invalida la operación.
   * - Normaliza t/price, actualiza `updated`, conserva los estilos, persiste,
   *   emite `drawings:changed` y repinta.
   */
  function updatePoints(id, points) {
    const d = getById(id);
    if (!d) return false;
    const need = TOOL_POINTS[d.type] || 0;
    if (!need || !Array.isArray(points) || points.length !== need) return false;
    const next = [];
    for (let i = 0; i < need; i++) {
      const raw = points[i];
      if (!raw || typeof raw !== 'object') return false;
      if (raw.t !== undefined && !isNum(raw.t)) return false;
      if (raw.price !== undefined && !isNum(raw.price)) return false;
      const needsT = d.type !== 'hline';
      const needsPrice = d.type !== 'vline';
      if (needsT && !isNum(raw.t)) return false;
      if (needsPrice && !isNum(raw.price)) return false;
      const prev = d.points[i] || { t: 0, price: 0 };
      const t = isNum(raw.t) ? raw.t : prev.t;
      const price = isNum(raw.price) ? raw.price : prev.price;
      if (!isNum(t) || !isNum(price)) return false;
      next.push({ t: roundTime(t), price: roundPrice(price) });
    }
    d.points = next;
    d.updated = Date.now();
    persistSoon();
    notifyChange();
    schedulePaint();
    return true;
  }

  /** Resumen de la nota asociada a un dibujo (SPEC §21.2). */
  function noteSummary(d) {
    return {
      drawingId: d.id,
      drawingType: d.type,
      t: d.points[0].t,
      price: d.points[0].price,
      text: d.note.text,
      author: d.note.author,
      createdAt: d.note.createdAt,
      updatedAt: d.note.updatedAt
    };
  }

  /**
   * Notas del símbolo activo (o del `symbolId` indicado): comentarios sueltos
   * (tipo `comment`) + notas asociadas a cualquier otro dibujo, con ancla en su
   * primer punto. Orden de dibujo.
   */
  function getNotes(symbolId) {
    const list = commentsSource(symbolId);
    const out = [];
    if (!Array.isArray(list)) return out;
    for (let i = 0; i < list.length; i++) {
      const d = list[i];
      if (!d || !Array.isArray(d.points) || !d.points[0]) continue;
      if (d.type === 'comment') {
        out.push({
          drawingId: d.id,
          drawingType: 'comment',
          t: d.points[0].t,
          price: d.points[0].price,
          text: d.text,
          author: d.author,
          createdAt: d.created,
          updatedAt: d.updated
        });
        continue;
      }
      if (d.note && typeof d.note === 'object' && cleanNoteText(d.note.text)) out.push(noteSummary(d));
    }
    return out;
  }

  /**
   * Guarda o elimina la nota de un dibujo. Texto vacío/solo espacios elimina
   * `d.note`; si no, guarda {text, author, createdAt, updatedAt} con el autor
   * del perfil activo. Devuelve false solo si el id no existe.
   */
  function setNote(id, text) {
    const d = getById(id);
    if (!d) return false;
    const clean = cleanNoteText(text);
    const now = Date.now();
    if (!clean) {
      if (!d.note) return true;
      delete d.note;
      d.updated = now;
      persistSoon();
      notifyChange();
      schedulePaint();
      return true;
    }
    const prev = d.note && typeof d.note === 'object' ? d.note : null;
    d.note = {
      text: clean,
      author: currentAuthor(),
      createdAt: prev && isNum(prev.createdAt) ? prev.createdAt : now,
      updatedAt: now
    };
    d.updated = now;
    persistSoon();
    notifyChange();
    schedulePaint();
    return true;
  }

  /* ============================================================
   * Rayos de entrada de posiciones (SPEC §25)
   * ============================================================ */

  /**
   * Sincroniza los rayos horizontales de entrada con las posiciones abiertas
   * del símbolo activo. `entries` = [{positionId, symbolId, t, price, qty,
   * label, color}].
   *
   * - Mantiene un rayo `source:'position'` por `positionId` (type ray, dashed,
   *   width 1, desde `t` hacia la derecha `POS_RAY_SPAN` segundos, pendiente 0).
   * - Crea los que faltan, actualiza t/price/label/color si cambiaron y elimina
   *   los auto-rayos del símbolo activo cuyo `positionId` ya no está.
   * - Conserva `note` y el resto de propiedades; no toca otros dibujos.
   * - Persiste y emite `drawings:changed` solo si `created+updated+removed > 0`.
   * - Devuelve {created, updated, removed}.
   */
  function syncPositionRays(entries) {
    const result = { created: 0, updated: 0, removed: 0 };
    if (!Array.isArray(entries) || !state.symbolId) return result;
    const active = String(state.symbolId);

    // 1) Entradas válidas del símbolo activo (última por positionId gana).
    const wanted = [];
    const wantedIndex = Object.create(null);
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (!e || typeof e !== 'object') continue;
      if (e.symbolId !== null && e.symbolId !== undefined && String(e.symbolId) !== '' &&
        String(e.symbolId) !== active) continue;
      if (e.positionId === null || e.positionId === undefined || String(e.positionId).trim() === '') continue;
      if (!isNum(e.t) || !isNum(e.price)) continue;
      const pid = String(e.positionId).trim();
      const item = {
        positionId: pid,
        t: roundTime(e.t),
        price: roundPrice(e.price),
        label: typeof e.label === 'string' ? e.label.replace(/\r\n?/g, '\n').trim().slice(0, 300) : '',
        color: typeof e.color === 'string' && e.color.trim() ? cleanColor(e.color) : '',
        lastTouchT: cleanLastTouchT(e.lastTouchT),
        lastTouchLabel: cleanLastTouchLabel(e.lastTouchLabel)
      };
      if (Object.prototype.hasOwnProperty.call(wantedIndex, pid)) {
        wanted[wantedIndex[pid]] = item;
      } else {
        wantedIndex[pid] = wanted.length;
        wanted.push(item);
      }
    }

    // 2) Auto-rayos actuales agrupados por positionId.
    const autoByPosition = Object.create(null);
    for (let i = 0; i < state.drawings.length; i++) {
      const d = state.drawings[i];
      if (!d || d.source !== 'position') continue;
      const pid = d.positionId === null || d.positionId === undefined ? '' : String(d.positionId).trim();
      (autoByPosition[pid] = autoByPosition[pid] || []).push(d);
    }

    const now = Date.now();
    const keepId = Object.create(null);
    for (let i = 0; i < wanted.length; i++) {
      const e = wanted[i];
      const bucket = autoByPosition[e.positionId];
      const d = bucket && bucket.length ? bucket.shift() : null;
      if (!d) {
        const created = {
          id: U.uid('drw'),
          type: 'ray',
          points: [
            { t: e.t, price: e.price },
            { t: e.t + POS_RAY_SPAN, price: e.price }
          ],
          color: e.color || state.style.color,
          width: 1,
          style: 'dashed',
          source: 'position',
          positionId: e.positionId,
          created: now,
          updated: now
        };
        if (e.label) created.label = e.label;
        // Marca del último toque (SPEC §28).
        if (e.lastTouchT !== null) {
          created.lastTouchT = e.lastTouchT;
          if (e.lastTouchLabel) created.lastTouchLabel = e.lastTouchLabel;
        }
        state.drawings.push(created);
        keepId[created.id] = true;
        result.created++;
        continue;
      }
      keepId[d.id] = true;

      // Coordenadas: rayo horizontal de 7 días desde el origen.
      let changed = false;
      const t2 = e.t + POS_RAY_SPAN;
      if (!Array.isArray(d.points) || d.points.length < 2 ||
        d.points[0].t !== e.t || d.points[0].price !== e.price ||
        d.points[1].t !== t2 || d.points[1].price !== e.price) {
        d.points = [
          { t: e.t, price: e.price },
          { t: t2, price: e.price }
        ];
        changed = true;
      }
      if (e.label) {
        if (d.label !== e.label) { d.label = e.label; changed = true; }
      } else if (d.label) {
        delete d.label;
        changed = true;
      }
      if (e.color && d.color !== e.color) { d.color = e.color; changed = true; }
      // Marca del último toque (SPEC §28): se actualiza o se elimina si deja
      // de venir (también si el valor recibido no es válido).
      if (e.lastTouchT !== null) {
        if (d.lastTouchT !== e.lastTouchT) { d.lastTouchT = e.lastTouchT; changed = true; }
        if (e.lastTouchLabel) {
          if (d.lastTouchLabel !== e.lastTouchLabel) { d.lastTouchLabel = e.lastTouchLabel; changed = true; }
        } else if (d.lastTouchLabel !== undefined) {
          delete d.lastTouchLabel;
          changed = true;
        }
      } else {
        if (d.lastTouchT !== undefined) { delete d.lastTouchT; changed = true; }
        if (d.lastTouchLabel !== undefined) { delete d.lastTouchLabel; changed = true; }
      }
      if (changed) {
        d.updated = now;
        result.updated++;
      }
    }

    // 3) Eliminar auto-rayos huérfanos o duplicados del símbolo activo.
    for (let i = state.drawings.length - 1; i >= 0; i--) {
      const d = state.drawings[i];
      if (!d || d.source !== 'position' || keepId[d.id]) continue;
      if (state.selectedId === d.id) {
        state.selectedId = null;
        notifySelection();
      }
      invalidateWrapCache(d.id);
      state.drawings.splice(i, 1);
      result.removed++;
    }

    if (result.created || result.updated || result.removed) {
      persistSoon();
      notifyChange();
      schedulePaint();
    }
    return result;
  }

  /**
   * Crea un comentario en {t, price, text, author}. El texto es obligatorio
   * (vacío/cancelado -> null). El autor por defecto es el del perfil activo.
   * Devuelve una copia del dibujo creado.
   */
  function createComment(spec) {
    spec = spec || {};
    const text = cleanCommentText(spec.text);
    if (!text) return null;
    const point = cleanPoint({ t: spec.t, price: spec.price });
    if (!point) return null;
    const author = normalizeAuthor(spec.author) || currentAuthor();
    const color = typeof spec.color === 'string' && spec.color.trim() ? spec.color.trim() : state.style.color;
    const now = Date.now();
    const d = {
      id: U.uid('drw'),
      type: 'comment',
      points: [point],
      text: text,
      author: author,
      created: isNum(spec.created) ? spec.created : now,
      updated: isNum(spec.updated) ? spec.updated : now,
      color: color,
      width: state.style.width,
      style: 'solid'
    };
    state.drawings.push(d);
    state.selectedId = d.id;
    notifySelection();
    persistSoon();
    notifyChange();
    updateCursor();
    schedulePaint();
    try { return U.deepClone(d); } catch (_) { return d; }
  }

  /** Actualiza texto y/o autor de un comentario. */
  function updateComment(id, patch) {
    const d = getById(id);
    if (!d || d.type !== 'comment') return false;
    patch = patch || {};
    const hasText = Object.prototype.hasOwnProperty.call(patch, 'text');
    const hasAuthor = Object.prototype.hasOwnProperty.call(patch, 'author');
    if (!hasText && !hasAuthor) return false;
    let nextText = null;
    if (hasText) {
      nextText = cleanCommentText(patch.text);
      if (!nextText) return false;
    }
    if (hasAuthor) d.author = normalizeAuthor(patch.author) || normalizeAuthor(d.author) || AUTHOR_FALLBACK;
    if (hasText) d.text = nextText;
    d.updated = Date.now();
    invalidateWrapCache(d.id);
    persistSoon();
    notifyChange();
    schedulePaint();
    return true;
  }

  /** Elimina un comentario (false si el id no es un comentario). */
  function deleteComment(id) {
    const d = getById(id);
    if (!d || d.type !== 'comment') return false;
    return deleteById(id);
  }

  /* ============================================================
   * Arrastre de figuras y puntos
   * ============================================================ */
  function capturePointer(e) {
    if (!state.layer || !e || e.pointerId === null || e.pointerId === undefined) return;
    try {
      state.layer.setPointerCapture(e.pointerId);
      state.pointerCapture = e.pointerId;
    } catch (_) { /* ignore */ }
  }

  function releasePointer() {
    const id = state.pointerCapture;
    state.pointerCapture = null;
    if (id === null || id === undefined || !state.layer) return;
    try {
      if (typeof state.layer.releasePointerCapture === 'function') state.layer.releasePointerCapture(id);
    } catch (_) { /* ignore */ }
  }

  function beginDrag(d, pointIndex, pos) {
    if (!d) return;
    const data = dataAt(pos.x, pos.y);
    if (!data) return;
    state.drag = {
      id: d.id,
      index: pointIndex,
      startData: data,
      orig: d.points.map(function (p) { return { t: p.t, price: p.price }; }),
      moved: false
    };
  }

  function updateDrag(pos) {
    const dr = state.drag;
    if (!dr) return;
    const d = getById(dr.id);
    if (!d) { state.drag = null; return; }
    const cur = dataAt(pos.x, pos.y);
    if (!cur) return;
    if (dr.index >= 0) {
      if (!d.points[dr.index]) return;
      d.points[dr.index] = { t: cur.t, price: cur.price };
    } else {
      const dt = cur.t - dr.startData.t;
      const dp = cur.price - dr.startData.price;
      for (let i = 0; i < d.points.length; i++) {
        d.points[i] = {
          t: roundTime(dr.orig[i].t + dt),
          price: roundPrice(dr.orig[i].price + dp)
        };
      }
    }
    d.updated = Date.now();
    dr.moved = true;
    notifyChange();
    persistSoon();
    schedulePaint();
  }

  function cancelDrag(revert) {
    const dr = state.drag;
    if (!dr) return false;
    const d = getById(dr.id);
    if (d && revert && dr.orig) {
      d.points = dr.orig.map(function (p) { return { t: p.t, price: p.price }; });
      d.updated = Date.now();
      notifyChange();
    }
    state.drag = null;
    releasePointer();
    updateCursor();
    schedulePaint();
    return true;
  }

  function getById(id) {
    if (!id) return null;
    for (let i = 0; i < state.drawings.length; i++) {
      if (state.drawings[i].id === id) return state.drawings[i];
    }
    return null;
  }

  /* ============================================================
   * Hit-testing sobre el canvas
   * ============================================================ */
  function textBox(d) {
    const lines = String(d.text || '').split('\n');
    let w = 0;
    try {
      const ctx = state.layer && typeof state.layer.getContext === 'function' ? state.layer.getContext('2d') : null;
      if (ctx) {
        ctx.save();
        ctx.font = '13px ' + UI_FONT;
        lines.forEach(function (l) { w = Math.max(w, ctx.measureText(l).width); });
        ctx.restore();
      }
    } catch (_) { w = 0; }
    if (!w) w = Math.max(40, Math.max.apply(null, lines.map(function (l) { return l.length; })) * 7);
    return { w: Math.max(12, w), h: Math.max(17, lines.length * 17) };
  }

  function shapeOf(d) {
    const pts = screenPts(d);
    if (!pts) return null;
    const g = chartGeometry();
    if (!g) return null;
    const shape = { type: d.type, pts: pts, plot: g.plot };
    if (d.type === 'fib' && d.points.length >= 2) {
      shape.levels = FIB_LEVELS.map(function (lv) {
        return chartY(fibPrice(d.points[0].price, d.points[1].price, lv.ratio));
      });
      shape.x1 = Math.min(pts[0].x, pts[1].x);
      shape.x2 = g.plot.x + g.plot.w;
    }
    if (d.type === 'text') {
      const box = textBox(d);
      shape.textW = box.w;
      shape.textH = box.h;
    }
    if (d.type === 'comment') {
      try {
        const ctx = state.layer && typeof state.layer.getContext === 'function' ? state.layer.getContext('2d') : null;
        // Misma caja que se pinta (con anti-solape) para que el chip sea clicable.
        let box = ctx ? commentBoxFor(ctx, g, d.id) : null;
        if (!box) {
          const m = commentChipMeasure(ctx, d);
          box = commentLayout(pts[0].x, pts[0].y, m.headerW, m.textW, m.lines.length, g.plot);
        }
        shape.commentBox = box;
      } catch (_) {
        shape.commentBox = commentLayout(pts[0].x, pts[0].y, 100, 100, 1, g.plot);
      }
    }
    return shape;
  }

  function topHit(g, x, y, tol) {
    for (let i = state.drawings.length - 1; i >= 0; i--) {
      const d = state.drawings[i];
      let shape = null;
      try { shape = shapeOf(d); } catch (_) { shape = null; }
      if (shape && hitTest(shape, x, y, tol)) return d;
    }
    return null;
  }

  function hitDrawingHandle(d, x, y) {
    if (!d) return -1;
    let pts = null;
    try { pts = screenPts(d); } catch (_) { pts = null; }
    if (!pts) return -1;
    return hitHandle(pts, x, y, HANDLE + 4);
  }

  /* ============================================================
   * Cursores y hover
   * ============================================================ */
  function updateCursor() {
    if (!state.layer) return;
    let c = 'inherit';
    if (state.drag) c = 'grabbing';
    else if (state.tool !== 'cursor') c = 'crosshair';
    else if (state.hover && state.hover.index >= 0) c = 'nwse-resize';
    else if (state.hover) c = 'move';
    try { state.layer.style.cursor = c; } catch (_) { /* ignore */ }
  }

  function updateHover(pos) {
    const g = chartGeometry();
    let hover = null;
    if (g) {
      const sel = getSelectedRaw();
      if (sel) {
        const hi = hitDrawingHandle(sel, pos.x, pos.y);
        if (hi >= 0) hover = { id: sel.id, index: hi };
      }
      if (!hover) {
        const hit = topHit(g, pos.x, pos.y, HIT_TOL);
        if (hit) hover = { id: hit.id, index: -1 };
      }
    }
    const prev = state.hover;
    const changed = !prev ? !!hover : (!hover || prev.id !== hover.id || prev.index !== hover.index);
    state.hover = hover;
    updateCursor();
    if (changed) schedulePaint();
  }

  /* ============================================================
   * Manejadores de puntero (canvas overlay = fase target)
   * ============================================================ */
  function stopEvent(e, prevent) {
    if (!e) return;
    try { e.stopPropagation(); } catch (_) { /* ignore */ }
    if (prevent) {
      try { e.preventDefault(); } catch (_) { /* ignore */ }
    }
  }

  /** Solo evita el comportamiento por defecto (teclado): no corta la cadena
   *  de eventos para no interferir con los atajos globales de app.js. */
  function preventEvent(e) {
    if (!e) return;
    try { e.preventDefault(); } catch (_) { /* ignore */ }
  }

  function primaryButton(e) {
    if (!e) return false;
    if (e.pointerType === 'touch' || e.pointerType === 'pen') return true;
    return e.button === 0 || e.button === undefined;
  }

  function handlePointerDown(e) {
    if (!state.inited) return;
    const g = chartGeometry();
    if (!g) return;
    const pos = eventPos(e);

    if (state.tool !== 'cursor') {
      if (!primaryButton(e)) return;
      stopEvent(e, true);
      capturePointer(e);
      state.press = { x: pos.x, y: pos.y, pointerId: e.pointerId };
      if (!insidePlot(g, pos.x, pos.y)) return;
      const data = dataAt(pos.x, pos.y);
      if (data) addDraftPoint(data);
      return;
    }

    if (!primaryButton(e)) return;

    const sel = getSelectedRaw();
    if (sel) {
      const hi = hitDrawingHandle(sel, pos.x, pos.y);
      if (hi >= 0) {
        beginDrag(sel, hi, pos);
        if (state.drag) {
          stopEvent(e, true);
          capturePointer(e);
          updateCursor();
          schedulePaint();
        }
        return;
      }
    }

    const hit = topHit(g, pos.x, pos.y, HIT_TOL);
    if (hit) {
      if (state.selectedId !== hit.id) select(hit.id);
      beginDrag(hit, -1, pos);
      if (state.drag) {
        stopEvent(e, true);
        capturePointer(e);
        updateCursor();
        schedulePaint();
      }
      return;
    }

    if (state.selectedId) select(null);
    // Sin dibujo bajo el cursor: se deja pasar para que el chart haga pan/click.
  }

  function handlePointerMove(e) {
    if (!state.inited) return;
    const pos = eventPos(e);
    if (state.drag) {
      updateDrag(pos);
      return;
    }
    if (state.draft) {
      const data = dataAt(pos.x, pos.y);
      if (data) {
        state.draft.cursor = data;
        schedulePaint();
      }
      return;
    }
    updateHover(pos);
  }

  function handlePointerUp(e) {
    if (!state.inited) return;
    releasePointer();

    if (state.drag) {
      const moved = state.drag.moved;
      state.drag = null;
      updateCursor();
      if (moved) {
        persistSoon();
        notifyChange();
      }
      schedulePaint();
      stopEvent(e, false);
      return;
    }

    if (state.tool !== 'cursor') {
      const d = state.draft;
      if (d && !d.busy && state.press) {
        const need = TOOL_POINTS[d.type] || 1;
        if (need > 1 && d.points.length === 1) {
          const pos = eventPos(e);
          const dist = Math.hypot(pos.x - state.press.x, pos.y - state.press.y);
          if (dist > DRAG_THRESHOLD) {
            const data = dataAt(pos.x, pos.y);
            if (data) {
              d.points.push(data);
              d.cursor = data;
              if (d.points.length >= need) commitDraft();
              else schedulePaint();
            }
          }
        }
      }
      state.press = null;
      stopEvent(e, false);
      return;
    }
    state.press = null;
  }

  function handlePointerCancel() {
    releasePointer();
    if (state.drag) cancelDrag(true);
    else if (state.draft) cancelDraft();
    state.press = null;
  }

  function handlePointerLeave() {
    if (state.drag) return;
    state.hover = null;
    updateCursor();
    schedulePaint();
  }

  function handleDblClick(e) {
    if (!state.inited) return;
    const g = chartGeometry();
    if (!g) return;
    const pos = eventPos(e);

    if (state.tool !== 'cursor') {
      cancelDraft();
      stopEvent(e, true);
      return;
    }
    const hit = topHit(g, pos.x, pos.y, HIT_TOL);
    if (!hit) return; // deja pasar el doble clic al chart (fitContent)
    if (hit.type === 'text') editText(hit);
    else if (hit.type === 'comment') editComment(hit);
    else deleteById(hit.id);
    stopEvent(e, true);
  }

  function handleContextMenu(e) {
    if (!state.inited) return;
    const g = chartGeometry();
    const pos = g ? eventPos(e) : null;

    if (state.tool !== 'cursor') {
      cancelDraft();
      setTool('cursor');
      stopEvent(e, true);
      return;
    }
    const hit = g && pos ? topHit(g, pos.x, pos.y, HIT_TOL) : null;
    if (hit) {
      select(hit.id);
      stopEvent(e, true);
      return;
    }
    if (state.selectedId) select(null);
    // Sin dibujo: se deja pasar el menú contextual del chart/app.
  }

  function handleWheel() {
    // Al hacer zoom cambian las coordenadas: se cancela el trazo en curso.
    if (state.draft) cancelDraft();
  }

  /* ============================================================
   * Teclado
   * ============================================================ */
  function isEditableTarget(target) {
    if (!target || !target.tagName) return false;
    const tag = String(target.tagName).toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    return !!target.isContentEditable;
  }

  function hasModalOpen() {
    try {
      if (typeof document === 'undefined' || !document.querySelector) return false;
      return !!document.querySelector('#modalRoot .modal-overlay');
    } catch (_) { return false; }
  }

  function handleKeyDown(e) {
    if (!state.inited || !e) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isEditableTarget(e.target)) return;
    if (hasModalOpen()) return;

    const key = e.key;
    if (key === 'Escape') {
      if (state.draft) { cancelDraft(); preventEvent(e); return; }
      if (state.drag) { cancelDrag(true); preventEvent(e); return; }
      if (state.selectedId) { select(null); preventEvent(e); return; }
      if (state.tool !== 'cursor') { setTool('cursor'); preventEvent(e); return; }
      return;
    }
    if (key === 'Delete' || key === 'Backspace') {
      if (state.selectedId) {
        deleteSelected();
        preventEvent(e);
      }
      return;
    }
    if (typeof key === 'string') {
      const toolId = TOOL_KEYS[key.toLowerCase()];
      if (toolId) {
        setTool(toolId);
        preventEvent(e);
      }
    }
  }

  /* ============================================================
   * Enlace de eventos
   * ============================================================ */
  const HANDLERS = {
    pointerdown: function (e) { try { handlePointerDown(e); } catch (err) { logErr(err); } },
    pointermove: function (e) { try { handlePointerMove(e); } catch (err) { logErr(err); } },
    pointerup: function (e) { try { handlePointerUp(e); } catch (err) { logErr(err); } },
    pointercancel: function () { try { handlePointerCancel(); } catch (err) { logErr(err); } },
    pointerleave: function () { try { handlePointerLeave(); } catch (err) { logErr(err); } },
    dblclick: function (e) { try { handleDblClick(e); } catch (err) { logErr(err); } },
    contextmenu: function (e) { try { handleContextMenu(e); } catch (err) { logErr(err); } },
    wheel: function () { try { handleWheel(); } catch (err) { logErr(err); } }
  };

  function bindEvents() {
    const layer = state.layer;
    if (!layer || typeof layer.addEventListener !== 'function') return;
    Object.keys(HANDLERS).forEach(function (evt) {
      const opts = evt === 'wheel' ? { passive: true } : undefined;
      layer.addEventListener(evt, HANDLERS[evt], opts);
      state.bound.push({ el: layer, evt: evt, fn: HANDLERS[evt], opts: opts });
    });
    if (typeof document !== 'undefined' && document.addEventListener) {
      const keyHandler = function (e) { try { handleKeyDown(e); } catch (err) { logErr(err); } };
      document.addEventListener('keydown', keyHandler);
      state.bound.push({ el: document, evt: 'keydown', fn: keyHandler, opts: undefined });
    }
  }

  function unbindEvents() {
    state.bound.forEach(function (b) {
      try { b.el.removeEventListener(b.evt, b.fn, b.opts); } catch (_) { /* ignore */ }
    });
    state.bound = [];
  }

  function bindBus() {
    if (!U || !U.bus) return;
    state.busOffs.push(U.bus.on('chart:draw', function () {
      try { paint(); } catch (err) { logErr(err); }
    }));
    state.busOffs.push(U.bus.on('chart:resize', function () {
      invalidateTheme();
      try { paint(); } catch (err) { logErr(err); }
    }));
  }

  function unbindBus() {
    state.busOffs.forEach(function (off) {
      try { off(); } catch (_) { /* ignore */ }
    });
    state.busOffs = [];
  }

  /* ============================================================
   * API pública
   * ============================================================ */
  function init(opts) {
    opts = opts || {};
    const chart = opts.chart;
    if (!chart) {
      logErr('IV.Drawings.init necesita { chart }');
      return false;
    }
    const layer = chart.layers && chart.layers.draw;
    if (!layer) {
      logErr('El chart no expone layers.draw; no se inicializan los dibujos.');
      return false;
    }
    if (state.inited && state.chart === chart && state.layer === layer) {
      state.container = opts.container || state.container;
      return true;
    }
    unbindEvents();
    unbindBus();
    state.chart = chart;
    state.layer = layer;
    state.container = opts.container || chart.el || (layer.parentElement || null);
    try {
      if (layer.style) {
        layer.style.pointerEvents = 'auto';
        layer.style.touchAction = 'none';
      }
    } catch (_) { /* ignore */ }
    bindEvents();
    bindBus();
    state.inited = true;
    invalidateTheme();
    updateCursor();
    paint();
    return true;
  }

  function destroy() {
    try { saveSoon.cancel(); } catch (_) { /* ignore */ }
    saveNow(false);
    unbindEvents();
    unbindBus();
    releasePointer();
    if (state.layer) {
      try {
        const ctx = state.layer.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, state.layer.width, state.layer.height);
      } catch (_) { /* ignore */ }
    }
    state.inited = false;
    state.chart = null;
    state.layer = null;
    state.container = null;
    state.draft = null;
    state.drag = null;
    state.hover = null;
    state.press = null;
  }

  function setTool(id) {
    const next = TOOL_BY_ID[id] ? id : 'cursor';
    const same = next === state.tool;
    if (next === 'measure' || state.tool === 'measure') removeEphemeral();
    if (same) {
      cancelDraft();
      return state.tool;
    }
    state.tool = next;
    cancelDraft();
    if (state.selectedId) select(null);
    updateCursor();
    schedulePaint();
    notifyTool();
    return state.tool;
  }

  function getTool() { return state.tool; }

  function setStyle(patch) {
    if (!patch || typeof patch !== 'object') return getStyle();
    const sel = getSelectedRaw();
    const base = sel
      ? { color: sel.color, width: sel.width, style: sel.style }
      : { color: state.style.color, width: state.style.width, style: state.style.style };
    if (typeof patch.color === 'string' && patch.color.trim()) base.color = patch.color.trim();
    if (isNum(patch.width)) base.width = clampNum(Math.round(patch.width), 1, 3);
    if (LINE_STYLES.indexOf(patch.style) >= 0) base.style = patch.style;
    state.style = { color: base.color, width: base.width, style: base.style };
    if (sel) {
      sel.color = base.color;
      sel.width = base.width;
      sel.style = base.style;
      sel.updated = Date.now();
      persistSoon();
      notifyChange();
    }
    schedulePaint();
    return getStyle();
  }

  function getStyle() {
    const sel = getSelectedRaw();
    if (sel) return { color: sel.color, width: sel.width, style: sel.style };
    return { color: state.style.color, width: state.style.width, style: state.style.style };
  }

  function refresh() {
    invalidateTheme();
    try { paint(); } catch (err) { logErr(err); }
  }

  function exportData() {
    return {
      version: VERSION,
      kind: 'drawings',
      symbolId: state.symbolId,
      drawings: serialize(state.drawings)
    };
  }

  function importData(data) {
    const list = deserialize(data);
    if (!list.length) {
      toastSafe('No se encontraron dibujos válidos.', 'warn');
      return 0;
    }
    state.drawings = list;
    state.selectedId = null;
    state.draft = null;
    invalidateWrapCache();
    flushSave();
    notifySelection();
    notifyChange();
    schedulePaint();
    toastSafe('Dibujos importados: ' + list.length, 'success');
    return list.length;
  }

  function save() {
    try { saveSoon.cancel(); } catch (_) { /* ignore */ }
    return saveNow(true);
  }

  IV.Drawings = {
    VERSION: VERSION,
    tools: TOOLS,
    palette: PALETTE,
    widths: WIDTHS,
    lineStyles: LINE_STYLES,
    fibLevels: FIB_LEVELS.map(function (lv) { return { ratio: lv.ratio, label: lv.label }; }),

    init: init,
    destroy: destroy,

    setTool: setTool,
    getTool: getTool,
    setStyle: setStyle,
    getStyle: getStyle,

    getSelected: getSelected,
    select: select,
    deleteSelected: deleteSelected,
    deleteById: deleteById,
    clearAll: clearAll,

    /* Comentarios con autor (SPEC §18.1) */
    createComment: createComment,
    getComments: getComments,
    updateComment: updateComment,
    deleteComment: deleteComment,

    /* Coordenadas exactas y notas asociadas (SPEC §21) */
    updatePoints: updatePoints,
    setNote: setNote,
    getNotes: getNotes,

    /* Rayos de entrada de posiciones (SPEC §25) */
    syncPositionRays: syncPositionRays,

    setSymbol: setSymbol,
    refresh: refresh,
    save: save,

    onToolChange: function (cb) {
      const off = subscribe(cbTool)(cb);
      if (typeof cb === 'function') {
        try { cb(state.tool); } catch (err) { logErr(err); }
      }
      return off;
    },
    onChange: subscribe(cbChange),
    onSelectionChange: function (cb) {
      const off = subscribe(cbSelection)(cb);
      if (typeof cb === 'function') {
        try { cb(getSelected()); } catch (err) { logErr(err); }
      }
      return off;
    },

    exportData: exportData,
    importData: importData,
    getDrawings: function () {
      try { return U.deepClone(state.drawings); } catch (_) { return state.drawings.slice(); }
    },

    /* Funciones puras expuestas para pruebas en node (uso interno). */
    _test: {
      HANDLE: HANDLE,
      HIT_TOL: HIT_TOL,
      FIB_LEVELS: FIB_LEVELS,
      PALETTE: PALETTE,
      WIDTHS: WIDTHS,
      LINE_STYLES: LINE_STYLES,
      DEFAULT_STYLE: DEF_STYLE,
      TOOL_POINTS: TOOL_POINTS,
      DRAW_TYPES: DRAW_TYPES,
      COMMENT_MAX_W: COMMENT_MAX_W,
      COMMENT_MAX_LINES: COMMENT_MAX_LINES,
      COMMENT_CHIP_GAP: COMMENT_CHIP_GAP,
      COMMENT_SHIFT_STEP: COMMENT_SHIFT_STEP,
      COMMENT_MAX_SHIFT: COMMENT_MAX_SHIFT,
      AUTHOR_FALLBACK: AUTHOR_FALLBACK,
      NOTE_RADIUS: NOTE_RADIUS,
      POS_RAY_SPAN: POS_RAY_SPAN,
      POS_LABEL_MAX_W: POS_LABEL_MAX_W,
      POS_LABEL_MAX_LINES: POS_LABEL_MAX_LINES,
      LAST_TOUCH_RADIUS: LAST_TOUCH_RADIUS,
      LAST_TOUCH_LABEL_H: LAST_TOUCH_LABEL_H,
      LAST_TOUCH_LABEL_MAX: LAST_TOUCH_LABEL_MAX,
      LAST_TOUCH_PREFIX: LAST_TOUCH_PREFIX,
      boxesOverlap: boxesOverlap,
      lastTouchLayout: lastTouchLayout,
      cleanLastTouchT: cleanLastTouchT,
      cleanLastTouchLabel: cleanLastTouchLabel,
      cleanCommentText: cleanCommentText,
      cleanNoteText: cleanNoteText,
      cleanNote: cleanNote,
      noteSummary: noteSummary,
      normalizeAuthor: normalizeAuthor,
      currentAuthor: currentAuthor,
      commentHeaderText: commentHeaderText,
      wrapCommentLines: wrapCommentLines,
      fitEllipsis: fitEllipsis,
      markEllipsis: markEllipsis,
      commentLayout: commentLayout,
      resolveCommentOverlaps: resolveCommentOverlaps,
      commentChipMeasure: commentChipMeasure,
      commentInk: commentInk,
      commentSummary: commentSummary,
      normalizeRect: normalizeRect,
      distToSegment: distToSegment,
      distToRay: distToRay,
      hitHandle: hitHandle,
      hitTest: hitTest,
      fibPrice: fibPrice,
      fibSeries: fibSeries,
      measureStats: measureStats,
      positionStats: positionStats,
      cleanPoint: cleanPoint,
      cleanDrawing: cleanDrawing,
      serialize: serialize,
      deserialize: deserialize,
      MIN_CONTRAST: MIN_CONTRAST,
      parseHexColor: parseHexColor,
      luminance: luminance,
      contrastRatio: contrastRatio,
      ensureLegible: ensureLegible
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
