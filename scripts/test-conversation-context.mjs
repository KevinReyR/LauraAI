import assert from 'node:assert/strict';
import { conversationContext, serviceMention } from '../apps/api/src/conversation-context.ts';

const at = new Date('2026-12-09T20:00:00Z');
const exchange = [
  { direction: 'inbound', body: 'El mismo hemograma' },
  { direction: 'outbound', body: '¿Para qué nueva fecha deseas mover tu cita?' },
  { direction: 'inbound', body: 'Para el prox viernes' },
  { direction: 'inbound', body: 'Quisiera mover mi cita de mañana' },
  { direction: 'outbound', body: 'Tu cita quedó confirmada para mañana.' },
];
assert.deepEqual(conversationContext(exchange, at), {
  intent: 'reschedule', targetDateText: 'prox viernes', targetDate: '2026-12-11',
});
assert.deepEqual(conversationContext([
  { direction: 'outbound', body: 'Tu cita quedó reprogramada para el viernes.' },
  ...exchange,
], at), { intent: null, targetDateText: null, targetDate: null });
assert.equal(conversationContext([{ direction: 'inbound', body: 'Quiero cambiarla para mañana' }], at).intent, 'reschedule');
assert.equal(serviceMention([{direction:'inbound',body:'El mismo hemograma'}], [
  {id:'hemograma',name:'DEMO: Hemograma piloto'},
  {id:'perfil',name:'DEMO: Perfil especializado piloto'},
]), 'hemograma');
assert.equal(serviceMention([
  {direction:'inbound',body:'Quiero una cita'},
  {direction:'outbound',body:'Tu cita quedó confirmada para mañana.'},
  {direction:'inbound',body:'Hemograma'},
], [{id:'hemograma',name:'DEMO: Hemograma piloto'}]), null);
console.log('Conversation context passed.');
