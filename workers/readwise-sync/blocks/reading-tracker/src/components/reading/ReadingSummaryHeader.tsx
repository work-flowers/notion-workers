import { Progress } from '@/components/ui/progress';
import { goalText } from '@/lib/reading';

export function ReadingSummaryHeader({ finished, pages, average, goal, yearOver }: { finished: number; pages: number; average: string | null; goal: number | null; yearOver: boolean }) {
  const percent = goal ? Math.round(finished / goal * 100) : 0;
  // On a phone the number shares its row with the year's spiral, so three digits need a smaller size.
  const size = finished > 99 ? 'text-[min(8.75rem,24vw)]' : 'text-[min(8.75rem,36vw)]';
  return <div className="space-y-6">
    <dl className="flex flex-col gap-y-5 lg:flex-row lg:items-end lg:gap-x-7">
      <div className="flex items-end gap-x-5 lg:gap-x-7"><dt className="sr-only">Books finished</dt><dd className={`font-display leading-[.8] ${finished > 99 ? 'lg:text-[10rem]' : 'lg:text-[13rem]'} ${size}`}>{finished}</dd></div>
      <div className="space-y-0.5 pb-1 text-lg leading-snug lg:text-xl">
        <p aria-hidden="true" className="text-[1.4rem] font-semibold leading-tight lg:text-[1.75rem]">{finished === 1 ? 'book finished' : 'books finished'}</p>
        <div className="flex gap-1.5"><dt className="order-2">pages</dt><dd>{pages.toLocaleString()}</dd></div>
        {average && <div className="flex gap-1.5"><dt className="order-2">average rating</dt><dd>{average}</dd></div>}
      </div>
    </dl>
    {!!goal && <div className="max-w-[11.5rem] max-[359px]:max-w-[8rem] sm:max-w-sm lg:max-w-md"><div className="mb-2 flex justify-between gap-3 text-[1.05rem]"><span className="font-semibold">{goalText(finished, goal, yearOver)}</span><span>{percent}%</span></div><Progress aria-label="Reading goal" value={Math.min(100, percent)} className="h-2 bg-foreground/20" /></div>}
  </div>;
}
