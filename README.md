# ActiUML

Aplicación web en español para crear y guardar diagramas de actividades UML en una cuenta privada. El frontend usa HTML, CSS, JavaScript nativo y SVG. Express sirve las pantallas y la API desde el mismo origen. MySQL guarda usuarios, sesiones y diagramas. IndexedDB conserva temporalmente los cambios pendientes del navegador. Las cuentas nuevas confirman su correo con un código de seis dígitos.

## Instalación local

Necesitas Node.js 22 o posterior, npm y MySQL 8.x.

1. Abre una terminal dentro de la carpeta `ActiUML` y ejecuta `npm ci`.
2. Con una cuenta administradora de MySQL, ejecuta `database/schema.sql`. En MySQL Workbench, abre el archivo y ejecútalo completo. Desde el cliente `mysql`, también puedes ejecutar `SOURCE database/schema.sql;`.
3. Crea una cuenta para la aplicación. Usa una contraseña propia y configura ese mismo valor en `DB_PASSWORD`.

   ```sql
   CREATE USER 'actiuml'@'127.0.0.1' IDENTIFIED BY 'REEMPLAZA_ESTA_CONTRASEÑA';
   GRANT SELECT, INSERT, UPDATE, DELETE ON actiuml.* TO 'actiuml'@'127.0.0.1';
   ```

4. Copia `.env.example` a `.env` (`Copy-Item .env.example .env` en PowerShell o `cp .env.example .env` en Bash). Completa los datos de MySQL. Genera un secreto con el siguiente comando y guarda el resultado en `SESSION_SECRET`.

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

5. Configura Gmail como se indica abajo. Ejecuta `npm start` y abre [http://localhost:3000](http://localhost:3000). Elige **Crea tu cuenta**. Si usas otro puerto en `.env`, abre ese puerto.

Para producción, sirve la app detrás de HTTPS, establece `NODE_ENV=production` y define `APP_ORIGIN` con el origen HTTPS. Si hay exactamente un proxy inverso de confianza, configura `TRUST_PROXY=1`. La dirección predeterminada de escucha es `127.0.0.1`.

## Actualizar una instalación existente

Detén la aplicación antes de ejecutar `git pull` y `npm ci`. Con una cuenta administradora en MySQL Workbench, aplica las migraciones en orden antes de reiniciar:

1. `database/migrations/001_email_verification.sql` si aún no instalaste la verificación de correo. Las cuentas anteriores quedan verificadas.
2. `database/migrations/002_account_codes.sql` para habilitar la recuperación y los cambios de perfil. Los códigos de registro pendientes se conservan.

Para una instalación nueva basta con `database/schema.sql`.

## Configurar Gmail

1. En la cuenta de Google que enviará los mensajes, activa la verificación en dos pasos y crea una [contraseña de aplicación](https://myaccount.google.com/apppasswords) para ActiUML.
2. Agrega al archivo local `.env` el correo remitente en `GMAIL_USER` y la contraseña de aplicación en `GMAIL_APP_PASSWORD`. Mantén ese archivo fuera de Git.
3. Reinicia ActiUML y registra una cuenta para comprobar la recepción. El servidor envía el código a través de `smtp.gmail.com:465` con TLS.

El código vence en diez minutos y admite cinco intentos. Puedes reenviarlo después de un minuto, con un máximo de cinco envíos por hora para cada operación de una cuenta. Una cuenta pendiente puede volver a iniciar sesión para retomar la verificación. Las cuentas migradas pueden entrar directamente.

## Recuperar contraseña y editar el perfil

- Desde el inicio de sesión, elige **¿Olvidaste tu contraseña?**. Solicita un código usando el correo de tu cuenta. Ingresa el código y confirma la contraseña nueva. Luego vuelve a iniciar sesión.
- Desde **Mis diagramas**, abre **Mi perfil**. En **Cambiar nombre** puedes guardar directamente. En **Cambiar contraseña**, solicita un código por correo e introdúcelo para guardar el cambio.
- Si cambias la contraseña, las sesiones anteriores pierden acceso. Desde **Mi perfil**, la sesión con la que confirmaste el cambio se renueva para que puedas seguir trabajando.

## Editor

- Elige un elemento y haz clic en el lienzo para colocarlo. Arrástralo para moverlo y usa el tirador inferior derecho para cambiar su tamaño cuando aparezca.
- Con **Conectar** o **Flujo de objeto**, selecciona el origen y el destino. En **Propiedades** puedes cambiar extremos, anclajes y guarda, y añadir puntos intermedios que puedes arrastrar.
- Haz doble clic sobre una acción, un objeto, un carril o un flujo para editar su texto. Con teclado, enfoca una figura con Tab, selecciona con Enter y abre el editor de texto con F2.
- Usa **Desplazar** para mover la vista, o arrastra con el botón central del ratón. Restablece la vista pulsando el porcentaje de zoom. Puedes activar o desactivar la cuadrícula y el ajuste a ella por separado.
- El autoguardado se inicia tras dos segundos de inactividad. **Guardar** sincroniza los cambios pendientes de inmediato. Si se pierde la conexión, deja el editor abierto para que sincronice al reconectar. Si lo cierras, vuelve a abrir el diagrama con la misma cuenta y el mismo navegador para recuperar el borrador. En caso de conflicto, puedes crear una copia o cargar la versión del servidor.
- **Exportar** utiliza el área completa que ocupa el dibujo. SVG mantiene los vectores. PNG genera una imagen y PDF la encaja en una página A4.

## Pruebas

`npm test` ejecuta las pruebas del modelo, conexiones, historial y validación. La prueba de API se activa con `ACTIUML_TEST_MYSQL=1` y una base de pruebas inicializada con el esquema. Usa una base independiente, porque la prueba crea y elimina cuentas y diagramas de prueba.

```bash
ACTIUML_TEST_MYSQL=1 node --env-file=.env.test --test
```

```powershell
$env:ACTIUML_TEST_MYSQL = '1'
node --env-file=.env.test --test
```

El flujo de API comprueba el registro con verificación de correo, la recuperación, los cambios de perfil, los reenvíos, la regeneración y destrucción de sesión, CSRF, permisos por propietario, guardado, conflictos concurrentes, búsqueda, eliminación y reapertura de documentos.
