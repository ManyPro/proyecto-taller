import PDFDocument from 'pdfkit';
import { conditionScore, pairReportSections } from './diagnosisScore.js';

const INK = '#000000';
const GOLD = '#CC9917';
const GREEN = '#15803d';
const AMBER = '#d97706';
const RED = '#dc2626';
const cm = (value) => (value * 72) / 2.54;
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = cm(1.2);
const BOTTOM = PAGE_H - cm(1.2);

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function up(value) {
  return clean(value).toLocaleUpperCase('es-CO');
}

function isCasaRenault(companyName) {
  return /casa\s*renault/i.test(clean(companyName));
}

function tone(rating) {
  const value = clean(rating).toLowerCase();
  if (value.startsWith('mal')) return { color: RED, soft: '#fee2e2', label: 'MAL' };
  if (value.startsWith('reg')) return { color: AMBER, soft: '#ffedd5', label: 'REGULAR' };
  if (value.startsWith('bien')) return { color: GREEN, soft: '#dcfce7', label: 'BIEN' };
  return { color: '#334155', soft: '#f1f5f9', label: up(rating) || 'SIN MARCA' };
}

function dateLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return up(date.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }));
}

function specFor(scale) {
  return {
    dateSize: 8 * scale,
    titleSize: 11 * scale,
    factSize: 7.5 * scale,
    summarySize: 8 * scale,
    headSize: 8 * scale,
    sectionSize: 6.4 * scale,
    noteSize: 6.3 * scale,
    pieR: Math.max(13, Math.round(18 * scale)),
    gap: Math.max(2, 3.5 * scale),
    cellGap: Math.max(3, 4 * scale)
  };
}

function wordList(text) {
  return clean(text).split(' ').filter(Boolean);
}

function limitWords(text, max) {
  const value = clean(text);
  const list = wordList(value);
  if (list.length <= max) return value;
  let cut = list.slice(0, max).join(' ');
  const stop = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'));
  if (stop > 80) return cut.slice(0, stop + 1);
  return `${cut.replace(/[,:;\s]+$/, '')}.`;
}

