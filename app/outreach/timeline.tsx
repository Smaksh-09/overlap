import type { OutreachEvent } from "../models";
import { formatDate, humanize } from "../ui";

export function Timeline({ events }: { events: OutreachEvent[] }) {
  return events.length ? <ol className="timeline">{events.map((event) => <li key={event.id}>
    <div><strong>{humanize(event.type)}</strong><time dateTime={event.occurredAt}>{formatDate(event.occurredAt, true)}</time></div>
    {event.metadata?.from && event.metadata?.to && <p>{humanize(event.metadata.from)} → {humanize(event.metadata.to)}</p>}
    {event.metadata?.reason && <p>{event.metadata.reason}</p>}
  </li>)}</ol> : <p className="muted">No events recorded yet.</p>;
}
