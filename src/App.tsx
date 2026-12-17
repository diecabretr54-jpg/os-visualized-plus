import { useEffect, useMemo, useState } from 'react'
import { loadProgress, saveProgress, supabase, type ProgressState } from './lib/supabase'

function getUserKey() {
  const k = 'osviz_user_key'
  let v = localStorage.getItem(k)
  if (!v) { v = crypto.randomUUID(); localStorage.setItem(k, v) }
  return v
}

type CpuAlgo = 'FCFS' | 'SJF' | 'RR'
type PageAlgo = 'FIFO' | 'LRU' | 'OPT'
type DiskAlgo = 'FCFS' | 'SSTF' | 'LOOK'

type Job = { id: string; burst: number; arrival: number; color: string }
type CpuSlice = { id: string; start: number; end: number; color: string }

const defaultJobs: Job[] = [
  { id: 'A', burst: 8, arrival: 0, color: '#7dd3fc' },
  { id: 'B', burst: 2, arrival: 0, color: '#6ee7b7' },
  { id: 'C', burst: 1, arrival: 0, color: '#fbbf24' },
]

function scheduleCpu(jobs: Job[], algo: CpuAlgo, quantum: number) {
  const q = jobs.map((j) => ({ ...j })).sort((a, b) => a.arrival - b.arrival || a.id.localeCompare(b.id))
  const slices: CpuSlice[] = []
  let time = 0
  const remaining = new Map(q.map((j) => [j.id, j.burst]))
  const done = new Set<string>()

  const push = (id: string, start: number, end: number, color: string) => {
    if (end <= start) return
    const last = slices[slices.length - 1]
    if (last && last.id === id && last.end === start) last.end = end
    else slices.push({ id, start, end, color })
  }

  if (algo === 'RR') {
    const ready: Job[] = []
    let i = 0
    const enqueueArrivals = () => {
      while (i < q.length && q[i].arrival <= time) { ready.push(q[i]); i++ }
    }
    enqueueArrivals()
    if (ready.length === 0 && i < q.length) { time = q[i].arrival; enqueueArrivals() }
    while (done.size < q.length) {
      if (ready.length === 0) {
        if (i < q.length) { time = q[i].arrival; enqueueArrivals(); continue }
        break
      }
      const cur = ready.shift()!
      const r = remaining.get(cur.id)!
      const run = Math.min(Math.max(1, quantum), r)
      push(cur.id, time, time + run, cur.color)
      time += run
      remaining.set(cur.id, r - run)
      enqueueArrivals()
      if (r - run > 0) ready.push(cur)
      else done.add(cur.id)
    }
  } else {
    while (done.size < q.length) {
      const available = q.filter((j) => !done.has(j.id) && j.arrival <= time)
      if (available.length === 0) {
        const next = q.find((j) => !done.has(j.id))
        if (!next) break
        time = Math.max(time, next.arrival)
        continue
      }
      let pick = available[0]
      if (algo === 'SJF') {
        pick = available.reduce((a, b) => (remaining.get(a.id)! === remaining.get(b.id)! ? (a.arrival === b.arrival ? (a.id < b.id ? a : b) : a.arrival < b.arrival ? a : b) : remaining.get(a.id)! < remaining.get(b.id)! ? a : b))
      } else {
        pick = available.reduce((a, b) => (a.arrival === b.arrival ? (a.id < b.id ? a : b) : a.arrival < b.arrival ? a : b))
      }
      const burst = remaining.get(pick.id)!
      push(pick.id, time, time + burst, pick.color)
      time += burst
      remaining.set(pick.id, 0)
      done.add(pick.id)
    }
  }

  const completion = new Map<string, number>()
  for (const s of slices) completion.set(s.id, s.end)
  const stats = q.map((j) => {
    const comp = completion.get(j.id) ?? j.arrival
    const turnaround = comp - j.arrival
    const wait = turnaround - j.burst
    return { id: j.id, wait, turnaround }
  })
  const avgWait = stats.reduce((s, x) => s + x.wait, 0) / (stats.length || 1)
  const avgTurn = stats.reduce((s, x) => s + x.turnaround, 0) / (stats.length || 1)
  return { slices, stats, avgWait, avgTurn, total: Math.max(0, ...slices.map((s) => s.end)) }
}

