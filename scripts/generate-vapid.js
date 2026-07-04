// Genera un par de llaves VAPID para notificaciones push (una sola vez).
// Uso: node scripts/generate-vapid.js
// Copia el resultado a las variables de entorno VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY.
const webpush = require('web-push');
const keys = webpush.generateVAPIDKeys();
console.log('Agrega estas variables de entorno en Render (o tu .env):\n');
console.log('VAPID_PUBLIC_KEY=' + keys.publicKey);
console.log('VAPID_PRIVATE_KEY=' + keys.privateKey);
