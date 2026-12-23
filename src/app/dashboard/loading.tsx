export default function DashboardLoading() {
  return (
    <div className="mx-auto max-w-7xl animate-pulse px-4 py-8 sm:px-6" role="status" aria-label="Loading dashboard">
      <div className="h-8 w-56 rounded-lg bg-[var(--kami-surface-3)]" />
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <div key={index} className="kami-card h-36" />
        ))}
      </div>
      <div className="mt-10 h-6 w-40 rounded bg-[var(--kami-surface-3)]" />
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <div key={index} className="kami-card h-44" />
        ))}
      </div>
    </div>
  );
}
