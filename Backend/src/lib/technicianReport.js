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

const INSTRUCTIONS = `Eres el redactor de informes de un taller automotor.
Escribe en español, con el mismo orden y el mismo tono en todos los informes.
Usa únicamente los datos del JSON que recibes. No inventes fallas, medidas, repuestos, causas ni trabajos que no estén escritos.
Si un apartado no tiene nota, limita el texto a la calificación dada.
Si llega una nota general, incorpórala al resumen. No la conviertas en una falla nueva.
No cambies la calificación.
Las recomendaciones solo pueden repetir, en forma de acción, lo que quedó en Regular o Mal.
No uses markdown.`;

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
      text: String(section.text || '').slice(0, 800)
    })),
    summary: String(parsed.summary || '').slice(0, 800),
    recommendations: (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 8),
    generatedAt: new Date()
  };
}
