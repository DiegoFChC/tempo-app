/* ==========================================================================
   Tempo — instrucciones para que una IA escriba los registros

   El texto que devuelve la IA se lee con paste.js: si cambia ese formato,
   hay que cambiar también estas instrucciones.
   ========================================================================== */

import { Schedule as C } from "./schedule.js";

const MAX_NAMES = 40; // de cada lista, los más usados

function nameList(title, names) {
  return names.length ? `${title}: ${names.slice(0, MAX_NAMES).join("; ")}` : "";
}

// date: AAAA-MM-DD. general, specific y tags: nombres, los más usados primero.
function build({ date, general = [], specific = [], tags = [], recurring = [] }) {
  const [year, month, day] = date.split("-");
  const today = `${day}/${month}/${year}`;

  const known = [
    nameList("Temas generales", general),
    nameList("Temas específicos", specific),
    nameList("Etiquetas", tags),
  ].filter(Boolean);

  const tasks = recurring.map((item) =>
    `- ${item.name}: ${C.formatTime(item.start)}-${C.formatTime(item.end)} | ${item.generalTheme} | ${item.specificTheme} | ${item.description.replace(/\s+/g, " ")} | ${item.tags.map((tag) => `#${tag}`).join(" ")}`
  );

  return [
    "Convierte lo que hice en mi jornada en registros de tiempo con el formato exacto de abajo.",
    "Responde solo con los registros, dentro de un bloque de código, sin explicaciones.",
    "",
    "FORMATO",
    "Una línea con la fecha y luego una línea por registro:",
    "DD/MM/AAAA",
    "horas | tema general | tema específico | descripción | #etiqueta #etiqueta",
    "",
    "Marcas del día (solo si las menciono), debajo de la fecha y sin |:",
    "extra 5:00pm-6:00pm: motivo",
    "jornada 8:00am-12:00pm: motivo",
    "festivo: motivo",
    "",
    "REGLAS",
    `- Hoy es ${today}. Si no digo la fecha, usa esa. Si hay varios días, pon la fecha antes de los registros de cada uno.`,
    "- Horas: inicio-fin con AM/PM, por ejemplo 8:00am-9:30am. El fin siempre es posterior al inicio.",
    "- Escribe siempre los cuatro separadores |, aunque un dato quede vacío. No uses | dentro de los textos.",
    "- Las horas y el tema general son obligatorios.",
    "- La actividad principal del día va en una sola línea con su rango completo y un * después de las horas: 8:00am-5:00pm*. No la dividas ni le restes reuniones o almuerzo: la app lo hace sola.",
    "- Las reuniones y tareas con hora fija van en su propia línea, sin *, y no se cruzan entre sí.",
    "- Si trabajé en varias tareas largas el mismo día, usa una línea con * para cada una, con rangos que no se crucen.",
    "- Solo si hay una línea con * y digo a qué hora almorcé, agrega una línea: almuerzo 1pm. Si no almorcé: almuerzo no.",
    "- Descripción corta, en una sola línea, de máximo 500 caracteres. Los números de ticket (como ABC-123) van también como etiqueta.",
    "- Si digo que hice horas extra, agrega una línea extra con su rango y el motivo, además del registro de lo que hice en ese rato.",
    "- Si digo que ese día solo trabajé una parte, agrega una línea jornada con el rango y el porqué. Si no se trabajó (festivo, permiso), agrega festivo: y el motivo, sin registros para ese día.",
    "- No inventes actividades ni horas. Si falta una hora, pregúntame antes de responder.",
    ...(known.length ? ["", "NOMBRES QUE YA USO (escríbelos igual; crea otro solo si ninguno sirve)", ...known] : []),
    ...(tasks.length ? ["", "TAREAS QUE SE REPITEN (úsalas solo si las menciono)", ...tasks] : []),
    "",
    "EJEMPLO",
    today,
    "almuerzo 1pm",
    "9:30am-9:45am | Proyecto | Reuniones | Reunión diaria | #Daily",
    "8:00am-5:00pm* | Proyecto | Desarrollo | Ajustes del módulo de pagos | #ABC-123 #Backend",
    "",
    "LO QUE HICE",
    "",
  ].join("\n");
}

export const Prompt = { build };
