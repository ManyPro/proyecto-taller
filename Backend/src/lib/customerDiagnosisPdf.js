import PDFDocument from 'pdfkit';
import { conditionScore, pairReportSections } from './diagnosisScore.js';

const NAVY = '#0f2744';
const INK = '#0f172a';
const MUTED = '#475569';
const LINE = '#e2e8f0';
const GREEN = '#15803d';
const AMBER = '#d97706';
const RED = '#dc2626';

function clean(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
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
  return date.toLocaleDateString('es-CO', { day: '2-digit', month: 'long', year: 'numeric' });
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
  doc.text(score.total ? `${score.score}%` : '—', cx - 28, cy - 12, { width: 56, align: 'center', lineBreak: false });
  doc.fillColor(MUTED).font('Helvetica').fontSize(8);
  doc.text('estado', cx - 28, cy + 6, { width: 56, align: 'center', lineBreak: false });
}

function drawContinuation(doc, plate) {
  doc.save();
  doc.rect(0, 0, doc.page.width, 28).fill(NAVY);
  doc.fillColor('#ffffff').font('Helvetica').fontSize(9);
  doc.text(`${clean(plate) || 'Vehículo'} · Diagnóstico`, 40, 10, { lineBreak: false });
  doc.restore();
  doc.y = 44;
  doc.fillColor(INK);
}

