// Revisión general básica. Se reemplaza cuando la empresa entregue la planilla definitiva.
// Nada de esto exige más que mirar, quitar una rueda o sacar una bujía.
export const TECHNICIAN_CHECKLIST = [
  { id: 'aceite', title: 'Aceite' },
  { id: 'refrigerante', title: 'Refrigerante' },
  { id: 'frenos', title: 'Frenos' },
  { id: 'llantas', title: 'Llantas' },
  { id: 'luces', title: 'Luces' },
  { id: 'bateria', title: 'Batería' },
  { id: 'direccion', title: 'Dirección' },
  { id: 'suspension', title: 'Suspensión' },
  { id: 'fugas', title: 'Fugas' },
  { id: 'escape', title: 'Escape' },
  { id: 'correas', title: 'Correas' },
  { id: 'filtro_aire', title: 'Filtro de aire' },
  { id: 'bujias', title: 'Bujías' },
  { id: 'embrague', title: 'Embrague' },
  { id: 'limpiabrisas', title: 'Limpiabrisas' },
  { id: 'claxon', title: 'Claxon' }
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
