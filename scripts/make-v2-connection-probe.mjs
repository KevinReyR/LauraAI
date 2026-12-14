import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [kind, credentialId, third, fourth, fifth, sixth] = process.argv.slice(2);
const requiresRecipient = kind === 'whatsapp' || kind === 'whatsapp-buttons' ||
  kind === 'synthetic-live-greeting' || kind === 'synthetic-message';
const requiresMessage = kind === 'synthetic-message';
const recipient = requiresRecipient ? third : undefined;
const message = requiresMessage ? fourth : undefined;
const outputPath = requiresMessage ? fifth : requiresRecipient ? fourth : third;
const workflowId = requiresMessage ? sixth : requiresRecipient ? fifth : fourth;
if (!['openai', 'calendar-onsite', 'calendar-home', 'calendar-onsite-id', 'calendar-onsite-parity', 'calendar-onsite-exact', 'calendar-onsite-lookup', 'whatsapp', 'whatsapp-buttons', 'template-lookup', 'synthetic-greeting', 'synthetic-live-greeting', 'synthetic-message'].includes(kind) ||
    !/^[A-Za-z0-9_-]+$/.test(credentialId ?? '') || !outputPath ||
    !/^[A-Za-z0-9_-]+$/.test(workflowId ?? '')) {
  throw new Error('Usage: node make-v2-connection-probe.mjs KIND CREDENTIAL_ID [TEST_RECIPIENT] [TEST_MESSAGE] OUTPUT_PATH WORKFLOW_ID');
}
if (requiresRecipient && !/^\+?[0-9]{10,15}$/.test(recipient ?? '')) {
  throw new Error('Probe requires a test recipient');
}
if (requiresMessage && (typeof message !== 'string' || message.length < 1 || message.length > 500)) {
  throw new Error('Probe requires a test message of at most 500 characters');
}