function ensure(doc, height, plate) {
  if (doc.y + height <= doc.page.height - 46) return;
  doc.addPage();
  drawContinuation(doc, plate);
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
  const km = Number.isFinite(Number(mileage)) ? `${Number(mileage).toLocaleString('es-CO')} km` : 'Sin kilometraje';

  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true });
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const width = doc.page.width - 80;
    doc.rect(0, 0, doc.page.width, 86).fill(NAVY);
    doc.fillColor('#93c5fd').font('Helvetica').fontSize(10).text('INFORME PARA EL CLIENTE', 40, 20, { lineBreak: false });
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text('Diagnóstico del vehículo', 40, 36, { lineBreak: false });
    doc.fillColor('#cbd5e1').font('Helvetica').fontSize(10).text(clean(companyName) || 'Taller', 40, 64, { lineBreak: false });
    doc.y = 104;
    doc.fillColor(INK);

    doc.font('Helvetica').fontSize(10).fillColor(MUTED);
    const facts = [
      ['Placa', clean(plate) || '—'],
      ['Vehículo', clean(report?.vehicleLine) || '—'],
      ['Kilometraje', km],
      ['Fecha', dateLabel(publishedAt) || '—'],
      ['Técnico', clean(technicianName) || '—']
    ];
    facts.forEach((fact, index) => {
      const x = 40 + (index % 3) * (width / 3);
      const y = 104 + Math.floor(index / 3) * 36;
      doc.fillColor(MUTED).font('Helvetica').fontSize(8).text(fact[0].toUpperCase(), x, y, { width: width / 3 - 8, lineBreak: false });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(fact[1], x, y + 12, { width: width / 3 - 8, lineBreak: false });
    });

    const chartTop = 186;
    const cx = 112;
    const cy = chartTop + 58;
    drawPie(doc, cx, cy, 54, score);
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(14);
    doc.text(score.label, 190, chartTop + 8, { width: width - 160 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(10);
    doc.text(`${score.total} apartados marcados. El porcentaje sale de esas marcas, no de un cálculo aparte.`, 190, chartTop + 30, { width: width - 160 });

    const legend = [
      ['Bien', score.bien, score.bienPct, GREEN],
      ['Regular', score.regular, score.regularPct, AMBER],
      ['Mal', score.mal, score.malPct, RED]
    ];
    legend.forEach((row, index) => {
      const y = chartTop + 78 + index * 16;
      doc.rect(190, y, 10, 10).fill(row[3]);
      doc.fillColor(INK).font('Helvetica').fontSize(10);
      doc.text(`${row[0]}  ${row[1]}  ·  ${row[2]}%`, 206, y - 1, { lineBreak: false });
    });

    doc.y = chartTop + 140;
    doc.moveTo(40, doc.y).lineTo(40 + width, doc.y).strokeColor(LINE).stroke();
    doc.y += 14;
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(14).text(clean(report?.headline) || 'Informe de diagnóstico', 40, doc.y, { width });
    doc.moveDown(0.4);
    doc.fillColor('#1e293b').font('Helvetica').fontSize(11).text(clean(report?.summary) || 'Sin resumen.', 40, doc.y, { width, align: 'justify' });
    doc.moveDown(0.8);

    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(13).text('Lo que se revisó', 40, doc.y, { width });
    doc.moveDown(0.4);

    for (const section of paired) {
      const paint = tone(section.rating);
      const body = clean(section.text) || 'Sin comentario adicional.';
      const note = clean(section.note);
      doc.font('Helvetica').fontSize(10);
      const bodyHeight = doc.heightOfString(body, { width: width - 16 });
      const noteHeight = note ? doc.heightOfString(`Nota del técnico: “${note}”`, { width: width - 16 }) + 8 : 0;
      ensure(doc, 36 + bodyHeight + noteHeight, plate);
      const top = doc.y;
      doc.rect(40, top, 4, 22).fill(paint.color);
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(12).text(clean(section.title) || 'Apartado', 52, top, { width: width - 90 });
      const pill = paint.label;
      doc.font('Helvetica-Bold').fontSize(9);
      const pillWidth = doc.widthOfString(pill) + 14;
      doc.roundedRect(40 + width - pillWidth, top, pillWidth, 16, 8).fill(paint.soft);
      doc.fillColor(paint.color).text(pill, 40 + width - pillWidth, top + 3, { width: pillWidth, align: 'center', lineBreak: false });
      doc.y = top + 24;
      doc.fillColor('#1e293b').font('Helvetica').fontSize(10).text(body, 52, doc.y, { width: width - 16, align: 'justify' });
      if (note) {
        doc.moveDown(0.25);
        doc.fillColor(MUTED).font('Helvetica-Oblique').fontSize(10).text(`Nota del técnico: “${note}”`, 52, doc.y, { width: width - 16 });
      }
      doc.moveDown(0.55);
      doc.moveTo(52, doc.y).lineTo(40 + width, doc.y).strokeColor(LINE).stroke();
      doc.moveDown(0.45);
    }

    const note = clean(generalNote);
    if (note) {
      doc.font('Helvetica').fontSize(10);
      const noteHeight = doc.heightOfString(note, { width: width - 16 });
      ensure(doc, 36 + noteHeight, plate);
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(13).text('Anotaciones', 40, doc.y, { width });
      doc.moveDown(0.3);
      doc.fillColor('#1e293b').font('Helvetica').fontSize(10).text(note, 40, doc.y, { width, align: 'justify' });
      doc.moveDown(0.8);
    }

    const recommendations = (Array.isArray(report?.recommendations) ? report.recommendations : []).map(clean).filter(Boolean);
    if (recommendations.length) {
      ensure(doc, 40, plate);
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(13).text('Qué conviene hacer', 40, doc.y, { width });
      doc.moveDown(0.3);
      recommendations.forEach((item, index) => {
        doc.font('Helvetica').fontSize(10);
        const height = doc.heightOfString(`${index + 1}. ${item}`, { width: width - 8 });
        ensure(doc, height + 8, plate);
        doc.fillColor('#1e293b').text(`${index + 1}. ${item}`, 40, doc.y, { width, align: 'justify' });
        doc.moveDown(0.25);
      });
    }

    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(i);
      doc.font('Helvetica').fontSize(8).fillColor('#94a3b8');
      doc.text(
        `Este documento recoge las marcas y las notas del técnico. ${clean(plate)} · ${i + 1} de ${range.count}`,
        40,
        doc.page.height - 30,
        { width, align: 'center', lineBreak: false }
      );
    }
    doc.end();
  });
}
