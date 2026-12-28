import { NEXO_MODELS } from "@/lib/models";

const tierColor: Record<string, string> = {
  Free: "text-ink-muted border-edge",
  Pro: "text-cyan border-cyan/40",
  Ultra: "text-amber-300 border-amber-300/40",
};

export function ModelsSection() {
  return (
    <section id="models" className="border-t border-edge bg-void py-24">
      <div className="mx-auto max-w-7xl px-6">
        <div className="mb-14 max-w-2xl">
          <span className="font-mono text-xs uppercase tracking-widest text-cyan">
            The lineup
          </span>
          <h2 className="mt-3 font-display text-3xl font-bold text-ink md:text-4xl">
            One intelligence, four modes
          </h2>
          <p className="mt-4 text-ink-muted">
            Choose the response depth that fits your task. All four modes share KYVORIX&apos;s intelligence engine, with different reasoning levels and access.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {NEXO_MODELS.map((model) => (
            <div
              key={model.id}
              className="group relative overflow-hidden rounded-2xl border border-edge bg-panel p-6 shadow-sm transition hover:border-cyan/40 hover:shadow-md"
            >
              <div className="flex items-center gap-2">
                <div
                  className={`inline-block rounded-full border px-2.5 py-0.5 font-mono text-[10px] tracking-widest ${tierColor[model.tier]}`}
                >
                  {model.badge}
                </div>
                {model.isNew && (
                  <span className="rounded-full border border-blue-400/40 bg-blue-500/15 px-2 py-0.5 font-mono text-[10px] font-bold tracking-[0.12em] text-blue-300">
                    NEW
                  </span>
                )}
              </div>
              <h3 className="mt-4 font-display text-xl font-semibold text-ink">
                {model.name}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">
                {model.tagline}
              </p>
              <div className="absolute -right-8 -top-8 h-24 w-24 rounded-full bg-cyan/0 blur-2xl transition group-hover:bg-cyan/10" />
            </div>
          ))}

          {/* Closing card */}
          <div className="flex flex-col justify-center rounded-2xl border border-dashed border-edge p-6 md:col-span-2 lg:col-span-4">
            <p className="font-display text-lg font-semibold text-ink">
              One seamless experience
            </p>
            <p className="mt-2 text-sm text-ink-muted">
              Switch between Low, Medium, Light, and Max without changing conversations. Max is available with Pro and Ultra.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