function simulatePages(refs: number[], framesCount: number, algo: PageAlgo) {
  const frames: (number | null)[] = Array(framesCount).fill(null)
  const lastUsed = new Map<number, number>()
  let faults = 0
  const steps = refs.map((page, t) => {
    let hit = frames.includes(page)
    let evicted: number | null = null
    if (!hit) {
      faults++
      const empty = frames.indexOf(null)
      if (empty !== -1) {
        frames[empty] = page
      } else if (algo === 'FIFO') {
        evicted = frames.shift() as number
        frames.push(page)
      } else if (algo === 'LRU') {
        let lruIdx = 0
        let lruTime = Infinity
        frames.forEach((p, idx) => {
          const lu = lastUsed.get(p as number) ?? -1
          if (lu < lruTime) { lruTime = lu; lruIdx = idx }
        })
        evicted = frames[lruIdx] as number
        frames[lruIdx] = page
      } else {
        let farthestIdx = 0
        let farthest = -1
        frames.forEach((p, idx) => {
          let next = refs.slice(t + 1).indexOf(p as number)
          if (next === -1) next = Infinity
          if (next > farthest) { farthest = next; farthestIdx = idx }
        })
        evicted = frames[farthestIdx] as number
        frames[farthestIdx] = page
      }
    }
    lastUsed.set(page, t)
    return { page, frames: [...frames], hit, evicted, faultsSoFar: faults }
  })
  return { steps, faults }
}

function simulateDisk(requests: number[], start: number, algo: DiskAlgo, maxCylinder: number) {
  const remaining = [...requests]
  const pathNums: number[] = [start]
  let pos = start
  let total = 0
  const take = (next: number) => { total += Math.abs(next - pos); pathNums.push(next); pos = next }

  if (algo === 'FCFS') {
    for (const r of remaining) take(r)
  } else if (algo === 'SSTF') {
    while (remaining.length) {
      remaining.sort((a, b) => Math.abs(a - pos) - Math.abs(b - pos) || a - b)
      take(remaining.shift()!)
    }
  } else {
    const up = remaining.filter((r) => r >= pos).sort((a, b) => a - b)
    const down = remaining.filter((r) => r < pos).sort((a, b) => b - a)
    for (const r of up) take(r)
    for (const r of down) take(r)
  }
  return { path: pathNums, total, maxCylinder }
}

const timeline = [
  { era: '1950â€“60s', title: 'Antes de DOS: lotes y monitores', text: 'Los primeros sistemas ejecutaban trabajos por lotes: tarjetas perforadas y cintas, sin interfaz interactiva. El SO coordinaba el hardware caro para evitar tiempos muertos.', detail: 'Idea clave: maximizar el uso de la mÃ¡quina, no la comodidad del usuario.', color: '#a78bfa' },
  { era: '1981', title: 'DOS / MS-DOS: simple y directo', text: 'MS-DOS popularizÃ³ la PC. Era monousuario y casi monotarea, con interfaz de comandos. Los programas tenÃ­an acceso muy directo al hardware y a la memoria.', detail: 'Fortaleza: ligero. LÃ­mite: poca protecciÃ³n, poca multitarea real y sin aislamiento moderno.', color: '#7dd3fc' },
  { era: '1970s â†’ hoy', title: 'Unix: la base filosÃ³fica', text: 'Unix introdujo ideas vivas hoy: multiusuario, multitarea, permisos, procesos, jerarquÃ­a de archivos y herramientas componibles. InfluyÃ³ en Linux y macOS.', detail: 'Idea clave: procesos y archivos como abstracciones simples y potentes.', color: '#fbbf24' },
  { era: '1991 â†’ hoy', title: 'Linux: kernel libre + ecosistema', text: 'Linus Torvalds publicÃ³ el kernel Linux. Con herramientas GNU y software libre naciÃ³ un ecosistema de distros. Hoy domina servidores, nube, supercÃ³mputo, Android y contenedores.', detail: 'Idea clave: cÃ³digo abierto, adaptable, auditable y muy configurable.', color: '#6ee7b7' },
  { era: '1985 â†’ hoy', title: 'Windows: escritorio y compatibilidad', text: 'Windows pasÃ³ de capa sobre DOS a Windows NT: multitarea, memoria protegida, controladores y gran compatibilidad comercial. PriorizÃ³ el escritorio masivo y el soporte de fabricantes.', detail: 'Idea clave: compatibilidad amplia y experiencia uniforme para usuarios y empresas.', color: '#60a5fa' },
  { era: 'Actualidad', title: 'Sistemas modernos', text: 'Los SO actuales usan virtualizaciÃ³n, contenedores, aislamiento, planificadores avanzados, grÃ¡ficos acelerados y gestiÃ³n de energÃ­a. Linux y Windows conviven segÃºn el contexto.', detail: 'No hay ganador universal: importa la carga de trabajo.', color: '#fb7185' },
]

