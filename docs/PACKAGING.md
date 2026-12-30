English · [Español](EMPAQUETAR.md)

# Packaging Nexo on your machine

This guide explains how to build the Nexo installer from source. There are no published binaries: each person builds the app on their own machine.

| Platform | Status | Formats |
|---|---|---|
| macOS (Apple Silicon and Intel) | Tested | `.app`, `.dmg` |
| Linux | **Not tested yet** | `.deb`, `.rpm`, `.AppImage` |
| Windows (x64) | **Experimental**, not tested on a real computer yet | `.exe` |

> If you try it on Linux (whether it works or not), please open an issue or a pull request with what you found. It helps a lot.

---

## How the app is put together

Before packaging, it helps to know what is inside (ADR-0001 and ADR-0013):

- **Desktop shell** (Tauri 2, Rust): the window, the tray icon, notifications and the global shortcut. It starts, watches and stops the orchestrator.
- **Core / orchestrator** (Node.js): all the logic. It is bundled as JavaScript with `scripts/package-core.mjs` and stored inside the app at `resources/core/`.
- **The core runs on the system `node`**, not a bundled one. The machine where the app is used needs **Node 22.13 or newer** (it uses `node:sqlite`).
- **Per-platform native dependencies:** `sqlite-vec` and `onnxruntime-node` (used by `@huggingface/transformers` for semantic search) ship binaries compiled for a specific OS and architecture. `package-core.mjs` installs only those for the machine it runs on and deletes the rest. That is why **you must package on the same operating system and architecture where the app will be used** (you cannot build the Linux package from a Mac).

---

## Common steps

1. Install your system's requirements (see below): Node 22.13+, pnpm 11, stable Rust (1.92 or newer) and the system dependencies.
2. Clone and install:

   ```bash
   git clone https://github.com/thanatosartcoder/nexo.git
   cd nexo
   pnpm install
   ```

3. Check that everything is fine (optional, recommended):

   ```bash
   pnpm test && pnpm typecheck
   ```

4. Build. `tauri build` first runs `pnpm build` (the interface) and `node scripts/package-core.mjs` (the core), so you don't need to run them by hand:

   ```bash
   pnpm --filter @hub/desktop tauri build
   ```

   If you only want to bundle the core (for example, to inspect what is included):

   ```bash
   node scripts/package-core.mjs
   # output: apps/desktop/src-tauri/resources/core/
   ```

5. The packages end up in `apps/desktop/src-tauri/target/release/bundle/`, in one folder per format (`macos/`, `dmg/`, `deb/`, `rpm/`, `appimage/`).

The first time you open the app it asks for the project folder. Configuration is stored in `~/.hub-ia/`.

---

## macOS

### Requirements

```bash
xcode-select --install                                         # Xcode Command Line Tools
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh  # Rust
brew install node@22 pnpm                                      # or use nvm / fnm / corepack
```

### Build

```bash
pnpm --filter @hub/desktop tauri build
```

This produces `bundle/macos/Nexo.app` and `bundle/dmg/Nexo_<version>_<architecture>.dmg`. The macOS formats (`app` and `dmg`) are the ones configured in `apps/desktop/src-tauri/tauri.conf.json`.

### Opening an unsigned app

The app is not signed with an Apple certificate, so Gatekeeper blocks it the first time. Two options:

- In Finder, right-click `Nexo.app` → **Open** → **Open**.
- Or remove the quarantine flag:

  ```bash
  xattr -dr com.apple.quarantine /Applications/Nexo.app
  ```

### Signing and notarization (optional)

