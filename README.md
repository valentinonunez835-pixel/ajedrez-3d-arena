# Ajedrez 3D Arena

Juego de ajedrez custom en un tablero de 8 × 9, con piezas especiales, camuflaje al capturar, varios niveles de IA y cuentas con partidas online.

## Jugar

- **Contra IA:** elige Fácil, Normal o Difícil. También puedes probar el modo local sin cuenta.
- **Multijugador:** crea una cuenta o inicia sesión y busca rival; si no se encuentra a nadie en 20 segundos, la partida pasa a la IA.
- **Piezas especiales:** el Alfil Coronado combina alfil y rey; la Dama-Rey combina dama y rey.

## Activar cuentas y multijugador

El modo local contra la IA funciona sin configuración. Para habilitar registro, inicio de sesión y partidas online:

1. Crea un proyecto en [Supabase](https://supabase.com/).
2. En **SQL Editor**, ejecuta [`supabase/schema.sql`](supabase/schema.sql).
3. Copia la **Project URL** y la **anon/public key** desde **Project Settings → API** en `config.js`.
4. En **Authentication → URL Configuration**, agrega la dirección del sitio publicado como URL permitida. Si usas confirmación por correo, configura también la plantilla y el proveedor de correo.
5. En GitHub, abre **Settings → Pages** y selecciona **GitHub Actions** como origen. Cada push a `main` publica el sitio.

La clave `anon` es pública para una aplicación web; las políticas RLS limitan el acceso a las partidas del usuario. **No publiques una clave `service_role`**. Para producción, considera validar y limitar los movimientos del lado del servidor: este prototipo sincroniza el estado del tablero desde el cliente.

Después de configurar Pages, la dirección será `https://valentinonunez835-pixel.github.io/ajedrez-3d-arena/`.
