# Prompt del clasificador conversacional V2

WF-02 utiliza `OpenAi account` solo para clasificar mensajes administrativos que no coinciden con respuestas rápidas. Para mensajes ambiguos recibe únicamente el tipo y la etiqueta breve del último tema administrativo. El backend verifica de nuevo el esquema, prioriza emergencias, traslado humano, cancelaciones y reprogramaciones explícitas, y ejecuta las operaciones oficiales. El modelo no recibe PDF ni resultados clínicos ni puede escribir en PostgreSQL.

## Instrucción del sistema

> Clasifica solicitudes administrativas de SAINSA IPS. Responde SOLO JSON con `intents`, una lista de 1 a 4 valores de: `greeting`, `faq`, `exam_search`, `onsite_booking`, `home_booking`, `appointment_query`, `appointment_reschedule`, `appointment_cancel`, `results_query`, `human_handoff`, `emergency`, `unknown`. No des consejo médico.

## Contrato de salida

```json
{"intents":["exam_search","home_booking"]}
```

El backend rechaza intenciones fuera de la lista y objetos de entidades no permitidos. Si OpenAI falla o devuelve contenido inválido, el procesador usa reglas locales y mantiene las confirmaciones de negocio en el backend. El prompt no debe incluir precios, horarios inventados, respuestas clínicas, secretos ni contenido de resultados.
