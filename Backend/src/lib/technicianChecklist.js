// Apartados provisionales. Se reemplazan cuando la empresa entregue la planilla definitiva.
export const TECHNICIAN_CHECKLIST = [
  { id: 'motor', title: 'Motor' },
  { id: 'frenos', title: 'Frenos' },
  { id: 'suspension', title: 'Suspensión' },
  { id: 'direccion', title: 'Dirección' },
  { id: 'electrico', title: 'Sistema eléctrico' },
  { id: 'llantas', title: 'Llantas' },
  { id: 'fugas', title: 'Fugas' }
];

const RATINGS = new Set(['bien', 'regular', 'mal']);

export function normalizeChecklist(input) {
  const incoming = new Map((Array.isArray(input) ? input : []).map((item) => [String(item?.id || ''), item]));
  return TECHNICIAN_CHECKLIST.map((section) => {
    const row = incoming.get(section.id) || {};
    const rating = RATINGS.has(row.rating) ? row.rating : '';
    return {
      id: section.id,
      title: section.title,
      rating,
      note: String(row.note || '').trim().slice(0, 500)
    };
  });
}

export function ratingLabel(rating) {
  if (rating === 'bien') return 'Bien';
  if (rating === 'regular') return 'Regular';
  if (rating === 'mal') return 'Mal';
  return 'Sin revisar';
}
