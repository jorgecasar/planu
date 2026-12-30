# Toolchain de agente

Este repo trae configuración de agente versionada. Si acabas de clonar, ejecuta
`npm run setup` antes que nada.

### Skills

Se declaran en `skills-lock.json` (versionado); sus cuerpos **no** se versionan.

`npm run setup` los restaura en `.agents/skills/` y los enlaza con symlinks
relativos en `.claude/skills/`. Son 40 de terceros, de cuatro orígenes:

- `addyosmani/agent-skills` — 24 skills del ciclo de desarrollo.
- `firebase/skills` — 12 skills de Firebase.
- `anthropics/skills` — `frontend-design`.
- `GoogleChrome/modern-web-guidance` — `modern-web-guidance`.
- **Web Awesome** — `webawesome` y `webawesome-design`, que viajan dentro del
  propio paquete npm (`sourceType: local` en el lock, apuntando a
  `node_modules/@awesome.me/webawesome/dist/skills/`). Por eso `setup` ejecuta
  `npm install` **antes** que `setup-skills.js`: sin `node_modules` no hay nada
  que enlazar. `npm update` las mantiene al día solas.

Para añadir una skill de GitHub:

```bash
npx -y skills add <owner>/<repo> --skill <nombre> --agent claude-code -y
```

Instalamos sólo para `claude-code`. Si algún día se usa otro agente, se repite
el mismo `skills add` añadiéndolo a `--agent`: el lock no cambia.

Aparte, las propias de Planu (`planu-*`) sí se versionan: viven en
`.agents/skills/` con su symlink en `.claude/skills/`.

### Servidores MCP

- **serena** — navegación de código por LSP (`typescript`). Config en
  `.serena/project.yml`; reindexa con `serena project index`.
- **chrome-devtools** — DOM, consola, red y rendimiento reales. Es lo que hace
  utilizable la skill `browser-testing-with-devtools`.

Están registrados con scope local, fuera del repo: un clon nuevo debe volver a
registrarlos (ver «Tras clonar»).

### Búsqueda semántica (qmd)

**qmd no está montada**: la consulta semántica del repo se hace con el RAG de
`kj` (`kj rag query`). `scripts/setup-skills.js` reindexa qmd si algún día
aparece `.qmd/index.yml`.

## Claude Code

### Comandos de proyecto

Viven en `.claude/commands/` y **sí** están versionados (la CLI de `skills` no
los instala; se copiaron a mano desde `addyosmani/agent-skills`).

| Comando | Para qué |
| --- | --- |
| `/spec` | Escribir la especificación antes de picar código |
| `/plan` | Partir el trabajo en tareas verificables → `tasks/plan.md` + `tasks/todo.md` |
| `/build` | Implementar de forma incremental: build, test, verificar, commit |
| `/test` | Flujo TDD; para bugs, patrón Prove-It |
| `/review` | Review en cinco ejes: corrección, legibilidad, arquitectura, seguridad, rendimiento |
| `/code-simplify` | Reducir complejidad sin cambiar comportamiento |
| `/launch` | Checklist de prelanzamiento y decisión go/no-go |
| `/webperf` | Auditoría de rendimiento web |

Además hay un `/parallel` y los comandos `/kj-*` de `kj`, en la misma carpeta.

### Subagentes

En `.claude/agents/`, también versionados. **No son opcionales:** `/launch` lanza
`code-reviewer`, `security-auditor` y `test-engineer` en paralelo, y `/webperf`
usa `web-performance-auditor`. Sin ellos esos dos comandos quedan degradados.

### Tras clonar

`npm run setup` restaura las skills, pero **los servidores MCP no están en el
repo** (scope local, viven en `~/.claude.json`). Hay que registrarlos:

```bash
claude mcp add serena --scope local -- \
  serena start-mcp-server --context claude-code --project "$(pwd)"
claude mcp add chrome-devtools --scope local -- npx chrome-devtools-mcp@latest
```

Reinicia Claude Code después de tocar skills, comandos, subagentes o MCP: se
cargan al arrancar la sesión.
