import PDFDocument from 'pdfkit';

function line(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

export function buildDiagnosisPdf({ companyName, plate, mileage, publishedAt, report }) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.fontSize(18).fillColor('#111').text(line(report?.headline) || 'Hoja de diagnóstico');
    doc.moveDown(0.4);
    doc.fontSize(11).fillColor('#333');
    if (companyName) doc.text(line(companyName));
    const km = Number.isFinite(Number(mileage)) ? `${Number(mileage)} km` : 'Sin kilometraje';
    doc.text(`Placa ${line(plate)} · ${km}`);
    if (publishedAt) {
      const date = new Date(publishedAt);
      if (!Number.isNaN(date.getTime())) {
        doc.text(`Publicado ${date.toLocaleDateString('es-CO')}`);
      }
    }
    if (report?.vehicleLine) doc.text(line(report.vehicleLine));
    doc.moveDown();

    for (const section of report?.sections || []) {
      doc.fontSize(13).fillColor('#111').text(`${line(section.title) || 'Apartado'} · ${line(section.rating)}`);
      doc.fontSize(11).fillColor('#222').text(line(section.text) || 'Sin nota.', { width: 500 });
      doc.moveDown(0.7);
    }

    doc.fontSize(13).fillColor('#111').text('Resumen');
    doc.fontSize(11).fillColor('#222').text(line(report?.summary) || 'Sin resumen.', { width: 500 });
    const recommendations = Array.isArray(report?.recommendations) ? report.recommendations.filter(Boolean) : [];
    if (recommendations.length) {
      doc.moveDown(0.7);
      doc.fontSize(13).fillColor('#111').text('Recomendaciones');
      recommendations.forEach((item) => {
        doc.fontSize(11).fillColor('#222').text(`• ${line(item)}`, { width: 500 });
      });
    }
    doc.end();
  });
}
