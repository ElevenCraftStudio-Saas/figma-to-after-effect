// Figma plugin main thread — traverses selection and emits an AE JSX script.

figma.showUI(__html__, { width: 380, height: 560 });

figma.ui.onmessage = async (msg) => {
  if (msg.type === 'convert') {
    const selection = figma.currentPage.selection;
    if (selection.length === 0) {
      figma.ui.postMessage({ type: 'error', message: 'Select at least one frame or object.' });
      return;
    }

    try {
      const roots = [];
      for (const node of selection) {
        roots.push(await serializeNode(node));
      }
      const bounds = getCompBounds(selection);
      const jsx = generateJSX(roots, bounds, msg.settings || {});
      const name = sanitizeFileName(msg.settings && msg.settings.compName) || sanitizeFileName(selection[0].name) || 'figma_export';
      figma.ui.postMessage({ type: 'done', jsx, name, stats: countNodes(roots) });
    } catch (err) {
      figma.ui.postMessage({ type: 'error', message: String((err && err.message) || err) });
    }
  } else if (msg.type === 'close') {
    figma.closePlugin();
  }
};

function getCompBounds(selection) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const node of selection) {
    const bb = node.absoluteBoundingBox;
    if (!bb) continue;
    minX = Math.min(minX, bb.x);
    minY = Math.min(minY, bb.y);
    maxX = Math.max(maxX, bb.x + bb.width);
    maxY = Math.max(maxY, bb.y + bb.height);
  }
  if (!isFinite(minX)) return { x: 0, y: 0, width: 1920, height: 1080 };
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

async function serializeNode(node) {
  const bb = node.absoluteBoundingBox || { x: 0, y: 0, width: 0, height: 0 };
  const out = {
    type: node.type,
    name: node.name,
    visible: node.visible !== false,
    opacity: 'opacity' in node ? node.opacity : 1,
    rotation: 'rotation' in node ? (node.rotation || 0) : 0,
    x: bb.x,
    y: bb.y,
    width: bb.width,
    height: bb.height,
    fills: 'fills' in node ? extractFills(node.fills) : [],
    strokes: 'strokes' in node ? extractStrokes(node) : [],
    effects: 'effects' in node ? extractEffects(node.effects) : [],
    children: []
  };

  if (node.type === 'TEXT') {
    out.text = {
      characters: node.characters,
      fontSize: typeof node.fontSize === 'number' ? node.fontSize : 16,
      fontName: (node.fontName && node.fontName.family) ? node.fontName : { family: 'Arial', style: 'Regular' },
      textAlign: node.textAlignHorizontal || 'LEFT',
      letterSpacing: extractLetterSpacing(node.letterSpacing, typeof node.fontSize === 'number' ? node.fontSize : 16)
    };
  }

  if ((node.type === 'RECTANGLE' || node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'INSTANCE') && 'cornerRadius' in node) {
    out.cornerRadius = typeof node.cornerRadius === 'number' ? node.cornerRadius : 0;
  }

  if (node.type === 'VECTOR' || node.type === 'LINE' || node.type === 'STAR' ||
      node.type === 'POLYGON' || node.type === 'BOOLEAN_OPERATION') {
    out.paths = extractPaths(node);
  }

  // BOOLEAN_OPERATION has children (the boolean inputs) but we already have the combined geometry.
  if ('children' in node && Array.isArray(node.children) && node.type !== 'BOOLEAN_OPERATION') {
    for (const child of node.children) {
      if (child.visible === false) continue;
      out.children.push(await serializeNode(child));
    }
  }

  return out;
}

function extractPaths(node) {
  const raw = node.vectorPaths || [];
  const t = node.absoluteTransform;
  const out = [];
  for (const p of raw) {
    const subs = svgToSubpaths(p.data);
    for (const sub of subs) {
      for (let k = 0; k < sub.verts.length; k++) {
        sub.verts[k] = applyT(t, sub.verts[k]);
        sub.inTans[k] = applyTVec(t, sub.inTans[k]);
        sub.outTans[k] = applyTVec(t, sub.outTans[k]);
      }
      out.push(sub);
    }
  }
  return out;
}

function applyT(t, p) {
  return {
    x: t[0][0] * p.x + t[0][1] * p.y + t[0][2],
    y: t[1][0] * p.x + t[1][1] * p.y + t[1][2]
  };
}

