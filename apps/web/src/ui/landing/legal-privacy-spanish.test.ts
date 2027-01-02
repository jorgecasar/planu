import { describe, expect, it } from "vitest";
import xliff from "../../../xliff/es.xlf?raw";

// Wording approved by Jorge (HU-1353). Two sentences of the approval are left
// out because the code does not do what they say; see the card.
const APPROVED = [
	"Puedes elegir un nombre de usuario para que te inviten sin saber tu correo. Quien lo conozca puede invitarte con él. Si lo cambias o borras tu cuenta, queda bloqueado 90 días para que nadie se haga pasar por ti; después puede cogerlo otra persona.",
	"Quien creó un plan puede generar un enlace para compartirlo. Cualquiera que tenga el enlace, aunque no tenga cuenta, ve el título, las fechas y el nombre de quien lo creó, tal como estaban al generarlo. No ve el lugar, la descripción ni la imagen. Con una cuenta verificada puede entrar en el plan como lector; desde entonces lo ve entero y los demás miembros ven su nombre. El enlace caduca a los 30 días. Puedes anularlo o generar otro cuando quieras; quien ya entró conserva el acceso hasta que lo quites del plan. Guardamos sólo una huella del enlace y contamos cuántos se crean y se usan para frenar abusos. Si abres un enlace sin haber entrado, tu navegador lo recuerda como mucho una hora.",
	"Si pegas la dirección de una página, nuestro servidor la descarga para leerla, así que esa web recibe la visita desde nuestro servidor y no desde tu dispositivo. Contamos cuántas páginas lee cada cuenta para frenar abusos. En los planes marcados como públicos con una página de información, las cuentas con IA en la nube pueden pedir enlaces sugeridos: se envía esa página a Vertex AI y el resultado, sin datos personales, lo comparten los planes con la misma página.",
	"Si tu navegador tiene un asistente compatible con WebMCP, mientras tienes la sesión abierta puede buscar y leer tus planes y crear planes nuevos cuando se lo pides. Lo que haga ese asistente con lo que lee depende de quien te lo ofrece. Los planes que crea son privados.",
	"Al abrir la aplicación se carga Google reCAPTCHA. Es necesario para comprobar que las peticiones vienen de planu y no de un programa que quiere abusar del servicio, y por eso se carga sin preguntarte. Google recibe datos del navegador y tu dirección IP, y puede guardar sus propias cookies. Google Cloud registra las llamadas a nuestro servidor, con la dirección IP, y guarda esos registros 30 días.",
	"Para funcionar sin conexión, la aplicación guarda en tu navegador una copia de los planes que has abierto y de sus portadas. Se borra al cerrar sesión, al borrar la cuenta o cuando entra otra persona.",
	"La persona responsable puede ver el correo, el nombre y el último acceso de las cuentas con IA en la nube, y cuánto usa la IA cada cuenta sin su nombre.",
	"La aplicación guarda en tu navegador tu sesión, tu elección de privacidad y lo necesario para funcionar sin conexión. Google reCAPTCHA puede guardar sus cookies para frenar abusos. Sólo si aceptas, Firebase Analytics guarda además un identificador para reconocer visitas repetidas.",
];

const targets = Array.from(
	xliff.matchAll(/<target>([\s\S]*?)<\/target>/g),
	(match) => match[1],
);

describe("privacy policy in Spanish (HU-1353)", () => {
	it.each(APPROVED)("publishes the approved paragraph: %s", (paragraph) => {
		expect(targets).toContain(paragraph);
	});
});
