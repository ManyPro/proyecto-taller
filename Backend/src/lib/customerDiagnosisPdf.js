import PDFDocument from 'pdfkit';
import { conditionScore, pairReportSections } from './diagnosisScore.js';

const INK = '#000000';
const MUTED = '#334155';
const HAIRLINE = '#e2e8f0';
const GOLD = '#CC9917';
const GREEN = '#15803d';
const AMBER = '#d97706';
const RED = '#dc2626';

const cm = (value) => (value * 72) / 2.54;
const MARGIN = cm(2.2);

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function isCasaRenault(companyName) {
  return /casa\s*renault/i.test(clean(companyName));
}

function tone(rating) {
  const value = clean(rating).toLowerCase();
  if (value.startsWith('mal')) return { color: RED, soft: '#fee2e2', label: 'Mal' };
  if (value.startsWith('reg')) return { color: AMBER, soft: '#ffedd5', label: 'Regular' };
  if (value.startsWith('bien')) return { color: GREEN, soft: '#dcfce7', label: 'Bien' };
  return { color: MUTED, soft: '#f1f5f9', label: clean(rating) || 'Sin marca' };
}

function dateLabel(value) {
  const date = value ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' });
}

function textWidth(doc) {
  return doc.page.width - MARGIN * 2;
}

function drawLetterhead(doc, companyName, compact) {
  const left = MARGIN;
  const right = doc.page.width - MARGIN;
  const casa = isCasaRenault(companyName);
  let y = compact ? cm(1.4) : cm(2);

  doc.fillColor(INK);
  if (casa && !compact) {
    doc.font('Helvetica-Bold').fontSize(21).text('CASA RENAULT H&H', left, y, { lineBreak: false });
    y += 26;
    doc.font('Helvetica').fontSize(11);
    const lines = [
      'NIT 900445241-3',
      'Calle 69A No. 87-39 · Bogotá, D. C.',
      'Tel. 301 205 9320 · casarenault32@gmail.com'
    ];
    for (const line of lines) {
      doc.text(line, left, y, { lineBreak: false });
      y += 14;
    }
    y = y - 14 + 11 + cm(0.6);
  } else {
    const title = casa ? 'CASA RENAULT H&H' : (clean(companyName) || 'Taller');
    doc.font('Helvetica-Bold').fontSize(compact ? 12 : 21).text(title, left, y, { lineBreak: false });
    y += (compact ? 18 : 28) + cm(0.4);
  }

  doc.save();
  doc.moveTo(left, y).lineTo(right, y).lineWidth(2).strokeColor(GOLD).stroke();
  doc.restore();
  doc.y = y + 16;
  doc.fillColor(INK);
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
  doc.fillColor(INK).font('Helvetica-Bold').fontSize(16);
  doc.text(score.total ? `${score.score}%` : '—', cx - 28, cy - 8, { width: 56, align: 'center', lineBreak: false });
}

