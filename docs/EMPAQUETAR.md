[English](PACKAGING.md) · Español

# Empaquetar Nexo en tu máquina

Esta guía explica cómo generar el instalador de Nexo a partir del código. No hay binarios publicados: cada persona compila la app en su propio equipo.

| Plataforma | Estado | Formatos |
|---|---|---|
| macOS (Apple Silicon e Intel) | Probado | `.app`, `.dmg` |
| Linux | **Sin probar todavía** | `.deb`, `.rpm`, `.AppImage` |
| Windows (x64) | **Experimental**, sin probar todavía en un equipo real | `.exe` |

> Si lo pruebas en Linux (funcione o no), abre un issue o un pull request con lo que encontraste. Nos ayuda mucho.

---

## Cómo está armada la app

Antes de empaquetar conviene saber qué hay dentro (ADR-0001 y ADR-0013):

- **Shell de escritorio** (Tauri 2, Rust): la ventana, el icono de la bandeja, las notificaciones y el atajo global. Arranca, vigila y detiene el orquestador.
- **Núcleo / orquestador** (Node.js): toda la lógica. Se empaqueta como JavaScript con `scripts/package-core.mjs` y se guarda dentro de la app en `resources/core/`.
- **El núcleo corre con el `node` del sistema**, no con uno incluido. La máquina donde se use la app necesita **Node 22.13 o más reciente** (usa `node:sqlite`).
- **Dependencias nativas por plataforma:** `sqlite-vec` y `onnxruntime-node` (lo usa `@huggingface/transformers` para la búsqueda semántica) traen binarios compilados para un sistema y una arquitectura concretos. `package-core.mjs` instala solo los de la máquina donde se ejecuta y borra los demás. Por eso **hay que empaquetar en el mismo sistema operativo y arquitectura donde se usará la app** (no se puede generar el paquete de Linux desde un Mac).

---

## Pasos comunes

1. Instala los requisitos de tu sistema (ver más abajo): Node 22.13+, pnpm 11, Rust estable (1.92 o más reciente) y las dependencias del sistema.
2. Clona e instala:

   ```bash
   git clone https://github.com/thanatosartcoder/nexo.git
   cd nexo
   pnpm install
   ```

3. Comprueba que todo está bien (opcional, recomendado):

   ```bash
   pnpm test && pnpm typecheck
   ```

4. Compila. `tauri build` ejecuta antes `pnpm build` (la interfaz) y `node scripts/package-core.mjs` (el núcleo), así que no hace falta lanzarlos a mano:

   ```bash
   pnpm --filter @hub/desktop tauri build
   ```

   Si quieres empaquetar solo el núcleo (por ejemplo, para revisar qué se incluye):

   ```bash
   node scripts/package-core.mjs
   # resultado: apps/desktop/src-tauri/resources/core/
   ```

5. Los paquetes quedan en `apps/desktop/src-tauri/target/release/bundle/`, en una carpeta por formato (`macos/`, `dmg/`, `deb/`, `rpm/`, `appimage/`).

La primera vez que abras la app te pedirá la carpeta del proyecto. La configuración se guarda en `~/.hub-ia/`.

---

## macOS

### Requisitos

```bash
xcode-select --install                                         # Xcode Command Line Tools
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh  # Rust
brew install node@22 pnpm                                      # o usa nvm / fnm / corepack
```

### Compilar

```bash
pnpm --filter @hub/desktop tauri build
```

Genera `bundle/macos/Nexo.app` y `bundle/dmg/Nexo_<versión>_<arquitectura>.dmg`. Los formatos de macOS (`app` y `dmg`) son los que vienen configurados en `apps/desktop/src-tauri/tauri.conf.json`.

### Abrir una app sin firmar

La app no está firmada con un certificado de Apple, así que Gatekeeper la bloquea la primera vez. Dos opciones:

- En Finder, clic derecho sobre `Nexo.app` → **Abrir** → **Abrir**.
- O quita la marca de cuarentena:

  ```bash
  xattr -dr com.apple.quarantine /Applications/Nexo.app
  ```

