// Genera un par de llaves VAPID nuevo. Se corre UNA sola vez (no en cada
// deploy): copia el resultado a tu .env local y/o a los Secrets de Render.
const webpush = require('web-push');
const keys = webpush.generateVAPIDKeys();
console.log('Agrega esto a tu .env (o a Secrets de Render/Replit):\n');
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log(`VAPID_SUBJECT=mailto:tu-correo@filtrastic.com`);
