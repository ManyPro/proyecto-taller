import { logger } from './logger.js';
import { createOpenAIClient, openaiConfigStatus, DiagnosisProviderError } from './diagnosis/openaiClient.js';
import { ratingLabel } from './technicianChecklist.js';

const REPORT_FORMAT = {
  type: 'json_schema',
  name: 'reporte_diagnostico_tecnico',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['headline', 'vehicleLine', 'sections', 'summary', 'recommendations'],
    properties: {
      headline: { type: 'string' },
      vehicleLine: { type: 'string' },
      sections: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['title', 'rating', 'text'],
          properties: {
            title: { type: 'string' },
            rating: { type: 'string' },
            text: { type: 'string' }
          }
        }
      },
      summary: { type: 'string' },
      recommendations: { type: 'array', items: { type: 'string' } }
    }
  }
};

const INSTRUCTIONS = `Eres el redactor del informe que va a leer el dueño del vehículo.
Escribe en español, claro y concreto, con el mismo orden en todos los informes.
Usa únicamente los datos del JSON. No inventes fallas, medidas, repuestos, causas ni trabajos que no estén escritos.
No calcules porcentajes.
Cada apartado conserva la calificación tal como llega.
Si el apartado tiene nota, la primera frase debe incluir esa nota casi textual, entre comillas, y las siguientes una o dos frases dicen qué implica para el uso del vehículo. No omitas ni suavices la nota.
Si el apartado no tiene nota, escribe una sola frase con la calificación y nada más.
El resumen es un solo párrafo de máximo 60 palabras. Si basta con menos, usa menos. Es el estado general y lo más importante que hay que hacer, explicando por qué con las notas del técnico. No enumeres los apartados como la planilla (no escribas "Mal: frenos, batería"). No des precios. No inventes fallas, repuestos ni causas que no estén en las notas o en la calificación. Prioriza lo marcado Mal y las notas que indican un trabajo o un riesgo. Cierra con una frase que nombre, uno por uno, los apartados que quedaron en Bien. No los omitas. Si todo está Bien, dilo y nómbralos. Tiene que leerse coherente.
Las recomendaciones son acciones concretas sacadas solo de lo marcado Regular o Mal y de sus notas. Si no hay nada en Regular o Mal, deja la lista vacía.
No uses markdown.`;

function limitWords(text, max) {
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim();
  const list = cleanText.split(' ').filter(Boolean);
  if (list.length <= max) return cleanText;
  let cut = list.slice(0, max).join(' ');
  const stop = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'));
  if (stop > 80) return cut.slice(0, stop + 1);
  return `${cut.replace(/[,:;\s]+$/, '')}.`;
}

function extractOutputText(response) {
  if (!response) return '';
  if (typeof response.output_text === 'string' && response.output_text.trim()) return response.output_text;
  const texts = [];
  for (const item of response.output || []) {
    for (const part of item?.content || []) {
      if (part?.type === 'output_text' && part.text) texts.push(part.text);
    }
  }
  return texts.join('\n');
}

export async function generateTechnicianReport(payload) {
  const status = openaiConfigStatus();
  if (!status.configured) {
    throw new DiagnosisProviderError('missing_key', 'Falta OPENAI_API_KEY en el backend.', 503);
  }
  const client = await createOpenAIClient();
  if (!client?.responses?.create) {
    throw new DiagnosisProviderError('sdk', 'El SDK de OpenAI no expone Responses API.', 500);
  }

  const supplied = {
    placa: payload.plate,
    kilometraje: payload.mileage,
    vehiculo: payload.vehicle,
    cliente: payload.customerName || '',
    apartados: (payload.sections || []).map((section) => ({
      titulo: section.title,
      calificacion: ratingLabel(section.rating),
      nota: section.note || ''
    })),
    notaGeneral: payload.generalNote || ''
  };

  const response = await client.responses.create({
    model: status.model,
    instructions: INSTRUCTIONS,
    input: JSON.stringify(supplied),
    store: false,
    temperature: 0.2,
    text: { format: REPORT_FORMAT }
  });

  const text = extractOutputText(response);
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DiagnosisProviderError('format', 'No se pudo interpretar el reporte.', 502);
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sections)) {
    throw new DiagnosisProviderError('format', 'El reporte no trae el formato esperado.', 502);
  }

  logger.info('technician.report.ok', { model: response.model || status.model, plate: payload.plate });
  return {
    headline: String(parsed.headline || 'Informe de diagnóstico').slice(0, 160),
    vehicleLine: String(parsed.vehicleLine || '').slice(0, 240),
    sections: parsed.sections.map((section) => ({
      title: String(section.title || '').slice(0, 80),
      rating: String(section.rating || '').slice(0, 20),
      text: String(section.text || '').slice(0, 1400)
    })),
    summary: limitWords(parsed.summary, 60),
    recommendations: (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 8),
    generatedAt: new Date()
  };
}
