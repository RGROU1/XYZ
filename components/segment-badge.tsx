import { SEGMENTS } from "@/lib/shared/constants";

export function SegmentBadge({ segmentId }: { segmentId?: string | null }) {
  const segment = SEGMENTS.find((item) => item.id === segmentId);
  if (!segment) return <span className="segment-badge segment-badge-muted">Sem classificação</span>;
  return <span className="segment-badge" style={{ "--segment-color": segment.color } as React.CSSProperties}>{segment.name}</span>;
}
