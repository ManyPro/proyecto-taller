function bucket(rating) {
  const value = String(rating || '').trim().toLowerCase();
  if (value.startsWith('bien')) return 'bien';
  if (value.startsWith('reg')) return 'regular';
  if (value.startsWith('mal')) return 'mal';
  return '';
}

export function conditionScore(sections) {
  const counts = { bien: 0, regular: 0, mal: 0 };
  for (const section of sections || []) {
    const key = bucket(section?.rating);
    if (key) counts[key] += 1;
  }
  const total = counts.bien + counts.regular + counts.mal;
  const points = counts.bien * 100 + counts.regular * 55 + counts.mal * 20;
  const score = total ? Math.round(points / total) : 0;
  const pct = (count) => (total ? Math.round((count / total) * 100) : 0);
  let label = 'Sin revisión';
  if (counts.mal > 0) label = 'Requiere intervención';
  else if (counts.regular > 0) label = 'Con observaciones';
  else if (counts.bien > 0) label = 'En buen estado';
  return {
    ...counts,
    total,
    score,
    label,
    bienPct: pct(counts.bien),
    regularPct: pct(counts.regular),
    malPct: pct(counts.mal)
  };
}

function norm(value) {
  return String(value || '').trim().toLowerCase();
}

export function pairReportSections(reportSections, rawSections) {
  const raw = Array.isArray(rawSections) ? rawSections : [];
  const report = Array.isArray(reportSections) ? reportSections : [];
  const source = raw.length ? raw : report;
  const other = raw.length ? report : raw;
  return source.map((section, index) => {
    const match = other.find((row) => norm(row.title) === norm(section.title)) || other[index] || {};
    const fromTechnician = raw.length ? section : match;
    const fromReport = raw.length ? match : section;
    return {
      title: fromTechnician.title || fromReport.title || '',
      rating: fromTechnician.rating || fromReport.rating || '',
      text: fromReport.text || '',
      note: fromTechnician.note || fromReport.note || ''
    };
  });
}