function ensure(doc, height, companyName) {
  if (doc.y + height <= doc.page.height - cm(1.8)) return;
  doc.addPage();
  drawLetterhead(doc, companyName, true);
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
  const paired = pairReportSections(report?.sections, sections);
  const scoredFrom = (sections || []).some((section) => section?.rating) ? sections : paired;
  const score = conditionScore(scoredFrom);
  const km = Number.isFinite(Number(mileage)) ? `${Number(mileage).toLocaleString('es-CO')} km` : '';

  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc = new PDFDocument({ size: 'LETTER', margin: MARGIN, bufferPages: true });
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    drawLetterhead(doc, companyName, false);
    const width = textWidth(doc);
    const left = MARGIN;

    const when = dateLabel(publishedAt);
    if (when) {
      doc.font('Helvetica').fontSize(11).fillColor(INK);
      doc.text(when, left, doc.y, { width, align: 'right' });
      doc.moveDown(0.6);
    }

    doc.font('Helvetica-Bold').fontSize(14).fillColor(INK);
    doc.text(clean(report?.headline) || 'Informe de diagnóstico', left, doc.y, { width, align: 'center' });
    doc.moveDown(0.8);

    const facts = [
      clean(plate) ? `Placa ${clean(plate)}` : '',
      clean(report?.vehicleLine) ? `Vehículo ${clean(report.vehicleLine)}` : '',
      km ? `Kilometraje ${km}` : '',
      clean(technicianName) ? `Técnico ${clean(technicianName)}` : ''
    ].filter(Boolean);
    doc.font('Helvetica').fontSize(11).fillColor(INK);
    facts.forEach((fact) => {
      doc.text(fact, left, doc.y, { width });
      doc.moveDown(0.15);
    });
    doc.moveDown(0.5);

    const chartTop = doc.y;
    drawPie(doc, left + 58, chartTop + 54, 50, score);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(INK);
    doc.text(score.label, left + 140, chartTop + 18, { width: width - 140 });
    const legend = [
      ['Bien', score.bien, score.bienPct, GREEN],
      ['Regular', score.regular, score.regularPct, AMBER],
      ['Mal', score.mal, score.malPct, RED]
    ];
    legend.forEach((row, index) => {
      const y = chartTop + 46 + index * 18;
      doc.rect(left + 140, y, 10, 10).fill(row[3]);
      doc.fillColor(INK).font('Helvetica').fontSize(11);
      doc.text(`${row[0]}  ${row[1]}  ·  ${row[2]}%`, left + 156, y - 2, { lineBreak: false });
    });
    doc.y = chartTop + 124;
    doc.fillColor(INK);

    const summary = clean(report?.summary);
    if (summary) {
      doc.font('Helvetica').fontSize(11).text(summary, left, doc.y, { width, align: 'justify' });
      doc.moveDown(0.8);
    }

    doc.font('Helvetica-Bold').fontSize(12).text('Lo que se revisó', left, doc.y, { width });
    doc.moveDown(0.4);

    for (const section of paired) {
      const paint = tone(section.rating);
      const note = clean(section.note);
      doc.font('Helvetica').fontSize(11);
      const noteHeight = note ? doc.heightOfString(note, { width: width - 16 }) + 6 : 0;
      ensure(doc, 26 + noteHeight, companyName);
      const top = doc.y;
      doc.rect(left, top, 4, 16).fill(paint.color);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(12);
      doc.text(clean(section.title) || 'Apartado', left + 12, top, { width: width - 90, lineBreak: false });
      const pill = paint.label;
      doc.font('Helvetica-Bold').fontSize(9);
      const pillWidth = doc.widthOfString(pill) + 14;
      doc.roundedRect(left + width - pillWidth, top, pillWidth, 16, 8).fill(paint.soft);
      doc.fillColor(paint.color).text(pill, left + width - pillWidth, top + 3, { width: pillWidth, align: 'center', lineBreak: false });
      doc.y = top + 20;
      if (note) {
        doc.fillColor(INK).font('Helvetica').fontSize(11).text(note, left + 12, doc.y, { width: width - 16 });
        doc.moveDown(0.3);
      }
      doc.moveTo(left + 12, doc.y).lineTo(left + width, doc.y).lineWidth(0.6).strokeColor(HAIRLINE).stroke();
      doc.moveDown(0.35);
    }

    const note = clean(generalNote);
    if (note) {
      doc.font('Helvetica').fontSize(11);
      const noteHeight = doc.heightOfString(note, { width });
      ensure(doc, 28 + noteHeight, companyName);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text('Anotaciones', left, doc.y, { width });
      doc.moveDown(0.3);
      doc.font('Helvetica').fontSize(11).text(note, left, doc.y, { width, align: 'justify' });
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(9).fillColor('#64748b');
      doc.text(
        `${i + 1} de ${range.count}`,
        left,
        doc.page.height - cm(1.3),
        { width, align: 'center', lineBreak: false }
      );
    }
    doc.end();
  });
}
