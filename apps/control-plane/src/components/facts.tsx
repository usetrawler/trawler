export type Fact = [name: string, value: React.ReactNode];

export function Facts({ facts, className = "" }: { facts: Fact[]; className?: string }) {
  return (
    <dl className={`flex flex-wrap gap-x-9 gap-y-2.5 max-sm:flex-col max-sm:gap-y-1 ${className}`}>
      {facts.map(([name, value]) => (
        <div key={name} className="flex min-w-0 gap-2">
          <dt className="text-muted max-sm:w-[72px] max-sm:shrink-0">{name}</dt>
          <dd className="min-w-0 font-medium wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