### Firma y notarización (opcional)

Si quieres distribuirla a otras personas sin el aviso de Gatekeeper necesitas una cuenta de Apple Developer. Tauri lo explica en [Code signing para macOS](https://v2.tauri.app/distribute/sign/macos/).

---

## Linux (sin probar todavía)

Tauri 2 soporta Linux y el código de Nexo no tiene nada específico de macOS que lo impida (las partes de macOS tienen su alternativa con `#[cfg(not(target_os = "macos"))]`). Aun así, **nadie lo ha compilado ni usado en Linux todavía**: trata esta sección como una guía de partida.

### 1. Dependencias del sistema

Son los paquetes que pide Tauri 2 ([prerrequisitos oficiales](https://v2.tauri.app/start/prerequisites/)); `patchelf` se añade por si el empaquetado AppImage lo necesita.

**Debian / Ubuntu**

```bash
sudo apt update
sudo apt install libwebkit2gtk-4.1-dev \
  build-essential \
  curl \
  wget \
  file \
  libxdo-dev \
  libssl-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  patchelf
```

**Fedora**

```bash
sudo dnf check-update
sudo dnf install webkit2gtk4.1-devel \
  openssl-devel \
  curl \
  wget \
  file \
  libappindicator-gtk3-devel \
  librsvg2-devel \
  libxdo-devel \
  patchelf
sudo dnf group install "c-development"
```

**Arch Linux**

```bash
sudo pacman -Syu
sudo pacman -S --needed \
  webkit2gtk-4.1 \
  base-devel \
  curl \
  wget \
  file \
  openssl \
  appmenu-gtk-module \
  libappindicator-gtk3 \
  librsvg \
  xdotool \
  patchelf
```

Para otras distribuciones (openSUSE, Alpine, Gentoo…) consulta la [página de prerrequisitos de Tauri](https://v2.tauri.app/start/prerequisites/#linux).

### 2. Rust, Node y pnpm

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# Node 22.13+ con tu gestor preferido (nvm, fnm, el paquete de tu distro si es lo bastante nuevo)
corepack enable && corepack prepare pnpm@11 --activate
```

### 3. Compilar

`tauri.conf.json` solo declara los formatos de macOS. En Linux no hace falta editarlo: pasa los formatos por la línea de comandos.

```bash
pnpm --filter @hub/desktop tauri build --bundles deb,rpm,appimage
```

Puedes pedir solo uno, por ejemplo `--bundles deb`. Los paquetes quedan en:

- `apps/desktop/src-tauri/target/release/bundle/deb/Nexo_<versión>_amd64.deb`
- `apps/desktop/src-tauri/target/release/bundle/rpm/Nexo-<versión>-1.x86_64.rpm`
- `apps/desktop/src-tauri/target/release/bundle/appimage/Nexo_<versión>_amd64.AppImage`

(Los nombres exactos dependen de tu arquitectura).

Si prefieres dejarlo fijo en la configuración, la alternativa es añadir `"deb"`, `"rpm"` y `"appimage"` a `bundle.targets` en `apps/desktop/src-tauri/tauri.conf.json`. Hazlo en tu copia local; el repositorio no lo cambia hasta que Linux esté probado.

### 4. Instalar

```bash
sudo apt install ./Nexo_*_amd64.deb      # Debian / Ubuntu
sudo dnf install ./Nexo-*.x86_64.rpm     # Fedora
chmod +x Nexo_*.AppImage && ./Nexo_*.AppImage
```

### Lo que hay que saber en Linux

- **Node en la máquina:** la app busca `node` con tu shell de inicio (`$SHELL -lc 'command -v node'`) y, si no lo encuentra, en `/usr/local/bin` y `/usr/bin`. Si usas nvm o fnm y no lo encuentra, define `HUB_NODE=/ruta/a/node` antes de abrir la app.
- **Icono de la bandeja:** en GNOME no aparece sin la extensión [AppIndicator and KStatusNotifierItem Support](https://extensions.gnome.org/extension/615/appindicator-support/). KDE, XFCE y otros escritorios lo muestran sin extras.
- **WebGL en WebKitGTK:** la ciudad 3D usa WebGL2. WebKitGTK lo soporta, pero según el driver de vídeo puede ir lento o no arrancar. Si la ciudad se ve en negro o va a tirones, prueba el «Modo ahorro de GPU» en Ajustes. En algunos equipos ayuda lanzar la app con `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
- **Terminal por worktree:** usa tu `$SHELL` (si no está definido, `/bin/zsh`) y `python3` para el pseudo-terminal.
- **Atajo global:** en Wayland los atajos globales pueden no funcionar según el compositor.

---

## Windows (experimental)

La app está escrita para Windows x64, pero **todavía no se ha probado en un Windows real**. ARM no está soportado: `sqlite-vec` no tiene versión para Windows ARM.

### Requisitos

- [Git para Windows](https://git-scm.com/download/win) y Node 22.13 o más reciente.
- Al menos un CLI de IA instalado y con sesión iniciada (`claude`, `agy` u `opencode`).
- Para compilar: pnpm 11, Rust con las herramientas MSVC y los [prerrequisitos de Tauri para Windows](https://v2.tauri.app/start/prerequisites/#windows).

### Compilar

```bash
pnpm --filter @hub/desktop tauri build
```

Genera `bundle/nsis/Nexo_<versión>_x64-setup.exe`, que se instala para el usuario actual sin permisos de administrador. Los formatos salen de `apps/desktop/src-tauri/tauri.windows.conf.json`. El workflow `Windows` de GitHub Actions también lo genera y lo guarda como artefacto.

### Abrir una app sin firmar

El instalador no está firmado, así que SmartScreen avisa la primera vez: **Más información** → **Ejecutar de todas formas**.

### Todavía no disponible en Windows

- La terminal por tarea dentro de Nexo (abrir una terminal externa sí se puede).
- Las pruebas con navegador en los flujos.
- El monitor de cuota de Claude.

Si algo falla, abre Doctor → **Copiar diagnóstico**, revisa el texto y añádelo a tu issue.

---

## Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| La app dice «No encuentro Node.js» | No hay `node` en el `PATH` de tu shell. Instala Node 22.13+ o abre la app con `HUB_NODE=/ruta/a/node`. |
| El orquestador se cierra al arrancar con un error de `node:sqlite` | Tu Node es anterior a 22.13. Actualízalo. |
| «Falta compilar el Context Hub» | En desarrollo: `pnpm --filter @hub/context-hub build`. En la app empaquetada: vuelve a compilar; falta `resources/core/context-hub.mjs`. |
| La app empaquetada usa el código fuente o no encuentra `hub-core.mjs` | No se generó `apps/desktop/src-tauri/resources/core/`. Ejecuta `node scripts/package-core.mjs` (o el `tauri build` completo) y revisa que termine con «listo». |
| Error al cargar `onnxruntime-node` o `sqlite-vec` («wrong ELF class», «not a valid mach-o», módulo no encontrado) | El núcleo se empaquetó en otro sistema o arquitectura. Borra `apps/desktop/src-tauri/resources/core/` y vuelve a compilar en la máquina de destino. |
| La memoria tarda mucho la primera vez o falla sin conexión | El modelo de embeddings (~120 MB) se descarga de Hugging Face la primera vez y se guarda en `~/.hub-ia/models`; después funciona sin conexión. Para usar solo búsqueda por palabras clave, arranca con `HUB_NO_EMBED=1`. |
| Ya hay otro orquestador en el puerto 4317 | La app usa el que encuentre (por ejemplo, un `pnpm core` abierto). Ciérralo si quieres que la app lance el suyo. |
| Ver qué pasó | El registro del orquestador está en `~/.hub-ia/logs/core.log`. |

## Ideas para el futuro

Un workflow de GitHub Actions con una matriz `macos-latest` / `ubuntu-latest` podría compilar y adjuntar los paquetes a cada release usando [`tauri-action`](https://github.com/tauri-apps/tauri-action). Aún no existe; si te interesa, propónlo en un issue.