const compareRows = [
  { area: 'Modelo', linux: 'Kernel abierto; mÃºltiples distros y configuraciones.', windows: 'Sistema cerrado; experiencia y APIs mÃ¡s uniformes.', note: 'Linux se ajusta desde servidor mÃ­nimo hasta escritorio completo.' },
  { area: 'Recursos en reposo', linux: 'Puede ser muy liviano (sin GUI o con entornos ligeros).', windows: 'Suele cargar mÃ¡s servicios y componentes integrados.', note: 'Depende de distro/ediciÃ³n; en hardware modesto se nota mÃ¡s.' },
  { area: 'Actualizaciones', linux: 'Paquetes granulares; menos reinicios (kernel cuando aplica).', windows: 'Windows Update puede forzar reinicios y tareas de fondo.', note: 'Afecta disponibilidad en servidores y equipos justos.' },
  { area: 'Servidores / nube', linux: 'Dominante por costo, automatizaciÃ³n, SSH y contenedores.', windows: 'Fuerte en Active Directory, .NET legado y suites corporativas.', note: 'En infraestructura la ventaja prÃ¡ctica suele ser de Linux.' },
  { area: 'Compatibilidad desktop', linux: 'Muy buena y mejorando; algunos apps/juegos siguen siendo Windows-first.', windows: 'Gran compatibilidad comercial y de drivers de fabricantes.', note: 'Para Adobe/Office especÃ­fico o ciertos juegos, Windows puede convenir.' },
  { area: 'Control y transparencia', linux: 'Auditable, personalizable y sin telemetrÃ­a obligatoria por diseÃ±o.', windows: 'Seguro y maduro, pero con mÃ¡s superficie por compatibilidad y componentes cerrados.', note: 'La seguridad real depende mÃ¡s de configuraciÃ³n y hÃ¡bitos.' },
]

function Badge({ children }: { children: string }) {
  return <span className="pill">{children}</span>
}

