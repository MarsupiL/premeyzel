// Events and ad deadlines are inclusive village-local calendar days.
export function isExpired(post, now = new Date(Date.now())) {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  if (post.kind === 'events') return post.date.slice(0, 10) < today;
  if (post.kind === 'ads') return !!post.expiresOn && post.expiresOn < today;
  if (post.kind === 'trips')
    return Number.isFinite(post.departureAt) && post.departureAt <= now.getTime();
  return false;
}

// Resolve the midnight after an inclusive date, using Paris winter/summer offsets.
export function expiryTime(post) {
  if (post.kind === 'trips') return post.departureAt || Infinity;
  const day = post.kind === 'events' ? post.date?.slice(0, 10) : post.expiresOn;
  if (!day) return Infinity;
  const nextUTC = Date.parse(day + 'T00:00:00Z') + 86400000;
  for (const offset of [1, 2]) {
    const at = nextUTC - offset * 3600000;
    const hour = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Paris',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(at));
    if (hour === '00') return at;
  }
  return Infinity;
}
