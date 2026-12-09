import PDFDocument from 'pdfkit';
import { conditionScore, pairReportSections } from './diagnosisScore.js';

const INK = '#000000';
const GOLD = '#CC9917';
const GREEN = '#15803d';
const AMBER = '#d97706';
const RED = '#dc2626';
const HAIRLINE = '#e2e8f0';

const cm = (value) => (value * 72) / 2.54;
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = cm(2.2);
const BOTTOM = PAGE_H - cm(1.15);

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
    dateSize: 10 * scale,
    titleSize: 12 * scale,
    factSize: 9 * scale,
    summarySize: 9 * scale,
    headSize: 10 * scale,
    sectionSize: 9 * scale,
    noteSize: 8 * scale,
    pieR: Math.max(20, Math.round(32 * scale)),
    gap: Math.max(3, 6 * scale)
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
  const sentences = [];
  const malNotes = mal.filter((item) => item.note);
  const watchNotes = watch.filter((item) => item.note);
  if (!mal.length && !watch.length) {
    const note = clean(generalNote);
    return limitWords(note ? `El estado general es bueno. ${note}` : 'El estado general es bueno. No hay trabajos urgentes.', 60);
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
  return limitWords(sentences.join(' '), 60);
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
  let y = cm(2);

  doc.fillColor(INK);
  if (casa) {
    doc.font('Helvetica-Bold').fontSize(21).text(up('CASA RENAULT H&H'), left, y, {
      lineBreak: false,
      height: 28
    });
    y += 26;
    doc.font('Helvetica').fontSize(11);
    const lines = [
      'NIT 900445241-3',
      'Calle 69A No. 87-39 · Bogotá, D. C.',
      'Tel. 301 205 9320 · casarenault32@gmail.com'
    ];
    for (const line of lines) {
      doc.text(up(line), left, y, { lineBreak: false, height: 16 });
      y += 14;
    }
    y = y - 14 + 11 + cm(0.6);
  } else {
    const title = up(companyName) || 'TALLER';
    doc.font('Helvetica-Bold').fontSize(21).text(title, left, y, {
      width: right - left,
      height: 52
    });
    y += 28 + cm(0.4);
  }

  doc.save();
  doc.moveTo(left, y).lineTo(right, y).lineWidth(2).strokeColor(GOLD).stroke();
  doc.restore();
  return y + 12;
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

function columnWidth(width, columns) {
  return columns === 1 ? width : (width - 14) / 2;
}

function legendBlock(spec) {
  return spec.headSize + 12 + 3 * (spec.factSize + 6);
}

function pieBlock(spec) {
  return Math.max(spec.pieR * 2, legendBlock(spec));
}

function sectionMetrics(doc, section, spec, colW) {
  const paint = tone(section.rating);
  const pill = paint.label;
  doc.font('Helvetica-Bold').fontSize(Math.max(6, spec.sectionSize - 1));
  const pillW = doc.widthOfString(pill) + 12;
  const titleW = Math.max(36, colW - 16 - pillW);
  const title = up(section.title) || 'APARTADO';
  const titleH = textHeight(doc, title, 'Helvetica-Bold', spec.sectionSize, titleW);
  const titleBlock = Math.max(spec.sectionSize + 2, titleH);
  const note = up(section.note);
  const noteH = note ? textHeight(doc, note, 'Helvetica', spec.noteSize, colW - 14) : 0;
  const height = titleBlock + (note ? 2 + noteH : 0) + 6;
  return { paint, pill, pillW, title, titleW, titleH, titleBlock, note, noteH, height };
}

function drawSection(doc, metrics, x, y, colW) {
  doc.rect(x, y, 3, Math.max(10, metrics.titleH)).fill(metrics.paint.color);
  write(doc, metrics.title, x + 8, y - 1, 'Helvetica-Bold', metrics.sectionSize, metrics.titleW);
  const pillH = Math.max(11, metrics.sectionSize + 2);
  doc.roundedRect(x + colW - metrics.pillW, y, metrics.pillW, pillH, 4).fill(metrics.paint.soft);
  doc.fillColor(metrics.paint.color).font('Helvetica-Bold').fontSize(Math.max(6, metrics.sectionSize - 1));
  doc.text(metrics.pill, x + colW - metrics.pillW, y + 2, {
    width: metrics.pillW,
    align: 'center',
    lineBreak: false,
    height: pillH
  });
  if (metrics.note) {
    write(doc, metrics.note, x + 8, y + metrics.titleBlock + 2, 'Helvetica', metrics.noteSize, colW - 14);
  }
  const lineY = y + metrics.rowH - 3;
  doc.save();
  doc.moveTo(x + 8, lineY).lineTo(x + colW, lineY).lineWidth(0.4).strokeColor(HAIRLINE).stroke();
  doc.restore();
}

function measureBody(doc, model, spec, columns, width) {
  let height = 0;
  if (model.when) height += spec.dateSize + spec.gap;
  height += textHeight(doc, model.title, 'Helvetica-Bold', spec.titleSize, width) + spec.gap;
  if (model.facts) height += textHeight(doc, model.facts, 'Helvetica', spec.factSize, width) + spec.gap;
  height += pieBlock(spec) + spec.gap;
  if (model.summary) {
    const shown = fitLines(doc, model.summary, 'Helvetica', spec.summarySize, width, 6);
    height += textHeight(doc, shown, 'Helvetica', spec.summarySize, width) + spec.gap;
  }
  if (model.sections.length) {
    height += spec.headSize + spec.gap;
    const colW = columnWidth(width, columns);
    for (let i = 0; i < model.sections.length; i += columns) {
      let row = 0;
      for (let c = 0; c < columns && i + c < model.sections.length; c += 1) {
        row = Math.max(row, sectionMetrics(doc, model.sections[i + c], spec, colW).height);
      }
      height += row;
    }
  }
  if (model.generalNote) {
    height += spec.gap + spec.headSize + 3;
    height += textHeight(doc, model.generalNote, 'Helvetica', spec.noteSize, width);
  }
  return height;
}

function chooseLayout(doc, model, budget, width) {
  const attempts = [];
  for (const scale of [1, 0.96, 0.92]) attempts.push({ columns: 1, scale });
  for (let step = 100; step >= 58; step -= 4) attempts.push({ columns: 2, scale: step / 100 });
  let fallback = null;
  for (const attempt of attempts) {
    const spec = specFor(attempt.scale);
    const height = measureBody(doc, model, spec, attempt.columns, width);
    const chosen = { ...attempt, spec, height };
    fallback = chosen;
    if (height + 8 <= budget) return chosen;
  }
  return fallback;
}

function drawBody(doc, model, layout, left, width, startY) {
  const { spec, columns } = layout;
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
  const legendX = left + spec.pieR * 2 + 22;
  const legendW = width - (legendX - left);
  const legendTop = pieTop + Math.max(0, (pieInner - legendBlock(spec)) / 2);
  write(doc, up(model.score.label), legendX, legendTop, 'Helvetica-Bold', spec.headSize, legendW);
  const legend = [
    ['BIEN', model.score.bien, model.score.bienPct, GREEN],
    ['REGULAR', model.score.regular, model.score.regularPct, AMBER],
    ['MAL', model.score.mal, model.score.malPct, RED]
  ];
  legend.forEach((row, index) => {
    const rowY = legendTop + spec.headSize + 8 + index * (spec.factSize + 6);
    doc.rect(legendX, rowY, 8, 8).fill(row[3]);
    write(doc, `${row[0]}  ${row[1]}  ·  ${row[2]}%`, legendX + 12, rowY - 1, 'Helvetica', spec.factSize, legendW - 12);
  });
  y += pieInner + spec.gap;

  if (model.summary) {
    const shown = fitLines(doc, model.summary, 'Helvetica', spec.summarySize, width, 6);
    const summaryH = textHeight(doc, shown, 'Helvetica', spec.summarySize, width);
    write(doc, shown, left, y, 'Helvetica', spec.summarySize, width);
    y += summaryH + spec.gap;
  }

  if (model.sections.length) {
    write(doc, 'LO QUE SE REVISÓ', left, y, 'Helvetica-Bold', spec.headSize, width);
    y += spec.headSize + spec.gap;
    const colW = columnWidth(width, columns);
    for (let i = 0; i < model.sections.length; i += columns) {
      const slice = [];
      for (let c = 0; c < columns && i + c < model.sections.length; c += 1) {
        const metrics = sectionMetrics(doc, model.sections[i + c], spec, colW);
        metrics.sectionSize = spec.sectionSize;
        metrics.noteSize = spec.noteSize;
        slice.push(metrics);
      }
      const rowH = Math.max(...slice.map((item) => item.height));
      slice.forEach((metrics, index) => {
        metrics.rowH = rowH;
        drawSection(doc, metrics, left + index * (colW + 14), y, colW);
      });
      y += rowH;
    }
  }

  if (model.generalNote) {
    y += spec.gap;
    write(doc, 'ANOTACIONES', left, y, 'Helvetica-Bold', spec.headSize, width);
    y += spec.headSize + 3;
    write(doc, model.generalNote, left, y, 'Helvetica', spec.noteSize, width);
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
    summary: up(storedSummary(report?.summary) || actionSummary(paired, generalNote)),
    generalNote: up(generalNote),
    sections: paired.filter((section) => section.title || section.rating),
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
