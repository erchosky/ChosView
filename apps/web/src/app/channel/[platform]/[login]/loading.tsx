import { Skeleton } from '@/components/ui';

/** Skeleton shaped like the channel page, shown instantly while its data loads. */
export default function Loading() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Cargando canal">
      <div className="flex items-center gap-4">
        <Skeleton className="size-[72px] rounded-[8px]" />
        <div className="space-y-2">
          <Skeleton className="h-8 w-56" />
          <Skeleton className="h-4 w-72" />
        </div>
      </div>
      <Skeleton className="h-11 w-full" />
      <div className="grid gap-5 xl:grid-cols-[1fr_340px]">
        <div className="space-y-5">
          <div className="rounded-[10px] border border-line bg-surface p-4">
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="space-y-1.5">
                  <Skeleton className="h-3.5 w-20" />
                  <Skeleton className="h-6 w-16" />
                </div>
              ))}
            </div>
            <Skeleton className="mt-5 h-[320px]" />
          </div>
          <div className="grid gap-5 lg:grid-cols-2">
            <Skeleton className="h-36" />
            <Skeleton className="h-36" />
          </div>
        </div>
        <Skeleton className="h-[420px]" />
      </div>
    </div>
  );
}