function joinNames(names) {
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return `${names[0]} y ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

function withFine(text, sections) {
  const names = [];
  for (const section of sections || []) {
    const title = clean(section.title);
    if (title && clean(section.rating).toLowerCase().startsWith('bien')) names.push(title);
  }
  if (!names.length) return limitWords(text, 60);
  const fine = `Quedaron bien ${joinNames(names)}.`;
  if (/quedaron bien/i.test(text)) return limitWords(text, 60);
  const room = Math.max(12, 60 - wordList(fine).length);
  return limitWords(`${limitWords(text, room)} ${fine}`.trim(), 60);
}

function storedSummary(text) {
  const value = clean(text);
  if (!value) return '';
  if (/^(mal|regular)\s*:/i.test(value)) return '';
  if (wordList(value).length > 70) return '';
  return limitWords(value, 60);
}

function actionSummary(sections, generalNote) {
  const mal = [];
  const watch = [];
  for (const section of sections || []) {
    const rating = clean(section.rating).toLowerCase();
    const title = clean(section.title);
    const note = clean(section.note);
    if (!title) continue;
    if (rating.startsWith('mal')) mal.push({ title, note });
    else if (rating.startsWith('reg')) watch.push({ title, note });
  }
  const bien = [];
  for (const section of sections || []) {
    const rating = clean(section.rating).toLowerCase();
    const title = clean(section.title);
    if (title && rating.startsWith('bien')) bien.push(title);
  }
  const fine = bien.length ? `Quedaron bien ${joinNames(bien)}.` : '';
  const sentences = [];
  const malNotes = mal.filter((item) => item.note);
  const watchNotes = watch.filter((item) => item.note);
  if (!mal.length && !watch.length) {
    const note = clean(generalNote);
    const lead = fine ? `El estado general es bueno. ${fine}` : 'El estado general es bueno. No hay trabajos urgentes.';
    return limitWords(note ? `${lead} ${note}` : lead, 60);
  }
  if (mal.length > 3) {
    sentences.push('El estado general requiere intervención antes de seguir usando el vehículo.');
  } else if (mal.length) {
    sentences.push(`El estado general requiere intervenir ${joinNames(mal.map((item) => item.title))}.`);
  } else {
    sentences.push('El estado general tiene observaciones y no hay puntos en mal.');
  }
  for (const item of malNotes.slice(0, 2)) {
    sentences.push(`En ${item.title} hay que actuar porque el técnico anotó: ${item.note.replace(/[.]+$/, '')}.`);
  }
  if (!malNotes.length && mal.length > 3) {
    sentences.push(`Lo primero es revisar ${joinNames(mal.slice(0, 3).map((item) => item.title))}.`);
  }
  if (watchNotes[0]) {
    sentences.push(`También ${watchNotes[0].title}, que está regular: ${watchNotes[0].note.replace(/[.]+$/, '')}.`);
  }
  const note = clean(generalNote);
  if (note) sentences.push(note.endsWith('.') ? note : `${note}.`);
  const room = fine ? Math.max(12, 60 - wordList(fine).length) : 60;
  const body = limitWords(sentences.join(' '), room);
  return limitWords(fine ? `${body} ${fine}` : body, 60);
}

function fitLines(doc, text, font, size, width, maxLines) {
  const value = clean(text);
  if (!value) return '';
  doc.font(font).fontSize(size);
  const measure = (sample) => doc.heightOfString(sample, { width, lineGap: 0 });
  const limit = measure('Ág') * maxLines + 0.5;
  if (measure(value) <= limit) return value;
  let low = 0;
  let high = value.length;
  let best = '';
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = `${value.slice(0, mid).trimEnd()}…`;
    if (measure(candidate) <= limit) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best || `${value.slice(0, 40).trimEnd()}…`;
}

function textHeight(doc, text, font, size, width) {
  doc.font(font).fontSize(size);
  return doc.heightOfString(text || ' ', { width, lineGap: 0 });
}

function write(doc, text, x, y, font, size, width, options = {}) {
  doc.font(font).fontSize(size).fillColor(options.color || INK);
  doc.text(text, x, y, {
    width,
    align: options.align || 'left',
    lineGap: 0,
    lineBreak: options.lineBreak !== false,
    height: Math.max(12, BOTTOM - y)
  });
}

function drawLetterhead(doc, companyName) {
  const left = MARGIN;
  const right = PAGE_W - MARGIN;
  const casa = isCasaRenault(companyName);
  let y = cm(0.5);

  doc.fillColor(INK);
  if (casa) {
    doc.font('Helvetica-Bold').fontSize(12).text(up('CASA RENAULT H&H'), left, y, {
      lineBreak: false,
      height: 14
    });
    y += 13;
    doc.font('Helvetica').fontSize(7);
    const lines = [
      'NIT 900445241-3',
      'Calle 69A No. 87-39 · Bogotá, D. C.',
      'Tel. 301 205 9320 · casarenault32@gmail.com'
    ];
    for (const line of lines) {
      doc.text(up(line), left, y, { lineBreak: false, height: 9 });
      y += 8.2;
    }
    y += cm(0.16);
  } else {
    const title = up(companyName) || 'TALLER';
    doc.font('Helvetica-Bold').fontSize(12).text(title, left, y, {
      width: right - left,
      height: 16
    });
    y += 16 + cm(0.12);
  }

  doc.save();
  doc.moveTo(left, y).lineTo(right, y).lineWidth(1.25).strokeColor(GOLD).stroke();
  doc.restore();
  return y + 7;
}

function sliceWedge(doc, cx, cy, radius, start, end, color) {
  const steps = Math.max(2, Math.ceil(Math.abs(end - start) / (Math.PI / 28)));
  doc.save();
  doc.fillColor(color);
  doc.moveTo(cx, cy);
  for (let i = 0; i <= steps; i += 1) {
    const angle = start + ((end - start) * i) / steps;
    doc.lineTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
  }
  doc.closePath();
  doc.fill();
  doc.restore();
}

function drawPie(doc, cx, cy, radius, score) {
  const parts = [
    { count: score.bien, color: GREEN },
    { count: score.regular, color: AMBER },
    { count: score.mal, color: RED }
  ].filter((part) => part.count > 0);
  if (!parts.length) {
    doc.circle(cx, cy, radius).fill('#e2e8f0');
  } else if (parts.length === 1) {
    doc.circle(cx, cy, radius).fill(parts[0].color);
  } else {
    let angle = -Math.PI / 2;
    for (const part of parts) {
      const sweep = (part.count / score.total) * Math.PI * 2;
      sliceWedge(doc, cx, cy, radius, angle, angle + sweep, part.color);
      angle += sweep;
    }
  }
  doc.circle(cx, cy, radius * 0.62).fill('#ffffff');
  const pct = score.total ? `${score.score}%` : '—';
  const pctSize = Math.max(8, Math.round(radius * 0.42));
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(pctSize);
  doc.text(pct, cx - radius, cy - pctSize / 2, {
    width: radius * 2,
    align: 'center',
    lineBreak: false,
    height: pctSize + 4
  });
}

function legendBlock(spec) {
  return spec.headSize + 3 + spec.factSize;
}

function pieBlock(spec) {
  return Math.max(spec.pieR * 2, legendBlock(spec));
}

function gridShape(count) {
  if (count <= 1) return { rows: count ? 1 : 0, perRow: 1 };
  return { rows: 2, perRow: Math.ceil(count / 2) };
}

function cellMetrics(doc, section, spec, colW) {
  const paint = tone(section.rating);
  const title = up(section.title) || 'APARTADO';
  const titleH = textHeight(doc, title, 'Helvetica-Bold', spec.sectionSize, colW - 6);
  const rateH = spec.noteSize + 1;
  return { paint, title, titleH, rateH, height: 4 + titleH + 1 + rateH + 3 };
}

function drawCell(doc, metrics, x, y, colW, spec) {
  doc.roundedRect(x, y, colW, metrics.rowH - 2, 3).fill(metrics.paint.soft);
  write(doc, metrics.title, x + 3, y + 2, 'Helvetica-Bold', spec.sectionSize, colW - 6, { align: 'center' });
  write(doc, metrics.paint.label, x + 3, y + 3 + metrics.titleH, 'Helvetica-Bold', spec.noteSize, colW - 6, {
    align: 'center',
    color: metrics.paint.color
  });
}

function pointsHeight(doc, sections, spec, width) {
  const shape = gridShape(sections.length);
  if (!shape.rows) return 0;
  const gap = spec.cellGap;
  const colW = shape.perRow <= 1 ? width : (width - gap * (shape.perRow - 1)) / shape.perRow;
  let height = 0;
  for (let row = 0; row < shape.rows; row += 1) {
    const slice = sections.slice(row * shape.perRow, row * shape.perRow + shape.perRow);
    const rowH = Math.max(...slice.map((section) => cellMetrics(doc, section, spec, colW).height));
    height += rowH + gap;
  }
  return height;
}

function drawPoints(doc, sections, spec, left, width, y) {
  const shape = gridShape(sections.length);
  if (!shape.rows) return y;
  const gap = spec.cellGap;
  const colW = shape.perRow <= 1 ? width : (width - gap * (shape.perRow - 1)) / shape.perRow;
  for (let row = 0; row < shape.rows; row += 1) {
    const slice = sections.slice(row * shape.perRow, row * shape.perRow + shape.perRow);
    const metrics = slice.map((section) => cellMetrics(doc, section, spec, colW));
    const rowH = Math.max(...metrics.map((item) => item.height));
    metrics.forEach((item, index) => {
      item.rowH = rowH;
      drawCell(doc, item, left + index * (colW + gap), y, colW, spec);
    });
    y += rowH + gap;
  }
  return y;
}

function noteColumnWidth(width) {
  return (width - 10) / 2;
}

function noteMetrics(doc, section, spec, colW) {
  const title = up(section.title) || 'APARTADO';
  const note = fitLines(doc, up(section.note), 'Helvetica', spec.noteSize, colW - 8, 3);
  const titleH = textHeight(doc, title, 'Helvetica-Bold', spec.sectionSize, colW - 8);
  const noteH = textHeight(doc, note, 'Helvetica', spec.noteSize, colW - 8);
  return { paint: tone(section.rating), title, note, titleH, noteH, height: titleH + 1 + noteH + 4 };
}

function notesHeight(doc, sections, spec, width) {
  const noted = sections.filter((section) => clean(section.note));
  if (!noted.length) return 0;
  const colW = noteColumnWidth(width);
  let height = spec.gap + spec.headSize + 2;
  for (let i = 0; i < noted.length; i += 2) {
    const leftH = noteMetrics(doc, noted[i], spec, colW).height;
    const rightH = noted[i + 1] ? noteMetrics(doc, noted[i + 1], spec, colW).height : 0;
    height += Math.max(leftH, rightH);
  }
  return height;
}

function drawNotes(doc, sections, spec, left, width, y) {
  const noted = sections.filter((section) => clean(section.note));
  if (!noted.length) return y;
  y += spec.gap;
  write(doc, 'NOTAS DEL TÉCNICO', left, y, 'Helvetica-Bold', spec.headSize, width);
  y += spec.headSize + 2;
  const colW = noteColumnWidth(width);
  for (let i = 0; i < noted.length; i += 2) {
    const pair = [noteMetrics(doc, noted[i], spec, colW)];
    if (noted[i + 1]) pair.push(noteMetrics(doc, noted[i + 1], spec, colW));
    const rowH = Math.max(...pair.map((item) => item.height));
    pair.forEach((item, index) => {
      const x = left + index * (colW + 10);
      doc.rect(x, y, 2.5, Math.max(8, item.titleH)).fill(item.paint.color);
      write(doc, item.title, x + 6, y, 'Helvetica-Bold', spec.sectionSize, colW - 8);
      write(doc, item.note, x + 6, y + item.titleH + 1, 'Helvetica', spec.noteSize, colW - 8);
    });
    y += rowH;
  }
  return y;
}

function measureBody(doc, model, spec, width) {
  let height = 0;
  if (model.when) height += spec.dateSize + spec.gap;
  height += textHeight(doc, model.title, 'Helvetica-Bold', spec.titleSize, width) + spec.gap;
  if (model.facts) height += textHeight(doc, model.facts, 'Helvetica', spec.factSize, width) + spec.gap;
  height += pieBlock(spec) + spec.gap;
  if (model.summary) {
    const shown = fitLines(doc, model.summary, 'Helvetica', spec.summarySize, width, 5);
    height += textHeight(doc, shown, 'Helvetica', spec.summarySize, width) + spec.gap;
  }
  if (model.sections.length) {
    height += spec.headSize + 2;
    height += pointsHeight(doc, model.sections, spec, width);
    height += notesHeight(doc, model.sections, spec, width);
  }
  if (model.generalNote) {
    const note = fitLines(doc, model.generalNote, 'Helvetica', spec.noteSize, width, 3);
    height += spec.gap + spec.headSize + 2;
    height += textHeight(doc, note, 'Helvetica', spec.noteSize, width);
  }
  return height;
}

function chooseLayout(doc, model, budget, width) {
  let fallback = null;
  for (let step = 100; step >= 62; step -= 4) {
    const spec = specFor(step / 100);
    const height = measureBody(doc, model, spec, width);
    const chosen = { spec, height };
    fallback = chosen;
    if (height + 4 <= budget) return chosen;
  }
  return fallback;
}

function drawBody(doc, model, layout, left, width, startY) {
  const { spec } = layout;
  let y = startY;

  if (model.when) {
    write(doc, model.when, left, y, 'Helvetica', spec.dateSize, width, { align: 'right' });
    y += spec.dateSize + spec.gap;
  }

  const titleH = textHeight(doc, model.title, 'Helvetica-Bold', spec.titleSize, width);
  write(doc, model.title, left, y, 'Helvetica-Bold', spec.titleSize, width, { align: 'center' });
  y += titleH + spec.gap;

  if (model.facts) {
    const factsH = textHeight(doc, model.facts, 'Helvetica', spec.factSize, width);
    write(doc, model.facts, left, y, 'Helvetica', spec.factSize, width);
    y += factsH + spec.gap;
  }

  const pieTop = y;
  const pieInner = pieBlock(spec);
  drawPie(doc, left + spec.pieR + 2, pieTop + pieInner / 2, spec.pieR, model.score);
  const legendX = left + spec.pieR * 2 + 14;
  const legendW = width - (legendX - left);
  const legendTop = pieTop + Math.max(0, (pieInner - legendBlock(spec)) / 2);
  write(doc, up(model.score.label), legendX, legendTop, 'Helvetica-Bold', spec.headSize, legendW);
  const legend = [
    ['BIEN', model.score.bien, model.score.bienPct, GREEN],
    ['REGULAR', model.score.regular, model.score.regularPct, AMBER],
    ['MAL', model.score.mal, model.score.malPct, RED]
  ];
  const swatchY = legendTop + spec.headSize + 3;
  let swatchX = legendX;
  doc.font('Helvetica').fontSize(spec.factSize);
  legend.forEach((row) => {
    const label = `${row[0]} ${row[1]} · ${row[2]}%`;
    doc.rect(swatchX, swatchY, 6, 6).fill(row[3]);
    doc.fillColor(INK).text(label, swatchX + 8, swatchY - 1, { lineBreak: false, height: spec.factSize + 3 });
    swatchX += 8 + doc.widthOfString(label) + 12;
  });
  y += pieInner + spec.gap;

  if (model.summary) {
    const shown = fitLines(doc, model.summary, 'Helvetica', spec.summarySize, width, 5);
    const summaryH = textHeight(doc, shown, 'Helvetica', spec.summarySize, width);
    write(doc, shown, left, y, 'Helvetica', spec.summarySize, width);
    y += summaryH + spec.gap;
  }

  if (model.sections.length) {
    write(doc, 'LO QUE SE REVISÓ', left, y, 'Helvetica-Bold', spec.headSize, width);
    y += spec.headSize + 2;
    y = drawPoints(doc, model.sections, spec, left, width, y);
    y = drawNotes(doc, model.sections, spec, left, width, y);
  }

  if (model.generalNote) {
    const note = fitLines(doc, model.generalNote, 'Helvetica', spec.noteSize, width, 3);
    y += spec.gap;
    write(doc, 'ANOTACIONES', left, y, 'Helvetica-Bold', spec.headSize, width);
    y += spec.headSize + 2;
    write(doc, note, left, y, 'Helvetica', spec.noteSize, width);
  }
}

export function buildDiagnosisPdf({
  companyName,
  plate,
  mileage,
  publishedAt,
  technicianName,
  report,
  sections,
  generalNote
}) {
  const paired = pairReportSections(report?.sections, sections).map((section) => ({
    title: section.title,
    rating: section.rating,
    note: clean(section.note)
  }));
  const scoredFrom = (sections || []).some((section) => section?.rating) ? sections : paired;
  const score = conditionScore(scoredFrom);
  const km = Number.isFinite(Number(mileage)) ? `${Number(mileage).toLocaleString('es-CO')} KM` : '';
  const facts = [
    clean(plate) ? `PLACA ${up(plate)}` : '',
    clean(report?.vehicleLine) ? `VEHÍCULO ${up(report.vehicleLine)}` : '',
    km ? `KILOMETRAJE ${km}` : '',
    clean(technicianName) ? `TÉCNICO ${up(technicianName)}` : ''
  ].filter(Boolean).join('   ·   ');

  const model = {
    when: dateLabel(publishedAt),
    title: up(report?.headline) || 'INFORME DE DIAGNÓSTICO',
    facts,
    summary: up(withFine(storedSummary(report?.summary) || actionSummary(paired, generalNote), paired)),
    generalNote: up(generalNote),
    sections: paired.filter((section) => clean(section.rating)),
    score
  };

  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc = new PDFDocument({
      size: 'LETTER',
      margin: 0,
      autoFirstPage: true,
      compress: true
    });
    doc.addPage = () => doc;
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = PAGE_W - MARGIN * 2;
    const startY = drawLetterhead(doc, companyName);
    const budget = BOTTOM - startY;
    const savedHeight = doc.page.height;
    doc.page.height = 20000;
    doc.y = 20;
    const layout = chooseLayout(doc, model, budget, width);
    doc.page.height = savedHeight;
    doc.y = startY;
    drawBody(doc, model, layout, MARGIN, width, startY);
    doc.end();
  });
}