function applyTVec(t, v) {
  return {
    x: t[0][0] * v.x + t[0][1] * v.y,
    y: t[1][0] * v.x + t[1][1] * v.y
  };
}

// Parse an SVG path string into one-or-more subpaths with cubic-bezier tangents.
// Returns [{closed, verts:[{x,y}...], inTans:[{x,y}...], outTans:[{x,y}...]}]
function svgToSubpaths(d) {
  const tokens = tokenizePath(d);
  const out = [];
  let current = null;
  let cx = 0, cy = 0, sx = 0, sy = 0;
  let lastCubicCtrl = null;
  let lastQuadCtrl = null;
  let idx = 0;
  let cmd = '';

  function startSubpath(x, y) {
    current = { closed: false, verts: [{ x, y }], inTans: [{ x: 0, y: 0 }], outTans: [{ x: 0, y: 0 }] };
    out.push(current);
    sx = x; sy = y; cx = x; cy = y;
    lastCubicCtrl = null; lastQuadCtrl = null;
  }

  function addVertex(x, y, outTanPrev, inTanNew) {
    if (!current) startSubpath(cx, cy);
    const last = current.verts.length - 1;
    current.outTans[last] = outTanPrev;
    current.verts.push({ x, y });
    current.inTans.push(inTanNew);
    current.outTans.push({ x: 0, y: 0 });
    cx = x; cy = y;
  }

  function lineTo(x, y) {
    addVertex(x, y, { x: 0, y: 0 }, { x: 0, y: 0 });
    lastCubicCtrl = null; lastQuadCtrl = null;
  }

  function cubicTo(c1x, c1y, c2x, c2y, x, y) {
    if (!current) startSubpath(cx, cy);
    const prev = current.verts[current.verts.length - 1];
    addVertex(x, y, { x: c1x - prev.x, y: c1y - prev.y }, { x: c2x - x, y: c2y - y });
    lastCubicCtrl = { x: c2x, y: c2y };
    lastQuadCtrl = null;
  }

  function quadTo(qx, qy, x, y) {
    if (!current) startSubpath(cx, cy);
    const prev = current.verts[current.verts.length - 1];
    const c1x = prev.x + (2 / 3) * (qx - prev.x);
    const c1y = prev.y + (2 / 3) * (qy - prev.y);
    const c2x = x + (2 / 3) * (qx - x);
    const c2y = y + (2 / 3) * (qy - y);
    cubicTo(c1x, c1y, c2x, c2y, x, y);
    lastQuadCtrl = { x: qx, y: qy };
    lastCubicCtrl = null;
  }

  function closePath() {
    if (!current) return;
    if (current.verts.length > 1) {
      const f = current.verts[0];
      const l = current.verts[current.verts.length - 1];
      if (Math.abs(f.x - l.x) < 0.0001 && Math.abs(f.y - l.y) < 0.0001) {
        current.inTans[0] = current.inTans[current.inTans.length - 1];
        current.verts.pop();
        current.inTans.pop();
        current.outTans.pop();
      }
    }
    current.closed = true;
    cx = sx; cy = sy;
    current = null;
  }

  while (idx < tokens.length) {
    if (typeof tokens[idx] === 'string') { cmd = tokens[idx]; idx++; }
    switch (cmd) {
      case 'M': startSubpath(tokens[idx], tokens[idx + 1]); idx += 2; cmd = 'L'; break;
      case 'm': startSubpath(cx + tokens[idx], cy + tokens[idx + 1]); idx += 2; cmd = 'l'; break;
      case 'L': lineTo(tokens[idx], tokens[idx + 1]); idx += 2; break;
      case 'l': lineTo(cx + tokens[idx], cy + tokens[idx + 1]); idx += 2; break;
      case 'H': lineTo(tokens[idx], cy); idx += 1; break;
      case 'h': lineTo(cx + tokens[idx], cy); idx += 1; break;
      case 'V': lineTo(cx, tokens[idx]); idx += 1; break;
      case 'v': lineTo(cx, cy + tokens[idx]); idx += 1; break;
      case 'C': cubicTo(tokens[idx], tokens[idx + 1], tokens[idx + 2], tokens[idx + 3], tokens[idx + 4], tokens[idx + 5]); idx += 6; break;
      case 'c': cubicTo(cx + tokens[idx], cy + tokens[idx + 1], cx + tokens[idx + 2], cy + tokens[idx + 3], cx + tokens[idx + 4], cy + tokens[idx + 5]); idx += 6; break;
      case 'S': {
        const r = lastCubicCtrl ? { x: 2 * cx - lastCubicCtrl.x, y: 2 * cy - lastCubicCtrl.y } : { x: cx, y: cy };
        cubicTo(r.x, r.y, tokens[idx], tokens[idx + 1], tokens[idx + 2], tokens[idx + 3]); idx += 4; break;
      }
      case 's': {
        const r = lastCubicCtrl ? { x: 2 * cx - lastCubicCtrl.x, y: 2 * cy - lastCubicCtrl.y } : { x: cx, y: cy };
        cubicTo(r.x, r.y, cx + tokens[idx], cy + tokens[idx + 1], cx + tokens[idx + 2], cy + tokens[idx + 3]); idx += 4; break;
      }
      case 'Q': quadTo(tokens[idx], tokens[idx + 1], tokens[idx + 2], tokens[idx + 3]); idx += 4; break;
      case 'q': quadTo(cx + tokens[idx], cy + tokens[idx + 1], cx + tokens[idx + 2], cy + tokens[idx + 3]); idx += 4; break;
      case 'T': {
        const r = lastQuadCtrl ? { x: 2 * cx - lastQuadCtrl.x, y: 2 * cy - lastQuadCtrl.y } : { x: cx, y: cy };
        quadTo(r.x, r.y, tokens[idx], tokens[idx + 1]); idx += 2; break;
      }
      case 't': {
        const r = lastQuadCtrl ? { x: 2 * cx - lastQuadCtrl.x, y: 2 * cy - lastQuadCtrl.y } : { x: cx, y: cy };
        quadTo(r.x, r.y, cx + tokens[idx], cy + tokens[idx + 1]); idx += 2; break;
      }
      case 'Z': case 'z': closePath(); break;
      default: idx++; break; // skip unknown (e.g. arcs)
    }
  }

  // If final subpath was never closed, leave it open.
  return out;
}

