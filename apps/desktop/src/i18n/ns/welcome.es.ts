import type { Paths, Widen } from '../es';

/** First-install welcome (spec §13). Lazy namespace: loaded by loadNamespace('welcome') inside the welcome chunk. */
export const welcome = {
  lumi: 'Lumi, tu asistente',
  hello: {
    tag: 'Nexo · primera vez',
    title: 'Hola, soy Lumi.',
    body: 'Coordino a tus agentes de IA: reparto el trabajo, comparto el contexto y te aviso solo de lo importante.',
  },
  features: {
    tag: 'Lo que puedes hacer',
    title: 'Todo lo que hace Nexo',
    city: {
      title: 'Tu código como una ciudad',
      body: 'Cada módulo es un edificio y las calles son los imports. Ves en vivo dónde trabaja cada agente y entras a un edificio para ver su Plano.',
      chips: 'Capas del mapa|Rayos X|Plano',
    },
    worktrees: {
      title: 'Cada tarea en su worktree',
      body: 'Los agentes trabajan en paralelo, cada uno en su rama. Tú revisas el diff y decides: fusionar o descartar.',
      chips: 'Kanban|Diff estilo IDE|Terminal',
    },
    router: {
      title: 'Usa la cuota que te queda',
      body: 'Elijo el modelo según la dificultad y tu cuota. Si una suscripción se agota, la tarea pasa la posta a otra con todo su contexto.',
      chips: 'Router|Posta|Prioridad',
    },
    context: {
      title: 'Un contexto para todos',
      body: 'Reglas, prompts y decisiones viven en el Context Hub. Todos los agentes los leen, así no repites lo mismo.',
      chips: 'Reglas|Prompts con variables|MCP',
    },
    flows: {
      title: 'Flujos de varios pasos',
      body: 'Encadena plan, código, tests y revisión. Usa una plantilla o deja que genere un flujo a medida de tu repo.',
      chips: 'Plantillas|A medida',
    },
    tickets: {
      title: 'Tickets, PRs y CI',
      body: 'Pega un enlace de Jira, GitHub Issues o Linear y lo convierto en tarea. Y te aviso cuando el CI de un PR falla.',
      chips: 'Jira|GitHub|Linear',
    },
  },
  ais: {
    tag: 'Tus IAs',
    title: 'Tus IAs',
    body: 'Encontré estas en tu equipo. Cada una enciende un tentáculo.',
    none: 'Aún no encuentro ninguna. Conecta al menos una para empezar.',
    connect: 'Conectar una IA',
    local: 'IA local',
  },
  repo: {
    tag: 'Tu proyecto',
    title: 'Tu primer proyecto',
    body: 'Elige la carpeta de un repositorio git y construyo tu ciudad.',
    pick: 'Elegir carpeta…',
    have: 'Ya tengo {name}. Seguimos.',
  },
  quick: {
    tag: 'Ajustes rápidos',
    title: 'Déjalo a tu gusto',
    theme: 'Tu tema',
    language: 'Idioma',
    langEs: 'Español',
    langEn: 'English',
    notify: 'Avísame cuando',
    notif: {
      workflowFinished: 'Termina un flujo',
      approvalPending: 'Necesito tu aprobación',
      quotaExhausted: 'Se agota una cuota',
      prOrCi: 'Falla un PR o el CI',
    },
    extras: 'Extras',
    shortcut: 'Atajo de captura {shortcut}',
    quota: 'Monitor de cuota de Claude',
  },
  first: {
    tag: 'Primer paso',
    title: 'Todo listo para empezar',
    body: 'Crea tu primera tarea cuando quieras: yo elijo el modelo y te aviso de lo importante. Me quedo en mi esquina por si me necesitas.',
  },
  done: 'Listo',
  skip: 'Saltar',
  back: 'Atrás',
  next: 'Siguiente',
  progress: 'Paso {n} de {total}',
} as const;

export type WelcomeMessages = Widen<typeof welcome>;
export type WelcomeKey = `welcome.${Paths<WelcomeMessages>}`;
