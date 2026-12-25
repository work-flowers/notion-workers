import type { ReactNode } from 'react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

export type Period = 'monthly' | 'yearly';

/** Heading, monthly/yearly switch and key shared by the two reading charts. */
export function ChartFrame({ id, title, period, onPeriodChange, year, unit, children }: { id: string; title: string; period: Period; onPeriodChange: (period: Period) => void; year: number; unit: string; children: ReactNode }) {
  return <section className="min-w-0" aria-labelledby={id}>
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <h2 id={id} className="reading-heading">{title}</h2>
      <Tabs value={period} onValueChange={value => onPeriodChange(value as Period)}><TabsList className="h-11"><TabsTrigger value="monthly" className="h-9 text-base">Monthly</TabsTrigger><TabsTrigger value="yearly" className="h-9 text-base">Yearly</TabsTrigger></TabsList></Tabs>
    </div>
    {children}
    {period === 'monthly' && <div className="mt-3 flex gap-5 text-sm text-muted-foreground">
      <span className="flex items-center gap-2"><i aria-hidden="true" className="h-2 w-3 rounded-[1px] bg-foreground" />{unit}, {year}</span>
      <span className="flex items-center gap-2"><i aria-hidden="true" className="w-4 border-t-2 border-dashed border-foreground" />{year - 1} total</span>
    </div>}
  </section>;
}

export interface Column { name: string; value: number; label: string; previous?: number; bar: ReactNode; description: string; onClick?: () => void }

/** Equal columns on one scale. `bar` fills the column's own height; the dashed line marks last year, on a dark strip so it shows over a bar. */
export function Columns({ columns }: { columns: Column[] }) {
  const max = Math.max(1, ...columns.map(c => Math.max(c.value, c.previous ?? 0)));
  const share = (value: number) => `${value / max * 100}%`;
  return <div className="overflow-x-auto pt-1"><ul className="flex gap-[5px] sm:gap-2">{columns.map((c, i) => {
    const body = <>
      <span aria-hidden="true" className="relative block h-60 w-full">
        <span className="absolute inset-x-0 bottom-0 block" style={{ height: share(c.value) }}>{c.bar}</span>
        {!!c.previous && <span className="absolute inset-x-0 bg-background py-0.5" style={{ bottom: `calc(${share(c.previous)} - 3px)` }}><span className="block border-t-2 border-dashed border-foreground" /></span>}
      </span>
      <span aria-hidden="true" className="mt-1.5 text-sm leading-tight text-muted-foreground">{c.name.length === 3 ? <>{c.name[0]}<span className="hidden sm:inline">{c.name.slice(1)}</span></> : c.name}</span>
      <span aria-hidden="true" className="text-[0.9rem] font-semibold leading-tight sm:text-base">{c.label}</span>
    </>;
    const layout = 'flex w-full flex-col items-center rounded-sm';
    return <li key={i} className={`flex-1 ${c.name.length === 3 ? 'min-w-0' : 'min-w-9 max-w-24'}`}>
      {c.onClick ? <button type="button" onClick={c.onClick} aria-label={c.description} title={c.description} className={`${layout} hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>{body}</button>
        : <div className={layout} title={c.description}><span className="sr-only">{c.description}</span>{body}</div>}
    </li>;
  })}</ul></div>;
}

export const SolidBar = () => <span className="block h-full rounded-t-[3px] bg-foreground" />;
