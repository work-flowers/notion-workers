import { Star } from 'lucide-react';

/** Gold stars, with the last one cut to show quarter ratings. */
export function Stars({ rating, size = 12 }: { rating: number; size?: number }) {
  return <span role="img" aria-label={`${rating} out of 5 stars`} className="inline-flex gap-px text-star">
    {Array.from({ length: Math.ceil(rating) }, (_, i) => {
      const cut = Math.max(0, i + 1 - rating) * 100;
      return <Star key={i} aria-hidden="true" width={size} height={size} fill="currentColor" style={cut ? { clipPath: `inset(0 ${cut}% 0 0)` } : undefined} />;
    })}
  </span>;
}
