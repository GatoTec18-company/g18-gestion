// Programa (Google Apps Script) que la persona pega en script.google.com con su cuenta de Gmail.
// Cada 15 minutos busca correos de Amazon y los manda a la app. La app evita repetidos.
export function scriptGmail(url, clave) {
  return `// G18 Gestión: manda a la app los correos de compras de Amazon
const URL_APP = '${url}';
const CLAVE = '${clave}';

function revisarAmazon(dias) {
  // cuando lo ejecuta el activador, Google manda un objeto (no un número): se revisan los últimos 3 días
  const n = typeof dias === 'number' ? dias : 3;
  const hilos = GmailApp.search('from:amazon newer_than:' + n + 'd', 0, 50);
  const correos = [];
  hilos.forEach(function (h) {
    h.getMessages().forEach(function (m) {
      if (!/amazon/i.test(m.getFrom())) return;
      correos.push({ id: m.getId(), fecha: m.getDate().toISOString(), de: m.getFrom(),
        asunto: m.getSubject(), texto: m.getPlainBody().slice(0, 30000) });
    });
  });
  for (let i = 0; i === 0 || i < correos.length; i += 25) {   // aunque no haya correos, se avisa a la app que se revisó
    const r = UrlFetchApp.fetch(URL_APP, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ clave: CLAVE, correos: correos.slice(i, i + 25) }) });
    console.log(r.getResponseCode() + ' ' + r.getContentText());
  }
}

// Ejecuta esta función UNA vez: trae los correos del último mes y deja programada la revisión cada 15 minutos.
function instalar() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('revisarAmazon').timeBased().everyMinutes(15).create();
  revisarAmazon(30);
}
`;
}