function tokenizePath(d) {
  const tokens = [];
  let i = 0;
  const n = d.length;
  while (i < n) {
    const c = d.charAt(i);
    if (/[a-zA-Z]/.test(c)) {
      tokens.push(c);
      i++;
    } else if (c === ' ' || c === ',' || c === '\t' || c === '\n' || c === '\r') {
      i++;
    } else if (/[-+.\d]/.test(c)) {
      const start = i;
      if (c === '-' || c === '+') i++;
      let seenDot = false;
      while (i < n) {
        const ch = d.charAt(i);
        if (ch === '.') {
          if (seenDot) break;
          seenDot = true;
          i++;
        } else if (ch >= '0' && ch <= '9') {
          i++;
        } else break;
      }
      if (i < n && (d.charAt(i) === 'e' || d.charAt(i) === 'E')) {
        i++;
        if (d.charAt(i) === '-' || d.charAt(i) === '+') i++;
        while (i < n && d.charAt(i) >= '0' && d.charAt(i) <= '9') i++;
      }
      const num = parseFloat(d.substring(start, i));
      if (!isNaN(num)) tokens.push(num);
    } else {
      i++;
    }
  }
  return tokens;
}

function extractFills(fills) {
  if (fills === figma.mixed || !Array.isArray(fills)) return [];
  return fills.filter(f => f.visible !== false).map(f => {
    if (f.type === 'SOLID') {
      return {
        type: 'SOLID',
        color: { r: f.color.r, g: f.color.g, b: f.color.b },
        opacity: f.opacity == null ? 1 : f.opacity
      };
    }
    return { type: 'UNSUPPORTED', kind: f.type };
  });
}

function extractStrokes(node) {
  const strokes = node.strokes;
  if (!Array.isArray(strokes) || strokes.length === 0) return [];
  const weight = typeof node.strokeWeight === 'number' ? node.strokeWeight : 1;
  return strokes.filter(s => s.visible !== false).map(s => {
    if (s.type === 'SOLID') {
      return {
        type: 'SOLID',
        color: { r: s.color.r, g: s.color.g, b: s.color.b },
        opacity: s.opacity == null ? 1 : s.opacity,
        weight
      };
    }
    return { type: 'UNSUPPORTED', weight };
  });
}

