# OS Visualized+

Sitio educativo original (en español) inspirado en simuladores de sistemas operativos. Incluye:

- Simuladores interactivos: planificación de CPU (FCFS/SJF/RR), reemplazo de páginas (FIFO/LRU/OPT) y planificación de disco (FCFS/SSTF/LOOK).
- Línea de tiempo: antes de DOS, MS-DOS, Unix, Linux, Windows y sistemas modernos.
- Comparativa práctica: cuándo Linux puede rendir mejor que Windows y cuándo Windows conviene.

## Desarrollo

```bash
npm install
npm run dev
```

## Build

```bash
npm run build
npm run preview
```

## Despliegue en Vercel

1. Sube esta carpeta a un repositorio (GitHub/GitLab/Bitbucket).
2. En Vercel, importa el repo.
3. Framework: **Vite**. Build: `npm run build`. Output: `dist` (ya definido en `vercel.json`).
4. Para dominio propio: Project Settings → Domains → agrega tu dominio y sigue los registros DNS que indique Vercel.

> Nota: el despliegue y la conexión de dominio requieren tu cuenta/autorización en Vercel.