export default function App() {
  const [activeEra, setActiveEra] = useState(3)
  const [cpuAlgo, setCpuAlgo] = useState<CpuAlgo>('FCFS')
  const [quantum, setQuantum] = useState(2)
  const [jobs, setJobs] = useState<Job[]>(defaultJobs)

  const [refInput, setRefInput] = useState('1,2,3,4,1,2,5,1,2,3,4,5')
  const [frameCount, setFrameCount] = useState(3)
  const [pageAlgo, setPageAlgo] = useState<PageAlgo>('FIFO')
  const [pageStep, setPageStep] = useState(0)

  const [diskInput, setDiskInput] = useState('90,49,51,10')
  const [diskStart, setDiskStart] = useState(50)
  const [diskAlgo, setDiskAlgo] = useState<DiskAlgo>('FCFS')
  const [userKey] = useState(getUserKey)
  const [saveMsg, setSaveMsg] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const snapshot = (): ProgressState => ({ cpuAlgo, quantum, pageAlgo, frameCount, refInput, diskAlgo, diskInput, diskStart, activeEra })

  const applyState = (s: Partial<ProgressState>) => {
    if (s.cpuAlgo === 'FCFS' || s.cpuAlgo === 'SJF' || s.cpuAlgo === 'RR') setCpuAlgo(s.cpuAlgo)
    if (typeof s.quantum === 'number') setQuantum(Math.max(1, s.quantum))
    if (s.pageAlgo === 'FIFO' || s.pageAlgo === 'LRU' || s.pageAlgo === 'OPT') setPageAlgo(s.pageAlgo)
    if (typeof s.frameCount === 'number') setFrameCount(Math.max(1, s.frameCount))
    if (typeof s.refInput === 'string') setRefInput(s.refInput)
    if (s.diskAlgo === 'FCFS' || s.diskAlgo === 'SSTF' || s.diskAlgo === 'LOOK') setDiskAlgo(s.diskAlgo)
    if (typeof s.diskInput === 'string') setDiskInput(s.diskInput)
    if (typeof s.diskStart === 'number') setDiskStart(Math.max(0, s.diskStart))
    if (typeof s.activeEra === 'number') setActiveEra(Math.min(timeline.length - 1, Math.max(0, s.activeEra)))
  }

  useEffect(() => {
    const local = localStorage.getItem('osviz_progress')
    if (local) {
      try { applyState(JSON.parse(local)) } catch { /* ignore */ }
    }
    if (supabase) {
      loadProgress(userKey).then((s) => { if (s) applyState(s) }).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const persistLocal = () => {
    localStorage.setItem('osviz_progress', JSON.stringify(snapshot()))
    setSaveMsg('Progreso guardado en este navegador.')
  }

  const persistCloud = async () => {
    setSaving(true)
    localStorage.setItem('osviz_progress', JSON.stringify(snapshot()))
    const err = await saveProgress(userKey, snapshot())
    setSaveMsg(err ? ('No se pudo guardar en Supabase: ' + err) : 'Progreso guardado en Supabase.')
    setSaving(false)
  }

  const cpu = useMemo(() => scheduleCpu(jobs, cpuAlgo, Math.max(1, quantum)), [jobs, cpuAlgo, quantum])
  const refs = useMemo(() => refInput.split(/[\s,]+/).map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x >= 0), [refInput])
  const pages = useMemo(() => simulatePages(refs, Math.max(1, frameCount), pageAlgo), [refs, frameCount, pageAlgo])
  const diskReqs = useMemo(() => diskInput.split(/[\s,]+/).map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x >= 0), [diskInput])
  const disk = useMemo(() => simulateDisk(diskReqs, diskStart, diskAlgo, 199), [diskReqs, diskStart, diskAlgo])

  const safePageStep = Math.min(pageStep, Math.max(0, pages.steps.length - 1))
  const visibleSteps = pages.steps.slice(0, safePageStep + 1)
  const currentStep = pages.steps[safePageStep]

  const updateJob = (idx: number, field: 'burst' | 'arrival', value: number) => {
    setJobs((prev) => prev.map((j, i) => (i === idx ? { ...j, [field]: Math.max(0, Math.floor(value || 0)) } : j)))
  }

  const totalCpu = Math.max(cpu.total, 1)

  return (
    <div>
      <header className="topbar">
        <div className="container topbar-inner">
          <div className="brand">
            <span className="brand-mark">OS</span>
            <div>
              <strong>OS Visualized+</strong>
              <small>Sistemas operativos, de forma visual</small>
            </div>
          </div>
          <nav className="nav">
            <a href="#simuladores">Simuladores</a>
            <a href="#historia">Historia</a>
            <a href="#comparativa">Linux vs Windows</a>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="container hero-grid">
            <div>
              <Badge>Proyecto educativo original Â· inspirado en simuladores de SO</Badge>
              <h1>Entiende cÃ³mo piensa un sistema operativo.</h1>
              <p className="hero-lead">
                Prueba cÃ³mo un SO planifica la CPU, administra memoria y mueve un disco. Recorre la evoluciÃ³n desde DOS y
                MS-DOS hasta Linux y los sistemas modernos, con comparaciones visuales y honestas.
              </p>
              <div className="hero-actions">
                <a className="btn btn-primary" href="#simuladores">Probar simuladores</a>
                <a className="btn btn-ghost" href="#historia">Ver la historia</a>
                <button className="btn btn-ghost" onClick={persistLocal}>Guardar local</button>
                <button className="btn btn-ghost" onClick={persistCloud} disabled={saving}>{saving ? 'Guardando…' : 'Guardar en Supabase'}</button>
              </div>
              {saveMsg && <p className="muted small-note save-msg">{saveMsg}</p>}
              <p className="muted small-note">Supabase: configura <code>VITE_SUPABASE_URL</code> y <code>VITE_SUPABASE_ANON_KEY</code> (ver <code>.env.example</code> y <code>supabase.sql</code>).</p>
              <div className="hero-stats">
                <div><strong>3</strong><span>simuladores interactivos</span></div>
                <div><strong>6</strong><span>etapas histÃ³ricas</span></div>
                <div><strong>1</strong><span>comparativa prÃ¡ctica</span></div>
              </div>
            </div>
            <div className="hero-visual card">
              <div className="hero-visual-head">
                <span className="dot red" /><span className="dot yellow" /><span className="dot green" />
                <span>vista del sistema</span>
              </div>
              <div className="kernel-map">
                <div className="layer app">Aplicaciones<div><span>navegador</span><span>editor</span><span>juego</span></div></div>
                <div className="layer api">Llamadas al sistema<div><span>open()</span><span>read()</span><span>fork()</span></div></div>
                <div className="layer kernel">Kernel<div><span>CPU</span><span>Memoria</span><span>Disco</span><span>Red</span></div></div>
                <div className="layer hw">Hardware<div><span>CPU</span><span>RAM</span><span>SSD</span></div></div>
              </div>
              <p className="muted small-note">El kernel media entre tus programas y el hardware: asigna recursos, aÃ­sla y coordina.</p>
            </div>
          </div>
        </section>

        <section id="simuladores" className="section">
          <div className="container">
            <div className="section-head">
              <p className="kicker">Aprende experimentando</p>
              <h2>Simuladores de sistemas operativos</h2>
              <p>Cambia una entrada a la vez y observa cÃ³mo cambia el resultado. Eso es lo que hace visible el comportamiento del SO.</p>
            </div>

            <div className="sim-stack">
              <article className="card sim-card">
                <div className="sim-head">
                  <div>
                    <p className="kicker">CPU</p>
                    <h3>PlanificaciÃ³n de procesos</h3>
                    <p className="muted">Â¿CuÃ¡nto espera una tarea corta detrÃ¡s de una larga?</p>
                  </div>
                  <div className="algo-row">
                    {(['FCFS', 'SJF', 'RR'] as CpuAlgo[]).map((a) => (
                      <button key={a} className={`chip ${cpuAlgo === a ? 'active' : ''}`} onClick={() => setCpuAlgo(a)}>{a}</button>
                    ))}
                  </div>
                </div>
                <div className="sim-body two-col">
                  <div>
                    <div className="controls">
                      {jobs.map((job, idx) => (
                        <div className="control-row" key={job.id}>
                          <span className="job-dot" style={{ background: job.color }}>{job.id}</span>
                          <label>RÃ¡faga
                            <input type="number" min={1} value={job.burst} onChange={(e) => updateJob(idx, 'burst', Number(e.target.value))} />
                          </label>
                          <label>Llegada
                            <input type="number" min={0} value={job.arrival} onChange={(e) => updateJob(idx, 'arrival', Number(e.target.value))} />
                          </label>
                        </div>
                      ))}
                      {cpuAlgo === 'RR' && (
                        <label className="quantum">Quantum
                          <input type="number" min={1} value={quantum} onChange={(e) => setQuantum(Math.max(1, Number(e.target.value) || 1))} />
                        </label>
                      )}
                    </div>
                    <div className="metric-row">
                      <div className="metric"><span>Espera promedio</span><strong>{cpu.avgWait.toFixed(2)}</strong></div>
                      <div className="metric"><span>Retorno promedio</span><strong>{cpu.avgTurn.toFixed(2)}</strong></div>
                    </div>
                    <p className="muted small-note">SJF da la menor espera en este ejemplo, pero necesita conocer la rÃ¡faga. RR reparte el tiempo para mejorar la respuesta.</p>
                  </div>
                  <div>
                    <div className="gantt">
                      {cpu.slices.map((s, i) => (
                        <div key={i} className="gantt-block" style={{ width: `${((s.end - s.start) / totalCpu) * 100}%`, background: s.color }} title={`${s.id}: ${s.start}-${s.end}`}>
                          <span>{s.id}</span>
                        </div>
                      ))}
                    </div>
                    <div className="gantt-scale">
                      {Array.from({ length: cpu.total + 1 }, (_, i) => <span key={i}>{i}</span>)}
                    </div>
                    <div className="legend">
                      {jobs.map((j) => <span key={j.id}><i style={{ background: j.color }} />{j.id} (rÃ¡faga {j.burst})</span>)}
                    </div>
                  </div>
                </div>
              </article>

              <article className="card sim-card">
                <div className="sim-head">
                  <div>
                    <p className="kicker">Memoria</p>
                    <h3>Reemplazo de pÃ¡ginas</h3>
                    <p className="muted">Â¿MÃ¡s marcos siempre significan menos fallos? No siempre.</p>
                  </div>
                  <div className="algo-row">
                    {(['FIFO', 'LRU', 'OPT'] as PageAlgo[]).map((a) => (
                      <button key={a} className={`chip ${pageAlgo === a ? 'active' : ''}`} onClick={() => { setPageAlgo(a); setPageStep(0) }}>{a}</button>
                    ))}
                  </div>
                </div>
                <div className="sim-body two-col">
                  <div>
                    <div className="controls">
                      <label>Referencias (coma o espacio)
                        <input value={refInput} onChange={(e) => { setRefInput(e.target.value); setPageStep(0) }} />
                      </label>
                      <label>Marcos
                        <input type="number" min={1} max={8} value={frameCount} onChange={(e) => { setFrameCount(Math.max(1, Number(e.target.value) || 1)); setPageStep(0) }} />
                      </label>
                    </div>
                    <div className="metric-row">
                      <div className="metric"><span>Fallos de pÃ¡gina</span><strong>{pages.faults}</strong></div>
                      <div className="metric"><span>Accesos</span><strong>{refs.length}</strong></div>
                    </div>
                    <div className="stepper">
                      <button className="btn btn-ghost small" onClick={() => setPageStep((s) => Math.max(0, s - 1))}>Anterior</button>
                      <span className="muted">Paso {pages.steps.length ? safePageStep + 1 : 0} / {pages.steps.length}</span>
                      <button className="btn btn-ghost small" onClick={() => setPageStep((s) => Math.min(Math.max(0, pages.steps.length - 1), s + 1))}>Siguiente</button>
                    </div>
                    <p className="muted small-note">
                      Prueba FIFO con 3 y luego 4 marcos en esta secuencia: ocurre la anomalÃ­a de Belady (9 fallos vs 10).
                    </p>
                  </div>
                  <div>
                    <div className="ref-strip">
                      {refs.map((r, i) => (
                        <button key={i} className={`ref-cell ${i === safePageStep ? 'current' : ''} ${visibleSteps[i]?.hit ? 'hit' : ''} ${visibleSteps[i] && !visibleSteps[i].hit ? 'miss' : ''}`} onClick={() => setPageStep(i)}>{r}</button>
                      ))}
                    </div>
                    <div className="frames">
                      {(currentStep?.frames ?? Array(Math.max(1, frameCount)).fill(null)).map((f, i) => (
                        <div key={i} className={`frame ${currentStep && !currentStep.hit && currentStep.frames[i] === currentStep.page ? 'loaded' : ''}`}>
                          <span className="frame-label">Marco {i + 1}</span>
                          <strong>{f ?? 'â€”'}</strong>
                        </div>
                      ))}
                    </div>
                    <div className="step-info">
                      {currentStep ? (
                        <p><strong>PÃ¡gina {currentStep.page}:</strong> {currentStep.hit ? <span className="ok">acierto</span> : <span className="bad">fallo</span>}{!currentStep.hit && currentStep.evicted !== null ? ` (sale ${currentStep.evicted})` : ''}. Fallos acumulados: {currentStep.faultsSoFar}.</p>
                      ) : <p className="muted">Ingresa una secuencia para simular.</p>}
                    </div>
                  </div>
                </div>
              </article>

              <article className="card sim-card">
                <div className="sim-head">
                  <div>
                    <p className="kicker">Disco</p>
                    <h3>PlanificaciÃ³n de disco</h3>
                    <p className="muted">El "mÃ¡s cercano" puede ser miope y hacer mÃ¡s recorrido total.</p>
                  </div>
                  <div className="algo-row">
                    {(['FCFS', 'SSTF', 'LOOK'] as DiskAlgo[]).map((a) => (
                      <button key={a} className={`chip ${diskAlgo === a ? 'active' : ''}`} onClick={() => setDiskAlgo(a)}>{a}</button>
                    ))}
                  </div>
                </div>
                <div className="sim-body two-col">
                  <div>
                    <div className="controls">
                      <label>Solicitudes (cilindros)
                        <input value={diskInput} onChange={(e) => setDiskInput(e.target.value)} />
                      </label>
                      <label>Cabezal inicial
                        <input type="number" min={0} max={199} value={diskStart} onChange={(e) => setDiskStart(Math.max(0, Number(e.target.value) || 0))} />
                      </label>
                    </div>
                    <div className="metric-row">
                      <div className="metric"><span>Movimiento total</span><strong>{disk.total}</strong><span className="unit">cilindros</span></div>
                      <div className="metric"><span>Orden</span><strong className="small-strong">{disk.path.join(' â†’ ')}</strong></div>
                    </div>
                    <p className="muted small-note">Con inicio 50 y solicitudes 90,49,51,10: SSTF puede elegir 49 primero y terminar recorriendo mÃ¡s que LOOK.</p>
                  </div>
                  <div>
                    <DiskChart path={disk.path} max={199} />
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section id="historia" className="section alt">
          <div className="container">
            <div className="section-head">
              <p className="kicker">Contexto histÃ³rico</p>
              <h2>De DOS a Linux y los sistemas modernos</h2>
              <p>CÃ³mo cambiÃ³ la idea de "sistema operativo": de controlar hardware caro a coordinar miles de procesos, usuarios y dispositivos.</p>
            </div>
            <div className="history-layout">
              <div className="timeline-list">
                {timeline.map((t, i) => (
                  <button key={t.title} className={`timeline-item ${i === activeEra ? 'active' : ''}`} onClick={() => setActiveEra(i)}>
                    <span className="era" style={{ color: t.color }}>{t.era}</span>
                    <span className="title">{t.title}</span>
                  </button>
                ))}
              </div>
              <div className="card history-detail">
                <span className="pill" style={{ borderColor: timeline[activeEra].color, color: timeline[activeEra].color }}>{timeline[activeEra].era}</span>
                <h3>{timeline[activeEra].title}</h3>
                <p>{timeline[activeEra].text}</p>
                <div className="callout" style={{ borderLeftColor: timeline[activeEra].color }}>
                  {timeline[activeEra].detail}
                </div>
                <div className="history-bars">
                  {timeline.map((t, i) => (
                    <div key={t.title} className="history-bar" style={{ background: i === activeEra ? t.color : '#2a3558', flex: i === activeEra ? 2 : 1 }} />
                  ))}
                </div>
                <p className="muted small-note">Pulsa una etapa para explorarla. La historia real es mÃ¡s rica, pero esta lÃ­nea marca los cambios de diseÃ±o que siguen importando.</p>
              </div>
            </div>
          </div>
        </section>

        <section id="comparativa" className="section">
          <div className="container">
            <div className="section-head">
              <p className="kicker">Comparativa prÃ¡ctica</p>
              <h2>Â¿Por quÃ© Linux puede rendir mejor que Windows?</h2>
              <p>
                No es magia ni una verdad absoluta: depende del hardware y la carga. Pero hay razones tÃ©cnicas por las que Linux
                suele sacar ventaja en servidores, equipos modestos y entornos que necesitan control fino.
              </p>
            </div>

            <div className="compare-grid">
              <div className="card compare-card good">
                <h3>Cuando Linux suele ganar</h3>
                <ul>
                  <li><strong>Menos sobrecarga por defecto:</strong> puedes usar un sistema sin GUI y solo con servicios necesarios.</li>
                  <li><strong>Paquetes granulares:</strong> instalas lo justo; menos procesos en segundo plano.</li>
                  <li><strong>Mejor ajuste fino:</strong> kernel, planificador, I/O y servicios se pueden optimizar para una carga.</li>
                  <li><strong>Contenedores nativos:</strong> Docker/Kubernetes se apoyan en primitivas del kernel Linux.</li>
                  <li><strong>Servidores estables:</strong> actualizaciones mÃ¡s controlables y menos reinicios forzados.</li>
                </ul>
              </div>
              <div className="card compare-card neutral">
                <h3>Cuando Windows puede convenir</h3>
                <ul>
                  <li><strong>Compatibilidad:</strong> drivers, juegos con anticheat, Adobe y software corporativo especÃ­fico.</li>
                  <li><strong>Entorno homogÃ©neo:</strong> soporte uniforme en empresas con Active Directory/Group Policy.</li>
                  <li><strong>Menor fricciÃ³n inicial:</strong> para usuarios que dependen de apps Windows concretas.</li>
                  <li><strong>Hardware soportado por fabricante:</strong> en laptops nuevas, a veces el soporte llega primero a Windows.</li>
                </ul>
              </div>
            </div>

            <div className="card table-wrap">
              <table className="compare-table">
                <thead>
                  <tr><th>Ãrea</th><th>Linux</th><th>Windows</th><th>QuÃ© significa en la prÃ¡ctica</th></tr>
                </thead>
                <tbody>
                  {compareRows.map((r) => (
                    <tr key={r.area}>
                      <td><strong>{r.area}</strong></td>
                      <td>{r.linux}</td>
                      <td>{r.windows}</td>
                      <td className="muted">{r.note}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted disclaimer">
              Nota: "inferior en rendimiento" no es universal. Windows funciona muy bien para muchas cargas de escritorio y juegos;
              Linux destaca especialmente en servidores, infraestructura, personalizaciÃ³n y eficiencia en recursos.
            </p>
          </div>
        </section>
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <div>
            <strong>OS Visualized+</strong>
            <p className="muted">Proyecto educativo original. No afiliado con osvisualized.live.</p>
          </div>
          <div className="footer-links">
            <a href="#simuladores">Simuladores</a>
            <a href="#historia">Historia</a>
            <a href="#comparativa">Comparativa</a>
          </div>
        </div>
      </footer>
    </div>
  )
}

function DiskChart({ path, max }: { path: number[]; max: number }) {
  const w = 700
  const h = 260
  const pad = { l: 40, r: 20, t: 20, b: 30 }
  const innerW = w - pad.l - pad.r
  const innerH = h - pad.t - pad.b
  const x = (v: number) => pad.l + (Math.max(0, Math.min(max, v)) / max) * innerW
  const y = (i: number) => pad.t + (i / Math.max(1, path.length - 1)) * innerH
  const points = path.map((v, i) => `${x(v)},${y(i)}`).join(' ')
  return (
    <div className="disk-chart">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Recorrido del cabezal de disco">
        <line x1={pad.l} y1={h - pad.b} x2={w - pad.r} y2={h - pad.b} stroke="#3a476b" />
        <line x1={pad.l} y1={pad.t} x2={pad.l} y2={h - pad.b} stroke="#3a476b" />
        {[0, 50, 100, 150, 199].map((t) => (
          <g key={t}>
            <line x1={x(t)} y1={pad.t} x2={x(t)} y2={h - pad.b} stroke="#223055" />
            <text x={x(t)} y={h - 8} textAnchor="middle" fontSize="11" fill="#9fb0d8">{t}</text>
          </g>
        ))}
        <polyline points={points} fill="none" stroke="#7dd3fc" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {path.map((v, i) => (
          <g key={i}>
            <circle cx={x(v)} cy={y(i)} r={i === 0 ? 5 : 4} fill={i === 0 ? '#fbbf24' : '#6ee7b7'} />
            <text x={x(v) + 8} y={y(i) - 8} fontSize="11" fill="#dbe7ff">{v}</text>
          </g>
        ))}
      </svg>
      <p className="muted small-note">Eje horizontal: cilindro. Eje vertical: orden de atenciÃ³n. Punto amarillo: inicio.</p>
    </div>
  )
}




