import { Layers, Sparkles, Upload } from 'lucide-react'
import { LayerInspector } from './components/inspector/LayerInspector'
import { MotionStudio } from './components/motion/MotionStudio'
import { UploadWorkspace } from './components/uploader/UploadWorkspace'
import { useStudioStore } from './store/useStudioStore'
import type { AppView } from './types/studio'

export default function App() {
  const { activeView, setActiveView, project, backendStatus } = useStudioStore()

  const navItems: Array<{ id: AppView; label: string; icon: typeof Upload; badge?: string }> = [
    { id: 'upload', label: 'Upload', icon: Upload },
    {
      id: 'inspector',
      label: 'Layer & ZIP',
      icon: Layers,
      badge: project ? String(project.layers.length) : undefined,
    },
    { id: 'motion', label: 'Motion 2D', icon: Sparkles },
  ]

  return (
    <div className="flex min-h-dvh flex-col bg-[#111214] text-[#F4F4F5]">
      {/* Top studio header */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-[#111214]/92 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 lg:px-5">
          <button
            type="button"
            onClick={() => setActiveView('upload')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F95738] font-mono text-sm font-bold text-white">
              KM
            </div>
            <div className="leading-tight">
              <span className="block text-sm font-bold tracking-tight text-white">KomaMotion</span>
              <span className="hidden text-[11px] text-[#9BA1AE] sm:block">
                Layer Splitter • Auto-ZIP • 2D Motion
              </span>
            </div>
          </button>

          {/* Desktop Navigation */}
          <nav aria-label="Navigasi utama desktop" className="hidden items-center gap-1 lg:flex">
            {navItems.map((item) => {
              const Icon = item.icon
              const active = activeView === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  id={`nav-desktop-${item.id}`}
                  onClick={() => setActiveView(item.id)}
                  className={`inline-flex h-9 items-center gap-2 rounded-xl px-3.5 text-sm font-medium transition ${
                    active
                      ? 'bg-[#21242B] text-white ring-1 ring-white/12'
                      : 'text-[#9BA1AE] hover:bg-white/5 hover:text-white'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${active ? 'text-[#F95738]' : ''}`} />
                  <span>{item.label}</span>
                  {item.badge && (
                    <span className="rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-zinc-200">
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* Right status indicator */}
          <div className="flex items-center gap-2">
            {backendStatus && (
              <span
                className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex ${
                  backendStatus.colabOnline
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    backendStatus.colabOnline ? 'bg-emerald-400' : 'bg-amber-400'
                  }`}
                />
                {backendStatus.colabOnline ? 'GPU T4 Online' : 'HF Fallback'}
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {activeView === 'upload' && <UploadWorkspace />}
        {activeView === 'inspector' && <LayerInspector />}
        {activeView === 'motion' && <MotionStudio />}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navigasi utama mobile"
        className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#14161B]/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-3 px-2 pt-1.5">
          {navItems.map((item) => {
            const Icon = item.icon
            const active = activeView === item.id
            return (
              <button
                key={item.id}
                type="button"
                id={`nav-mobile-${item.id}`}
                onClick={() => setActiveView(item.id)}
                className={`relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition ${
                  active ? 'text-white' : 'text-[#9BA1AE]'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'text-[#F95738]' : ''}`} />
                <span>{item.label}</span>
                {item.badge && (
                  <span className="absolute right-4 top-1 rounded-full bg-[#F95738] px-1.5 font-mono text-[9px] font-bold text-white">
                    {item.badge}
                  </span>
                )}
              </button>
            )
          })}
        </div>
      </nav>
    </div>
  )
}
