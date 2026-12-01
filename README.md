# TrazoFlow

Consola interactiva bilingüe (**ES / EN**) con **TrazoFlow Lab (`/lab`)** en estética **hacker monocromo (blanco y negro)** para [**Trazo**](https://github.com/heidenber/trazo) (`@heidenber/trazo` v0.2.0).

- Web principal: **https://trazoflow.vercel.app**
- Lab interactivo: **https://trazoflow.vercel.app/lab**

## Qué incluye

- **TrazoFlow Lab (`/lab`):**
  - **Editor JSON → HTML en vivo (`/api/render`):** compila y valida JSON semántico con `@heidenber/trazo` en los 4 temas (`dark`, `light`, `lagoon`, `dusk`) y permite descargar el `.html` interactivo sin costo ni API key.
  - **Prompt → Diagrama con Google Gemini (`/api/generate`):** genera JSON semántico desde lenguaje natural, lo valida con `check()`, auto-repara errores automáticamente y compila el diagrama final. Compatible con claves de Google AI Studio / Vertex Express (`AIza...` y `AQ....`).
- **14 ejemplos interactivos reales (`demos/es/` y `demos/en/`):** los 7 tipos (`architecture`, `workflow`, `erd`, `sequence`, `chen`, `state`, `class`) en español e inglés.
- **Guía de instalación en dos fases:** Parte A (Ubuntu/Debian, Fedora/RHEL, Arch/Manjaro, macOS, Windows, WSL2) y Parte B (Skill en Antigravity/Gemini, Claude Code, Codex y Pi).

## Variables de entorno en Vercel

Configúralas en **Vercel → Project Settings → Environment Variables**:

| Variable | Obligatoria | Descripción |
|---|---|---|
| `GEMINI_API_KEY` | Sí (para IA sin BYOK) | Clave de Google Gemini (AI Studio / Vertex Express, nivel gratuito sin tarjeta). |
| `GEMINI_MODEL` | No | Opcional. Por defecto usa `gemini-2.5-flash` con fallback a `gemini-2.0-flash`. |

> El editor JSON (`/api/render`) funciona sin ninguna variable. Si `GEMINI_API_KEY` está configurada en Vercel, `/api/generate` aplica además un límite de 8 peticiones cada 10 minutos por IP.

## Desarrollo local

```sh
npm install
vercel dev
```