const onsite = '73b6dd92334b25014358b8646d234f46865d5e1593ff7a3ef693650bd100c820@group.calendar.google.com';
const home = '8838229b1b3bef1ca1eee5ef3824839226e60df6fe07b19e2061be54fab7416c@group.calendar.google.com';
const calendarId = kind.startsWith('calendar-onsite') ? onsite : home;
const trigger = {
  id: randomUUID(), name: 'Manual Test', type: 'n8n-nodes-base.manualTrigger',
  typeVersion: 1, position: [0, 0], parameters: {}
};
const workflow = {
  id: workflowId, name: `SAINSA V2 isolated probe: ${kind}`, active: false,
  nodes: [trigger], connections: {}, settings: {}
};
function append(node, previous) {
  workflow.nodes.push(node);
  workflow.connections[previous] = {main: [[{node: node.name, type: 'main', index: 0}]]};
}
if (kind === 'openai') {
  append({
    id: randomUUID(), name: 'Probe OpenAI', type: 'n8n-nodes-base.httpRequest',
    typeVersion: 4.2, position: [240, 0],
    parameters: {
      method: 'POST', url: 'https://api.openai.com/v1/chat/completions',
      authentication: 'predefinedCredentialType', nodeCredentialType: 'openAiApi',
      sendBody: true, specifyBody: 'json',
      jsonBody: JSON.stringify({
        model: 'gpt-4.1-mini', temperature: 0,
        messages: [{role: 'user', content: 'Responde únicamente: SAINSA V2 prueba OK'}]
      }), options: {}
    },
    credentials: {openAiApi: {id: credentialId, name: 'OpenAi account'}}
  }, trigger.name);
} else if (kind === 'calendar-onsite-lookup') {
  append({
    id: randomUUID(), name: 'Lookup Fictitious Event',
    type: 'n8n-nodes-base.googleCalendar', typeVersion: 1.3,
    position: [240, 0],
    parameters: {
      resource: 'event', operation: 'get',
      calendar: {mode: 'id', value: calendarId},
      eventId: 'sainsaa0f1a635eb9d463d8f3cef0690e6c3be'
    },
    credentials: {googleCalendarOAuth2Api: {
      id: credentialId, name: 'Google Calendar account'
    }}
  }, trigger.name);
} else if (kind.startsWith('calendar-')) {
  append({
    id: randomUUID(), name: 'Create Fictitious Event',
    type: 'n8n-nodes-base.googleCalendar', typeVersion: 1.3,
    position: [240, 0],
    parameters: {
      resource: 'event', operation: 'create',
      calendar: {mode: 'id', value: calendarId},
      start: ['calendar-onsite-parity', 'calendar-onsite-exact'].includes(kind) ? '2026-12-14T13:00:00.000Z' : '2027-01-15T09:00:00-05:00',
      end: ['calendar-onsite-parity', 'calendar-onsite-exact'].includes(kind) ? '2026-12-14T13:30:00.000Z' : '2027-01-15T09:15:00-05:00',
      additionalFields: {
        ...(['calendar-onsite-id', 'calendar-onsite-parity', 'calendar-onsite-exact'].includes(kind) ?
          {id: kind === 'calendar-onsite-exact' ? 'sainsaa0f1a635eb9d463d8f3cef0690e6c3be' : `sainsa${randomUUID().replaceAll('-', '')}`} : {}),
        summary: ['calendar-onsite-parity', 'calendar-onsite-exact'].includes(kind) ? 'Cita SAINSA IPS' : 'SAINSA V2 - PRUEBA FICTICIA TEMPORAL',
        description: ['calendar-onsite-parity', 'calendar-onsite-exact'].includes(kind) ? 'Referencia ficticia de prueba. Gestionar cambios en el portal SAINSA.' : 'Evento de validación técnica. Se elimina al terminar.',
        ...(['calendar-onsite-parity', 'calendar-onsite-exact'].includes(kind) ? {location: 'Sede SAINSA'} : {})
      }
    },
    credentials: {googleCalendarOAuth2Api: {
      id: credentialId, name: 'Google Calendar account'
    }}
  }, trigger.name);
  append({
    id: randomUUID(), name: 'Delete Fictitious Event',
    type: 'n8n-nodes-base.googleCalendar', typeVersion: 1.3,
    position: [480, 0],
    parameters: {
      resource: 'event', operation: 'delete',
      calendar: {mode: 'id', value: calendarId},
      eventId: '={{ $json.id }}'
    },
    credentials: {googleCalendarOAuth2Api: {
      id: credentialId, name: 'Google Calendar account'
    }}
  }, 'Create Fictitious Event');
} else if (kind === 'template-lookup') {
  append({id:randomUUID(),name:'Get WhatsApp Account',
    type:'n8n-nodes-base.httpRequest',typeVersion:4.2,position:[240,0],
    parameters:{method:'GET',
      url:'={{ "https://graph.facebook.com/v24.0/" + $env.SAINSA_WA_PHONE_ID + "?fields=whatsapp_business_account" }}',
      authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',options:{}},
    credentials:{whatsAppApi:{id:credentialId,name:'WhatsApp account'}}},trigger.name);
  append({id:randomUUID(),name:'Get Approved Reminder Template',
    type:'n8n-nodes-base.httpRequest',typeVersion:4.2,position:[480,0],
    parameters:{method:'GET',
      url:'={{ "https://graph.facebook.com/v24.0/" + $json.whatsapp_business_account.id + "/message_templates?name=sainsa_recordatorio_cita_v2" }}',
      authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',options:{}},
    credentials:{whatsAppApi:{id:credentialId,name:'WhatsApp account'}}},'Get WhatsApp Account');
} else if (kind === 'whatsapp-buttons') {
  append({
    id:randomUUID(),name:'Send Isolated Hour Buttons',
    type:'n8n-nodes-base.httpRequest',typeVersion:4.2,position:[240,0],
    parameters:{method:'POST',
      url:'={{ "https://graph.facebook.com/v24.0/" + $env.SAINSA_WA_PHONE_ID + "/messages" }}',
      authentication:'predefinedCredentialType',nodeCredentialType:'whatsAppApi',
      sendBody:true,specifyBody:'json',jsonBody:JSON.stringify({
        messaging_product:'whatsapp',to:recipient.replace(/\D/g,''),type:'interactive',
        interactive:{type:'button',body:{text:'SAINSA IPS: selecciona un horario. Esta selección no crea una cita.'},
          action:{buttons:['8:00 a. m.','8:30 a. m.','9:00 a. m.'].map((title,index)=>({
            type:'reply',reply:{id:`isolated-hour-${index+1}`,title}}))}}
      }),options:{}},
    credentials:{whatsAppApi:{id:credentialId,name:'WhatsApp account'}}
  },trigger.name);
} else if (kind === 'synthetic-greeting' || kind === 'synthetic-live-greeting' || kind === 'synthetic-message') {
  append({
    id: randomUUID(), name: 'Register Fictitious Greeting',
    type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2,
    position: [240, 0],
    parameters: {
      method: 'POST',
      url: '={{ $env.SAINSA_API_BASE + "/api/integration/v2/inbound" }}',
      sendHeaders: true,
      headerParameters: {parameters: [{name: 'X-Workflow-Secret',
        value: '={{ $env.SAINSA_WORKFLOW_SECRET }}'}]},
      sendBody: true, specifyBody: 'json',
      jsonBody: JSON.stringify({events: [{eventType: 'message',
        externalId: randomUUID(), phone: recipient ?? '+573110000001',
        messageType: 'text', body: message ?? 'Hola'}]}),
      options: {}
    }
  }, trigger.name);
  append({
    id: randomUUID(), name: 'Run Real V2 Orchestrator',
    type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2,
    position: [480, 0],
    parameters: {source: 'database',
      workflowId: {__rl: true, value: '={{ $env.SAINSA_V2_WF02_ID }}', mode: 'id'},
      options: {waitForSubWorkflow: true}}
  }, 'Register Fictitious Greeting');
} else {
  append({
    id: randomUUID(), name: 'Send Fictitious WhatsApp Test',
    type: 'n8n-nodes-base.whatsApp', typeVersion: 1,
    position: [240, 0],
    parameters: {
      resource: 'message', operation: 'send',
      phoneNumberId: '1061105757076138',
      recipientPhoneNumber: recipient,
      messageType: 'text',
      textBody: 'SAINSA IPS: prueba técnica V2 con datos ficticios. No requiere respuesta.'
    },
    credentials: {whatsAppApi: {id: credentialId, name: 'WhatsApp account'}}
  }, trigger.name);
}
writeFileSync(outputPath, JSON.stringify(workflow), {mode: 0o600});
process.stdout.write(`Created inactive ${kind} probe.\n`);
