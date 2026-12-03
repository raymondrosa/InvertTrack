# Publicar InverTrack en GitHub Pages

InverTrack es un sitio **100 % estático** (`index.html` + `css/` + `js/`), así que GitHub Pages lo sirve tal cual, con HTTPS y sin servidores. Cada visitante tendrá **sus propios datos**: el navegador guarda dibujos, comentarios, cartera y alertas en su `localStorage`, aislado por origen y por navegador. Nada se sube al repositorio.

> Tiempo estimado: 5 minutos.

---

## 1. Crear el repositorio

1. Entra en <https://github.com/new>.
2. Nombre sugerido: `invertrack` (o el que quieras).
3. Visibilidad:
   - **Public**: gratis con GitHub Pages.
   - **Private**: también vale, pero GitHub Pages requiere plan Pro/Team para repos privados.
4. **No** marques "Add a README" (subiremos los archivos nosotros).
5. Pulsa **Create repository**.

---

## 2. Subir los archivos

### Opción A — Sin instalar Git (arrastrar y soltar)

1. Descarga o copia la carpeta completa del proyecto en tu equipo.
2. En el repositorio vacío pulsa **uploading an existing file** (o **Add file → Upload files**).
3. Arrastra **todo el contenido** de la carpeta (no la carpeta exterior): `index.html`, `InverTrack.html`, `css/`, `js/`, `tools/`, `tests/`, `README.md`, `SPEC.md`, `.nojekyll` y `docs/`.
   - El archivo `.nojekyll` es importante: evita que GitHub procese el sitio con Jekyll. Si tu sistema no muestra archivos ocultos, créalo después con **Add file → Create new file**, nombre `.nojekyll` y contenido vacío.
4. Pulsa **Commit changes**.

### Opción B — Con Git (recomendado si vas a actualizar a menudo)

```bash
cd ruta/a/TradingViewerHarness
git init
git add .
git commit -m "InverTrack: app de análisis de inversiones"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/invertrack.git
git push -u origin main
```

---

## 3. Activar GitHub Pages

1. En el repositorio: **Settings** (⚙) → **Pages**.
2. En *Build and deployment* → *Source*: **Deploy from a branch**.
3. **Branch**: `main` y carpeta **`/ (root)`**. Pulsa **Save**.
4. Espera 1–2 minutos (la primera vez). Aparecerá algo como:

   ```
   Your site is live at https://TU_USUARIO.github.io/invertrack/
   ```

5. Abre esa URL. Debe cargar el gráfico de BTC/USDT con la lista de seguimiento.

> Si ves un 404, revisa que `index.html` esté en la **raíz** del repositorio (no dentro de otra carpeta) y que Pages esté en la rama `main` / `/ (root)`.

---

## 4. Cómo funcionan los datos de cada usuario

- La app no tiene backend. Cada visita guarda todo en el **almacenamiento local del navegador** (`localStorage`) de ese dispositivo.
- Por eso **cada usuario de la página ve solo sus propias marcas, comentarios, cartera y alertas**. No se comparten ni se envían a GitHub.
- En un mismo navegador puedes crear **varios perfiles** (por ejemplo uno para ti y otro para un familiar): botón del avatar (arriba a la derecha) → **Crear perfil**. Cada perfil tiene sus datos completos.
- Para mover tus datos a otro navegador/equipo o hacer copia de seguridad:
  **avatar → Guardar mi perfil (.json)** y en el otro equipo **avatar → Abrir un .json…** → *Crear un perfil nuevo*.
- Si limpias los datos del sitio en el navegador, perderás el perfil local: por eso conviene guardar un `.json` de vez en cuando.
- Las claves de API de IA se guardan en el navegador, **no** en el repositorio. No subas nunca un archivo `.json` con claves a un repositorio público.

---

## 5. Verificación rápida tras publicar

1. Abre la URL en una ventana de incógnito (como si fueras otro usuario).
2. Dibuja una línea y crea un comentario (tecla `C` o pestaña **Notas**).
3. Recarga la página: deben seguir ahí.
4. Cambia a otro perfil: no deben verse las marcas del primero.
5. Guarda un `.json`, abre una ventana normal, crea un perfil y ábrelo: los datos aparecen.
6. Si tienes la app instalada en el móvil y en el ordenador, recuerda que los datos **no** se sincronizan solos: usa `.json`.

---

## 6. Actualizar la aplicación más adelante

1. Edita los archivos en local (`index.html`, `js/…`, `css/…`).
2. Ejecuta la verificación y el empaquetado:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\tools\check-all.ps1
   powershell -ExecutionPolicy Bypass -File .\build.ps1
   ```

3. Sube los cambios (`git add . && git commit -m "…" && git push` o arrastrando archivos).
4. GitHub Pages volverá a publicar automáticamente en ~1 minuto. `InverTrack.html` es opcional en la web; se mantiene por si quieres descargar la app en un solo archivo.

---

## 7. Opciones avanzadas

- **Dominio propio**: Settings → Pages → *Custom domain*. Añade el dominio y configura el DNS que indica GitHub.
- **Repositorio privado**: GitHub Pages con repos privados requiere plan de pago; el código seguirá siendo privado.
- **Cuentas reales multi-dispositivo**: con Pages solo (sin backend), los perfiles viven en cada navegador. Si algún día necesitas que cada usuario inicie sesión y sincronice entre dispositivos, hay que añadir un servicio de autenticación/base de datos (por ejemplo Supabase o Firebase). La app está preparada para evolucionar a eso, pero hoy funciona sin cuentas ni servidores.

---

## 8. Problemas frecuentes

| Problema | Solución |
|---|---|
| 404 al abrir la URL | `index.html` no está en la raíz o Pages no está configurado en `main` / `/ (root)`. |
| La página carga sin estilos/scripts | Faltan las carpetas `css/` y `js/` en el repositorio. |
| Datos de otra persona | No debería ocurrir: cada navegador es independiente. Si compartes el mismo navegador, usa perfiles distintos. |
| No aparecen datos de acciones | Configura una clave gratuita de Twelve Data en Ajustes → Datos de mercado (las cripto funcionan sin clave). |
| La IA no responde | Sin clave, usa el motor local (funciona). Con clave, revisa proveedor/URL/modelo/CORS en Ajustes → IA. |
| Se perdió todo al limpiar el navegador | Restaura desde tu copia `.json` (avatar → Abrir un .json…). |
