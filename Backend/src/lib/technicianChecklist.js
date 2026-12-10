export const TECHNICIAN_CHECKLIST = [
  { id: 'scanner', title: 'Scanner' },
  { id: 'fluidos', title: 'Fluidos' },
  { id: 'frenos', title: 'Frenos' },
  { id: 'suspension', title: 'Suspensión' },
  { id: 'llantas', title: 'Llantas' },
  { id: 'luces', title: 'Luces' },
  { id: 'bateria', title: 'Batería' },
  { id: 'fuga', title: 'Fuga' },
  { id: 'escape', title: 'Escape' },
  { id: 'correas', title: 'Correas' },
  { id: 'embrague', title: 'Embrague' },
  { id: 'sincronizacion', title: 'Sincronización' },
  { id: 'limpiabrisas', title: 'Limpiabrisas' },
  { id: 'filtro_aire_acondicionado', title: 'Filtro aire acondicionado' }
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