function extractEffects(effects) {
  if (!Array.isArray(effects)) return [];
  return effects.filter(e => e.visible !== false).map(e => {
    if (e.type === 'DROP_SHADOW') {
      return {
        type: 'DROP_SHADOW',
        color: { r: e.color.r, g: e.color.g, b: e.color.b, a: e.color.a == null ? 1 : e.color.a },
        offset: { x: e.offset.x, y: e.offset.y },
        radius: e.radius,
        spread: e.spread || 0
      };
    }
    if (e.type === 'LAYER_BLUR') {
      return { type: 'LAYER_BLUR', radius: e.radius };
    }
    return { type: 'UNSUPPORTED', kind: e.type };
  });
}

function extractLetterSpacing(ls, fontSize) {
  if (!ls) return 0;
  if (ls.unit === 'PIXELS') return (ls.value * 1000) / (fontSize || 16);
  if (ls.unit === 'PERCENT') return ls.value * 10;
  return 0;
}

function countNodes(roots) {
  let n = 0;
  const walk = (arr) => {
    for (const x of arr) {
      n++;
      if (x.children && x.children.length) walk(x.children);
    }
  };
  walk(roots);
  return n;
}

function sanitizeFileName(name) {
  if (!name) return '';
  return String(name).replace(/[^a-z0-9_\-]/gi, '_').slice(0, 60);
}

function scaleTree(node, s) {
  node.x *= s;
  node.y *= s;
  node.width *= s;
  node.height *= s;
  if (node.cornerRadius) node.cornerRadius *= s;
  if (node.text) node.text.fontSize *= s;
  if (Array.isArray(node.strokes)) {
    for (const st of node.strokes) if (typeof st.weight === 'number') st.weight *= s;
  }
  if (Array.isArray(node.effects)) {
    for (const e of node.effects) {
      if (e.offset) { e.offset.x *= s; e.offset.y *= s; }
      if (typeof e.radius === 'number') e.radius *= s;
      if (typeof e.spread === 'number') e.spread *= s;
    }
  }
  if (Array.isArray(node.paths)) {
    for (const sub of node.paths) {
      for (const v of sub.verts) { v.x *= s; v.y *= s; }
      for (const t of sub.inTans) { t.x *= s; t.y *= s; }
      for (const t of sub.outTans) { t.x *= s; t.y *= s; }
    }
  }
  if (Array.isArray(node.children)) {
    for (const c of node.children) scaleTree(c, s);
  }
}

// ============================================================
// JSX generator — produced script runs inside After Effects.
// ============================================================

