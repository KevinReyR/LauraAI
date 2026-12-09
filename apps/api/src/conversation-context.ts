type Message = { body: string; direction: string };

export type ConversationContext = {
  intent: 'reschedule' | 'book' | 'cancel' | null;
  targetDateText: string | null;
  targetDate: string | null;
};

const normalize = (value: string) => value.toLocaleLowerCase('es-CO').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const weekdays = ['domingo','lunes','martes','miercoles','jueves','viernes','sabado'];

export function serviceMention(messagesNewestFirst: Array<{body:string;direction:string}>, services: Array<{id:string;name:string}>): string | null {
  for (const message of messagesNewestFirst) {
    const body = normalize(message.body);
    if (message.direction === 'outbound' && /tu cita quedo (confirmada|reprogramada|cancelada)/.test(body)) break;
    if (message.direction !== 'inbound') continue;
    const matches = services.filter(service => {
      const name = normalize(service.name).replace(/\b(demo|piloto)\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
      return name.length >= 5 && body.includes(name);
    });
    if (matches.length === 1) return matches[0]!.id;
    if (matches.length > 1) return null;
  }
  return null;
}

function dateFromPhrase(phrase: string, now: Date): string | null {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const start = new Date(`${today}T12:00:00Z`);
  const normalized = normalize(phrase);
  let days: number | null = null;
  if (normalized === 'manana') days = 1;
  else if (normalized === 'pasado manana') days = 2;
  else {
    const weekday = weekdays.findIndex(day => normalized.endsWith(day));
    if (weekday >= 0) days = (weekday - start.getUTCDay() + 7) % 7 || 7;
  }
  if (days === null) return null;
  start.setUTCDate(start.getUTCDate() + days);
  return start.toISOString().slice(0, 10);
}

// Pass only the intent and a date phrase to the language model, never prior
// addresses, patient details or complete conversation messages.
export function conversationContext(messagesNewestFirst: Message[], now = new Date()): ConversationContext {
  let intent: ConversationContext['intent'] = null;
  let targetDateText: string | null = null;
  for (const message of messagesNewestFirst) {
    const body = normalize(message.body.trim());
    if (message.direction === 'outbound' && /tu cita quedo (confirmada|reprogramada|cancelada)/.test(body)) break;
    if (message.direction !== 'inbound') continue;
    const move = /\b(mover|mueve|reprogramar|reprogramo|cambiar|cambio|pasar|trasladar)\b.{0,45}\bcita\b|\bcita\b.{0,45}\b(mover|mueve|reprogramar|reprogramo|cambiar|cambio|pasar|trasladar)\b|\b(moverla|cambiarla|reprogramarla)\b/.test(body);
    const book = /\b(agendar|reservar|programar|sacar|solicitar)\b.{0,45}\bcita\b|\bcita\b.{0,45}\b(agendar|reservar|programar|sacar|solicitar)\b/.test(body);
    const cancel = /\b(cancelar|cancelo|anular|anulo)\b.{0,45}\bcita\b|\bcita\b.{0,45}\b(cancelar|cancelo|anular|anulo)\b/.test(body);
    if (!targetDateText) {
      const target = body.match(/\b(?:para|al)\s+(?:el\s+|la\s+)?((?:prox(?:imo|ima)?\s+)?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|manana|pasado manana|\d{1,2}\s+de\s+[a-z]+(?:\s+de\s+\d{4})?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?)/)
        ?? (body.length < 60 ? body.match(/^(?:el\s+)?((?:prox(?:imo|ima)?\s+)?(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)|manana|pasado manana)$/) : null);
      if (target) targetDateText = target[1]!.slice(0, 60);
    }
    if (move || book || cancel) {
      intent = move ? 'reschedule' : cancel ? 'cancel' : 'book';
      break;
    }
  }
  return { intent, targetDateText: intent === 'reschedule' ? targetDateText : null,
    targetDate: intent === 'reschedule' && targetDateText ? dateFromPhrase(targetDateText, now) : null };
}
