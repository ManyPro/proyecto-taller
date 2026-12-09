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
El resumen tiene como máximo 3 renglones y no pasa de 280 caracteres. Sé directo: primero los apartados en Mal, luego los Regular, y al final la nota general si existe. No expliques consecuencias, no repitas las notas de cada apartado y no menciones lo que está Bien.
Las recomendaciones son acciones concretas sacadas solo de lo marcado Regular o Mal y de sus notas. Si no hay nada en Regular o Mal, deja la lista vacía.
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
      text: String(section.text || '').slice(0, 1400)
    })),
    summary: String(parsed.summary || '').slice(0, 280),
    recommendations: (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 8),
    generatedAt: new Date()
  };
}