function generateJSX(roots, bounds, settings) {
  const fps = settings.fps || 30;
  const duration = settings.duration || 5;
  const compName = settings.compName || 'Figma Import';
  const scale = Math.max(0.1, Number(settings.scale) || 1);

  if (scale !== 1) {
    for (const r of roots) scaleTree(r, scale);
    bounds = {
      x: bounds.x * scale,
      y: bounds.y * scale,
      width: bounds.width * scale,
      height: bounds.height * scale
    };
  }

  const payload = {
    compName,
    compWidth: Math.max(1, Math.round(bounds.width)),
    compHeight: Math.max(1, Math.round(bounds.height)),
    fps,
    duration,
    originX: bounds.x,
    originY: bounds.y,
    roots
  };

  const json = JSON.stringify(payload).replace(/<\/script>/g, '<\\/script>');

  return `// Generated by Figma to After Effects plugin
// Usage: File > Scripts > Run Script File... then pick this .jsx

(function () {
  var data = ${json};

  if (typeof app === 'undefined') {
    alert('Run this inside Adobe After Effects.');
    return;
  }

  app.beginUndoGroup('Figma Import: ' + data.compName);

  try {
    var comp = app.project.items.addComp(
      data.compName,
      data.compWidth,
      data.compHeight,
      1,
      data.duration,
      data.fps
    );
    comp.openInViewer();

    for (var i = 0; i < data.roots.length; i++) {
      walk(comp, data.roots[i], data.originX, data.originY);
    }
  } catch (e) {
    alert('Figma Import error:\\n' + e.toString() + (e.line ? ' (line ' + e.line + ')' : ''));
  }

  app.endUndoGroup();

  // ---- walker ----
  function walk(comp, node, originX, originY) {
    if (!node.visible) return;

    var layer = null;

    if (node.type === 'TEXT') {
      layer = makeText(comp, node, originX, originY);
    } else if (node.type === 'RECTANGLE') {
      layer = makeRect(comp, node, originX, originY);
    } else if (node.type === 'ELLIPSE') {
      layer = makeEllipse(comp, node, originX, originY);
    } else if (node.paths && node.paths.length) {
      // VECTOR, LINE, STAR, POLYGON, BOOLEAN_OPERATION
      layer = makeVector(comp, node, originX, originY);
    } else if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'INSTANCE') {
      // Render frame background if it has a solid fill
      if (hasSolidFill(node.fills)) {
        layer = makeRect(comp, node, originX, originY);
      }
    }
    // GROUP: no layer emitted, just recurse into children.

    if (layer) {
      try { layer.name = node.name || layer.name; } catch (e) {}
      try { layer.collapseTransformation = true; } catch (e) {} // continuously rasterize
      try { layer.quality = LayerQuality.BEST; } catch (e) {}
      try {
        if (node.opacity != null) {
          layer.property('ADBE Transform Group').property('ADBE Opacity').setValue(node.opacity * 100);
        }
      } catch (e) {}
      applyEffects(layer, node.effects);
    }

    if (node.children && node.children.length) {
      for (var i = 0; i < node.children.length; i++) {
        walk(comp, node.children[i], originX, originY);
      }
    }
  }

  function hasSolidFill(fills) {
    if (!fills) return false;
    for (var i = 0; i < fills.length; i++) if (fills[i].type === 'SOLID') return true;
    return false;
  }

  // ---- layer builders ----
  function makeRect(comp, node, originX, originY) {
    var layer = comp.layers.addShape();
    var root = layer.property('Contents');
    var group = root.addProperty('ADBE Vector Group');
    var inner = group.property('Contents');

    var rect = inner.addProperty('ADBE Vector Shape - Rect');
    rect.property('ADBE Vector Rect Size').setValue([node.width, node.height]);
    rect.property('ADBE Vector Rect Position').setValue([0, 0]);
    if (node.cornerRadius) {
      try { rect.property('ADBE Vector Rect Roundness').setValue(node.cornerRadius); } catch (e) {}
    }

    paintShape(inner, node);
    setTransform(layer, node, originX, originY);
    return layer;
  }

  function makeEllipse(comp, node, originX, originY) {
    var layer = comp.layers.addShape();
    var root = layer.property('Contents');
    var group = root.addProperty('ADBE Vector Group');
    var inner = group.property('Contents');

    var el = inner.addProperty('ADBE Vector Shape - Ellipse');
    el.property('ADBE Vector Ellipse Size').setValue([node.width, node.height]);
    el.property('ADBE Vector Ellipse Position').setValue([0, 0]);

    paintShape(inner, node);
    setTransform(layer, node, originX, originY);
    return layer;
  }

  // Vectors (pen-tool paths): vertices arrive in comp-space after Figma's transform,
  // so the layer sits at (0,0) with anchor (0,0) and we just stamp the geometry in directly.
  function makeVector(comp, node, originX, originY) {
    var layer = comp.layers.addShape();
    var root = layer.property('Contents');

    for (var i = 0; i < node.paths.length; i++) {
      var sub = node.paths[i];
      if (!sub.verts || !sub.verts.length) continue;

      var group = root.addProperty('ADBE Vector Group');
      var inner = group.property('Contents');

      var pathShape = inner.addProperty('ADBE Vector Shape - Group');
      var shp = new Shape();
      var verts = [], inT = [], outT = [];
      for (var j = 0; j < sub.verts.length; j++) {
        verts.push([sub.verts[j].x - originX, sub.verts[j].y - originY]);
        inT.push([sub.inTans[j].x, sub.inTans[j].y]);
        outT.push([sub.outTans[j].x, sub.outTans[j].y]);
      }
      shp.vertices = verts;
      shp.inTangents = inT;
      shp.outTangents = outT;
      shp.closed = !!sub.closed;
      pathShape.property('ADBE Vector Shape').setValue(shp);

      paintShape(inner, node);
    }

    var t = layer.property('ADBE Transform Group');
    t.property('ADBE Anchor Point').setValue([0, 0]);
    t.property('ADBE Position').setValue([0, 0]);
    return layer;
  }

  function makeText(comp, node, originX, originY) {
    var layer = comp.layers.addText(node.text.characters || '');
    var prop = layer.property('ADBE Text Properties').property('ADBE Text Document');
    var doc = prop.value;
    doc.fontSize = node.text.fontSize;
    try {
      var family = node.text.fontName.family || 'Arial';
      var style = (node.text.fontName.style || 'Regular').replace(/\\s+/g, '');
      doc.font = family + '-' + style;
    } catch (e) {}
    if (node.fills && node.fills.length && node.fills[0].type === 'SOLID') {
      var c = node.fills[0].color;
      doc.fillColor = [c.r, c.g, c.b];
    }
    try {
      if (node.text.textAlign === 'CENTER') doc.justification = ParagraphJustification.CENTER_JUSTIFY;
      else if (node.text.textAlign === 'RIGHT') doc.justification = ParagraphJustification.RIGHT_JUSTIFY;
      else doc.justification = ParagraphJustification.LEFT_JUSTIFY;
    } catch (e) {}
    if (node.text.letterSpacing) {
      try { doc.tracking = node.text.letterSpacing; } catch (e) {}
    }
    prop.setValue(doc);

    var t = layer.property('ADBE Transform Group');
    t.property('ADBE Anchor Point').setValue([0, 0]);
    // Text anchor sits on baseline in AE; nudge down by roughly fontSize so top aligns with Figma bbox top.
    t.property('ADBE Position').setValue([
      node.x - originX,
      node.y - originY + node.text.fontSize * 0.8
    ]);
    if (node.rotation) {
      t.property('ADBE Rotate Z').setValue(-node.rotation);
    }
    return layer;
  }

  function setTransform(layer, node, originX, originY) {
    var t = layer.property('ADBE Transform Group');
    // Shape's content is centered on (0,0) in layer space with the current builders,
    // so anchor at (0,0) means the layer position is the bounding box centre.
    t.property('ADBE Anchor Point').setValue([0, 0]);
    t.property('ADBE Position').setValue([
      node.x - originX + node.width / 2,
      node.y - originY + node.height / 2
    ]);
    if (node.rotation) {
      // Figma: positive = CCW. AE: positive = CW. Invert.
      t.property('ADBE Rotate Z').setValue(-node.rotation);
    }
  }

  function paintShape(inner, node) {
    if (node.fills && node.fills.length) {
      for (var i = 0; i < node.fills.length; i++) {
        var f = node.fills[i];
        if (f.type !== 'SOLID') continue;
        var fill = inner.addProperty('ADBE Vector Graphic - Fill');
        fill.property('ADBE Vector Fill Color').setValue([f.color.r, f.color.g, f.color.b, 1]);
        fill.property('ADBE Vector Fill Opacity').setValue((f.opacity == null ? 1 : f.opacity) * 100);
      }
    }
    if (node.strokes && node.strokes.length) {
      for (var j = 0; j < node.strokes.length; j++) {
        var s = node.strokes[j];
        if (s.type !== 'SOLID') continue;
        var stroke = inner.addProperty('ADBE Vector Graphic - Stroke');
        stroke.property('ADBE Vector Stroke Color').setValue([s.color.r, s.color.g, s.color.b, 1]);
        stroke.property('ADBE Vector Stroke Opacity').setValue((s.opacity == null ? 1 : s.opacity) * 100);
        stroke.property('ADBE Vector Stroke Width').setValue(s.weight || 1);
      }
    }
  }

  function applyEffects(layer, effects) {
    if (!effects || !effects.length) return;
    for (var i = 0; i < effects.length; i++) {
      var e = effects[i];
      try {
        if (e.type === 'DROP_SHADOW') {
          var ds = layer.Effects.addProperty('ADBE Drop Shadow');
          ds.property('Shadow Color').setValue([e.color.r, e.color.g, e.color.b]);
          ds.property('Opacity').setValue(Math.round((e.color.a == null ? 1 : e.color.a) * 255));
          var angle = Math.atan2(e.offset.y, e.offset.x) * 180 / Math.PI + 90;
          var dist = Math.sqrt(e.offset.x * e.offset.x + e.offset.y * e.offset.y);
          ds.property('Direction').setValue(angle);
          ds.property('Distance').setValue(dist);
          ds.property('Softness').setValue(e.radius || 0);
        } else if (e.type === 'LAYER_BLUR') {
          var blur = layer.Effects.addProperty('ADBE Gaussian Blur 2');
          blur.property('Blurriness').setValue(e.radius || 0);
        }
      } catch (err) {}
    }
  }
})();
`;
}