If you want to distribute it to other people without the Gatekeeper warning, you need an Apple Developer account. Tauri explains it in [macOS code signing](https://v2.tauri.app/distribute/sign/macos/).

---

## Linux (not tested yet)

Tauri 2 supports Linux, and Nexo's code has nothing macOS-specific that would prevent it (the macOS-only parts have a fallback with `#[cfg(not(target_os = "macos"))]`). Still, **nobody has built or used it on Linux yet**: treat this section as a starting guide.

### 1. System dependencies

These are the packages Tauri 2 requires ([official prerequisites](https://v2.tauri.app/start/prerequisites/)); `patchelf` is added in case AppImage packaging needs it.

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

For other distributions (openSUSE, Alpine, Gentoo…) see [Tauri's prerequisites page](https://v2.tauri.app/start/prerequisites/#linux).

### 2. Rust, Node and pnpm

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
# Node 22.13+ with your preferred manager (nvm, fnm, your distro's package if it is new enough)
corepack enable && corepack prepare pnpm@11 --activate
```

### 3. Build

`tauri.conf.json` only declares the macOS formats. On Linux you don't need to edit it: pass the formats on the command line.

```bash
pnpm --filter @hub/desktop tauri build --bundles deb,rpm,appimage
```

You can ask for just one, for example `--bundles deb`. The packages end up in:

- `apps/desktop/src-tauri/target/release/bundle/deb/Nexo_<version>_amd64.deb`
- `apps/desktop/src-tauri/target/release/bundle/rpm/Nexo-<version>-1.x86_64.rpm`
- `apps/desktop/src-tauri/target/release/bundle/appimage/Nexo_<version>_amd64.AppImage`

(Exact names depend on your architecture.)

If you prefer to fix it in the configuration, the alternative is to add `"deb"`, `"rpm"` and `"appimage"` to `bundle.targets` in `apps/desktop/src-tauri/tauri.conf.json`. Do it in your local copy; the repository won't change it until Linux is tested.

### 4. Install

```bash
sudo apt install ./Nexo_*_amd64.deb      # Debian / Ubuntu
sudo dnf install ./Nexo-*.x86_64.rpm     # Fedora
chmod +x Nexo_*.AppImage && ./Nexo_*.AppImage
```

### What to know on Linux

- **Node on the machine:** the app looks for `node` using your login shell (`$SHELL -lc 'command -v node'`) and, if it doesn't find it, in `/usr/local/bin` and `/usr/bin`. If you use nvm or fnm and it isn't found, set `HUB_NODE=/path/to/node` before opening the app.
- **Tray icon:** on GNOME it does not appear without the [AppIndicator and KStatusNotifierItem Support](https://extensions.gnome.org/extension/615/appindicator-support/) extension. KDE, XFCE and other desktops show it with no extras.
- **WebGL in WebKitGTK:** the 3D city uses WebGL2. WebKitGTK supports it, but depending on the video driver it can be slow or fail to start. If the city renders black or stutters, try "GPU saving mode" (*Modo ahorro de GPU*) in Settings. On some machines, launching the app with `WEBKIT_DISABLE_DMABUF_RENDERER=1` helps.
- **Per-worktree terminal:** it uses your `$SHELL` (`/bin/zsh` if it is not set) and `python3` for the pseudo-terminal.
- **Global shortcut:** on Wayland, global shortcuts may not work depending on the compositor.

---

## Windows (experimental)

The app is written for Windows x64 but **has not been tested on a real Windows computer yet**. ARM is not supported: `sqlite-vec` has no Windows ARM build.

### Requirements

- [Git for Windows](https://git-scm.com/download/win) and Node 22.13 or newer.
- At least one AI CLI installed and signed in (`claude`, `agy` or `opencode`).
- To build: pnpm 11, Rust with the MSVC toolchain and the [Tauri prerequisites for Windows](https://v2.tauri.app/start/prerequisites/#windows).

### Build

```bash
pnpm --filter @hub/desktop tauri build
```

This produces `bundle/nsis/Nexo_<version>_x64-setup.exe`, which installs for the current user without administrator rights. The formats come from `apps/desktop/src-tauri/tauri.windows.conf.json`. The `Windows` workflow in GitHub Actions also builds it and keeps it as an artifact.

### Opening an unsigned app

The installer is not signed, so SmartScreen warns the first time: **More info** → **Run anyway**.

### Not available on Windows yet

- The per-task terminal inside Nexo (opening an external terminal is supported).
- Browser tests in workflows.
- Claude's quota monitor.

If something fails, open Doctor → **Copy diagnostics**, check the text and add it to your issue.

---

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| The app says "No encuentro Node.js" (can't find Node.js) | There is no `node` on your shell's `PATH`. Install Node 22.13+ or open the app with `HUB_NODE=/path/to/node`. |
| The orchestrator exits at startup with a `node:sqlite` error | Your Node is older than 22.13. Upgrade it. |
| "Falta compilar el Context Hub" (the Context Hub needs building) | In development: `pnpm --filter @hub/context-hub build`. In the packaged app: build again; `resources/core/context-hub.mjs` is missing. |
| The packaged app uses the source code or can't find `hub-core.mjs` | `apps/desktop/src-tauri/resources/core/` was not generated. Run `node scripts/package-core.mjs` (or the full `tauri build`) and check that it ends with "listo" (done). |
| Error loading `onnxruntime-node` or `sqlite-vec` ("wrong ELF class", "not a valid mach-o", module not found) | The core was bundled on a different OS or architecture. Delete `apps/desktop/src-tauri/resources/core/` and rebuild on the target machine. |
| Memory is slow the first time or fails offline | The embeddings model (~120 MB) is downloaded from Hugging Face the first time and stored in `~/.hub-ia/models`; after that it works offline. To use keyword search only, start with `HUB_NO_EMBED=1`. |
| Another orchestrator is already on port 4317 | The app uses whichever it finds (for example, an open `pnpm core`). Close it if you want the app to launch its own. |
| See what happened | The orchestrator log is at `~/.hub-ia/logs/core.log`. |

## Ideas for the future

A GitHub Actions workflow with a `macos-latest` / `ubuntu-latest` matrix could build and attach the packages to each release using [`tauri-action`](https://github.com/tauri-apps/tauri-action). It doesn't exist yet; if you are interested, propose it in an issue.
